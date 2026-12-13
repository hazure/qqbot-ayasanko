// AI 角色群聊 — 调度器核心。
// 本质：每轮按策略选出一位角色（generateGroupWrapper 的三步：选人、拼上下文、调模型），
// 只把当前发言者的角色卡注入模型（Swap），回复写回所有人共享的同一条记录。
import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq, inArray } from "drizzle-orm";
import * as schema from "./schema";
import { APP_CONFIG } from "./app-config";
const CFG = APP_CONFIG; // 全部可控参数来自 config.json（configure.mjs 同步生成）

type Group = typeof schema.groups.$inferSelect;
type Character = typeof schema.characters.$inferSelect;
type Message = typeof schema.messages.$inferSelect;
type Lore = typeof schema.loreEntries.$inferSelect;

const parseJson = <T,>(s: string, fallback: T): T => {
try { return JSON.parse(s) as T;} catch { return fallback;}
};
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const pick = <T,>(arr: T[]): T | undefined => arr[Math.floor(Math.random() * arr.length)];
function estimateTokens(text: string): number {
let cjk = 0; let other = 0;
for (const ch of text) { if (/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(ch)) cjk++; else other++;}
return Math.ceil(cjk + other / 4);
}
function hashText(s: string): string {
let h = 5381;
for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
return String(h >>> 0);
}

// ---------- 每角色上下文包槽位（真实的拼装缓存；云端模型 KV 由服务商管理，不假装命中） ----------
type Slot = { key: string; groupId: number; characterId: number; name: string; hash: string; cardText: string; uses: number; warmedAt: number; lastUsedAt: number};
const SLOTS = new Map<string, Slot>();
const SLOT_CAP = CFG.chat.slotCap;
let slotEvictions = 0;
function slotPut(slot: Slot) {
if (!SLOTS.has(slot.key) && SLOTS.size >= SLOT_CAP) {
// 淘汰最低频（uses 最少，其次最久未用）
const victim = [...SLOTS.values()].sort((a, b) => a.uses - b.uses || a.lastUsedAt - b.lastUsedAt)[0];
if (victim) { SLOTS.delete(victim.key); slotEvictions++;}
}
SLOTS.set(slot.key, slot);
}
function cardTextOf(c: Character, scenarioOverride: string): string {
const lines = [`${c.name}${c.tagline? `（${c.tagline}）`: ""}`];
if (c.description) lines.push(`描述：${c.description}`);
if (c.personality) lines.push(`性格：${c.personality}`);
const sc = scenarioOverride.trim() || c.scenario;
if (sc) lines.push(`场景：${sc}`);
if (c.example) lines.push(`说话示例：\n${c.example}`);
const status = parseJson<{ label: string; value: string}[]>(c.status, []);
if (status.length) lines.push(`当前状态：${status.map((s) => `${s.label} ${s.value}`).join(" · ")}`);
return lines.join("\n");
}
function warmSlots(group: Group, chars: Character[]) {
for (const c of chars.filter((x) => x.muted === 0)) { // 预热排除静音成员
const text = cardTextOf(c, group.scenarioOverride);
const key = `${group.id}:${c.id}`;
const existing = SLOTS.get(key);
slotPut({
key, groupId: group.id, characterId: c.id, name: c.name,
hash: hashText(text), cardText: text,
uses: existing?.uses?? 0, warmedAt: Date.now(), lastUsedAt: existing?.lastUsedAt?? Date.now(),
});
}
}

// ---------- 自定义 API（OpenAI 兼容 chat/completions） ----------
// 用户自己接入的接口：密钥只存服务端 DB，返回给客户端时只给掩码提示。
// 没配置或故事指定内置时，走平台内置模型 ctx.inference。
type ApiProfile = typeof schema.apiProfiles.$inferSelect;

const apiProfileOut = z.object({
  id: z.number(), name: z.string(), baseUrl: z.string(), model: z.string(),
  temperature: z.number(), maxTokens: z.number(), isActive: z.boolean(),
  keyHint: z.string(),
});
const toProfileOut = (p: ApiProfile): z.infer<typeof apiProfileOut> => ({
  id: p.id, name: p.name, baseUrl: p.baseUrl, model: p.model,
  temperature: p.temperature, maxTokens: p.maxTokens, isActive: p.isActive === 1,
  keyHint: p.apiKey ? `••••${p.apiKey.slice(-4)}` : "未填密钥",
});

function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "::1" || /^127\.\d+\.\d+\.\d+$/.test(h);
}
function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (isLoopbackHost(h)) return false;
  if (h === "0.0.0.0" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return false;
  const a = Number(m[1]); const b = Number(m[2]);
  return a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31
    || a === 169 && b === 254 || a === 100 && b >= 64 && b <= 127 || a === 0;
}
// 把用户填的地址规范成 chat/completions 端点；填到 /v1 或完整端点都可以。
function normalizeEndpoint(raw: string): string {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new Error("API 地址格式不对，填形如 https://example.com/v1 的地址"); }
  if (url.username || url.password) throw new Error("不要把账号密码写在 API 地址里，密钥填在下面的密钥框");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopbackHost(url.hostname))) {
    throw new Error("API 地址需要 https（本机 localhost 接口可用 http）");
  }
  if (isPrivateHost(url.hostname)) throw new Error("这个地址指向内网，已拒绝；请填服务商的公网 API 地址，或本机 localhost");
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/chat/completions") ? path : `${path}/chat/completions`;
  url.hash = "";
  return url.toString();
}

function sameEndpoint(a: string, b: string): boolean {
  try { return normalizeEndpoint(a) === normalizeEndpoint(b); } catch { return false; }
}

async function callCustomApi(
  profile: { baseUrl: string; apiKey: string; model: string; temperature: number; maxTokens: number },
  system: string, prompt: string,
  opts?: { maxTokens?: number; temperature?: number },
): Promise<string> {
  const endpoint = normalizeEndpoint(profile.baseUrl);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CFG.api.timeoutMs);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        "content-type": "application/json",
        ...(profile.apiKey ? { authorization: `Bearer ${profile.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: profile.model,
        messages: [
          ...(system ? [{ role: "system", content: system }] : []),
          { role: "user", content: prompt },
        ],
        temperature: opts?.temperature ?? profile.temperature,
        max_tokens: opts?.maxTokens ?? profile.maxTokens,
        stream: false,
      }),
    });
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") throw new Error("自定义 API 超过 90 秒没回应，检查地址和模型名");
    throw new Error(`连不上自定义 API（${new URL(endpoint).host}），检查地址是否填对`);
  } finally { clearTimeout(timer); }
  const raw = await res.text();
  let data: unknown = null;
  try { data = JSON.parse(raw); } catch { /* 非 JSON 响应走下面报错 */ }
  if (!res.ok) {
    const msg = (data as { error?: { message?: string } } | null)?.error?.message
      ?? raw.slice(0, 200).replace(/\s+/g, " ");
    throw new Error(`自定义 API 返回 ${res.status}：${msg || "无详情"}（检查密钥、模型名和额度）`);
  }
  const choice = (data as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0];
  const content = choice?.message?.content;
  const text = typeof content === "string" ? content
    : Array.isArray(content)
      ? content.map((part) => (part as { text?: string })?.text ?? "").join("")
      : "";
  if (!text.trim()) throw new Error("自定义 API 回了空内容，换个模型名或调大最大输出再试");
  return text.trim();
}

async function resolveProfile(ctx: Ctx, group: Group): Promise<ApiProfile | null> {
  if (group.apiProfileId === -1) return null; // 故事指定内置模型
  const db = ctx.db<typeof schema>();
  const profiles = await db.select().from(schema.apiProfiles);
  if (group.apiProfileId != null && group.apiProfileId > 0) {
    return profiles.find((p) => p.id === group.apiProfileId) ?? profiles.find((p) => p.isActive === 1) ?? null;
  }
  return profiles.find((p) => p.isActive === 1) ?? null;
}

// 统一生成入口：有自定义 API 就用它，否则内置模型。失败直接抛可读错误，不静默换模型。
async function completeText(
  ctx: Ctx, group: Group, system: string, prompt: string,
): Promise<{ text: string; provider: string }> {
  const profile = await resolveProfile(ctx, group);
  if (profile) {
    const text = await callCustomApi(profile, system, prompt);
    return { text, provider: `${profile.name} · ${profile.model}` };
  }
  const { reply } = await ctx.inference.complete(prompt, {
    system, schema: z.object({ reply: z.string().min(1) }), timeout_secs: 60,
  });
  return { text: reply, provider: "内置模型" };
}

// ---------- 选人（generateGroupWrapper 第一步） ----------
type Roll = { name: string; talkativeness: number; roll: number; hit: boolean };
type PlanTrace = {
  strategy: string; reason: string; mentioned: string[]; rolls: Roll[];
  banned: string | null; mutedExcluded: string[]; queue: string[]; notes: string[];
};

function nameMentioned(text: string, name: string): boolean {
  // 只认完整词：全名或名字分段（如 "Misaka Mikoto" 的 Misaka / Mikoto 可触发，残词不行）
  const parts = [name, ...name.split(/\s+/)].filter((p) => p.length >= 2);
  const lower = text.toLowerCase();
  for (const part of parts) {
    const p = part.toLowerCase();
    if (/^[a-z0-9 ]+$/.test(p)) {
      const re = new RegExp(`(?<![a-z0-9])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`);
      if (re.test(lower)) return true;
    } else if (lower.includes(p)) return true;
  }
  return false;
}

async function loadGroup(ctx: Ctx, groupId: number) {
  const db = ctx.db<typeof schema>();
  const [group] = await db.select().from(schema.groups).where(eq(schema.groups.id, groupId));
  if (!group) throw new Error("这个故事不存在了");
  const chars = await db.select().from(schema.characters)
    .where(eq(schema.characters.groupId, groupId)).orderBy(asc(schema.characters.sortOrder), asc(schema.characters.id));
  return { db, group, chars };
}

async function lastSpeaker(ctx: Ctx, groupId: number): Promise<Message | undefined> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.messages)
    .where(eq(schema.messages.groupId, groupId)).orderBy(desc(schema.messages.id)).limit(30);
  return rows.find((m) => m.role === "character");
}

async function planQueue(
  ctx: Ctx, group: Group, chars: Character[],
  opts: { userText?: string; forceId?: number; triggerName?: string | null; auto?: boolean },
): Promise<{ queue: Character[]; trace: PlanTrace }> {
  const db = ctx.db<typeof schema>();
  const enabled = chars.filter((c) => c.enabled === 1);
  const mutedExcluded = enabled.filter((c) => c.muted === 1).map((c) => c.name);
  const trace: PlanTrace = {
    strategy: group.strategy, reason: "", mentioned: [], rolls: [],
    banned: null, mutedExcluded, queue: [], notes: [],
  };
  const finish = (queue: Character[], reason: string) => {
    trace.queue = queue.map((c) => c.name); trace.reason = reason;
    return { queue, trace };
  };

  // Force Talk / 头像指定 / /trigger 名字：绕过所有策略，静音也生效
  if (opts.forceId != null) {
    const c = enabled.find((x) => x.id === opts.forceId);
    if (c) return finish([c], `指定 ${c.name} 说话（绕过策略${c.muted ? "，静音也被强制拉出" : ""}）`);
  }
  if (opts.triggerName != null) {
    if (opts.triggerName.trim()) {
      const c = enabled.find((x) => nameMentioned(opts.triggerName!.trim(), x.name) || x.name === opts.triggerName!.trim());
      if (c) return finish([c], `/trigger 指定 ${c.name}${c.muted ? "（静音也被拉出）" : ""}`);
      trace.notes.push(`没找到叫「${opts.triggerName}」的成员`);
    }
    const c = pick(enabled.filter((x) => x.muted === 0));
    if (c) return finish([c], "/trigger 未指定名字，随机选一位未静音成员");
    return finish([], "所有成员都被静音了");
  }

  const last = await lastSpeaker(ctx, group.id);
  const bannedId = !group.allowSelf && last?.characterId != null && enabled.length > 1 ? last.characterId : null;
  if (bannedId != null) trace.banned = enabled.find((c) => c.id === bannedId)?.name ?? null;
  const pool = enabled.filter((c) => c.muted === 0);
  if (!pool.length) return finish([], "所有成员都被静音了，点头像可以强制让 TA 说话");

  const strategy = opts.auto && group.strategy === "manual" ? "pooled" : group.strategy;
  if (opts.auto && group.strategy === "manual") trace.notes.push("手动模式下看戏：按池选轮流表态");

  if (strategy === "manual" && !opts.auto) {
    return finish([], "手动模式：等你点头像指定谁说话");
  }
  if (strategy === "list") {
    const ordered = pool;
    let idx = ((group.listPointer % ordered.length) + ordered.length) % ordered.length;
    let chosen = ordered[idx]!;
    if (chosen.id === bannedId && ordered.length > 1) {
      idx = (idx + 1) % ordered.length; chosen = ordered[idx]!;
      trace.notes.push(`轮到 ${trace.banned} 但上一句是 TA 说的，顺延一位`);
    }
    await db.update(schema.groups).set({ listPointer: idx + 1 }).where(eq(schema.groups.id, group.id));
    return finish([chosen], `按列表轮流，这次轮到 ${chosen.name}`);
  }
  if (strategy === "pooled") {
    let spoken = parseJson<number[]>(group.poolSpoken, []);
    let candidates = pool.filter((c) => !spoken.includes(c.id) && c.id !== bannedId);
    if (!candidates.length) {
      spoken = []; candidates = pool.filter((c) => c.id !== bannedId);
      trace.notes.push("这一轮大家都说过了，重新开一轮");
    }
    const chosen = pick(candidates) ?? pool[0]!;
    return finish([chosen], `从还没说过话的人里随机选了 ${chosen.name}，保证人人有机会表态`);
  }
  // Natural（默认混合策略）：点名优先 → 健谈度抽选 → 随机兜底
  const text = opts.userText ?? "";
  const mentioned = text ? pool.filter((c) => nameMentioned(text, c.name)) : [];
  trace.mentioned = mentioned.map((c) => c.name);
  if (mentioned.length) {
    if (mentioned.some((c) => c.id === bannedId)) trace.notes.push("被点名的人上一句刚说过，但点名优先，照样回应");
    const queue = group.multiReply ? mentioned : [mentioned[0]!];
    return finish(queue, `你点名了 ${trace.mentioned.join("、")}${group.multiReply ? "" : "，每轮只出一位"}`);
  }
  const candidates = pool.filter((c) => c.id !== bannedId);
  const winners: Character[] = [];
  for (const c of candidates) {
    const roll = Math.round(Math.random() * 100);
    const hit = roll < c.talkativeness;
    trace.rolls.push({ name: c.name, talkativeness: c.talkativeness, roll, hit });
    if (hit) winners.push(c);
  }
  if (winners.length) {
    const queue = group.multiReply ? winners : [pick(winners)!];
    return finish(queue, group.multiReply
      ? `${winners.map((c) => c.name).join("、")} 抢话成功，排队发言`
      : `${queue[0]!.name} 抢话成功（共 ${winners.length} 人想说话，每轮只出一位）`);
  }
  const fallbackPool = candidates.filter((c) => c.talkativeness > 0);
  const chosen = pick(fallbackPool.length ? fallbackPool : candidates) ?? pool[0]!;
  return finish([chosen], `没人抢话，从健谈度大于 0 的成员里随机兜底选了 ${chosen.name}`);
}

// ---------- 世界书扫描（多来源叠加，Chat Lore 覆盖同关键词的角色条目） ----------
type ActivatedLore = { entry: Lore; keyword: string; suppressed?: boolean; conflict?: boolean };
function scanLore(entries: Lore[], recent: Message[], includeNames: boolean, chars: Character[]): ActivatedLore[] {
  const scanText = recent.map((m) => {
    if (includeNames && m.speakerName) return `${m.speakerName}：${m.content}`;
    return m.content;
  }).join("\n").toLowerCase();
  const activated: ActivatedLore[] = [];
  for (const e of entries.filter((x) => x.enabled === 1)) {
    const kws = e.keywords.split(/[,，、]/).map((k) => k.trim()).filter(Boolean);
    const hit = kws.find((k) => scanText.includes(k.toLowerCase()));
    if (hit) activated.push({ entry: e, keyword: hit });
  }
  // Chat Lore 优先：同关键词的角色条目被覆盖（不注入，但记录下来）
  const chatKeywords = new Set(activated.filter((a) => a.entry.source === "chat").map((a) => a.keyword.toLowerCase()));
  for (const a of activated) {
    if (a.entry.source === "character" && chatKeywords.has(a.keyword.toLowerCase())) a.suppressed = true;
  }
  // 角色之间同关键词不同描述 → 冲突标记
  const byKw = new Map<string, ActivatedLore[]>();
  for (const a of activated.filter((x) => !x.suppressed)) {
    const k = a.keyword.toLowerCase();
    byKw.set(k, [...(byKw.get(k) ?? []), a]);
  }
  for (const list of byKw.values()) {
    if (list.length > 1 && new Set(list.map((a) => a.entry.content)).size > 1) list.forEach((a) => { a.conflict = true; });
  }
  void chars;
  return activated.sort((a, b) => {
    const pa = a.entry.source === "chat" ? 0 : 1; const pb = b.entry.source === "chat" ? 0 : 1;
    return pa - pb || a.entry.insertionOrder - b.entry.insertionOrder;
  });
}

type RegexRule = { pattern: string; replacement: string; statusLabel?: string; enabled: boolean };
function applyRegex(text: string, rules: RegexRule[], notes: string[]): { text: string; statusUpdates: { label: string; value: string }[] } {
  let out = text; const statusUpdates: { label: string; value: string }[] = [];
  for (const rule of rules) {
    if (!rule.enabled || !rule.pattern) continue;
    try {
      const re = new RegExp(rule.pattern, "g");
      if (rule.statusLabel) {
        const m = new RegExp(rule.pattern).exec(out);
        if (m?.[1]) statusUpdates.push({ label: rule.statusLabel, value: m[1] });
      }
      out = out.replace(re, rule.replacement);
    } catch { notes.push(`正则「${rule.pattern}」写错了，已跳过`); }
  }
  return { text: out.trim(), statusUpdates };
}

const queueSchema = z.array(z.object({ characterId: z.number(), name: z.string() }));
const planResponse = z.object({
  queue: queueSchema, batchId: z.string(), notice: z.string(),
  trace: z.string(),
});

async function deleteGroupCascade(ctx: Ctx, groupId: number) {
  const db = ctx.db<typeof schema>();
  const solos = await db.select({ id: schema.groups.id }).from(schema.groups)
    .where(eq(schema.groups.sourceGroupId, groupId));
  for (const solo of solos) await deleteGroupCascade(ctx, solo.id);
  await db.delete(schema.messages).where(eq(schema.messages.groupId, groupId));
  await db.delete(schema.characters).where(eq(schema.characters.groupId, groupId));
  await db.delete(schema.loreEntries).where(eq(schema.loreEntries.groupId, groupId));
  await db.delete(schema.summaries).where(eq(schema.summaries.groupId, groupId));
  await db.delete(schema.groups).where(eq(schema.groups.id, groupId));
}

const characterOut = z.object({
  id: z.number(), name: z.string(), tagline: z.string(), color: z.string(),
  description: z.string(), personality: z.string(), scenario: z.string(), example: z.string(),
  talkativeness: z.number(), muted: z.boolean(), enabled: z.boolean(),
  status: z.array(z.object({ label: z.string(), value: z.string() })),
  scopedRegex: z.array(z.object({ pattern: z.string(), replacement: z.string(), statusLabel: z.string(), enabled: z.boolean() })),
});
const toCharOut = (c: Character): z.infer<typeof characterOut> => ({
  id: c.id, name: c.name, tagline: c.tagline, color: c.color,
  description: c.description, personality: c.personality, scenario: c.scenario, example: c.example,
  talkativeness: c.talkativeness, muted: c.muted === 1, enabled: c.enabled === 1,
  status: parseJson(c.status, []),
  scopedRegex: parseJson<{pattern:string;replacement:string;statusLabel?:string;enabled:boolean}[]>(c.scopedRegex, []).map((r) => ({ pattern: r.pattern, replacement: r.replacement, statusLabel: r.statusLabel ?? "", enabled: r.enabled })),
});

export const Actions = {
  getHome: defineAction({
    description: "Lists the user's own stories, solo chats, and custom API profiles (keys masked).",
    request: z.object({}),
    response: z.object({
      stories: z.array(z.object({
        groupId: z.number(), title: z.string(), subtitle: z.string(),
        members: z.array(z.object({ name: z.string(), tagline: z.string(), color: z.string() })),
        messageCount: z.number(), lastActiveAt: z.string(),
      })),
      solos: z.array(z.object({ groupId: z.number(), name: z.string(), fromTitle: z.string() })),
      apiProfiles: z.array(apiProfileOut),
      lastGroupId: z.number().nullable(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const groups = await db.select().from(schema.groups).orderBy(desc(schema.groups.lastActiveAt));
      const stories = [];
      for (const g of groups.filter((x) => x.kind === "group")) {
        const members = await db.select().from(schema.characters)
          .where(eq(schema.characters.groupId, g.id))
          .orderBy(asc(schema.characters.sortOrder), asc(schema.characters.id));
        const msgs = await db.select({ id: schema.messages.id }).from(schema.messages)
          .where(eq(schema.messages.groupId, g.id));
        stories.push({
          groupId: g.id, title: g.title, subtitle: g.subtitle,
          members: members.map((c) => ({ name: c.name, tagline: c.tagline, color: c.color })),
          messageCount: msgs.length, lastActiveAt: g.lastActiveAt.toISOString(),
        });
      }
      const solos = groups.filter((g) => g.kind === "solo").map((g) => ({
        groupId: g.id, name: g.soloName ?? g.title,
        fromTitle: groups.find((x) => x.id === g.sourceGroupId)?.title ?? "",
      }));
      const profiles = await db.select().from(schema.apiProfiles).orderBy(asc(schema.apiProfiles.id));
      return { stories, solos, apiProfiles: profiles.map(toProfileOut), lastGroupId: groups[0]?.id ?? null };
    },
  }),

  createStory: defineAction({
    description: "Creates a user-designed story: title, shared scenario, opening, characters and optional lore.",
    request: z.object({
      title: z.string().trim().min(1).max(60),
      subtitle: z.string().max(120).default(""),
      scenario: z.string().max(2000).default(""),
      openingScene: z.string().max(2000).default(""),
      openingSpeakerIndex: z.number().int().min(0).max(7).nullable().default(null),
      openingLine: z.string().max(1000).default(""),
      apiProfileId: z.number().int().nullable().default(null),
      characters: z.array(z.object({
        name: z.string().trim().min(1).max(30), tagline: z.string().max(60).default(""),
        description: z.string().max(2000).default(""), personality: z.string().max(1000).default(""),
        scenario: z.string().max(1000).default(""), example: z.string().max(2000).default(""),
        talkativeness: z.number().int().min(0).max(100).default(CFG.chat.defaultTalkativeness),
      })).min(1).max(8),
      lore: z.array(z.object({
        title: z.string().max(60).default(""), keywords: z.string().max(300),
        content: z.string().max(3000),
      })).max(20).default([]),
    }),
    response: z.object({ groupId: z.number() }),
    async handler(ctx, args) {
      const names = args.characters.map((c) => c.name.trim());
      if (new Set(names).size !== names.length) throw new Error("角色名字不能重复，改一下再创建");
      const db = ctx.db<typeof schema>();
      const colors = ["#e8a33d", "#5b8def", "#e86a92", "#3fb68b", "#9b7ede", "#e07b39", "#4aa3c7", "#d6455b"];
      const [group] = await db.insert(schema.groups).values({
        packKey: "custom", title: args.title.trim(), subtitle: args.subtitle.trim(),
        kind: "group", strategy: CFG.chat.defaultStrategy, cardMode: CFG.chat.defaultCardMode, includeNames: CFG.chat.includeNames ? 1 : 0,
        scenarioOverride: args.scenario.trim(), apiProfileId: args.apiProfileId,
        globalRegex: JSON.stringify([{ pattern: "\\n{3,}", replacement: "\\n\\n", enabled: true }]),
      }).returning();
      if (!group) throw new Error("创建故事失败，再试一次");
      const charIds: number[] = [];
      for (let i = 0; i < args.characters.length; i++) {
        const c = args.characters[i]!;
        const [row] = await db.insert(schema.characters).values({
          groupId: group.id, name: c.name.trim(), tagline: c.tagline, color: colors[i % colors.length],
          description: c.description, personality: c.personality, scenario: c.scenario,
          example: c.example, talkativeness: c.talkativeness, sortOrder: i,
        }).returning();
        charIds.push(row?.id ?? 0);
      }
      for (let i = 0; i < args.lore.length; i++) {
        const l = args.lore[i]!;
        if (!l.keywords.trim() || !l.content.trim()) continue;
        await db.insert(schema.loreEntries).values({
          groupId: group.id, source: "chat", title: l.title || "设定",
          keywords: l.keywords, content: l.content, insertionOrder: 10 + i * 10,
        });
      }
      const scene = args.openingScene.trim()
        || (args.scenario.trim() ? args.scenario.trim() : `「${args.title.trim()}」开始了。${names.join("、")}都在场，等你开口。`);
      await db.insert(schema.messages).values({
        groupId: group.id, role: "scene", speakerName: "", content: scene, batchId: "opening",
      });
      if (args.openingLine.trim() && args.openingSpeakerIndex != null) {
        const idx = args.openingSpeakerIndex;
        const speaker = args.characters[idx];
        if (speaker) {
          await db.insert(schema.messages).values({
            groupId: group.id, role: "character", characterId: charIds[idx] || null,
            speakerName: speaker.name.trim(), content: args.openingLine.trim(), batchId: "opening",
          });
        }
      }
      const fresh = await loadGroup(ctx, group.id);
      warmSlots(fresh.group, fresh.chars);
      ctx.invalidateQueries();
      return { groupId: group.id };
    },
  }),

  saveApiProfile: defineAction({
    description: "Creates or updates a custom OpenAI-compatible API profile. Blank key on update keeps the stored key.",
    request: z.object({
      id: z.number().int().optional(),
      name: z.string().trim().min(1).max(40),
      baseUrl: z.string().trim().min(1).max(500),
      apiKey: z.string().max(500).default(""),
      clearKey: z.boolean().default(false),
      model: z.string().trim().min(1).max(120),
      temperature: z.number().min(0).max(2).default(CFG.api.defaultTemperature),
      maxTokens: z.number().int().min(64).max(32000).default(CFG.api.defaultMaxTokens),
      makeActive: z.boolean().default(false),
    }),
    response: z.object({ id: z.number(), profiles: z.array(apiProfileOut) }),
    async handler(ctx, args) {
      normalizeEndpoint(args.baseUrl); // 校验并给出可读错误
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.apiProfiles);
      let id: number;
      if (args.id) {
        const old = existing.find((p) => p.id === args.id);
        if (!old) throw new Error("这套 API 配置不存在了");
        if (old.apiKey && !args.apiKey && !args.clearKey && !sameEndpoint(old.baseUrl, args.baseUrl)) {
          throw new Error("地址变了：为免把旧密钥发给新主机，请重新填这个地址的密钥，或勾选清除已保存的密钥");
        }
        await db.update(schema.apiProfiles).set({
          name: args.name.trim(), baseUrl: args.baseUrl.trim(), model: args.model.trim(),
          temperature: args.temperature, maxTokens: args.maxTokens, updatedAt: new Date(),
          ...(args.clearKey ? { apiKey: "" } : args.apiKey ? { apiKey: args.apiKey.trim() } : {}),
        }).where(eq(schema.apiProfiles.id, args.id));
        id = args.id;
      } else {
        const [row] = await db.insert(schema.apiProfiles).values({
          name: args.name.trim(), baseUrl: args.baseUrl.trim(), apiKey: args.apiKey.trim(),
          model: args.model.trim(), temperature: args.temperature, maxTokens: args.maxTokens,
          isActive: existing.length === 0 || args.makeActive ? 1 : 0,
        }).returning();
        if (!row) throw new Error("保存失败，再试一次");
        id = row.id;
      }
      if (args.makeActive) {
        await db.update(schema.apiProfiles).set({ isActive: 0 });
        await db.update(schema.apiProfiles).set({ isActive: 1 }).where(eq(schema.apiProfiles.id, id));
      }
      ctx.invalidateQueries();
      const profiles = await db.select().from(schema.apiProfiles).orderBy(asc(schema.apiProfiles.id));
      return { id, profiles: profiles.map(toProfileOut) };
    },
  }),

  setActiveApiProfile: defineAction({
    description: "Sets which custom API profile is the default (null = use the built-in model).",
    request: z.object({ id: z.number().int().nullable() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.update(schema.apiProfiles).set({ isActive: 0 });
      if (args.id != null) {
        await db.update(schema.apiProfiles).set({ isActive: 1 }).where(eq(schema.apiProfiles.id, args.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteApiProfile: defineAction({
    description: "Deletes a custom API profile; stories using it fall back to the default.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.update(schema.groups).set({ apiProfileId: null })
        .where(eq(schema.groups.apiProfileId, args.id));
      await db.delete(schema.apiProfiles).where(eq(schema.apiProfiles.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  testApiProfile: defineAction({
    description: "Tests a custom API profile (saved or draft) with a tiny chat completion.",
    request: z.object({
      id: z.number().int().optional(),
      baseUrl: z.string().trim().max(500).default(""),
      apiKey: z.string().max(500).default(""),
      model: z.string().trim().max(120).default(""),
      temperature: z.number().min(0).max(2).default(CFG.api.defaultTemperature),
      maxTokens: z.number().int().min(64).max(32000).default(CFG.api.defaultMaxTokens),
    }),
    response: z.object({
      ok: z.boolean(), message: z.string(), latencyMs: z.number(), sample: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let profile = { baseUrl: args.baseUrl, apiKey: args.apiKey, model: args.model, temperature: args.temperature, maxTokens: args.maxTokens };
      if (args.id && (!args.baseUrl || !args.model)) {
        const [saved] = await db.select().from(schema.apiProfiles).where(eq(schema.apiProfiles.id, args.id));
        if (!saved) return { ok: false, message: "这套配置不存在了", latencyMs: 0, sample: "" };
        profile = { ...saved, apiKey: args.apiKey || saved.apiKey };
      } else if (args.id && !args.apiKey) {
        const [saved] = await db.select().from(schema.apiProfiles).where(eq(schema.apiProfiles.id, args.id));
        if (saved?.apiKey) {
          if (!sameEndpoint(saved.baseUrl, profile.baseUrl)) {
            return { ok: false, latencyMs: 0, sample: "", message: "地址变了：为免把已保存的密钥发给新主机，请重新填这个地址的密钥再测试" };
          }
          profile.apiKey = saved.apiKey;
        }
      }
      if (!profile.baseUrl || !profile.model) {
        return { ok: false, message: "先填 API 地址和模型名", latencyMs: 0, sample: "" };
      }
      const started = Date.now();
      try {
        const sample = await callCustomApi(profile, "你是一个连通性测试。", "只回复 OK", { maxTokens: CFG.api.testMaxTokens, temperature: 0 });
        return {
          ok: true, latencyMs: Date.now() - started, sample: sample.slice(0, 80),
          message: `连通了，模型 ${profile.model} 有回应`,
        };
      } catch (e) {
        return {
          ok: false, latencyMs: Date.now() - started, sample: "",
          message: e instanceof Error ? e.message : "测试失败，再检查一下",
        };
      }
    },
  }),

  getGroup: defineAction({
    description: "Returns one chat: settings, members, shared messages, lore, memory shards, context estimate and cache slots.",
    request: z.object({ groupId: z.number().int() }),
    response: z.object({
      group: z.object({
        id: z.number(), packKey: z.string(), title: z.string(), subtitle: z.string(), kind: z.string(),
        apiProfileId: z.number().nullable(), resolvedApiLabel: z.string(),
        sourceGroupId: z.number().nullable(), soloName: z.string().nullable(),
        strategy: z.string(), multiReply: z.boolean(), cardMode: z.string(),
        allowSelf: z.boolean(), includeNames: z.boolean(), scenarioOverride: z.string(),
        autoSummaryAt: z.number(),
        globalRegex: z.array(z.object({ pattern: z.string(), replacement: z.string(), statusLabel: z.string(), enabled: z.boolean() })),
      }),
      characters: z.array(characterOut),
      messages: z.array(z.object({
        id: z.number(), role: z.string(), characterId: z.number().nullable(),
        speakerName: z.string(), content: z.string(), batchId: z.string(),
        hidden: z.boolean(), trace: z.string(), createdAt: z.string(),
      })),
      lore: z.array(z.object({
        id: z.number(), source: z.string(), characterId: z.number().nullable(),
        title: z.string(), keywords: z.string(), content: z.string(),
        insertionOrder: z.number(), enabled: z.boolean(),
      })),
      summaries: z.array(z.object({ id: z.number(), content: z.string(), coveredCount: z.number(), createdAt: z.string() })),
      unsummarized: z.number(),
      context: z.object({ history: z.number(), cardsSwap: z.number(), cardsJoin: z.number(), loreAll: z.number(), summary: z.number(), totalSwap: z.number() }),
      slots: z.array(z.object({ name: z.string(), uses: z.number(), warmed: z.boolean() })),
      slotEvictions: z.number(),
      apiProfiles: z.array(apiProfileOut),
    }),
    async handler(ctx, args) {
      const { db, group, chars } = await loadGroup(ctx, args.groupId);
      const allMsgs = await db.select().from(schema.messages)
        .where(eq(schema.messages.groupId, group.id)).orderBy(asc(schema.messages.id));
      const msgs = allMsgs.slice(-CFG.chat.historyLoadLimit);
      const lore = await db.select().from(schema.loreEntries)
        .where(eq(schema.loreEntries.groupId, group.id)).orderBy(asc(schema.loreEntries.insertionOrder));
      const summaries = await db.select().from(schema.summaries)
        .where(eq(schema.summaries.groupId, group.id)).orderBy(desc(schema.summaries.id));
      const visible = allMsgs.filter((m) => m.hidden === 0);
      const historyText = visible.slice(-CFG.chat.contextMessages).map((m) => `${m.speakerName}：${m.content}`).join("\n");
      const cards = chars.filter((c) => c.enabled === 1).map((c) => cardTextOf(c, group.scenarioOverride));
      const cardsJoin = estimateTokens(cards.join("\n"));
      const cardsSwap = cards.length ? Math.round(cardsJoin / cards.length) : 0;
      const loreAll = estimateTokens(lore.filter((l) => l.enabled === 1).map((l) => l.content).join("\n"));
      const summaryTokens = summaries[0] ? estimateTokens(summaries[0].content) : 0;
      const history = estimateTokens(historyText);
      const profiles = await db.select().from(schema.apiProfiles).orderBy(asc(schema.apiProfiles.id));
      const resolved = await resolveProfile(ctx, group);
      return {
        group: {
          id: group.id, packKey: group.packKey, title: group.title, subtitle: group.subtitle, kind: group.kind,
          apiProfileId: group.apiProfileId,
          resolvedApiLabel: resolved ? `${resolved.name} · ${resolved.model}` : "内置模型",
          sourceGroupId: group.sourceGroupId, soloName: group.soloName,
          strategy: group.strategy, multiReply: group.multiReply === 1, cardMode: "swap",
          allowSelf: group.allowSelf === 1, includeNames: group.includeNames === 1,
          scenarioOverride: group.scenarioOverride, autoSummaryAt: group.autoSummaryAt,
          globalRegex: parseJson<{pattern:string;replacement:string;statusLabel?:string;enabled:boolean}[]>(group.globalRegex, []).map((r) => ({ pattern: r.pattern, replacement: r.replacement, statusLabel: r.statusLabel ?? "", enabled: r.enabled })),
        },
        characters: chars.map(toCharOut),
        messages: msgs.map((m) => ({
          id: m.id, role: m.role, characterId: m.characterId, speakerName: m.speakerName,
          content: m.content, batchId: m.batchId, hidden: m.hidden === 1, trace: m.trace,
          createdAt: m.createdAt.toISOString(),
        })),
        lore: lore.map((l) => ({
          id: l.id, source: l.source, characterId: l.characterId, title: l.title,
          keywords: l.keywords, content: l.content, insertionOrder: l.insertionOrder, enabled: l.enabled === 1,
        })),
        summaries: summaries.map((s) => ({ id: s.id, content: s.content, coveredCount: s.coveredCount, createdAt: s.createdAt.toISOString() })),
        unsummarized: visible.length,
        context: { history, cardsSwap, cardsJoin, loreAll, summary: summaryTokens, totalSwap: history + cardsSwap + summaryTokens },
        slots: chars.map((c) => {
          const s = SLOTS.get(`${group.id}:${c.id}`);
          return { name: c.name, uses: s?.uses ?? 0, warmed: !!s };
        }),
        slotEvictions,
        apiProfiles: profiles.map(toProfileOut),
      };
    },
  }),

  sendMessage: defineAction({
    description: "Appends the user message to the shared record and plans who speaks next (handles /trigger and /sendas).",
    request: z.object({ groupId: z.number().int(), text: z.string().trim().min(1).max(CFG.chat.maxMessageChars) }),
    response: planResponse,
    async handler(ctx, args) {
      const { db, group, chars } = await loadGroup(ctx, args.groupId);
      const text = args.text.trim();
      const batchId = uid();
      // /sendas 名字 台词 —— 以角色身份插入，不经模型
      const sendas = /^\/sendas\s+(\S+)\s+([\s\S]+)$/.exec(text);
      if (sendas) {
        const c = chars.find((x) => x.name === sendas[1]);
        if (c) {
          await db.insert(schema.messages).values({
            groupId: group.id, role: "character", characterId: c.id, speakerName: c.name,
            content: sendas[2]!.trim(), batchId,
            trace: JSON.stringify({ reason: "剧情提示：以角色身份直接插入，未经模型生成" }),
          });
          ctx.invalidateQueries();
          return { queue: [], batchId, notice: "", trace: "" };
        }
      }
      // /trigger [名字]
      const trigger = /^\/trigger(?:\s+(.+))?$/.exec(text);
      if (trigger) {
        const { queue, trace } = await planQueue(ctx, group, chars, { triggerName: trigger[1] ?? "" });
        return { queue: queue.map((c) => ({ characterId: c.id, name: c.name })), batchId, notice: trace.reason, trace: JSON.stringify(trace) };
      }
      await db.insert(schema.messages).values({
        groupId: group.id, role: "user", speakerName: "你", content: text, batchId,
      });
      await db.update(schema.groups).set({ lastActiveAt: new Date() }).where(eq(schema.groups.id, group.id));
      const { queue, trace } = await planQueue(ctx, group, chars, { userText: text });
      ctx.invalidateQueries();
      return {
        queue: queue.map((c) => ({ characterId: c.id, name: c.name })), batchId,
        notice: queue.length ? "" : trace.reason, trace: JSON.stringify(trace),
      };
    },
  }),

  planTurn: defineAction({
    description: "Plans the next speaker without a user message: watch mode, force talk, or empty trigger.",
    request: z.object({
      groupId: z.number().int(),
      mode: z.enum(["auto", "force", "trigger"]),
      characterId: z.number().int().optional(),
    }),
    response: planResponse,
    async handler(ctx, args) {
      const { group, chars } = await loadGroup(ctx, args.groupId);
      const batchId = uid();
      const { queue, trace } = args.mode === "force"
        ? await planQueue(ctx, group, chars, { forceId: args.characterId })
        : args.mode === "trigger"
          ? await planQueue(ctx, group, chars, { triggerName: "" })
          : await planQueue(ctx, group, chars, { auto: true });
      return {
        queue: queue.map((c) => ({ characterId: c.id, name: c.name })), batchId,
        notice: queue.length ? "" : trace.reason, trace: JSON.stringify(trace),
      };
    },
  }),

generateReply: defineAction({
description: "Builds context for one speaker (Swap: only their card; Join: all cards), runs one inference, writes the reply back to the shared record.",
request: z.object({
groupId: z.number().int(), characterId: z.number().int(),
batchId: z.string().min(1), planTrace: z.string().default(""),
}),
response: z.object({ messageId: z.number(), needsSummary: z.boolean(), trace: z.string()}),
async handler(ctx, args) {
const { db, group, chars} = await loadGroup(ctx, args.groupId);
const speaker = chars.find((c) => c.id === args.characterId);
if (!speaker) throw new Error("这位成员不在群里了");
const allMsgs = await db.select().from(schema.messages)
.where(eq(schema.messages.groupId, group.id)).orderBy(asc(schema.messages.id));
const visible = allMsgs.filter((m) => m.hidden === 0);
const recent = visible.slice(-CFG.chat.contextMessages);
const lore = await db.select().from(schema.loreEntries).where(eq(schema.loreEntries.groupId, group.id));
const activated = scanLore(lore, visible.slice(-CFG.chat.loreScanMessages), group.includeNames === 1, chars);
const injected = activated.filter((a) =>!a.suppressed);
const [latestSummary] = await db.select().from(schema.summaries)
.where(eq(schema.summaries.groupId, group.id)).orderBy(desc(schema.summaries.id)).limit(1);

// 拼上下文：Swap 锁死，只注入当前发言者卡（走槽位缓存），不提供 Join 合并
const notes: string[] = [];
let cardSection: string; let slotHit = false;
{
const fresh = cardTextOf(speaker, group.scenarioOverride);
const key = `${group.id}:${speaker.id}`;
const slot = SLOTS.get(key);
if (slot && slot.hash === hashText(fresh)) {
cardSection = slot.cardText; slotHit = true;
slot.uses++; slot.lastUsedAt = Date.now();
} else {
cardSection = fresh;
slotPut({ key, groupId: group.id, characterId: speaker.id, name: speaker.name, hash: hashText(fresh), cardText: fresh, uses: (slot?.uses?? 0) + 1, warmedAt: Date.now(), lastUsedAt: Date.now()});
}
}
const loreSection = injected.length
? `\n\n【世界书】\n${injected.map((a) => `- ${a.entry.content}`).join("\n")}`: "";
const summarySection = latestSummary
? `\n\n【之前的记忆】\n${formatSummary(latestSummary.content)}`: "";
const carriedSection = group.carriedContext
? `\n\n【群聊里的共同记忆】\n${group.carriedContext}`: "";
const others = chars.filter((c) => c.id!== speaker.id && c.enabled === 1).map((c) => c.name);
const system = [
`你正在扮演「${speaker.name}」，和大家在同一个${group.kind === "solo"? "私聊": "群聊"}里聊天。所有人共享同一段聊天记录，你能看到别人说过的话。`,
cardSection,
others.length? `同场的人还有：${others.join("、")}。你只以${speaker.name}的身份说话，不要替别人发言，不要写名字前缀，不要跳出角色解释自己是 AI。`: `你只以${speaker.name}的身份说话，不要写名字前缀。`,
"回复像真人聊天：1 到 3 句为主，可以带一点动作或神态（用括号），但不要写成长篇独白。接住上一句话，符合你的性格和当前场景，必要时点名回应某个人。",
].join("\n\n") + loreSection + summarySection + carriedSection;

const transcript = recent.map((m) =>
m.role === "scene"? `（场景）${m.content}`: m.role === "system"? `（系统）${m.content}`: `${m.speakerName}：${m.content}`,
).join("\n");
const prompt = `共享聊天记录：\n${transcript}\n\n现在轮到${speaker.name}回复。直接输出${speaker.name}要说的话。`;

const generated = await completeText(ctx, group, system, prompt);
let text = generated.text.replace(new RegExp(`^${speaker.name}[：:]\\s*`), "").trim();
// Scoped 正则只对当前发言者生效，Global 每轮执行
const scoped = applyRegex(text, parseJson<RegexRule[]>(speaker.scopedRegex, []), notes);
text = scoped.text;
const global = applyRegex(text, parseJson<RegexRule[]>(group.globalRegex, []), notes);
text = global.text;
if (scoped.statusUpdates.length) {
const status = parseJson<{ label: string; value: string}[]>(speaker.status, []);
for (const u of scoped.statusUpdates) {
const found = status.find((s) => s.label === u.label);
if (found) found.value = u.value; else status.push(u);
}
await db.update(schema.characters).set({ status: JSON.stringify(status)})
.where(eq(schema.characters.id, speaker.id));
notes.push(`状态栏更新：${scoped.statusUpdates.map((u) => `${u.label}=${u.value}`).join("，")}`);
}

const plan = parseJson<Partial<PlanTrace>>(args.planTrace, {});
const trace = {
...plan,
speaker: speaker.name,
provider: generated.provider,
cardMode: "swap",
cardsInjected: [speaker.name],
scenarioOverrideApplied:!!group.scenarioOverride.trim(),
includeNames: group.includeNames === 1,
loreActivated: injected.map((a) => ({
title: a.entry.title, keyword: a.keyword,
source: a.entry.source === "chat"? "群聊世界书": `${chars.find((c) => c.id === a.entry.characterId)?.name?? "角色"}的世界书`,
conflict:!!a.conflict,
})),
loreSuppressed: activated.filter((a) => a.suppressed).map((a) => ({
title: a.entry.title, keyword: a.keyword, why: "与群聊世界书同关键词，被覆盖",
})),
tokens: {
cards: estimateTokens(cardSection), lore: estimateTokens(loreSection),
history: estimateTokens(transcript), summary: estimateTokens(summarySection + carriedSection),
},
slot: slotHit? "上下文包槽位命中（预热）": "上下文包冷拼装后入槽",
notes: [...(plan.notes?? []),...notes],
};
const [msg] = await db.insert(schema.messages).values({
groupId: group.id, role: "character", characterId: speaker.id,
speakerName: speaker.name, content: text, batchId: args.batchId,
trace: JSON.stringify(trace),
}).returning();
// 池选记录
const spoken = parseJson<number[]>(group.poolSpoken, []);
if (!spoken.includes(speaker.id)) {
await db.update(schema.groups)
.set({ poolSpoken: JSON.stringify([...spoken, speaker.id]), lastActiveAt: new Date()})
.where(eq(schema.groups.id, group.id));
} else {
await db.update(schema.groups).set({ lastActiveAt: new Date()}).where(eq(schema.groups.id, group.id));
}
ctx.invalidateQueries();
return {
messageId: msg?.id?? 0,
needsSummary: visible.length + 1 >= group.autoSummaryAt,
trace: JSON.stringify(trace),
};
},
}),

regenerate: defineAction({
description: "Group-chat regenerate: deletes the whole last generated batch and re-queues the same speakers.",
request: z.object({ groupId: z.number().int()}),
response: planResponse,
async handler(ctx, args) {
const { db, group} = await loadGroup(ctx, args.groupId);
const msgs = await db.select().from(schema.messages)
.where(eq(schema.messages.groupId, group.id)).orderBy(desc(schema.messages.id)).limit(20);
const lastAi = msgs.find((m) => m.role === "character" && m.batchId!== "opening");
if (!lastAi) return { queue: [], batchId: uid(), notice: "还没有可以重新生成的回复", trace: ""};
const batch = msgs.filter((m) => m.batchId === lastAi.batchId && m.role === "character")
.sort((a, b) => a.id - b.id);
await db.delete(schema.messages).where(inArray(schema.messages.id, batch.map((m) => m.id)));
ctx.invalidateQueries();
const trace = { reason: `重新生成：删掉上一批 ${batch.length} 条回复，同一批人重新排队`, queue: batch.map((m) => m.speakerName)};
return {
queue: batch.filter((m) => m.characterId!= null)
.map((m) => ({ characterId: m.characterId!, name: m.speakerName})),
batchId: uid(), notice: "", trace: JSON.stringify(trace),
};
},
}),

resetRound: defineAction({
description: "Reset the round: deletes the last AI batch and re-plans who speaks from the last user message.",
request: z.object({ groupId: z.number().int()}),
response: planResponse,
async handler(ctx, args) {
const { db, group, chars} = await loadGroup(ctx, args.groupId);
const msgs = await db.select().from(schema.messages)
.where(eq(schema.messages.groupId, group.id)).orderBy(desc(schema.messages.id)).limit(30);
const lastAi = msgs.find((m) => m.role === "character" && m.batchId!== "opening");
if (lastAi) {
const batch = msgs.filter((m) => m.batchId === lastAi.batchId && m.role === "character");
await db.delete(schema.messages).where(inArray(schema.messages.id, batch.map((m) => m.id)));
}
const lastUser = msgs.find((m) => m.role === "user");
const { queue, trace} = lastUser
? await planQueue(ctx, group, chars, { userText: lastUser.content})
: await planQueue(ctx, group, chars, { auto: true});
trace.notes.push("重置回合：上一批回复已撤回，重新选人");
ctx.invalidateQueries();
return {
queue: queue.map((c) => ({ characterId: c.id, name: c.name})), batchId: uid(),
notice: queue.length? "": trace.reason, trace: JSON.stringify(trace),
};
},
}),

sendAs: defineAction({
description: "Inserts a line as a character without inference (story hint / sendas).",
request: z.object({ groupId: z.number().int(), characterId: z.number().int(), text: z.string().trim().min(1).max(1000)}),
response: z.object({ ok: z.boolean()}),
async handler(ctx, args) {
const { db, group, chars} = await loadGroup(ctx, args.groupId);
const c = chars.find((x) => x.id === args.characterId);
if (!c) throw new Error("这位成员不在群里了");
await db.insert(schema.messages).values({
groupId: group.id, role: "character", characterId: c.id, speakerName: c.name,
content: args.text.trim(), batchId: uid(),
trace: JSON.stringify({ reason: "剧情提示：以角色身份直接插入，未经模型生成"}),
});
ctx.invalidateQueries();
return { ok: true};
},
}),

deleteMessage: defineAction({
description: "Deletes one message from the shared record.",
request: z.object({ messageId: z.number().int()}),
response: z.object({ ok: z.boolean()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
await db.delete(schema.messages).where(eq(schema.messages.id, args.messageId));
ctx.invalidateQueries();
return { ok: true};
},
}),

toggleMute: defineAction({
description: "Mutes or unmutes a member; muted members are skipped by strategies but can still be forced to talk.",
request: z.object({ characterId: z.number().int(), muted: z.boolean()}),
response: z.object({ ok: z.boolean()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
await db.update(schema.characters).set({ muted: args.muted? 1: 0})
.where(eq(schema.characters.id, args.characterId));
ctx.invalidateQueries();
return { ok: true};
},
}),

openSolo: defineAction({
description: "Opens a one-on-one chat with a member, carrying the shared group history as initial context.",
request: z.object({ groupId: z.number().int(), characterId: z.number().int()}),
response: z.object({ groupId: z.number()}),
async handler(ctx, args) {
const { db, group, chars} = await loadGroup(ctx, args.groupId);
const c = chars.find((x) => x.id === args.characterId);
if (!c) throw new Error("这位成员不在群里了");
const existing = (await db.select().from(schema.groups)
.where(eq(schema.groups.sourceGroupId, group.id)))
.find((g) => g.kind === "solo" && g.soloName === c.name);
if (existing) {
await db.update(schema.groups).set({ lastActiveAt: new Date()}).where(eq(schema.groups.id, existing.id));
return { groupId: existing.id};
}
const msgs = await db.select().from(schema.messages)
.where(eq(schema.messages.groupId, group.id)).orderBy(desc(schema.messages.id)).limit(30);
const carried = msgs.reverse()
.filter((m) => m.role === "user" || m.role === "character")
.map((m) => `${m.speakerName}：${m.content}`).join("\n");
const [solo] = await db.insert(schema.groups).values({
packKey: "custom", title: c.name, subtitle: group.subtitle, apiProfileId: group.apiProfileId, kind: "solo",
sourceGroupId: group.id, soloName: c.name, carriedContext: carried,
strategy: CFG.chat.defaultStrategy, cardMode: CFG.chat.defaultCardMode, includeNames: CFG.chat.includeNames ? 1 : 0,
scenarioOverride: group.scenarioOverride,
globalRegex: group.globalRegex,
}).returning();
if (!solo) throw new Error("创建私聊失败");
const [soloChar] = await db.insert(schema.characters).values({
groupId: solo.id, name: c.name, tagline: c.tagline, color: c.color,
description: c.description, personality: c.personality, scenario: c.scenario,
example: c.example, talkativeness: c.talkativeness, status: c.status,
scopedRegex: c.scopedRegex, sortOrder: 0,
}).returning();
await db.insert(schema.messages).values({
groupId: solo.id, role: "scene", speakerName: "",
content: `你把${c.name}拉到了一边。群聊里发生的事，TA 都还记得。`, batchId: "opening",
});
if (soloChar) {
const { group: sg, chars: sc} = await loadGroup(ctx, solo.id);
warmSlots(sg, sc);
}
ctx.invalidateQueries();
return { groupId: solo.id};
},
}),

  updateSettings: defineAction({
    description: "Updates director-level settings for a chat (strategy, card mode, scenario override, switches).",
    request: z.object({
      groupId: z.number().int(),
      title: z.string().trim().min(1).max(60).optional(),
      subtitle: z.string().max(120).optional(),
      apiProfileId: z.number().int().nullable().optional(),
      strategy: z.enum(["natural", "manual", "list", "pooled"]).optional(),
      multiReply: z.boolean().optional(),
      cardMode: z.enum(["swap", "join"]).optional(),
      allowSelf: z.boolean().optional(),
      includeNames: z.boolean().optional(),
      scenarioOverride: z.string().max(2000).optional(),
      autoSummaryAt: z.number().int().min(8).max(100).optional(),
      globalRegex: z.array(z.object({
        pattern: z.string().max(300), replacement: z.string().max(300),
        statusLabel: z.string().max(30).default(""), enabled: z.boolean(),
      })).max(10).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const { db, group } = await loadGroup(ctx, args.groupId);
      await db.update(schema.groups).set({
        ...(args.title ? { title: args.title } : {}),
        ...(args.subtitle != null ? { subtitle: args.subtitle } : {}),
        ...(args.apiProfileId !== undefined ? { apiProfileId: args.apiProfileId } : {}),
        ...(args.strategy ? { strategy: args.strategy } : {}),
        ...(args.multiReply != null ? { multiReply: args.multiReply ? 1 : 0 } : {}),
        // cardMode 锁死 Swap，忽略切换请求
        ...(args.allowSelf != null ? { allowSelf: args.allowSelf ? 1 : 0 } : {}),
        ...(args.includeNames != null ? { includeNames: args.includeNames ? 1 : 0 } : {}),
        ...(args.scenarioOverride != null ? { scenarioOverride: args.scenarioOverride } : {}),
        ...(args.autoSummaryAt != null ? { autoSummaryAt: args.autoSummaryAt } : {}),
        ...(args.globalRegex ? { globalRegex: JSON.stringify(args.globalRegex) } : {}),
      }).where(eq(schema.groups.id, group.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  upsertCharacter: defineAction({
    description: "Creates or edits a member's character card, talkativeness, status bar and scoped regex.",
    request: z.object({
      groupId: z.number().int(), id: z.number().int().optional(),
      name: z.string().trim().min(1).max(30), tagline: z.string().max(60).default(""),
      color: z.string().max(20).default("#e8a33d"),
      description: z.string().max(2000).default(""), personality: z.string().max(1000).default(""),
      scenario: z.string().max(1000).default(""), example: z.string().max(2000).default(""),
      talkativeness: z.number().int().min(0).max(100).default(CFG.chat.defaultTalkativeness),
      status: z.array(z.object({ label: z.string().max(20), value: z.string().max(30) })).max(6).default([]),
      scopedRegex: z.array(z.object({
        pattern: z.string().max(300), replacement: z.string().max(300),
        statusLabel: z.string().max(30).default(""), enabled: z.boolean(),
      })).max(6).default([]),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { db, group, chars } = await loadGroup(ctx, args.groupId);
      const values = {
        groupId: group.id, name: args.name, tagline: args.tagline, color: args.color,
        description: args.description, personality: args.personality, scenario: args.scenario,
        example: args.example, talkativeness: args.talkativeness,
        status: JSON.stringify(args.status), scopedRegex: JSON.stringify(args.scopedRegex),
      };
      let id: number;
      if (args.id) {
        await db.update(schema.characters).set(values).where(eq(schema.characters.id, args.id));
        id = args.id;
      } else {
        const [row] = await db.insert(schema.characters)
          .values({ ...values, sortOrder: chars.length }).returning();
        id = row?.id ?? 0;
      }
      const fresh = await loadGroup(ctx, group.id);
      warmSlots(fresh.group, fresh.chars);
      ctx.invalidateQueries();
      return { id };
    },
  }),

  deleteCharacter: defineAction({
    description: "Removes a member from the chat.",
    request: z.object({ characterId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.characters).where(eq(schema.characters.id, args.characterId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  upsertLore: defineAction({
    description: "Creates or edits a world-book entry (chat lore or a member's character lore).",
    request: z.object({
      groupId: z.number().int(), id: z.number().int().optional(),
      source: z.enum(["chat", "character"]),
      characterId: z.number().int().nullable().default(null),
      title: z.string().max(60).default(""), keywords: z.string().max(300).default(""),
      content: z.string().max(3000).default(""),
      insertionOrder: z.number().int().min(0).max(999).default(100),
      enabled: z.boolean().default(true),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { db, group } = await loadGroup(ctx, args.groupId);
      const values = {
        groupId: group.id, source: args.source, characterId: args.characterId,
        title: args.title, keywords: args.keywords, content: args.content,
        insertionOrder: args.insertionOrder, enabled: args.enabled ? 1 : 0,
      };
      let id: number;
      if (args.id) {
        await db.update(schema.loreEntries).set(values).where(eq(schema.loreEntries.id, args.id));
        id = args.id;
      } else {
        const [row] = await db.insert(schema.loreEntries).values(values).returning();
        id = row?.id ?? 0;
      }
      ctx.invalidateQueries();
      return { id };
    },
  }),

  deleteLore: defineAction({
    description: "Deletes a world-book entry.",
    request: z.object({ loreId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.loreEntries).where(eq(schema.loreEntries.id, args.loreId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  summarize: defineAction({
    description: "Compresses older messages into a structured memory shard and hides the covered messages.",
    request: z.object({ groupId: z.number().int(), keepRecent: z.number().int().min(2).max(20).default(CFG.chat.summaryKeepRecent) }),
    response: z.object({ ok: z.boolean(), covered: z.number(), notice: z.string() }),
    async handler(ctx, args) {
      const { db, group } = await loadGroup(ctx, args.groupId);
      const all = await db.select().from(schema.messages)
        .where(eq(schema.messages.groupId, group.id)).orderBy(asc(schema.messages.id));
      const visible = all.filter((m) => m.hidden === 0 && m.role !== "system");
      const toCover = visible.slice(0, Math.max(0, visible.length - args.keepRecent));
      if (toCover.length < CFG.chat.summaryMinMessages) return { ok: false, covered: 0, notice: "记录还不长，不用清理" };
      const [prev] = await db.select().from(schema.summaries)
        .where(eq(schema.summaries.groupId, group.id)).orderBy(desc(schema.summaries.id)).limit(1);
      const transcript = toCover.map((m) =>
        m.role === "scene" ? `（场景）${m.content}` : `${m.speakerName}：${m.content}`).join("\n");
      const shardPrompt = `${prev ? `已有记忆碎片：\n${formatSummary(prev.content)}\n\n` : ""}请把下面这段群聊记录压缩成结构化记忆碎片，保留关键情节、人物状态与关系变化，不要编造记录里没有的事。\n\n${transcript}`;
      const profile = await resolveProfile(ctx, group);
      let shard: { timeline: string; events: string; characterStates: string; relationships: string; openThreads: string; worldNotes: string };
      if (profile) {
        const rawText = await callCustomApi(profile,
          "你负责压缩聊天记录。只输出一个 JSON 对象，不要解释，不要代码围栏。键为 timeline、events、characterStates、relationships、openThreads、worldNotes，值都是中文字符串。",
          shardPrompt, { maxTokens: Math.max(profile.maxTokens, CFG.api.summaryMinMaxTokens), temperature: CFG.api.summaryTemperature });
        const jsonText = rawText.slice(rawText.indexOf("{"), rawText.lastIndexOf("}") + 1);
        let parsed: Record<string, unknown>;
        try { parsed = JSON.parse(jsonText) as Record<string, unknown>; }
        catch { throw new Error("自定义 API 返回的摘要格式不对，这次没清理，记录都还在"); }
        const field = (k: string) => typeof parsed[k] === "string" ? parsed[k] as string : "";
        shard = {
          timeline: field("timeline"), events: field("events"),
          characterStates: field("characterStates"), relationships: field("relationships"),
          openThreads: field("openThreads"), worldNotes: field("worldNotes"),
        };
        if (!shard.events && !shard.timeline) throw new Error("自定义 API 返回的摘要是空的，这次没清理，记录都还在");
      } else {
        shard = await ctx.inference.complete(shardPrompt, {
          schema: z.object({
            timeline: z.string(), events: z.string(), characterStates: z.string(),
            relationships: z.string(), openThreads: z.string(), worldNotes: z.string(),
          }),
          timeout_secs: 60,
        });
      }
      await db.insert(schema.summaries).values({
        groupId: group.id, content: JSON.stringify(shard), coveredCount: toCover.length,
      });
      await db.update(schema.messages).set({ hidden: 1 })
        .where(inArray(schema.messages.id, toCover.map((m) => m.id)));
      await db.insert(schema.messages).values({
        groupId: group.id, role: "system", speakerName: "",
        content: "之前的故事已被记住", batchId: uid(),
      });
      ctx.invalidateQueries();
      return { ok: true, covered: toCover.length, notice: `已把 ${toCover.length} 条旧记录压缩成记忆碎片` };
    },
  }),

  clearChat: defineAction({
    description: "Clears messages and memory shards for a chat, keeping members and lore.",
    request: z.object({ groupId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const { db, group } = await loadGroup(ctx, args.groupId);
      await db.delete(schema.messages).where(eq(schema.messages.groupId, group.id));
      await db.delete(schema.summaries).where(eq(schema.summaries.groupId, group.id));
      await db.update(schema.groups).set({ poolSpoken: "[]", listPointer: 0 })
        .where(eq(schema.groups.id, group.id));
      await db.insert(schema.messages).values({
        groupId: group.id, role: "scene", speakerName: "",
        content: "故事重新开始。大家还都在，只是把之前的话都忘了。", batchId: "opening",
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteGroup: defineAction({
    description: "Deletes a chat (story or solo) and everything in it.",
    request: z.object({ groupId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await deleteGroupCascade(ctx, args.groupId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;

function formatSummary(json: string): string {
  const s = parseJson<Record<string, string>>(json, {});
  const labels: [string, string][] = [
    ["timeline", "时间线"], ["events", "事件"], ["characterStates", "角色状态"],
    ["relationships", "关系"], ["openThreads", "未解线索"], ["worldNotes", "世界设定"],
  ];
  return labels.filter(([k]) => s[k]).map(([k, label]) => `${label}：${s[k]}`).join("\n");
}

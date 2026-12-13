import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { APP_CONFIG } from "./app-config";
const CFG = APP_CONFIG; // 全部可控参数来自 config.json（configure.mjs 同步生成）
const FIELDS = actionFields<typeof Actions>();

type ApiProfile = Home["apiProfiles"][number];
type Home = ApiResponse<typeof api, "getHome">;
type GroupData = ApiResponse<typeof api, "getGroup">;
type Character = GroupData["characters"][number];
type Msg = GroupData["messages"][number];

// ---------- 插画风头像（统一画风，按角色配置发型/服饰） ----------
type AvatarCfg = { skin: string; hair: string; style: string; cloth: string; bg: string; extra?: string };
const FALLBACKS: AvatarCfg[] = [
  { skin: "#ffd9c2", hair: "#3a2c24", style: "bob", cloth: "#c96a7d", bg: "#fbe7ec" },
  { skin: "#f2c9a4", hair: "#22262e", style: "short", cloth: "#4a7db8", bg: "#e0ebf7" },
  { skin: "#e8b98d", hair: "#5a3a26", style: "ponytail", cloth: "#3f9a7d", bg: "#dcf2e8" },
  { skin: "#ffe0cc", hair: "#6b4a2e", style: "long", cloth: "#9a7dc9", bg: "#eee7fa" },
  { skin: "#f2c9a4", hair: "#33241c", style: "spiky", cloth: "#c96a2e", bg: "#fbe8d8" },
  { skin: "#ffe3d0", hair: "#1c1418", style: "bun", cloth: "#b03048", bg: "#f9e0e4", extra: "earring" },
  { skin: "#e0a878", hair: "#241f1c", style: "short", cloth: "#3d7ea6", bg: "#ddeef7", extra: "beard" },
  { skin: "#ffe6d4", hair: "#3a2430", style: "twinbun", cloth: "#e08bb0", bg: "#fdeaf2", extra: "flower" },
];
function avatarCfg(name: string): AvatarCfg {
  let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACKS[h % FALLBACKS.length]!;
}
export function Avatar({ name, size = 40, muted = false }: { name: string; size?: number; muted?: boolean }) {
  const c = avatarCfg(name);
  const hairBack = ["long", "ponytail", "bob"].includes(c.style);
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={`${name}的头像`}
      style={{ borderRadius: "50%", flexShrink: 0, filter: muted ? "grayscale(1) opacity(.55)" : undefined, background: c.bg }}>
      <circle cx="50" cy="50" r="50" fill={c.bg} />
      {hairBack && <path d="M24 88 Q18 34 50 22 Q82 34 76 88 L64 88 Q70 44 50 36 Q30 44 36 88 Z" fill={c.hair} />}
      {c.style === "ponytail" && <path d="M72 30 Q90 52 82 84 Q72 60 68 40 Z" fill={c.hair} />}
      <path d="M18 100 Q22 76 50 74 Q78 76 82 100 Z" fill={c.cloth} />
      <path d="M42 74 L50 86 L58 74 L54 72 L50 78 L46 72 Z" fill="#fff" opacity=".85" />
      <rect x="44" y="60" width="12" height="14" rx="5" fill={c.skin} />
      <ellipse cx="50" cy="46" rx="19" ry="21" fill={c.skin} />
      <circle cx="31" cy="48" r="4" fill={c.skin} /><circle cx="69" cy="48" r="4" fill={c.skin} />
      {c.style === "short" && <path d="M30 44 Q28 22 50 21 Q72 22 70 44 Q64 30 50 30 Q36 30 30 44Z" fill={c.hair} />}
      {c.style === "spiky" && <path d="M30 42 L34 24 L42 32 L48 20 L55 31 L63 22 L68 34 L71 42 Q60 29 50 30 Q38 30 30 42Z" fill={c.hair} />}
      {c.style === "bob" && <path d="M29 58 Q25 22 50 21 Q75 22 71 58 L64 58 Q67 34 50 32 Q33 34 36 58Z" fill={c.hair} />}
      {c.style === "long" && <path d="M30 46 Q30 22 50 21 Q70 22 70 46 Q62 31 50 31 Q38 31 30 46Z" fill={c.hair} />}
      {c.style === "ponytail" && <path d="M30 44 Q30 22 50 21 Q70 22 70 44 Q62 30 50 30 Q38 30 30 44Z" fill={c.hair} />}
      {c.style === "bun" && (<><circle cx="50" cy="18" r="9" fill={c.hair} /><path d="M30 44 Q30 23 50 22 Q70 23 70 44 Q62 30 50 30 Q38 30 30 44Z" fill={c.hair} /></>)}
      {c.style === "twinbun" && (<><circle cx="31" cy="24" r="8" fill={c.hair} /><circle cx="69" cy="24" r="8" fill={c.hair} /><path d="M30 44 Q30 23 50 22 Q70 23 70 44 Q62 30 50 30 Q38 30 30 44Z" fill={c.hair} /></>)}
      {c.style === "royal" && (<><circle cx="50" cy="16" r="10" fill={c.hair} /><path d="M29 46 Q28 22 50 21 Q72 22 71 46 Q63 30 50 30 Q37 30 29 46Z" fill={c.hair} /><circle cx="50" cy="14" r="3.4" fill="#e8c15a" /><path d="M38 22 Q50 14 62 22" stroke="#e8c15a" strokeWidth="2.4" fill="none" /></>)}
      {c.style === "topknot" && (<><circle cx="50" cy="17" r="7" fill={c.hair} /><path d="M30 42 Q31 23 50 22 Q69 23 70 42 Q62 30 50 30 Q38 30 30 42Z" fill={c.hair} /></>)}
      {c.style === "hat" && (<><ellipse cx="50" cy="30" rx="30" ry="7" fill="#6d5230" /><path d="M34 30 Q36 14 50 13 Q64 14 66 30Z" fill="#7d6038" /></>)}
      {c.style === "cap" && (<><path d="M31 36 Q33 18 50 17 Q67 18 69 36 L64 36 Q62 27 50 27 Q38 27 36 36Z" fill="#2e3d59" /><rect x="42" y="10" width="16" height="9" rx="3" fill="#2e3d59" /></>)}
      {c.style === "eunuch" && (<><path d="M30 38 Q31 16 50 15 Q69 16 70 38 L64 38 Q63 26 50 26 Q37 26 36 38Z" fill="#3a3050" /><path d="M28 30 Q22 44 27 56 M72 30 Q78 44 73 56" stroke="#3a3050" strokeWidth="4" fill="none" strokeLinecap="round" /></>)}
      <circle cx="42.5" cy="48" r="2.1" fill="#2b2118" /><circle cx="57.5" cy="48" r="2.1" fill="#2b2118" />
      <path d="M38 42 Q42.5 40 47 42 M53 42 Q57.5 40 62 42" stroke={c.hair} strokeWidth="1.8" fill="none" strokeLinecap="round" />
      <path d="M45 57 Q50 61 55 57" stroke="#b05a4a" strokeWidth="2" fill="none" strokeLinecap="round" />
      <ellipse cx="37" cy="54" rx="4" ry="2.4" fill="#f2a49a" opacity=".55" />
      <ellipse cx="63" cy="54" rx="4" ry="2.4" fill="#f2a49a" opacity=".55" />
      {c.extra === "glasses" && (<g stroke="#4a4038" strokeWidth="1.8" fill="none"><circle cx="42.5" cy="48" r="6.5" /><circle cx="57.5" cy="48" r="6.5" /><path d="M49 48 L51 48" /></g>)}
      {c.extra === "beard" && <path d="M36 54 Q38 70 50 71 Q62 70 64 54 Q58 63 50 63 Q42 63 36 54Z" fill={c.hair} opacity=".9" />}
      {c.extra === "scarf" && <path d="M36 72 Q50 80 64 72 L62 82 Q50 88 38 82Z" fill="#8a4a3a" />}
      {c.extra === "flower" && (<g><circle cx="66" cy="30" r="4" fill="#f2a7c3" /><circle cx="66" cy="30" r="1.6" fill="#fff3c9" /></g>)}
      {c.extra === "earring" && (<><circle cx="31" cy="54" r="2" fill="#e8c15a" /><circle cx="69" cy="54" r="2" fill="#e8c15a" /></>)}
      {c.extra === "gold" && <circle cx="50" cy="80" r="3" fill="#e8c15a" />}
    </svg>
  );
}
function UserAvatar({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label="你的头像"
      style={{ borderRadius: "50%", flexShrink: 0, background: "#cfe6d8" }}>
      <circle cx="50" cy="50" r="50" fill="#cfe6d8" />
      <path d="M18 100 Q24 74 50 72 Q76 74 82 100Z" fill="#3d9970" />
      <ellipse cx="50" cy="44" rx="19" ry="21" fill="#ffd9c2" />
      <path d="M30 42 Q30 21 50 20 Q70 21 70 42 Q62 29 50 29 Q38 29 30 42Z" fill="#33302c" />
      <circle cx="42.5" cy="46" r="2.1" fill="#2b2118" /><circle cx="57.5" cy="46" r="2.1" fill="#2b2118" />
      <path d="M45 55 Q50 59 55 55" stroke="#b05a4a" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}

const fmtTime = (iso: string) => {
  const d = new Date(iso); const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return hm;
  if (diff === 1) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
};

export function App() {
  const queryClient = useQueryClient();
  const [groupId, setGroupId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [sheet, setSheet] = useState<null | "create" | "api">(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const noticeTimer = useRef<number | undefined>(undefined);
  const toast = useCallback((text: string) => {
    setNotice(text);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(""), CFG.client.noticeMs);
  }, []);
  const home = useQuery({ queryKey: ["home"], queryFn: () => api.getHome({}) });
  const activeProfile = home.data?.apiProfiles.find((p) => p.isActive);

  if (groupId != null) {
    return (
      <>
        <ChatView groupId={groupId} onSwitchGroup={setGroupId} onHome={() => setGroupId(null)}
          toast={toast} home={home.data} />
        {notice && <Toast text={notice} />}
      </>
    );
  }
  return (
    <div className="min-h-dvh" style={{ background: "var(--bg)", color: "var(--text)" }}>
      <main className="mx-auto max-w-2xl px-4 pb-10 pt-safe">
        <div className="flex items-start gap-3 pb-2 pt-8">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-semibold">我的故事</h1>
            <p className="mt-1 text-sm leading-6" style={{ color: "var(--dim)" }}>
              故事和角色都由你设计，模型接口也可以换成你自己的。
            </p>
          </div>
          <button type="button" aria-label="配置自定义 API 接口" onClick={() => setSheet("api")}
            className="shrink-0 rounded-full px-4 py-2 text-sm font-medium"
            style={{ background: "var(--surface)" }}>
            API 接口
          </button>
        </div>

        <button type="button" aria-label="查看当前模型接口" onClick={() => setSheet("api")}
          className="mt-2 flex w-full items-center gap-3 rounded-3xl p-4 text-left" style={{ background: "var(--surface)" }}>
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-base"
            style={{ background: "var(--accent-soft)" }} aria-hidden>⚡</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">
              {activeProfile ? `${activeProfile.name} · ${activeProfile.model}` : "内置模型"}
            </span>
            <span className="block truncate text-xs" style={{ color: "var(--dim)" }}>
              {activeProfile ? "新故事默认用这套接口，每个故事也能单独选" : "还没接入自己的 API，点这里配置（可选）"}
            </span>
          </span>
          <span aria-hidden style={{ color: "var(--dim)" }}>›</span>
        </button>

        <button type="button" aria-label="设计新故事" onClick={() => setSheet("create")}
          className="mt-4 w-full rounded-3xl py-4 text-base font-medium text-white"
          style={{ background: "var(--accent)" }}>
          ＋ 设计新故事
        </button>

        {home.isPending && <p className="py-10 text-center text-sm" style={{ color: "var(--dim)" }}>正在打开…</p>}
        {home.error && (
          <div className="py-10 text-center">
            <p className="text-sm">没打开成功。</p>
            <button type="button" onClick={() => home.refetch()} className="mt-3 rounded-full px-5 py-2 text-sm text-white" style={{ background: "var(--accent)" }}>再试一次</button>
          </div>
        )}
        {home.data && home.data.stories.length === 0 && (
          <div className="mt-6 rounded-3xl p-6 text-center" style={{ background: "var(--surface)" }}>
            <p className="text-base font-medium">还没有故事</p>
            <p className="mx-auto mt-1 max-w-sm text-sm leading-6" style={{ color: "var(--dim)" }}>
              写下场景，捏几个角色，定一句开场白——他们就会在群里活起来。想用自己的模型，先在上面接入 API。
            </p>
          </div>
        )}
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {home.data?.stories.map((story) => (
            <article key={story.groupId} className="rounded-3xl p-4" style={{ background: "var(--surface)" }}>
              <div className="flex -space-x-2">
                {story.members.slice(0, 6).map((m) => (
                  <span key={m.name} className="rounded-full ring-2" style={{ ["--tw-ring-color" as string]: "var(--surface)" }}>
                    <Avatar name={m.name} size={36} />
                  </span>
                ))}
              </div>
              <h2 className="mt-3 text-lg font-semibold">{story.title}</h2>
              {story.subtitle && <p className="mt-0.5 text-sm" style={{ color: "var(--dim)" }}>{story.subtitle}</p>}
              <p className="mt-1 truncate text-xs" style={{ color: "var(--dim)" }}>
                {story.members.map((m) => m.name).join(" · ") || "还没有角色"}
                {story.messageCount > 0 ? ` · 已有 ${story.messageCount} 条` : ""}
              </p>
              <button type="button" aria-label={`进入${story.title}`}
                onClick={() => setGroupId(story.groupId)}
                className="mt-4 w-full rounded-full py-2.5 text-sm font-medium text-white"
                style={{ background: "var(--accent)" }}>
                {story.messageCount > 2 ? "继续聊" : "开始聊天"}
              </button>
              {confirmDelete === story.groupId ? (
                <div className="mt-2 flex items-center justify-center gap-2 text-sm">
                  <span>删除这个故事？</span>
                  <button type="button" aria-label={`确认删除${story.title}`} className="rounded-full px-3 py-1 text-white"
                    style={{ background: "var(--danger)" }}
                    onClick={async () => {
                      await api.deleteGroup({ groupId: story.groupId }).catch(() => {});
                      setConfirmDelete(null);
                      await queryClient.invalidateQueries({ queryKey: ["home"] });
                      toast("故事已删除");
                    }}>删除</button>
                  <button type="button" aria-label="取消删除" className="rounded-full px-3 py-1"
                    style={{ background: "var(--bg)" }} onClick={() => setConfirmDelete(null)}>取消</button>
                </div>
              ) : (
                <button type="button" aria-label={`删除${story.title}`}
                  onClick={() => setConfirmDelete(story.groupId)}
                  className="mt-2 w-full py-1 text-xs" style={{ color: "var(--dim)" }}>删除故事</button>
              )}
            </article>
          ))}
        </div>
        {home.data && home.data.solos.length > 0 && (
          <section className="mt-6">
            <h2 className="text-sm font-medium" style={{ color: "var(--dim)" }}>单独聊过的人</h2>
            <div className="mt-2 overflow-hidden rounded-3xl" style={{ background: "var(--surface)" }}>
              {home.data.solos.map((s) => (
                <button key={s.groupId} type="button" onClick={() => setGroupId(s.groupId)}
                  aria-label={`继续和${s.name}单独聊`}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left">
                  <Avatar name={s.name} size={40} />
                  <span className="min-w-0">
                    <span className="block truncate text-base">{s.name}</span>
                    <span className="block truncate text-xs" style={{ color: "var(--dim)" }}>来自「{s.fromTitle}」</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
        <p className="mt-8 text-center text-xs leading-6" style={{ color: "var(--dim)" }}>
          点角色头像可以指定谁说话 · 想看他们自己聊，就打开「看戏」
        </p>
      </main>
      {sheet === "create" && (
        <StoryDesigner profiles={home.data?.apiProfiles ?? []} toast={toast}
          onClose={() => setSheet(null)}
          onCreated={async (id) => {
            setSheet(null);
            await queryClient.invalidateQueries({ queryKey: ["home"] });
            setGroupId(id);
          }} />
      )}
      {sheet === "api" && (
        <ApiProfilesSheet profiles={home.data?.apiProfiles ?? []} toast={toast}
          onClose={() => setSheet(null)}
          onChanged={async () => { await queryClient.invalidateQueries({ queryKey: ["home"] }); }} />
      )}
      {notice && <Toast text={notice} />}
    </div>
  );
}

function Toast({ text }: { text: string }) {
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-24 z-[70] flex justify-center px-6">
      <p className="rounded-full px-4 py-2 text-sm text-white shadow" style={{ background: "rgba(40,36,30,.88)" }}>{text}</p>
    </div>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-label={title}>
      <button type="button" aria-label="关闭" onClick={onClose} className="absolute inset-0" style={{ background: "rgba(30,26,20,.45)" }} />
      <div className="relative max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl p-5 pb-safe sm:rounded-3xl"
        style={{ background: "var(--surface)", color: "var(--text)" }}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={`关闭${title}`}
            className="flex h-9 w-9 items-center justify-center rounded-full text-lg" style={{ background: "var(--bg)" }}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ChatView({ groupId, onSwitchGroup, onHome, toast, home }: {
  groupId: number;
  onSwitchGroup: (id: number) => void;
  onHome: () => void;
  toast: (t: string) => void;
  home: Home | undefined;
}) {
  const queryClient = useQueryClient();
  const data = useQuery({ queryKey: ["group", groupId], queryFn: () => api.getGroup({ groupId }) });
  const group = data.data?.group;
  const chars = useMemo(() => data.data?.characters ?? [], [data.data]);
  const allMessages = useMemo(() => data.data?.messages ?? [], [data.data]);

  const [draft, setDraft] = useState("");
  const [composing, setComposing] = useState(false);
  const [mentionHint, setMentionHint] = useState("");
  const [typingName, setTypingName] = useState("");
  const [busy, setBusy] = useState(false);
  const [watch, setWatch] = useState(false);
  const [renderCount, setRenderCount] = useState(12);
  const [showHidden, setShowHidden] = useState(false);
  const [sheet, setSheet] = useState<null | "stories" | "members" | "announce" | "director" | "sendas" | "create" | "api">(null);
  const [avatarMenu, setAvatarMenu] = useState<Character | null>(null);
  const [msgMenu, setMsgMenu] = useState<Msg | null>(null);
  const [traceMsg, setTraceMsg] = useState<Msg | null>(null);
  const [newBelow, setNewBelow] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const lastMsgIdRef = useRef(0);
  const busyRef = useRef(false);
  const watchRef = useRef(false);
  const watchCountRef = useRef(0);
  const watchTimerRef = useRef<number | undefined>(undefined);
  const watchQueuedRef = useRef(false);
  const forceTimerRef = useRef<number | undefined>(undefined);
  const pendingForceRef = useRef<Character | null>(null);
  const draftTimerRef = useRef<number | undefined>(undefined);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["group", groupId] });
    await queryClient.invalidateQueries({ queryKey: ["home"] });
  }, [queryClient, groupId]);

  const scrollBottom = useCallback((smooth = true) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    setNewBelow(0);
  }, []);

  const visibleMessages = useMemo(
    () => allMessages.filter((m) => showHidden || !m.hidden),
    [allMessages, showHidden],
  );
  const rendered = visibleMessages.slice(-renderCount);
  const hasEarlier = visibleMessages.length > rendered.length;

  // 新消息：贴着底部就自动滚，否则提示「有 N 条新消息」
  useEffect(() => {
    const last = visibleMessages[visibleMessages.length - 1];
    if (!last) return;
    if (last.id !== lastMsgIdRef.current) {
      const first = lastMsgIdRef.current === 0;
      lastMsgIdRef.current = last.id;
      if (first || nearBottomRef.current || last.role === "user") {
        requestAnimationFrame(() => scrollBottom(!first));
      } else {
        setNewBelow((n) => n + 1);
      }
    }
  }, [visibleMessages, scrollBottom]);

  useEffect(() => { setRenderCount(12); lastMsgIdRef.current = 0; setWatch(false); watchRef.current = false; }, [groupId]);

  const runQueue = useCallback(async (queue: { characterId: number; name: string }[], batchId: string, trace: string) => {
    for (const item of queue) {
      setTypingName(item.name);
      try {
        const r = await api.generateReply({ groupId, characterId: item.characterId, batchId, planTrace: trace });
        await refresh();
        if (r.needsSummary) {
          // 静默压缩旧记录，用户只感觉他们一直记得
          api.summarize({ groupId, keepRecent: 6 }).then(() => refresh()).catch(() => {});
        }
      } catch (e) {
        toast(e instanceof Error && e.message ? e.message : `${item.name}刚才没接上话，点 TA 头像可以再叫一次`);
      }
    }
    setTypingName("");
  }, [groupId, refresh, toast]);

  const scheduleWatch = useCallback(() => {
    window.clearTimeout(watchTimerRef.current);
    if (!watchRef.current) return;
    watchQueuedRef.current = true; // 已排队：之后打字关掉看戏，这一次仍会发出
    watchTimerRef.current = window.setTimeout(async () => {
      watchQueuedRef.current = false;
      if (busyRef.current) { scheduleWatch(); return; }
      if (watchCountRef.current >= 30) {
        setWatch(false); watchRef.current = false;
        toast("看戏先到这里，点「看戏」可以继续");
        return;
      }
      busyRef.current = true; setBusy(true);
      try {
        const plan = await api.planTurn({ groupId, mode: "auto" });
        if (plan.queue.length) {
          watchCountRef.current++;
          await runQueue(plan.queue, plan.batchId, plan.trace);
        } else if (plan.notice) toast(plan.notice);
      } catch { toast("刚才没接上，稍后再试"); }
      busyRef.current = false; setBusy(false);
      if (watchRef.current) scheduleWatch();
    }, CFG.client.watchIntervalMs);
  }, [groupId, runQueue, toast]);

  const toggleWatch = () => {
    const next = !watch;
    setWatch(next); watchRef.current = next;
    if (next) { watchCountRef.current = 0; toast("看戏模式：他们会自己聊下去，打字就能接管"); scheduleWatch(); }
    else { window.clearTimeout(watchTimerRef.current); watchQueuedRef.current = false; }
  };

  // 头像连点防抖：400ms 窗口内只发最后一个
  const forceTalk = useCallback((c: Character) => {
    pendingForceRef.current = c;
    window.clearTimeout(forceTimerRef.current);
    forceTimerRef.current = window.setTimeout(async () => {
      const target = pendingForceRef.current;
      pendingForceRef.current = null;
      if (!target) return;
      if (busyRef.current) { toast(`等这句说完，就让${target.name}接话`); }
      while (busyRef.current) await new Promise((r) => setTimeout(r, 300));
      busyRef.current = true; setBusy(true);
      try {
        const plan = await api.planTurn({ groupId, mode: "force", characterId: target.id });
        await runQueue(plan.queue, plan.batchId, plan.trace);
      } catch { toast(`${target.name}刚才没接上话，再点一次试试`); }
      busyRef.current = false; setBusy(false);
      if (watchRef.current) scheduleWatch();
    }, 400);
  }, [groupId, runQueue, scheduleWatch, toast]);

  const send = async () => {
    const text = draft.trim();
    if (!text || busyRef.current) return;
    setDraft(""); setMentionHint("");
    busyRef.current = true; setBusy(true);
    try {
      const plan = await api.sendMessage({ groupId, text });
      await refresh();
      requestAnimationFrame(() => scrollBottom());
      if (plan.queue.length) await runQueue(plan.queue, plan.batchId, plan.trace);
      else if (plan.notice) toast(plan.notice);
    } catch {
      setDraft(text);
      toast("消息没发出去，检查一下再发");
    }
    busyRef.current = false; setBusy(false);
    if (watchRef.current) scheduleWatch();
  };

  // 输入处理：拼音组合期间零触发；组合结束后 300ms 防抖再分析点名/停看戏
  const onDraftChange = (value: string) => {
    setDraft(value);
    if (composing) return;
    window.clearTimeout(draftTimerRef.current);
    draftTimerRef.current = window.setTimeout(() => {
      if (!value.trim()) { setMentionHint(""); return; }
      const mentioned = chars.find((c) => !c.muted && value.includes(c.name));
      setMentionHint(mentioned ? `这句大概率由${mentioned.name}回` : "");
      if (value.trim() && watchRef.current && !watchQueuedRef.current) {
        setWatch(false); watchRef.current = false;
        window.clearTimeout(watchTimerRef.current);
      } else if (value.trim() && watchRef.current && watchQueuedRef.current) {
        setWatch(false); watchRef.current = false; // 已排队的那句不停，之后不再自动排
      }
    }, CFG.client.draftDebounceMs);
  };

  const doRegenerate = async () => {
    setMsgMenu(null);
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try {
      const plan = await api.regenerate({ groupId });
      await refresh();
      if (plan.queue.length) await runQueue(plan.queue, plan.batchId, plan.trace);
      else if (plan.notice) toast(plan.notice);
    } catch { toast("重新生成没成功，再试一次"); }
    busyRef.current = false; setBusy(false);
  };
  const doResetRound = async () => {
    setMsgMenu(null);
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try {
      const plan = await api.resetRound({ groupId });
      await refresh();
      toast("刚才那段不算，重新来");
      if (plan.queue.length) await runQueue(plan.queue, plan.batchId, plan.trace);
      else if (plan.notice) toast(plan.notice);
    } catch { toast("回退没成功，再试一次"); }
    busyRef.current = false; setBusy(false);
  };

  const charById = (id: number | null) => chars.find((c) => c.id === id);
  const charByName = (name: string) => chars.find((c) => c.name === name);

  if (data.isPending) {
    return <div className="flex min-h-dvh items-center justify-center text-sm" style={{ background: "var(--chat-bg)", color: "var(--dim)" }}>正在进群…</div>;
  }
  if (data.error || !group) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center" style={{ background: "var(--chat-bg)", color: "var(--text)" }}>
        <p className="text-sm">这个群没打开成功。</p>
        <button type="button" onClick={() => data.refetch()} className="rounded-full px-5 py-2 text-sm text-white" style={{ background: "var(--accent)" }}>再试一次</button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-dvh max-w-2xl flex-col" style={{ background: "var(--chat-bg)", color: "var(--text)" }}>
      {/* 顶部：群名 + 入口 */}
      <header className="pt-safe" style={{ background: "var(--surface)", borderBottom: "1px solid var(--border)" }}>
        <div className="flex items-center gap-1 px-3 pb-1 pt-2">
          {group.kind === "solo" && group.sourceGroupId != null ? (
            <button type="button" aria-label="回到群聊" onClick={() => onSwitchGroup(group.sourceGroupId!)}
              className="rounded-full px-2 py-1 text-sm" style={{ color: "var(--link)" }}>‹ 群聊</button>
          ) : (
            <button type="button" aria-label="回到我的故事" onClick={onHome}
              className="rounded-full px-2 py-1 text-sm" style={{ color: "var(--link)" }}>‹ 故事</button>
          )}
          <button type="button" aria-label="查看群成员" onClick={() => setSheet("members")}
            className="flex min-w-0 items-center gap-1 text-left">
            <span className="truncate text-base font-semibold">{group.title}</span>
            <span aria-hidden className="text-xs" style={{ color: "var(--dim)" }}>›</span>
            {group.kind === "group" && <span className="text-xs" style={{ color: "var(--dim)" }}>({chars.length + 1})</span>}
          </button>
          <span className="flex-1" />
          <button type="button" aria-label={watch ? "停止看戏" : "开启看戏模式"} aria-pressed={watch} onClick={toggleWatch}
            className="rounded-full px-3 py-1.5 text-sm font-medium"
            style={watch ? { background: "var(--accent)", color: "#fff" } : { background: "var(--accent-soft)", color: "var(--text)" }}>
            {watch ? "看戏中" : "看戏"}
          </button>
          <button type="button" aria-label="我的故事" onClick={() => setSheet("stories")}
            className="rounded-full px-3 py-1.5 text-sm" style={{ background: "var(--bg)" }}>我的故事</button>
          <button type="button" aria-label="幕后" onClick={() => setSheet("director")}
            className="flex h-9 w-9 items-center justify-center rounded-full text-base" style={{ background: "var(--bg)" }}>···</button>
        </div>
        {/* 成员头像横条 */}
        <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-2 pt-1" aria-label="群成员，点头像指定谁说话">
          {chars.map((c) => (
            <button key={c.id} type="button" aria-label={`${c.name}${c.muted ? "（已静音）" : ""}，点头像选 TA`}
              onClick={() => setAvatarMenu(c)} className="flex w-[4.5rem] shrink-0 flex-col items-center gap-0.5">
              <span className="relative">
                <Avatar name={c.name} size={44} muted={c.muted} />
                {typingName === c.name && (
                  <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2" style={{ background: "var(--accent)", borderColor: "var(--surface)" }} />
                )}
              </span>
              <span className="w-full truncate text-center text-xs" style={{ color: c.muted ? "var(--dim)" : "var(--text)" }}>
                {c.name}{c.muted ? " · 静音" : ""}
              </span>
              {c.status.length > 0 && (
                <span className="w-full truncate text-center text-[10px] leading-3" style={{ color: "var(--dim)" }}>
                  {c.status.map((s) => `${s.label}${s.value}`).join(" ")}
                </span>
              )}
            </button>
          ))}
        </div>
        {group.scenarioOverride && (
          <button type="button" aria-label="查看群公告" onClick={() => setSheet("announce")}
            className="block w-full truncate px-4 pb-2 text-left text-xs" style={{ color: "var(--link)" }}>
            群公告：{group.scenarioOverride}
          </button>
        )}
      </header>

      {/* 消息流 */}
      <div ref={scrollRef} className="relative flex-1 overflow-y-auto px-3 py-3"
        onScroll={(e) => {
          const el = e.currentTarget;
          nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
          if (nearBottomRef.current) setNewBelow(0);
        }}>
        {hasEarlier && (
          <div className="pb-3 text-center">
            <button type="button" aria-label="加载更早的消息"
              onClick={() => setRenderCount((n) => n + 20)}
              className="rounded-full px-4 py-1.5 text-xs" style={{ background: "var(--surface)", color: "var(--dim)" }}>
              加载更早的消息（还有 {visibleMessages.length - rendered.length} 条）
            </button>
          </div>
        )}
        {rendered.map((m, i) => {
          const prev = rendered[i - 1];
          const showTime = !prev || new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() > 5 * 60 * 1000;
          const sameSender = !!prev && prev.role === m.role && prev.speakerName === m.speakerName && !showTime;
          return (
            <div key={m.id} className="msg-row">
              {showTime && (
                <p className="py-2 text-center text-xs" style={{ color: "var(--dim)" }}>{fmtTime(m.createdAt)}</p>
              )}
              <MessageRow msg={m} sameSender={sameSender} char={charById(m.characterId) ?? charByName(m.speakerName)}
                onLongPress={() => setMsgMenu(m)} onAvatar={() => {
                  const c = charById(m.characterId) ?? charByName(m.speakerName);
                  if (c) setAvatarMenu(c);
                }} />
            </div>
          );
        })}
        {typingName && (
          <div className="mt-3 flex items-end gap-2">
            <Avatar name={typingName} size={36} />
            <div className="rounded-2xl rounded-bl-md px-3.5 py-2.5 text-sm" style={{ background: "var(--surface)" }} role="status" aria-label={`${typingName}正在输入`}>
              <span style={{ color: "var(--dim)" }}>{typingName} 正在输入</span>
              <span aria-hidden><span className="typing-dot">.</span><span className="typing-dot">.</span><span className="typing-dot">.</span></span>
            </div>
          </div>
        )}
      </div>
      {newBelow > 0 && (
        <div className="flex justify-center pb-1" style={{ background: "var(--chat-bg)" }}>
          <button type="button" aria-label={`有 ${newBelow} 条新消息，点一下滚到底`} onClick={() => scrollBottom()}
            className="rounded-full px-4 py-1.5 text-xs shadow" style={{ background: "var(--surface)", color: "var(--link)" }}>
            有 {newBelow} 条新消息 ↓
          </button>
        </div>
      )}

      {/* 输入区 */}
      <footer className="pb-safe" style={{ background: "var(--surface)", borderTop: "1px solid var(--border)" }}>
        {mentionHint && <p className="px-4 pt-1.5 text-xs" style={{ color: "var(--dim)" }}>{mentionHint}</p>}
        <div className="flex items-end gap-2 px-3 py-2">
          <button type="button" aria-label="剧情提示" onClick={() => setSheet("sendas")}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xl" style={{ background: "var(--bg)", color: "var(--dim)" }}>＋</button>
          <label className="sr-only" htmlFor="chat-input">输入消息</label>
          <textarea id="chat-input" {...FIELDS.sendMessage.text} value={draft} rows={1}
            placeholder={group.kind === "solo" ? `和${group.soloName ?? ""}说点什么…` : "说点什么，点名谁谁就回…"}
            onChange={(e) => onDraftChange(e.target.value)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={(e) => { setComposing(false); onDraftChange(e.currentTarget.value); }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !composing) { e.preventDefault(); void send(); }
            }}
            onFocus={() => setTimeout(() => scrollBottom(), 250)}
            className="max-h-28 min-h-10 flex-1 resize-none rounded-2xl px-3.5 py-2.5 text-base outline-none"
            style={{ background: "var(--bg)", color: "var(--text)" }} />
          <button type="button" aria-label="发送" disabled={!draft.trim() || busy} onClick={() => void send()}
            className="h-10 shrink-0 rounded-full px-5 text-sm font-medium text-white disabled:opacity-40"
            style={{ background: draft.trim() ? "var(--accent)" : "#b9b2a6" }}>
            发送
          </button>
        </div>
      </footer>

      {/* 头像小菜单 */}
      {avatarMenu && (
        <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-label={`${avatarMenu.name}的操作`}>
          <button type="button" aria-label="关闭菜单" className="absolute inset-0" style={{ background: "rgba(30,26,20,.35)" }} onClick={() => setAvatarMenu(null)} />
          <div className="relative w-full max-w-lg rounded-t-3xl p-4 pb-safe" style={{ background: "var(--surface)" }}>
            <div className="mb-2 flex items-center gap-3 px-1">
              <Avatar name={avatarMenu.name} size={44} muted={avatarMenu.muted} />
              <div>
                <p className="font-medium">{avatarMenu.name}</p>
                <p className="text-xs" style={{ color: "var(--dim)" }}>{avatarMenu.tagline}</p>
              </div>
            </div>
            {[
              { label: `让 ${avatarMenu.name} 说话`, action: () => { setAvatarMenu(null); forceTalk(avatarMenu); } },
              ...(group.kind === "group" ? [{
                label: `单独和 ${avatarMenu.name} 聊聊`,
                action: async () => {
                  setAvatarMenu(null);
                  try {
                    const r = await api.openSolo({ groupId, characterId: avatarMenu.id });
                    onSwitchGroup(r.groupId);
                  } catch { toast("私聊没打开，再试一次"); }
                },
              }] : []),
              {
                label: avatarMenu.muted ? `取消静音 ${avatarMenu.name}` : `静音 ${avatarMenu.name}（让 TA 安静）`,
                action: async () => {
                  const target = avatarMenu; setAvatarMenu(null);
                  await api.toggleMute({ characterId: target.id, muted: !target.muted }).catch(() => {});
                  await refresh();
                  toast(target.muted ? `${target.name}回来了` : `${target.name}安静了，点头像还能叫 TA 说话`);
                },
              },
            ].map((item) => (
              <button key={item.label} type="button" aria-label={item.label} onClick={() => void item.action()}
                className="block w-full rounded-2xl px-4 py-3 text-left text-base" style={{ background: "var(--bg)", marginTop: 8 }}>
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 长按消息菜单 */}
      {msgMenu && (
        <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-label="消息操作">
          <button type="button" aria-label="关闭菜单" className="absolute inset-0" style={{ background: "rgba(30,26,20,.35)" }} onClick={() => setMsgMenu(null)} />
          <div className="relative w-full max-w-lg rounded-t-3xl p-4 pb-safe" style={{ background: "var(--surface)" }}>
            <p className="mb-1 line-clamp-2 px-1 text-sm" style={{ color: "var(--dim)" }}>{msgMenu.speakerName}：{msgMenu.content}</p>
            {[
              { label: "回退到上一轮（刚才那段不算）", action: () => void doResetRound() },
              { label: "重新生成这一批回复", action: () => void doRegenerate() },
              ...(msgMenu.trace ? [{ label: "看看这句是怎么选出来的", action: () => { setTraceMsg(msgMenu); setMsgMenu(null); } }] : []),
              {
                label: "删除这条",
                action: async () => {
                  const id = msgMenu.id; setMsgMenu(null);
                  await api.deleteMessage({ messageId: id }).catch(() => {});
                  await refresh();
                },
              },
            ].map((item) => (
              <button key={item.label} type="button" aria-label={item.label} onClick={() => void item.action()}
                className="block w-full rounded-2xl px-4 py-3 text-left text-base" style={{ background: "var(--bg)", marginTop: 8 }}>
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {traceMsg && <TraceSheet msg={traceMsg} onClose={() => setTraceMsg(null)} />}
      {sheet === "announce" && (
        <Sheet title="群公告" onClose={() => setSheet(null)}>
          <p className="whitespace-pre-wrap text-sm leading-7">{group.scenarioOverride || "暂无公告"}</p>
          <p className="mt-3 text-xs" style={{ color: "var(--dim)" }}>这是大家共同认同的场景前提，每个人说话时都会记得。</p>
        </Sheet>
      )}
      {sheet === "members" && (
        <Sheet title={group.kind === "solo" ? "聊天资料" : "群成员"} onClose={() => setSheet(null)}>
          <div className="overflow-hidden rounded-2xl" style={{ background: "var(--bg)" }}>
            {chars.map((c) => (
              <div key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                <button type="button" aria-label={`选择${c.name}`} onClick={() => { setSheet(null); setAvatarMenu(c); }}>
                  <Avatar name={c.name} size={42} muted={c.muted} />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base">{c.name}</p>
                  <p className="truncate text-xs" style={{ color: "var(--dim)" }}>{c.tagline}</p>
                </div>
                <label className="flex items-center gap-1.5 text-xs" style={{ color: "var(--dim)" }}>
                  静音
                  <input type="checkbox" aria-label={`静音${c.name}`} checked={c.muted}
                    onChange={async (e) => { await api.toggleMute({ characterId: c.id, muted: e.target.checked }).catch(() => {}); await refresh(); }}
                    className="h-5 w-5 accent-emerald-600" />
                </label>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs leading-6" style={{ color: "var(--dim)" }}>点头像可以让 TA 说话、单独聊聊，或者让 TA 安静一会儿。</p>
        </Sheet>
      )}
      {sheet === "stories" && (
        <Sheet title="我的故事" onClose={() => setSheet(null)}>
          <div className="grid gap-3">
            <button type="button" aria-label="设计新故事"
              onClick={() => setSheet("create")}
              className="rounded-2xl py-3 text-sm font-medium text-white" style={{ background: "var(--accent)" }}>
              ＋ 设计新故事
            </button>
            {home?.stories.map((story) => (
              <button key={story.groupId} type="button" aria-label={`进入${story.title}`}
                onClick={() => { setSheet(null); onSwitchGroup(story.groupId); }}
                className="flex items-center gap-3 rounded-2xl p-2 text-left" style={{ background: "var(--bg)" }}>
                <span className="flex -space-x-2 pl-1">
                  {story.members.slice(0, 3).map((m) => <Avatar key={m.name} name={m.name} size={36} />)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{story.title}</span>
                  <span className="block truncate text-xs" style={{ color: "var(--dim)" }}>
                    {story.subtitle || story.members.map((m) => m.name).join(" · ")}
                    {story.messageCount ? ` · 已有 ${story.messageCount} 条记录` : ""}
                  </span>
                </span>
                {story.groupId === groupId && <span className="text-xs" style={{ color: "var(--accent)" }}>当前</span>}
              </button>
            ))}
            {home?.solos.map((s) => (
              <button key={s.groupId} type="button" aria-label={`和${s.name}单独聊`}
                onClick={() => { setSheet(null); onSwitchGroup(s.groupId); }}
                className="flex items-center gap-3 rounded-2xl p-2 text-left" style={{ background: "var(--bg)" }}>
                <Avatar name={s.name} size={44} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{s.name}（单独聊）</span>
                  <span className="block truncate text-xs" style={{ color: "var(--dim)" }}>来自「{s.fromTitle}」</span>
                </span>
              </button>
            ))}
            <button type="button" aria-label="配置自定义 API 接口"
              onClick={() => setSheet("api")}
              className="flex items-center gap-3 rounded-2xl p-3 text-left" style={{ background: "var(--bg)" }}>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">API 接口</span>
                <span className="block truncate text-xs" style={{ color: "var(--dim)" }}>当前故事用：{group.resolvedApiLabel}</span>
              </span>
              <span aria-hidden style={{ color: "var(--dim)" }}>›</span>
            </button>
          </div>
          <p className="mt-3 text-xs" style={{ color: "var(--dim)" }}>每个故事的聊天记录都会保留，随时能回来继续。</p>
        </Sheet>
      )}
      {sheet === "create" && (
        <StoryDesigner profiles={data.data?.apiProfiles ?? []} toast={toast}
          onClose={() => setSheet(null)}
          onCreated={async (id) => { setSheet(null); await refresh(); onSwitchGroup(id); }} />
      )}
      {sheet === "api" && (
        <ApiProfilesSheet profiles={data.data?.apiProfiles ?? []} toast={toast}
          onClose={() => setSheet(null)} onChanged={refresh} />
      )}
      {sheet === "sendas" && (
        <SendAsSheet chars={chars} onClose={() => setSheet(null)} onSend={async (characterId, text) => {
          await api.sendAs({ groupId, characterId, text });
          setSheet(null); await refresh();
          requestAnimationFrame(() => scrollBottom());
        }} />
      )}
      {sheet === "director" && data.data && (
        <DirectorSheet data={data.data} groupId={groupId} toast={toast} refresh={refresh}
          showHidden={showHidden} setShowHidden={setShowHidden}
          onClose={() => setSheet(null)} onSwitchGroup={onSwitchGroup} onHome={onHome} />
      )}
    </div>
  );
}

function MessageRow({ msg, sameSender, char, onLongPress, onAvatar }: {
  msg: Msg; sameSender: boolean; char: Character | undefined;
  onLongPress: () => void; onAvatar: () => void;
}) {
  const timer = useRef<number | undefined>(undefined);
  const start = () => { timer.current = window.setTimeout(onLongPress, CFG.client.longPressMs); };
  const cancel = () => window.clearTimeout(timer.current);
  const pressProps = {
    onPointerDown: start, onPointerUp: cancel, onPointerLeave: cancel, onPointerCancel: cancel,
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); onLongPress(); },
  };
  if (msg.role === "scene") {
    return (
      <div className="mx-auto my-3 max-w-[88%] rounded-2xl px-4 py-3 text-center text-sm leading-6"
        style={{ background: "var(--surface)", color: "var(--dim)" }} {...pressProps}>
        {msg.content}
      </div>
    );
  }
  if (msg.role === "system") {
    return <p className="py-2 text-center text-xs" style={{ color: "var(--dim)" }}>— {msg.content} —</p>;
  }
  if (msg.role === "user") {
    return (
      <div className={`flex items-start justify-end gap-2 ${sameSender ? "mt-1" : "mt-3.5"}`}>
        <div className="max-w-[76%]">
          {!sameSender && <p className="mb-0.5 text-right text-xs" style={{ color: "var(--dim)" }}>你</p>}
          <div {...pressProps} className="relative whitespace-pre-wrap break-words rounded-2xl rounded-tr-md px-3.5 py-2.5 text-base leading-6"
            style={{ background: "var(--user-bubble)", color: "var(--user-text)", opacity: msg.hidden ? 0.55 : 1 }}>
            {msg.content}
          </div>
        </div>
        <span style={{ width: 38 }}>{!sameSender && <UserAvatar size={38} />}</span>
      </div>
    );
  }
  return (
    <div className={`flex items-start gap-2 ${sameSender ? "mt-1" : "mt-3.5"}`}>
      <span style={{ width: 38 }}>
        {!sameSender && (
          <button type="button" aria-label={`${msg.speakerName}的头像`} onClick={onAvatar}>
            <Avatar name={msg.speakerName} size={38} muted={char?.muted} />
          </button>
        )}
      </span>
      <div className="max-w-[76%]">
        {!sameSender && (
          <p className="mb-0.5 text-xs" style={{ color: "var(--link)" }}>
            {msg.speakerName}{char?.tagline ? <span style={{ color: "var(--dim)" }}> · {char.tagline}</span> : null}
          </p>
        )}
        <div {...pressProps} className="whitespace-pre-wrap break-words rounded-2xl rounded-tl-md px-3.5 py-2.5 text-base leading-6"
          style={{ background: "var(--surface)", opacity: msg.hidden ? 0.55 : 1 }}>
          {msg.content}
        </div>
      </div>
    </div>
  );
}

function SendAsSheet({ chars, onClose, onSend }: {
  chars: Character[]; onClose: () => void;
  onSend: (characterId: number, text: string) => Promise<void>;
}) {
  const [who, setWho] = useState(chars[0]?.id ?? 0);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  return (
    <Sheet title="剧情提示" onClose={onClose}>
      <p className="text-sm leading-6" style={{ color: "var(--dim)" }}>
        选一个人，替 TA 说一句关键的话，把故事拉回你想要的方向。其他人会自然地接下去。
      </p>
      <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="选择说话的人">
        {chars.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={who === c.id} aria-label={`让${c.name}说`}
            onClick={() => setWho(c.id)}
            className="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm"
            style={{ background: who === c.id ? "var(--accent-soft)" : "var(--bg)", outline: who === c.id ? "2px solid var(--accent)" : "none" }}>
            <Avatar name={c.name} size={28} />{c.name}
          </button>
        ))}
      </div>
      <label className="mt-4 block text-sm" htmlFor="sendas-text">TA 要说的话</label>
      <textarea id="sendas-text" value={text} onChange={(e) => setText(e.target.value)} rows={3} {...FIELDS.sendAs.text}
        placeholder="比如：等一下，你们听，地下室又响了。"
        className="mt-1 w-full rounded-2xl px-3.5 py-2.5 text-base outline-none" style={{ background: "var(--bg)" }} />
      {error && <p className="mt-1 text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
      <button type="button" aria-label="发送剧情提示"
        onClick={async () => {
          if (!text.trim()) { setError("先写一句台词吧"); return; }
          try { await onSend(who, text.trim()); } catch { setError("没发出去，再试一次"); }
        }}
        className="mt-4 w-full rounded-full py-2.5 text-sm font-medium text-white" style={{ background: "var(--accent)" }}>
        就这么说
      </button>
    </Sheet>
  );
}

type Trace = {
  reason?: string; strategy?: string; mentioned?: string[];
  rolls?: { name: string; talkativeness: number; roll: number; hit: boolean }[];
  banned?: string | null; mutedExcluded?: string[]; queue?: string[]; speaker?: string;
  cardMode?: string; cardsInjected?: string[]; scenarioOverrideApplied?: boolean; includeNames?: boolean;
  loreActivated?: { title: string; keyword: string; source: string; conflict: boolean }[];
  loreSuppressed?: { title: string; keyword: string; why: string }[];
  tokens?: { cards: number; lore: number; history: number; summary: number };
  slot?: string; notes?: string[]; provider?: string;
};
const parseTrace = (s: string): Trace => { try { return JSON.parse(s) as Trace; } catch { return {}; } };

function TraceSheet({ msg, onClose }: { msg: Msg; onClose: () => void }) {
  const t = parseTrace(msg.trace);
  return (
    <Sheet title="这一句是怎么来的" onClose={onClose}>
      <TraceBody t={t} />
    </Sheet>
  );
}
function TraceBody({ t }: { t: Trace }) {
  const step = (n: string, title: string, body: React.ReactNode) => (
    <section className="mt-3 rounded-2xl p-3.5" style={{ background: "var(--bg)" }}>
      <h3 className="text-sm font-semibold"><span style={{ color: "var(--accent)" }}>{n}</span> {title}</h3>
      <div className="mt-1 text-sm leading-6" style={{ color: "var(--dim)" }}>{body}</div>
    </section>
  );
  return (
    <div>
      {t.reason && <p className="text-sm leading-6">{t.reason}</p>}
      {step("①", "选人", <>
        {t.strategy && <p>策略：{{ natural: "自然顺序（点名优先 → 健谈度抢话 → 随机兜底）", manual: "手动指定", list: "列表轮流", pooled: "池选轮流表态" }[t.strategy] ?? t.strategy}</p>}
        {!!t.mentioned?.length && <p>被点名：{t.mentioned.join("、")}</p>}
        {t.banned && <p>上一句是 {t.banned} 说的，本轮先排除 TA，防止一个人连说。</p>}
        {!!t.mutedExcluded?.length && <p>静音中、不参与选人：{t.mutedExcluded.join("、")}</p>}
        {!!t.rolls?.length && (
          <ul>{t.rolls.map((r) => (
            <li key={r.name}>{r.name}：健谈度 {r.talkativeness}% · 掷出 {r.roll} · {r.hit ? "抢话成功" : "没抢"}</li>
          ))}</ul>
        )}
        {!!t.queue?.length && <p>本轮上台：{t.queue.join(" → ")}</p>}
      </>)}
      {step("②", "拼上下文", <>
        <p>只注入 {t.cardsInjected?.join("、") ?? t.speaker ?? "当前发言者"} 的角色卡，其他人的设定不进上下文，所以不会串味。</p>
        {t.scenarioOverrideApplied && <p>场景用群公告统一覆盖，不用挨个改角色卡。</p>}
        <p>发言者名字{t.includeNames ? "会" : "不会"}触发世界书（Include Names {t.includeNames ? "开" : "关"}）。</p>
        {!!t.loreActivated?.length && (
          <ul>{t.loreActivated.map((l, i) => (
            <li key={i}>世界书「{l.title}」被「{l.keyword}」触发（{l.source}）{l.conflict ? " · 与另一条同关键词条目冲突，都已注入，请检查" : ""}</li>
          ))}</ul>
        )}
        {!!t.loreSuppressed?.length && (
          <ul>{t.loreSuppressed.map((l, i) => <li key={i}>「{l.title}」被覆盖：{l.why}</li>)}</ul>
        )}
        {t.tokens && <p>本轮消耗估算：角色卡 {t.tokens.cards} · 世界书 {t.tokens.lore} · 聊天记录 {t.tokens.history} · 记忆 {t.tokens.summary}（约 token）</p>}
        {t.slot && <p>{t.slot}。</p>}
      </>)}
      {step("③", "调模型 → 写回", <p>把共享记录和这一张卡拼成一次普通推理{t.provider ? `（${t.provider}）` : ""}，回复写回大家共同的记录，下一轮重新选人。</p>)}
      {!!t.notes?.length && <ul className="mt-3 text-sm leading-6" style={{ color: "var(--dim)" }}>{t.notes.map((n, i) => <li key={i}>· {n}</li>)}</ul>}
    </div>
  );
}


// ---------- 自定义 API 配置 ----------
function ApiProfilesSheet({ profiles, toast, onClose, onChanged }: {
  profiles: ApiProfile[]; toast: (t: string) => void;
  onClose: () => void; onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<ApiProfile | null | "new">(profiles.length ? null : "new");
  const [form, setForm] = useState({ name: "", baseUrl: "", apiKey: "", model: "", temperature: CFG.api.defaultTemperature, maxTokens: CFG.api.defaultMaxTokens, makeActive: true, clearKey: false });
  const [error, setError] = useState("");
  const [testResult, setTestResult] = useState("");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  const startEdit = (p: ApiProfile | "new") => {
    setEditing(p); setError(""); setTestResult("");
    setForm(p === "new"
      ? { name: "", baseUrl: "", apiKey: "", model: "", temperature: CFG.api.defaultTemperature, maxTokens: CFG.api.defaultMaxTokens, makeActive: profiles.length === 0, clearKey: false }
      : { name: p.name, baseUrl: p.baseUrl, apiKey: "", model: p.model, temperature: p.temperature, maxTokens: p.maxTokens, makeActive: p.isActive, clearKey: false });
  };
  const inputCls2 = "mt-1 w-full rounded-2xl px-3.5 py-2.5 text-sm leading-6 outline-none";
  const field = (label: string, node: React.ReactNode, hint?: string) => (
    <div className="mt-3">
      <span className="text-sm font-medium">{label}</span>
      {node}
      {hint && <p className="mt-1 text-xs leading-5" style={{ color: "var(--dim)" }}>{hint}</p>}
    </div>
  );

  return (
    <Sheet title="API 接口" onClose={onClose}>
      <p className="text-sm leading-6" style={{ color: "var(--dim)" }}>
        接入你自己的模型接口（OpenAI 兼容的 chat/completions）。密钥只保存在这个空间的服务端，界面上只显示末四位；生成请求由服务端发往你填的地址，用量按服务商规则计费。不配置时使用内置模型。
      </p>

      {profiles.length > 0 && (
        <div className="mt-4 grid gap-2">
          {profiles.map((p) => (
            <div key={p.id} className="flex items-center gap-3 rounded-2xl p-3" style={{ background: "var(--bg)" }}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {p.name} <span className="font-normal" style={{ color: "var(--dim)" }}>· {p.model}</span>
                  {p.isActive && <span className="ml-2 rounded-full px-2 py-0.5 text-xs text-white" style={{ background: "var(--accent)" }}>默认</span>}
                </p>
                <p className="truncate text-xs" style={{ color: "var(--dim)" }}>{p.baseUrl} · 密钥 {p.keyHint}</p>
              </div>
              {!p.isActive && (
                <button type="button" aria-label={`把${p.name}设为默认接口`}
                  onClick={async () => { await api.setActiveApiProfile({ id: p.id }).catch(() => {}); await onChanged(); toast(`默认接口已换成 ${p.name}`); }}
                  className="shrink-0 rounded-full px-3 py-1.5 text-sm" style={{ background: "var(--surface)" }}>设为默认</button>
              )}
              <button type="button" aria-label={`编辑接口${p.name}`} onClick={() => startEdit(p)}
                className="shrink-0 rounded-full px-3 py-1.5 text-sm" style={{ background: "var(--surface)" }}>编辑</button>
            </div>
          ))}
          <button type="button" aria-label="改用内置模型"
            onClick={async () => { await api.setActiveApiProfile({ id: null }).catch(() => {}); await onChanged(); toast("已改用内置模型"); }}
            className="rounded-2xl py-2.5 text-sm" style={{ background: "var(--bg)" }}>
            不用自定义接口，改用内置模型
          </button>
        </div>
      )}

      {editing === null ? (
        <button type="button" aria-label="添加一套 API 接口" onClick={() => startEdit("new")}
          className="mt-4 w-full rounded-full py-2.5 text-sm font-medium text-white" style={{ background: "var(--accent)" }}>
          ＋ 添加一套接口
        </button>
      ) : (
        <div className="mt-4 rounded-2xl p-4" style={{ background: "var(--bg)" }}>
          <h3 className="text-sm font-semibold">{editing === "new" ? "添加接口" : `编辑 ${editing.name}`}</h3>
          {field("名称", (
            <input aria-label="接口名称" {...FIELDS.saveApiProfile.name} value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="比如：我的 DeepSeek" className={inputCls2} style={{ background: "var(--surface)" }} />
          ))}
          {field("API 地址", (
            <input aria-label="API 地址" {...FIELDS.saveApiProfile.baseUrl} value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              placeholder="https://服务商地址/v1" autoCapitalize="off" autoCorrect="off" spellCheck={false}
              className={inputCls2} style={{ background: "var(--surface)" }} />
          ), "填到 /v1 即可，也可以填完整的 …/chat/completions。本机接口可用 http://localhost:端口/v1。")}
          {field("API 密钥", (
            <input aria-label="API 密钥" type="password" autoComplete="off" {...FIELDS.saveApiProfile.apiKey} value={form.apiKey}
              onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
              placeholder={editing !== "new" ? `已保存（${editing.keyHint}），留空不改` : "sk-…（本地接口可留空）"}
              className={inputCls2} style={{ background: "var(--surface)" }} />
          ))}
          {editing !== "new" && (
            <label className="mt-2 flex items-center gap-2 text-sm">
              <input type="checkbox" aria-label="清除已保存的密钥" checked={form.clearKey}
                onChange={(e) => setForm({ ...form, clearKey: e.target.checked })}
                className="h-5 w-5 accent-emerald-600" />清除已保存的密钥
            </label>
          )}
          {field("模型名", (
            <input aria-label="模型名" {...FIELDS.saveApiProfile.model} value={form.model}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
              placeholder="服务商文档里的模型 ID" autoCapitalize="off" autoCorrect="off" spellCheck={false}
              className={inputCls2} style={{ background: "var(--surface)" }} />
          ))}
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label className="text-sm font-medium" htmlFor="api-temp">温度 {form.temperature.toFixed(2)}</label>
              <input id="api-temp" aria-label="温度" type="range" min={0} max={2} step={0.05} value={form.temperature}
                onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })}
                className="mt-2 w-full accent-emerald-600" />
              <p className="text-xs" style={{ color: "var(--dim)" }}>越高越放飞，聊天常用 0.7–1.0</p>
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="api-max">最大输出（token）</label>
              <input id="api-max" aria-label="最大输出 token" type="number" {...FIELDS.saveApiProfile.maxTokens} value={form.maxTokens}
                onChange={(e) => setForm({ ...form, maxTokens: Number(e.target.value) })}
                className={inputCls2} style={{ background: "var(--surface)" }} />
            </div>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" aria-label="设为默认接口" checked={form.makeActive}
              onChange={(e) => setForm({ ...form, makeActive: e.target.checked })}
              className="h-5 w-5 accent-emerald-600" />设为默认接口（新故事和跟随默认的故事都用它）
          </label>
          {error && <p className="mt-2 text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
          {testResult && <p className="mt-2 text-sm leading-6" role="status">{testResult}</p>}
          <div className="mt-4 flex gap-2">
            <button type="button" aria-label="测试连接" disabled={testing}
              onClick={async () => {
                setTesting(true); setTestResult("正在测试…"); setError("");
                try {
                  const r = await api.testApiProfile({
                    id: editing === "new" ? undefined : editing.id,
                    baseUrl: form.baseUrl, apiKey: form.apiKey, model: form.model,
                    temperature: form.temperature, maxTokens: form.maxTokens,
                  });
                  setTestResult(r.ok ? `✓ ${r.message}（${(r.latencyMs / 1000).toFixed(1)} 秒${r.sample ? `，回了「${r.sample}」` : ""}）` : `✕ ${r.message}`);
                } catch (e) {
                  setTestResult(`✕ ${e instanceof Error ? e.message : "测试失败"}`);
                }
                setTesting(false);
              }}
              className="flex-1 rounded-full py-2.5 text-sm disabled:opacity-50" style={{ background: "var(--surface)" }}>
              {testing ? "测试中…" : "测试连接"}
            </button>
            <button type="button" aria-label="保存接口配置" disabled={saving}
              onClick={async () => {
                if (!form.name.trim()) { setError("给这套接口起个名字"); return; }
                if (!form.baseUrl.trim()) { setError("API 地址还没填"); return; }
                if (!form.model.trim()) { setError("模型名还没填"); return; }
                setSaving(true); setError("");
                try {
                  await api.saveApiProfile({
                    id: editing === "new" ? undefined : editing.id,
                    name: form.name.trim(), baseUrl: form.baseUrl.trim(), apiKey: form.apiKey,
                    clearKey: form.clearKey, model: form.model.trim(),
                    temperature: form.temperature, maxTokens: form.maxTokens, makeActive: form.makeActive,
                  });
                  await onChanged();
                  setEditing(null);
                  toast("接口已保存");
                } catch (e) {
                  setError(e instanceof Error ? e.message : "没保存上，再试一次");
                }
                setSaving(false);
              }}
              className="flex-1 rounded-full py-2.5 text-sm font-medium text-white disabled:opacity-50" style={{ background: "var(--accent)" }}>
              保存
            </button>
          </div>
          {editing !== "new" && (
            <button type="button" aria-label={`删除接口${editing.name}`}
              onClick={async () => {
                await api.deleteApiProfile({ id: editing.id }).catch(() => {});
                await onChanged(); setEditing(null); toast("接口已删除");
              }}
              className="mt-2 w-full rounded-full py-2.5 text-sm" style={{ background: "var(--surface)", color: "var(--danger)" }}>
              删除这套接口
            </button>
          )}
          {profiles.length > 0 && (
            <button type="button" aria-label="取消编辑接口" onClick={() => setEditing(null)}
              className="mt-2 w-full py-1.5 text-sm" style={{ color: "var(--dim)" }}>取消</button>
          )}
        </div>
      )}
    </Sheet>
  );
}

// ---------- 设计自己的故事 ----------
type DraftChar = { name: string; tagline: string; description: string; personality: string; example: string; talkativeness: number };
type DraftLore = { title: string; keywords: string; content: string };
function StoryDesigner({ profiles, toast, onClose, onCreated }: {
  profiles: ApiProfile[]; toast: (t: string) => void;
  onClose: () => void; onCreated: (groupId: number) => Promise<void>;
}) {
  const blankChar = (): DraftChar => ({ name: "", tagline: "", description: "", personality: "", example: "", talkativeness: CFG.chat.defaultTalkativeness });
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [scenario, setScenario] = useState("");
  const [openingScene, setOpeningScene] = useState("");
  const [openingLine, setOpeningLine] = useState("");
  const [openingSpeaker, setOpeningSpeaker] = useState(0);
  const [apiChoice, setApiChoice] = useState("follow");
  const [chars, setChars] = useState<DraftChar[]>([blankChar(), blankChar()]);
  const [lore, setLore] = useState<DraftLore[]>([]);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const cls = "mt-1 w-full rounded-2xl px-3.5 py-2.5 text-sm leading-6 outline-none";
  const bg = { background: "var(--bg)" } as const;
  const setChar = (i: number, patch: Partial<DraftChar>) =>
    setChars(chars.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <Sheet title="设计新故事" onClose={onClose}>
      <p className="text-sm leading-6" style={{ color: "var(--dim)" }}>
        场景、角色、开场都由你定。创建后还能在「幕后」里随时改角色卡、加世界书。
      </p>
      <div className="mt-4">
        <label className="text-sm font-medium" htmlFor="story-title">故事名（群名）</label>
        <input id="story-title" {...FIELDS.createStory.title} value={title}
          onChange={(e) => setTitle(e.target.value)} placeholder="比如：深夜食堂 · 熟客桌"
          className={cls} style={bg} />
      </div>
      <div className="mt-3">
        <label className="text-sm font-medium" htmlFor="story-subtitle">一句话介绍（可选）</label>
        <input id="story-subtitle" {...FIELDS.createStory.subtitle} value={subtitle}
          onChange={(e) => setSubtitle(e.target.value)} placeholder="比如：打烊前最后一桌客人"
          className={cls} style={bg} />
      </div>
      <div className="mt-3">
        <label className="text-sm font-medium" htmlFor="story-scenario">共同场景（群公告）</label>
        <textarea id="story-scenario" {...FIELDS.createStory.scenario} value={scenario} rows={4}
          onChange={(e) => setScenario(e.target.value)}
          placeholder="大家都在哪、共同目标是什么、有什么规矩。写一次，所有角色每轮都认同这个前提。建议写「大家在一起」的场景，不要设计需要互相保密的剧情。"
          className={cls} style={bg} />
      </div>
      <div className="mt-3">
        <label className="text-sm font-medium" htmlFor="story-opening">开场旁白（可选）</label>
        <textarea id="story-opening" {...FIELDS.createStory.openingScene} value={openingScene} rows={2}
          onChange={(e) => setOpeningScene(e.target.value)}
          placeholder="进群时先看到的一段场景描写。留空就用共同场景开场。"
          className={cls} style={bg} />
      </div>

      <h3 className="mt-6 text-base font-semibold">角色（{chars.length} 人）</h3>
      {chars.map((c, i) => (
        <div key={i} className="mt-3 rounded-2xl p-3.5" style={bg}>
          <div className="flex items-center gap-3">
            <Avatar name={c.name.trim() || `角色${i + 1}`} size={40} />
            <div className="min-w-0 flex-1">
              <label className="sr-only" htmlFor={`dc-name-${i}`}>角色 {i + 1} 名字</label>
              <input id={`dc-name-${i}`} {...FIELDS.createStory.characters.name} value={c.name}
                onChange={(e) => setChar(i, { name: e.target.value })} placeholder={`角色 ${i + 1} 的名字`}
                className="w-full rounded-xl px-3 py-2 text-sm outline-none" style={{ background: "var(--surface)" }} />
            </div>
            {chars.length > 1 && (
              <button type="button" aria-label={`移除角色 ${i + 1}`}
                onClick={() => setChars(chars.filter((_, j) => j !== i))}
                className="shrink-0 rounded-full px-3 py-1.5 text-sm" style={{ background: "var(--surface)", color: "var(--danger)" }}>移除</button>
            )}
          </div>
          <label className="sr-only" htmlFor={`dc-tag-${i}`}>角色 {i + 1} 一句话简介</label>
          <input id={`dc-tag-${i}`} {...FIELDS.createStory.characters.tagline} value={c.tagline}
            onChange={(e) => setChar(i, { tagline: e.target.value })} placeholder="一句话简介，比如：话少的厨师"
            className="mt-2 w-full rounded-xl px-3 py-2 text-sm outline-none" style={{ background: "var(--surface)" }} />
          <label className="sr-only" htmlFor={`dc-desc-${i}`}>角色 {i + 1} 描述</label>
          <textarea id={`dc-desc-${i}`} {...FIELDS.createStory.characters.description} value={c.description} rows={2}
            onChange={(e) => setChar(i, { description: e.target.value })}
            placeholder="描述：身份、经历、外貌、和别人的关系…"
            className="mt-2 w-full rounded-xl px-3 py-2 text-sm leading-6 outline-none" style={{ background: "var(--surface)" }} />
          <label className="sr-only" htmlFor={`dc-per-${i}`}>角色 {i + 1} 性格</label>
          <textarea id={`dc-per-${i}`} {...FIELDS.createStory.characters.personality} value={c.personality} rows={2}
            onChange={(e) => setChar(i, { personality: e.target.value })}
            placeholder="性格与说话方式：比如嘴硬心软，爱用反问，紧张时话变多…"
            className="mt-2 w-full rounded-xl px-3 py-2 text-sm leading-6 outline-none" style={{ background: "var(--surface)" }} />
          <label className="sr-only" htmlFor={`dc-ex-${i}`}>角色 {i + 1} 说话示例</label>
          <textarea id={`dc-ex-${i}`} {...FIELDS.createStory.characters.example} value={c.example} rows={2}
            onChange={(e) => setChar(i, { example: e.target.value })}
            placeholder={"说话示例（可选），一行一句：\n名字：台词"}
            className="mt-2 w-full rounded-xl px-3 py-2 text-sm leading-6 outline-none" style={{ background: "var(--surface)" }} />
          <label className="mt-2 block text-sm" htmlFor={`dc-talk-${i}`}>健谈度 {c.talkativeness}%</label>
          <input id={`dc-talk-${i}`} type="range" min={0} max={100} value={c.talkativeness}
            onChange={(e) => setChar(i, { talkativeness: Number(e.target.value) })}
            className="mt-1 w-full accent-emerald-600" />
        </div>
      ))}
      {chars.length < 8 && (
        <button type="button" aria-label="再加一个角色" onClick={() => setChars([...chars, blankChar()])}
          className="mt-3 w-full rounded-full py-2.5 text-sm" style={bg}>＋ 再加一个角色</button>
      )}

      <div className="mt-5 grid grid-cols-[1fr_auto] items-end gap-2">
        <div>
          <label className="text-sm font-medium" htmlFor="story-opening-line">开场第一句（可选）</label>
          <input id="story-opening-line" {...FIELDS.createStory.openingLine} value={openingLine}
            onChange={(e) => setOpeningLine(e.target.value)} placeholder="谁先开口，说什么"
            className={cls} style={bg} />
        </div>
        <div>
          <label className="text-sm font-medium" htmlFor="story-opening-who">谁说</label>
          <select id="story-opening-who" value={openingSpeaker}
            onChange={(e) => setOpeningSpeaker(Number(e.target.value))}
            className="mt-1 rounded-2xl px-3 py-2.5 text-sm outline-none" style={bg}>
            {chars.map((c, i) => (
              <option key={i} value={i}>{c.name.trim() || `角色 ${i + 1}`}</option>
            ))}
          </select>
        </div>
      </div>

      <h3 className="mt-6 text-base font-semibold">世界书（可选）</h3>
      <p className="mt-1 text-xs leading-5" style={{ color: "var(--dim)" }}>
        设定条目：聊天里出现触发词时，这条设定会被注入。关系和配合规则最适合写在这里。
      </p>
      {lore.map((l, i) => (
        <div key={i} className="mt-3 rounded-2xl p-3.5" style={bg}>
          <div className="flex gap-2">
            <label className="sr-only" htmlFor={`dl-title-${i}`}>条目 {i + 1} 标题</label>
            <input id={`dl-title-${i}`} {...FIELDS.createStory.lore.title} value={l.title}
              onChange={(e) => setLore(lore.map((x, j) => j === i ? { ...x, title: e.target.value } : x))}
              placeholder="条目标题，比如：两人关系"
              className="min-w-0 flex-1 rounded-xl px-3 py-2 text-sm outline-none" style={{ background: "var(--surface)" }} />
            <button type="button" aria-label={`移除条目 ${i + 1}`}
              onClick={() => setLore(lore.filter((_, j) => j !== i))}
              className="shrink-0 rounded-full px-3 py-1.5 text-sm" style={{ background: "var(--surface)", color: "var(--danger)" }}>移除</button>
          </div>
          <label className="sr-only" htmlFor={`dl-kw-${i}`}>条目 {i + 1} 触发词</label>
          <input id={`dl-kw-${i}`} {...FIELDS.createStory.lore.keywords} value={l.keywords}
            onChange={(e) => setLore(lore.map((x, j) => j === i ? { ...x, keywords: e.target.value } : x))}
            placeholder="触发词，逗号分隔，比如：地下室,敲击声"
            className="mt-2 w-full rounded-xl px-3 py-2 text-sm outline-none" style={{ background: "var(--surface)" }} />
          <label className="sr-only" htmlFor={`dl-content-${i}`}>条目 {i + 1} 内容</label>
          <textarea id={`dl-content-${i}`} {...FIELDS.createStory.lore.content} value={l.content} rows={3}
            onChange={(e) => setLore(lore.map((x, j) => j === i ? { ...x, content: e.target.value } : x))}
            placeholder="设定内容：关系、规矩、秘密的明面版本…"
            className="mt-2 w-full rounded-xl px-3 py-2 text-sm leading-6 outline-none" style={{ background: "var(--surface)" }} />
        </div>
      ))}
      {lore.length < 20 && (
        <button type="button" aria-label="添加世界书条目"
          onClick={() => setLore([...lore, { title: "", keywords: "", content: "" }])}
          className="mt-3 w-full rounded-full py-2.5 text-sm" style={bg}>＋ 添加一条设定</button>
      )}

      <div className="mt-5">
        <label className="text-sm font-medium" htmlFor="story-api">这个故事用哪套模型接口</label>
        <select id="story-api" value={apiChoice} onChange={(e) => setApiChoice(e.target.value)}
          className={cls} style={bg}>
          <option value="follow">跟随默认接口{profiles.find((p) => p.isActive) ? `（${profiles.find((p) => p.isActive)!.name}）` : "（未配置则内置模型）"}</option>
          <option value="-1">内置模型</option>
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}
        </select>
      </div>

      {error && <p className="mt-3 text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
      <button type="button" aria-label="创建故事并开始聊天" disabled={creating}
        onClick={async () => {
          const named = chars.filter((c) => c.name.trim());
          if (!title.trim()) { setError("先给故事起个名字"); return; }
          if (!named.length) { setError("至少写一个有名字的角色"); return; }
          if (new Set(named.map((c) => c.name.trim())).size !== named.length) { setError("角色名字不能重复"); return; }
          const badLore = lore.some((l) => (l.keywords.trim() || l.content.trim()) && !(l.keywords.trim() && l.content.trim()));
          if (badLore) { setError("世界书条目的触发词和内容要一起写，或者整条删掉"); return; }
          setCreating(true); setError("");
          try {
            const speakerIdx = chars[openingSpeaker]?.name.trim()
              ? named.findIndex((c) => c.name.trim() === chars[openingSpeaker]!.name.trim()) : 0;
            const r = await api.createStory({
              title: title.trim(), subtitle: subtitle.trim(), scenario: scenario.trim(),
              openingScene: openingScene.trim(),
              openingSpeakerIndex: openingLine.trim() ? Math.max(0, speakerIdx) : null,
              openingLine: openingLine.trim(),
              apiProfileId: apiChoice === "follow" ? null : Number(apiChoice),
              characters: named.map((c) => ({ ...c, name: c.name.trim(), scenario: "" })),
              lore: lore.filter((l) => l.keywords.trim() && l.content.trim()),
            });
            toast("故事建好了，进群打个招呼吧");
            await onCreated(r.groupId);
          } catch (e) {
            setError(e instanceof Error ? e.message : "创建失败，再试一次");
            setCreating(false);
          }
        }}
        className="mt-5 w-full rounded-full py-3 text-base font-medium text-white disabled:opacity-50"
        style={{ background: "var(--accent)" }}>
        {creating ? "正在建群…" : "创建故事，开始聊天"}
      </button>
    </Sheet>
  );
}

function DirectorSheet({ data, groupId, toast, refresh, showHidden, setShowHidden, onClose, onSwitchGroup, onHome }: {
  data: GroupData; groupId: number; toast: (t: string) => void;
  refresh: () => Promise<void>; showHidden: boolean; setShowHidden: (v: boolean) => void;
  onClose: () => void; onSwitchGroup: (id: number) => void; onHome: () => void;
}) {
  const g = data.group;
  const [scenario, setScenario] = useState(g.scenarioOverride);
  const [storyTitle, setStoryTitle] = useState(g.title);
  const [storySubtitle, setStorySubtitle] = useState(g.subtitle);
  const [showApi, setShowApi] = useState(false);
  const [editingChar, setEditingChar] = useState<Character | null | "new">(null);
  const [editingLore, setEditingLore] = useState<GroupData["lore"][number] | null | "new">(null);
  const [globalRegexText, setGlobalRegexText] = useState(
    g.globalRegex.map((r) => `${r.pattern} => ${r.replacement}`).join("\n"));
  const [confirmClear, setConfirmClear] = useState(false);
  const latestTrace = [...data.messages].reverse().find((m) => m.trace);
  const save = async (patch: Parameters<typeof api.updateSettings>[0]) => {
    try { await api.updateSettings(patch); await refresh(); }
    catch { toast("没保存上，再试一次"); }
  };
  const switchRow = (label: string, desc: string, checked: boolean, onChange: (v: boolean) => void) => (
    <label className="flex items-start justify-between gap-3 py-2.5">
      <span><span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs leading-5" style={{ color: "var(--dim)" }}>{desc}</span></span>
      <input type="checkbox" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)}
        className="mt-1 h-5 w-5 shrink-0 accent-emerald-600" />
    </label>
  );
  const section = (title: string, children: React.ReactNode) => (
    <section className="mt-5">
      <h3 className="text-base font-semibold">{title}</h3>
      <div className="mt-2 rounded-2xl p-3.5" style={{ background: "var(--bg)" }}>{children}</div>
    </section>
  );
  const ctx = data.context;
  const bar = (label: string, value: number, max: number) => (
    <div className="mt-2">
      <div className="flex justify-between text-xs"><span>{label}</span><span style={{ color: "var(--dim)" }}>约 {value} token</span></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full" style={{ background: "var(--border)" }}>
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, max ? (value / max) * 100 : 0)}%`, background: "var(--accent)" }} />
      </div>
    </div>
  );

  return (
    <Sheet title="幕后" onClose={onClose}>
      <p className="text-sm leading-6" style={{ color: "var(--dim)" }}>
        这里是导演台，平时不用管。想自己控场就用手动模式点人说话；AI 开始混乱时，点一下「清理记忆」。
      </p>

      {section("上一句的调度", latestTrace
        ? <TraceBody t={parseTrace(latestTrace.trace)} />
        : <p className="text-sm" style={{ color: "var(--dim)" }}>聊一句之后，这里会显示选人、拼上下文、调模型的全过程。</p>)}

      {section("模型接口", <>
        <p className="text-sm">这个故事当前用：<span className="font-medium">{g.resolvedApiLabel}</span></p>
        <label className="mt-3 block text-sm font-medium" htmlFor="group-api">接口选择</label>
        <select id="group-api"
          value={g.apiProfileId === null ? "follow" : String(g.apiProfileId)}
          onChange={(e) => void save({ groupId, apiProfileId: e.target.value === "follow" ? null : Number(e.target.value) })}
          className="mt-1 w-full rounded-2xl px-3.5 py-2.5 text-sm outline-none" style={{ background: "var(--surface)" }}>
          <option value="follow">跟随默认接口</option>
          <option value="-1">内置模型</option>
          {data.apiProfiles.map((p) => (
            <option key={p.id} value={p.id}>{p.name} · {p.model}{p.isActive ? "（默认）" : ""}</option>
          ))}
        </select>
        <button type="button" aria-label="管理自定义 API 接口" onClick={() => setShowApi(true)}
          className="mt-3 rounded-full px-4 py-2 text-sm" style={{ background: "var(--surface)" }}>
          管理接口（添加 / 测试 / 换默认）
        </button>
        <p className="mt-2 text-xs leading-5" style={{ color: "var(--dim)" }}>
          自定义接口走 OpenAI 兼容的 chat/completions；密钥只存在服务端。接口报错时会直接显示原因，不会偷偷换模型。
        </p>
      </>)}

      {section("谁来说话", <>
        <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="发言策略">
          {([["natural", "自然"], ["pooled", "池选"], ["list", "轮流"], ["manual", "手动"]] as const).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={g.strategy === v} aria-label={`${label}策略`}
              onClick={() => void save({ groupId, strategy: v })}
              className="rounded-full py-2 text-sm"
              style={g.strategy === v ? { background: "var(--accent)", color: "#fff" } : { background: "var(--surface)" }}>
              {label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs leading-5" style={{ color: "var(--dim)" }}>
          自然：点名优先，没点名按健谈度抢话，没人抢就随机兜底。池选：从还没说过话的人里选，人人有机会表态。轮流：按名单顺序。手动：你不点头像，谁都不说话。
        </p>
        {switchRow("一轮多位发言", "自然策略下被点名和抢话成功的人排队依次发言；关掉则每轮只出一位。", g.multiReply, (v) => void save({ groupId, multiReply: v }))}
        {switchRow("允许同一个人连说", "默认排除上一句的发言者，防止一个人刷屏。", g.allowSelf, (v) => void save({ groupId, allowSelf: v }))}
        <p className="py-2 text-xs leading-5" style={{ color: "var(--dim)" }}>
          角色卡注入已锁死为「只注入当前发言者」：合并全员卡会让消耗随人数膨胀、性格互相融合，所以不提供切换。角色互相感知靠群聊世界书里的关系条目解决。
        </p>
      </>)}

      {section("故事设定", <>
        <label className="text-sm font-medium" htmlFor="story-title-edit">故事名</label>
        <input id="story-title-edit" {...FIELDS.updateSettings.title} value={storyTitle}
          onChange={(e) => setStoryTitle(e.target.value)}
          className="mt-1 w-full rounded-2xl px-3.5 py-2.5 text-sm outline-none" style={{ background: "var(--surface)" }} />
        <label className="mt-3 block text-sm font-medium" htmlFor="story-subtitle-edit">一句话介绍</label>
        <input id="story-subtitle-edit" {...FIELDS.updateSettings.subtitle} value={storySubtitle}
          onChange={(e) => setStorySubtitle(e.target.value)}
          className="mt-1 w-full rounded-2xl px-3.5 py-2.5 text-sm outline-none" style={{ background: "var(--surface)" }} />
        <button type="button" aria-label="保存故事名和介绍" onClick={async () => {
          if (!storyTitle.trim()) { toast("故事名不能为空"); return; }
          await save({ groupId, title: storyTitle.trim(), subtitle: storySubtitle.trim() });
          toast("故事设定已更新");
        }} className="mt-2 rounded-full px-5 py-2 text-sm font-medium text-white" style={{ background: "var(--accent)" }}>保存名称</button>
        <label className="mt-4 block text-sm font-medium" htmlFor="scenario-override">群公告（统一场景）</label>
        <textarea id="scenario-override" value={scenario} onChange={(e) => setScenario(e.target.value)} rows={4} {...FIELDS.updateSettings.scenarioOverride}
          className="w-full rounded-2xl px-3.5 py-2.5 text-sm leading-6 outline-none" style={{ background: "var(--surface)" }} />
        <button type="button" aria-label="保存群公告" onClick={async () => { await save({ groupId, scenarioOverride: scenario }); toast("群公告已更新"); }}
          className="mt-2 rounded-full px-5 py-2 text-sm font-medium text-white" style={{ background: "var(--accent)" }}>保存公告</button>
        <p className="mt-2 text-xs" style={{ color: "var(--dim)" }}>写一次，所有人每轮都认同这个前提，包括共同目标。</p>
      </>)}

      {section("成员与角色卡", <>
        {data.characters.map((c) => (
          <div key={c.id} className="flex items-center gap-3 py-2">
            <Avatar name={c.name} size={38} muted={c.muted} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{c.name} <span className="font-normal" style={{ color: "var(--dim)" }}>{c.tagline}</span></p>
              <p className="truncate text-xs" style={{ color: "var(--dim)" }}>
                健谈度 {c.talkativeness}%{c.status.length ? ` · ${c.status.map((s) => `${s.label} ${s.value}`).join(" · ")}` : ""}
              </p>
            </div>
            <button type="button" aria-label={`编辑${c.name}的角色卡`} onClick={() => setEditingChar(c)}
              className="rounded-full px-3.5 py-1.5 text-sm" style={{ background: "var(--surface)" }}>编辑</button>
          </div>
        ))}
        <button type="button" aria-label="添加新成员" onClick={() => setEditingChar("new")}
          className="mt-2 w-full rounded-full py-2 text-sm" style={{ background: "var(--surface)" }}>＋ 添加成员</button>
      </>)}

      {section("世界书", <>
        {switchRow("名字也触发世界书（Include Names）", "开着时，消息里出现「角色名：…」这样的发言者名字也会触发对应条目；关掉则只扫描正文。", g.includeNames, (v) => void save({ groupId, includeNames: v }))}
        <p className="text-xs leading-5" style={{ color: "var(--dim)" }}>
          所有成员各自的世界书会一起扫描、按顺序合并注入；群聊世界书优先级最高，同关键词时覆盖角色条目。
        </p>
        {data.lore.map((l) => (
          <div key={l.id} className="flex items-start gap-2 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{l.title || "未命名条目"}
                <span className="ml-2 text-xs font-normal" style={{ color: "var(--dim)" }}>
                  {l.source === "chat" ? "群聊世界书" : `${data.characters.find((c) => c.id === l.characterId)?.name ?? "角色"}的世界书`} · 顺序 {l.insertionOrder}{l.enabled ? "" : " · 已停用"}
                </span></p>
              <p className="truncate text-xs" style={{ color: "var(--dim)" }}>触发词：{l.keywords}</p>
            </div>
            <button type="button" aria-label={`编辑世界书条目${l.title}`} onClick={() => setEditingLore(l)}
              className="rounded-full px-3.5 py-1.5 text-sm" style={{ background: "var(--surface)" }}>编辑</button>
          </div>
        ))}
        <button type="button" aria-label="添加世界书条目" onClick={() => setEditingLore("new")}
          className="mt-2 w-full rounded-full py-2 text-sm" style={{ background: "var(--surface)" }}>＋ 添加条目</button>
      </>)}

      {section("记忆与消耗", <>
        {bar("聊天记录（最近 40 条）", ctx.history, Math.max(ctx.totalSwap, 1))}
        {bar("当前发言者角色卡", ctx.cardsSwap, Math.max(ctx.totalSwap, 1))}
        {bar("记忆碎片", ctx.summary, Math.max(ctx.totalSwap, 1))}
        <p className="mt-2 text-xs leading-5" style={{ color: "var(--dim)" }}>
          每轮约 {ctx.totalSwap} token。若合并全员卡，角色卡一项会涨到约 {ctx.cardsJoin} token。未压缩记录 {data.unsummarized} 条，满 {g.autoSummaryAt} 条会自动压缩成记忆碎片。
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" aria-label="清理记忆" onClick={async () => {
            try {
              const r = await api.summarize({ groupId, keepRecent: 6 });
              toast(r.notice); await refresh();
            } catch { toast("清理没成功，稍后再试"); }
          }} className="rounded-full px-4 py-2 text-sm font-medium text-white" style={{ background: "var(--accent)" }}>清理记忆</button>
          <button type="button" aria-label={showHidden ? "隐藏已压缩的旧记录" : "显示已压缩的旧记录"}
            onClick={() => setShowHidden(!showHidden)}
            className="rounded-full px-4 py-2 text-sm" style={{ background: "var(--surface)" }}>
            {showHidden ? "隐藏已压缩记录" : "显示已压缩记录"}
          </button>
        </div>
        {data.summaries.map((s) => (
          <details key={s.id} className="mt-3 rounded-2xl p-3" style={{ background: "var(--surface)" }}>
            <summary className="cursor-pointer text-sm">记忆碎片（压缩了 {s.coveredCount} 条）</summary>
            <pre className="mt-2 whitespace-pre-wrap text-xs leading-5" style={{ color: "var(--dim)" }}>{formatShard(s.content)}</pre>
          </details>
        ))}
        <p className="mt-3 text-xs leading-5" style={{ color: "var(--dim)" }}>
          上下文包槽位：{data.slots.map((s) => `${s.name}${s.warmed ? `（已预热 · 用过 ${s.uses} 次）` : "（未预热）"}`).join("、")}
          {data.slotEvictions > 0 ? `；槽位不足时已淘汰最低频角色 ${data.slotEvictions} 次` : ""}。
          这是本空间内的拼装缓存；云端模型的缓存由服务商管理，这里不假装命中。
        </p>
      </>)}

      {section("通用文本处理（Global 正则）", <>
        <label className="sr-only" htmlFor="global-regex">全局正则，每行一条，格式为查找 =&gt; 替换</label>
        <textarea id="global-regex" value={globalRegexText} onChange={(e) => setGlobalRegexText(e.target.value)} rows={3}
          placeholder={"\\n{3,} => \\n\\n"}
          className="w-full rounded-2xl px-3.5 py-2.5 font-mono text-xs leading-5 outline-none" style={{ background: "var(--surface)" }} />
        <button type="button" aria-label="保存全局正则" onClick={async () => {
          const rules = globalRegexText.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
            const [pattern = "", replacement = ""] = line.split("=>").map((x) => x.trim());
            return { pattern, replacement: replacement.replace(/\\n/g, "\n"), statusLabel: "", enabled: true };
          });
          await save({ groupId, globalRegex: rules }); toast("已保存");
        }} className="mt-2 rounded-full px-5 py-2 text-sm font-medium text-white" style={{ background: "var(--accent)" }}>保存</button>
        <p className="mt-2 text-xs" style={{ color: "var(--dim)" }}>每轮都执行。某个角色专属的处理放在 TA 的角色卡里（Scoped），只在 TA 说话时生效。</p>
      </>)}

      {section("小命令（藏起来的）", (
        <ul className="text-sm leading-7" style={{ color: "var(--dim)" }}>
          <li><code>/trigger 名字</code> 强制某人回复；只发 <code>/trigger</code> 随机选一位未静音成员。</li>
          <li><code>/sendas 名字 台词</code> 以角色身份直接插入一句，不经模型。</li>
          <li>长按任意消息：回退到上一轮、重新生成、删除。</li>
        </ul>
      ))}

      {section("危险区", <>
        {!confirmClear ? (
          <button type="button" aria-label="清空这个聊天的记录" onClick={() => setConfirmClear(true)}
            className="rounded-full px-4 py-2 text-sm" style={{ background: "var(--surface)", color: "var(--danger)" }}>清空聊天记录</button>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm">真的清空？成员和世界书保留，记录和记忆碎片删掉。</span>
            <button type="button" aria-label="确认清空" onClick={async () => {
              await api.clearChat({ groupId }).catch(() => {});
              setConfirmClear(false); await refresh(); toast("已清空，故事重新开始");
            }} className="rounded-full px-4 py-2 text-sm text-white" style={{ background: "var(--danger)" }}>确认清空</button>
            <button type="button" aria-label="取消清空" onClick={() => setConfirmClear(false)}
              className="rounded-full px-4 py-2 text-sm" style={{ background: "var(--surface)" }}>取消</button>
          </div>
        )}
        {g.kind === "group" && (
          <button type="button" aria-label="删除这个故事" onClick={async () => {
            await api.deleteGroup({ groupId }).catch(() => {});
            onClose();
            toast("故事已删除");
            await refresh();
            onHome();
          }} className="ml-2 rounded-full px-4 py-2 text-sm" style={{ background: "var(--surface)", color: "var(--danger)" }}>删除这个故事</button>
        )}
        {g.kind === "solo" && (
          <button type="button" aria-label="删除这个私聊" onClick={async () => {
            const back = g.sourceGroupId;
            await api.deleteGroup({ groupId }).catch(() => {});
            onClose();
            if (back != null) onSwitchGroup(back);
          }} className="ml-2 rounded-full px-4 py-2 text-sm" style={{ background: "var(--surface)", color: "var(--danger)" }}>删除这个私聊</button>
        )}
      </>)}

      {showApi && (
        <ApiProfilesSheet profiles={data.apiProfiles} toast={toast}
          onClose={() => setShowApi(false)} onChanged={refresh} />
      )}
      {editingChar && (
        <CharacterEditor groupId={groupId} character={editingChar === "new" ? null : editingChar}
          toast={toast} refresh={refresh} onClose={() => setEditingChar(null)} />
      )}
      {editingLore && (
        <LoreEditor groupId={groupId} entry={editingLore === "new" ? null : editingLore}
          chars={data.characters} toast={toast} refresh={refresh} onClose={() => setEditingLore(null)} />
      )}
    </Sheet>
  );
}

function formatShard(json: string): string {
  try {
    const s = JSON.parse(json) as Record<string, string>;
    const labels: [string, string][] = [["timeline", "时间线"], ["events", "事件"], ["characterStates", "角色状态"], ["relationships", "关系"], ["openThreads", "未解线索"], ["worldNotes", "世界设定"]];
    return labels.filter(([k]) => s[k]).map(([k, l]) => `${l}：${s[k]}`).join("\n");
  } catch { return json; }
}

const inputCls = "mt-1 w-full rounded-2xl px-3.5 py-2.5 text-sm leading-6 outline-none";
function CharacterEditor({ groupId, character, toast, refresh, onClose }: {
  groupId: number; character: Character | null; toast: (t: string) => void;
  refresh: () => Promise<void>; onClose: () => void;
}) {
  const [form, setForm] = useState({
    name: character?.name ?? "", tagline: character?.tagline ?? "",
    description: character?.description ?? "", personality: character?.personality ?? "",
    scenario: character?.scenario ?? "", example: character?.example ?? "",
    talkativeness: character?.talkativeness ?? CFG.chat.defaultTalkativeness,
    statusText: (character?.status ?? []).map((s) => `${s.label} ${s.value}`).join("\n"),
    regexText: (character?.scopedRegex ?? []).map((r) => `${r.pattern} => ${r.replacement}${r.statusLabel ? ` | ${r.statusLabel}` : ""}`).join("\n"),
  });
  const [error, setError] = useState("");
  const field = (label: string, key: keyof typeof form, rows = 2, placeholder = "") => (
    <div className="mt-3">
      <label className="text-sm font-medium" htmlFor={`char-${key}`}>{label}</label>
      <textarea id={`char-${key}`} value={String(form[key])} rows={rows} placeholder={placeholder}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className={inputCls} style={{ background: "var(--bg)" }} />
    </div>
  );
  return (
    <Sheet title={character ? `编辑 ${character.name}` : "添加成员"} onClose={onClose}>
      <div className="mt-1">
        <label className="text-sm font-medium" htmlFor="char-name">名字</label>
        <input id="char-name" {...FIELDS.upsertCharacter.name} value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          className={inputCls} style={{ background: "var(--bg)" }} placeholder="给 TA 起个名字" />
      </div>
      {field("一句话简介", "tagline", 1, "比如：落魄侦探")}
      {field("描述（description）", "description", 3)}
      {field("性格（personality）", "personality", 2)}
      {field("个人场景（scenario，群公告会覆盖它）", "scenario", 2)}
      {field("说话示例（example messages）", "example", 3)}
      <div className="mt-4">
        <label className="text-sm font-medium" htmlFor="char-talk">健谈度 {form.talkativeness}%</label>
        <input id="char-talk" type="range" {...FIELDS.upsertCharacter.talkativeness} value={form.talkativeness}
          onChange={(e) => setForm({ ...form, talkativeness: Number(e.target.value) })}
          className="mt-1 w-full accent-emerald-600" />
        <p className="text-xs" style={{ color: "var(--dim)" }}>自然策略下没被点名时抢话的概率。0 表示从不主动抢话。</p>
      </div>
      {field("状态栏（每行：标签 数值）", "statusText", 2, "好感 30\n体力 80")}
      {field("专属文本处理（Scoped 正则，每行：查找 => 替换，可加 | 状态标签捕获数值）", "regexText", 2)}
      {error && <p className="mt-2 text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
      <button type="button" aria-label="保存角色卡" onClick={async () => {
        if (!form.name.trim()) { setError("名字不能为空"); return; }
        try {
          await api.upsertCharacter({
            groupId, id: character?.id, name: form.name.trim(), tagline: form.tagline,
            color: character?.color ?? "#e8a33d", description: form.description,
            personality: form.personality, scenario: form.scenario, example: form.example,
            talkativeness: form.talkativeness,
            status: form.statusText.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
              const [label = "", ...rest] = l.split(/\s+/);
              return { label, value: rest.join(" ") };
            }),
            scopedRegex: form.regexText.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
              const [main = "", statusLabel = ""] = l.split("|").map((x) => x.trim());
              const [pattern = "", replacement = ""] = main.split("=>").map((x) => x.trim());
              return { pattern, replacement, statusLabel, enabled: true };
            }),
          });
          await refresh(); onClose(); toast("角色卡已保存");
        } catch { setError("没保存上，再试一次"); }
      }} className="mt-5 w-full rounded-full py-2.5 text-sm font-medium text-white" style={{ background: "var(--accent)" }}>保存</button>
      {character && (
        <button type="button" aria-label={`把${character.name}移出群聊`} onClick={async () => {
          await api.deleteCharacter({ characterId: character.id }).catch(() => {});
          await refresh(); onClose(); toast(`${character.name}已离开`);
        }} className="mt-2 w-full rounded-full py-2.5 text-sm" style={{ background: "var(--bg)", color: "var(--danger)" }}>
          把 {character.name} 移出群聊
        </button>
      )}
    </Sheet>
  );
}

function LoreEditor({ groupId, entry, chars, toast, refresh, onClose }: {
  groupId: number; entry: GroupData["lore"][number] | null; chars: Character[];
  toast: (t: string) => void; refresh: () => Promise<void>; onClose: () => void;
}) {
  const [form, setForm] = useState({
    title: entry?.title ?? "", keywords: entry?.keywords ?? "", content: entry?.content ?? "",
    source: (entry?.source ?? "chat") as "chat" | "character",
    characterId: entry?.characterId ?? chars[0]?.id ?? null,
    insertionOrder: entry?.insertionOrder ?? 100, enabled: entry?.enabled ?? true,
  });
  const [error, setError] = useState("");
  return (
    <Sheet title={entry ? "编辑世界书条目" : "添加世界书条目"} onClose={onClose}>
      <div className="mt-1">
        <label className="text-sm font-medium" htmlFor="lore-title">标题</label>
        <input id="lore-title" {...FIELDS.upsertLore.title} value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          className={inputCls} style={{ background: "var(--bg)" }} />
      </div>
      <div className="mt-3">
        <label className="text-sm font-medium" htmlFor="lore-source">属于</label>
        <select id="lore-source" value={form.source === "chat" ? "chat" : String(form.characterId)}
          onChange={(e) => {
            const v = e.target.value;
            setForm(v === "chat" ? { ...form, source: "chat", characterId: null }
              : { ...form, source: "character", characterId: Number(v) });
          }}
          className={inputCls} style={{ background: "var(--bg)" }}>
          <option value="chat">群聊世界书（优先级最高）</option>
          {chars.map((c) => <option key={c.id} value={c.id}>{c.name}的世界书</option>)}
        </select>
      </div>
      <div className="mt-3">
        <label className="text-sm font-medium" htmlFor="lore-keywords">触发词（逗号分隔）</label>
        <input id="lore-keywords" {...FIELDS.upsertLore.keywords} value={form.keywords}
          onChange={(e) => setForm({ ...form, keywords: e.target.value })}
          className={inputCls} style={{ background: "var(--bg)" }} placeholder="比如：地下室,敲击声,角色名" />
      </div>
      <div className="mt-3">
        <label className="text-sm font-medium" htmlFor="lore-content">内容（触发后注入上下文）</label>
        <textarea id="lore-content" value={form.content} rows={4} {...FIELDS.upsertLore.content}
          onChange={(e) => setForm({ ...form, content: e.target.value })}
          className={inputCls} style={{ background: "var(--bg)" }} />
      </div>
      <div className="mt-3 flex items-center gap-4">
        <div>
          <label className="text-sm font-medium" htmlFor="lore-order">注入顺序</label>
          <input id="lore-order" type="number" {...FIELDS.upsertLore.insertionOrder} value={form.insertionOrder}
            onChange={(e) => setForm({ ...form, insertionOrder: Number(e.target.value) })}
            className="mt-1 w-24 rounded-2xl px-3 py-2 text-sm outline-none" style={{ background: "var(--bg)" }} />
        </div>
        <label className="mt-5 flex items-center gap-2 text-sm">
          <input type="checkbox" aria-label="启用这条" checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            className="h-5 w-5 accent-emerald-600" />启用
        </label>
      </div>
      {error && <p className="mt-2 text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
      <button type="button" aria-label="保存世界书条目" onClick={async () => {
        if (!form.keywords.trim() || !form.content.trim()) { setError("触发词和内容都要写"); return; }
        try {
          await api.upsertLore({
            groupId, id: entry?.id, source: form.source, characterId: form.characterId,
            title: form.title, keywords: form.keywords, content: form.content,
            insertionOrder: form.insertionOrder, enabled: form.enabled,
          });
          await refresh(); onClose(); toast("世界书已保存");
        } catch { setError("没保存上，再试一次"); }
      }} className="mt-5 w-full rounded-full py-2.5 text-sm font-medium text-white" style={{ background: "var(--accent)" }}>保存</button>
      {entry && (
        <button type="button" aria-label="删除这条世界书" onClick={async () => {
          await api.deleteLore({ loreId: entry.id }).catch(() => {});
          await refresh(); onClose(); toast("已删除");
        }} className="mt-2 w-full rounded-full py-2.5 text-sm" style={{ background: "var(--bg)", color: "var(--danger)" }}>删除这条</button>
      )}
    </Sheet>
  );
}

// 统一配置：所有可控功能参数都在 config.json（敏感内容除外，API Key 只在 .env）。
// 本文件是默认值与加载逻辑的唯一来源：scripts/* 直接读 config.json；
// server/client 经 configure.mjs 生成的 app-config.ts 读取同一份配置。
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const DEFAULTS = {
  server: { port: 3000, host: "0.0.0.0", dataDir: "data", logLevel: "info", serve: true },
  update: { autoUpdate: true, checkOnStart: true, repo: "hazure/qqbot-ayasanko", branch: "main", intervalHours: 12 },
  api: {
    defaultBaseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat",
    defaultTemperature: 0.8, defaultMaxTokens: 800, timeoutMs: 90000,
    testMaxTokens: 128, summaryTemperature: 0.2, summaryMinMaxTokens: 1200,
  },
  chat: {
    contextMessages: 40, loreScanMessages: 12, historyLoadLimit: 400, slotCap: 6,
    defaultStrategy: "natural", defaultCardMode: "swap", includeNames: true,
    defaultTalkativeness: 50, summaryKeepRecent: 6, summaryMinMessages: 4,
    maxMessageChars: 2000,
  },
  client: { watchIntervalMs: 5000, noticeMs: 4200, longPressMs: 520, draftDebounceMs: 300 },
};

export const COMMENTS = {
  server: "服务：port 端口 / host 监听地址 / dataDir 数据目录 / logLevel 日志级别(debug|info|warn|error) / serve 是否常驻 HTTP 服务",
  update: "自动更新：autoUpdate 发现新版自动应用 / checkOnStart 启动时检查 / repo 仓库 / branch 分支 / intervalHours 运行中定时检查间隔小时(0=关)",
  api: "API 节点非敏感默认值：defaultBaseUrl/defaultModel/defaultTemperature/defaultMaxTokens 新建配置预填；timeoutMs 请求超时；testMaxTokens 连通测试输出上限；summaryTemperature/summaryMinMaxTokens 摘要生成参数。API Key 不在此，只在 .env",
  chat: "群聊：contextMessages 每轮注入上下文条数 / loreScanMessages 世界书扫描条数 / historyLoadLimit 历史加载上限 / slotCap 角色卡槽位容量 / defaultStrategy 新故事选人策略(natural|manual|list|pooled) / defaultCardMode 角色卡模式(swap|join) / includeNames 名字触发世界书 / defaultTalkativeness 新角色健谈度 / summaryKeepRecent 摘要保留最近条数 / summaryMinMessages 摘要最少消息数 / maxMessageChars 单条消息字数上限",
  client: "前端：watchIntervalMs 看戏模式间隔 / noticeMs 提示显示时长 / longPressMs 长按触发时长 / draftDebounceMs 草稿保存防抖",
};

function deepMerge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    if (k.startsWith("_")) continue;
    out[k] = v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object"
      ? deepMerge(base[k], v) : v;
  }
  return out;
}

// 兼容旧版扁平 config.json / update.config.json
function legacyFlat(c) {
  const out = {};
  if (c.port !== undefined || c.host !== undefined || c.dataDir !== undefined || c.logLevel !== undefined || c.serve !== undefined)
    out.server = { port: c.port, host: c.host, dataDir: c.dataDir, logLevel: c.logLevel, serve: c.serve };
  if (c.autoUpdate !== undefined || c.checkOnStart !== undefined || c.updateRepo !== undefined || c.updateBranch !== undefined || c.repo !== undefined || c.branch !== undefined)
    out.update = { autoUpdate: c.autoUpdate, checkOnStart: c.checkOnStart, repo: c.updateRepo ?? c.repo, branch: c.updateBranch ?? c.branch };
  for (const s of Object.values(out)) for (const k of Object.keys(s)) if (s[k] === undefined) delete s[k];
  return out;
}

export function loadConfig(root) {
  let cfg = structuredClone(DEFAULTS);
  for (const name of ["update.config.json", "config.json"]) {
    const p = join(root, name);
    if (!existsSync(p)) continue;
    try {
      const raw = JSON.parse(readFileSync(p, "utf8"));
      cfg = deepMerge(cfg, legacyFlat(raw));
      cfg = deepMerge(cfg, raw);
    } catch (e) {
      if (name === "config.json") throw new Error(`config.json 不是合法 JSON：${e.message}`);
    }
  }
  if (process.env.PORT) cfg.server.port = Number(process.env.PORT);
  if (process.env.HOST) cfg.server.host = process.env.HOST;
  return cfg;
}

export function validateConfig(cfg) {
  const errs = [];
  const num = (v, lo, hi, name) => { if (!Number.isFinite(v) || v < lo || v > hi) errs.push(`${name} 应在 ${lo}–${hi}：${v}`); };
  num(cfg.server.port, 1, 65535, "server.port");
  if (!["debug", "info", "warn", "error"].includes(cfg.server.logLevel)) errs.push(`server.logLevel 不合法：${cfg.server.logLevel}`);
  num(cfg.update.intervalHours, 0, 24 * 30, "update.intervalHours");
  num(cfg.api.defaultTemperature, 0, 2, "api.defaultTemperature");
  num(cfg.api.defaultMaxTokens, 64, 32000, "api.defaultMaxTokens");
  num(cfg.api.timeoutMs, 1000, 600000, "api.timeoutMs");
  num(cfg.chat.contextMessages, 1, 500, "chat.contextMessages");
  num(cfg.chat.loreScanMessages, 1, 200, "chat.loreScanMessages");
  num(cfg.chat.slotCap, 1, 64, "chat.slotCap");
  if (!["natural", "manual", "list", "pooled"].includes(cfg.chat.defaultStrategy)) errs.push(`chat.defaultStrategy 不合法：${cfg.chat.defaultStrategy}`);
  if (!["swap", "join"].includes(cfg.chat.defaultCardMode)) errs.push(`chat.defaultCardMode 不合法：${cfg.chat.defaultCardMode}`);
  num(cfg.chat.defaultTalkativeness, 0, 100, "chat.defaultTalkativeness");
  num(cfg.client.watchIntervalMs, 500, 3600000, "client.watchIntervalMs");
  return errs;
}

#!/usr/bin/env node
// 配置生成器（install.sh 调用，也可手动运行）：
// - API 节点敏感配置 → .env（Key 只进这里，权限 600，已在 .gitignore）
// - 全部可控功能参数 → config.json（已存在只补缺失项，不覆盖；模板 config.example.json）
// - 同步生成 server/src/app-config.ts 与 client/src/app-config.ts，
//   让服务端/前端代码实际读取 config.json 的值（改 config.json 后重跑本脚本或重启即生效）。
// 输入环境变量：API_BASE_URL/API_KEY/API_MODEL/API_TEMPERATURE/API_MAX_TOKENS/PORT 等。
import { existsSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULTS, COMMENTS, loadConfig, validateConfig } from "./config.mjs";

const root = resolve(process.env.INSTALL_DIR || join(dirname(fileURLToPath(import.meta.url)), ".."));
const env = process.env;
function fail(msg) { console.error(`[configure] 错误：${msg}`); process.exit(1); }

// ---- 现有 config.json（只补缺失）+ 环境变量覆盖默认值 ----
let existing = {};
const cfgPath = join(root, "config.json");
if (existsSync(cfgPath)) {
  try { existing = JSON.parse(readFileSync(cfgPath, "utf8")); }
  catch { fail("config.json 不是合法 JSON，请修正后重跑（未做任何覆盖）"); }
}
// 先以现有配置为准加载（含旧扁平格式兼容），再把缺失项补齐写回
let cfg;
try { cfg = loadConfig(root); } catch (e) { fail(e.message); }
if (env.PORT) cfg.server.port = Number(env.PORT);
if (env.API_BASE_URL) cfg.api.defaultBaseUrl = env.API_BASE_URL.trim().replace(/\/+$/, "");
if (env.API_MODEL) cfg.api.defaultModel = env.API_MODEL.trim();
if (env.API_TEMPERATURE) cfg.api.defaultTemperature = Number(env.API_TEMPERATURE);
if (env.API_MAX_TOKENS) cfg.api.defaultMaxTokens = Number(env.API_MAX_TOKENS);
if (env.DATA_DIR) cfg.server.dataDir = env.DATA_DIR;
if (env.LOG_LEVEL) cfg.server.logLevel = env.LOG_LEVEL;
if (env.AUTO_UPDATE) cfg.update.autoUpdate = env.AUTO_UPDATE !== "false";
if (env.CHECK_ON_START) cfg.update.checkOnStart = env.CHECK_ON_START !== "false";

// ---- 校验 API 配置 ----
const baseUrl = cfg.api.defaultBaseUrl;
if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(baseUrl)) fail(`接口地址格式不正确：${baseUrl}`);
if (!cfg.api.defaultModel) fail("模型名不能为空");
const errs = validateConfig(cfg);
if (errs.length) fail(errs.join("；"));

// ---- 写 config.json（带每节 _comment 说明）----
const out = {};
for (const section of Object.keys(DEFAULTS)) {
  out[section] = { _comment: COMMENTS[section], ...cfg[section] };
}
writeFileSync(cfgPath, JSON.stringify(out, null, 2) + "\n");
mkdirSync(join(root, cfg.server.dataDir), { recursive: true });
console.log(`[configure] config.json 已就绪（端口 ${cfg.server.port}，数据目录 ${cfg.server.dataDir}，自动更新 ${cfg.update.autoUpdate ? "开" : "关"}，上下文 ${cfg.chat.contextMessages} 条）`);

// ---- 写 .env（敏感：Key；保留已有未覆盖键）----
const envPath = join(root, ".env");
const prev = {};
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) prev[m[1]] = m[2];
  }
}
const merged = {
  ...prev,
  API_BASE_URL: baseUrl, API_MODEL: cfg.api.defaultModel,
  API_TEMPERATURE: String(cfg.api.defaultTemperature),
  API_MAX_TOKENS: String(cfg.api.defaultMaxTokens),
};
if (env.API_KEY) merged.API_KEY = env.API_KEY.trim();
else if (!merged.API_KEY) merged.API_KEY = "";
writeFileSync(envPath, "# API 节点配置（install.sh 生成；含密钥，勿提交到仓库）\n" +
  Object.entries(merged).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
try { chmodSync(envPath, 0o600); } catch {}
console.log(`[configure] API 配置已写入 .env（接口 ${baseUrl}，模型 ${cfg.api.defaultModel}，Key ${merged.API_KEY ? "已设置 ••••" + merged.API_KEY.slice(-4) : "未设置"}）`);

// ---- 生成代码侧配置（server/client 实际引用）----
const banner = "// 由 scripts/configure.mjs 从 config.json 生成，请勿手改；改 config.json 后重跑 configure。\n";
writeFileSync(join(root, "server/src/app-config.ts"),
  banner + `export const APP_CONFIG = ${JSON.stringify({ api: cfg.api, chat: cfg.chat }, null, 2)} as const;\n`);
writeFileSync(join(root, "client/src/app-config.ts"),
  banner + `export const APP_CONFIG = ${JSON.stringify({ api: cfg.api, chat: cfg.chat, client: cfg.client }, null, 2)} as const;\n`);
console.log("[configure] 已同步 server/src/app-config.ts 与 client/src/app-config.ts");

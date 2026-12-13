#!/usr/bin/env node
// 启动入口：按 config.json 先自动检查/应用更新，再常驻 serve；运行中按 update.intervalHours 定时复查。
import { spawn, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cfg = loadConfig(root);

function checkUpdate() {
  const args = [join(root, "scripts", "update.mjs")];
  if (!cfg.update.autoUpdate) args.push("--check");
  const r = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (r.status !== 0) console.error("[start] 自动更新未成功（见上方日志），继续运行现有版本。");
}
if (cfg.update.checkOnStart) checkUpdate();
else console.log("[start] config.json update.checkOnStart=false，跳过启动时更新检查。");

if (cfg.update.intervalHours > 0) {
  setInterval(checkUpdate, cfg.update.intervalHours * 3600 * 1000).unref?.();
  console.log(`[start] 每 ${cfg.update.intervalHours} 小时自动检查更新。`);
}
if (!cfg.server.serve) {
  console.log("[start] config.json server.serve=false，不启动 HTTP 服务。完整应用需 Muse 空间运行时（见 README）。");
} else {
  const child = spawn(process.execPath, [join(root, "scripts", "serve.mjs")], { stdio: "inherit" });
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => child.kill(sig));
  child.on("exit", (code) => process.exit(code ?? 0));
}

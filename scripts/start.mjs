#!/usr/bin/env node
// 启动入口：先按 update.config.json 自动检查/应用更新，再提示运行方式。
// checkOnStart=false 时跳过检查；autoUpdate=false 时只报告不应用。
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let config = { checkOnStart: true, autoUpdate: true };
try { config = { ...config, ...JSON.parse(readFileSync(join(root, "update.config.json"), "utf8")) }; } catch {}

if (config.checkOnStart) {
  const args = [join(root, "scripts", "update.mjs")];
  if (!config.autoUpdate) args.push("--check");
  const r = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (r.status !== 0) console.error("[start] 自动更新未成功（见上方日志），继续启动现有版本。");
} else {
  console.log("[start] checkOnStart=false，跳过启动时更新检查。");
}
console.log("[start] 本项目是 Muse 空间源码，完整运行需 Muse 空间运行时（见 README「运行方式」）。");

#!/usr/bin/env node
// 零依赖常驻服务入口（systemd 服务跑的就是它，经 scripts/start.mjs 先做更新检查）。
// 读 config.json（端口/主机/数据目录/日志级别）与 .env（API 节点配置，仅报告是否已配置，绝不输出 Key）。
// 若 client/dist 已构建则托管静态文件；否则返回状态页。完整应用运行仍需 Muse 空间运行时，见 README。
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(join(dirname(fileURLToPath(import.meta.url)), ".."));
import { loadConfig } from "./config.mjs";
const cfgAll = loadConfig(root);
const cfg = cfgAll.server;
const port = cfg.port;
const host = cfg.host;
const distDir = join(root, "client", "dist");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon" };

function status() {
  let version = "unknown";
  try { version = JSON.parse(readFileSync(join(root, "version.json"), "utf8")).version; } catch {}
  return {
    ok: true, name: "qqbot-ayasanko", version,
    apiConfigured: Boolean(process.env.API_KEY),
    apiBaseUrl: process.env.API_BASE_URL || null,
    apiModel: process.env.API_MODEL || null,
    note: "完整应用需 Muse 空间运行时；本服务为部署占位/健康检查与静态托管，见 README。",
  };
}

const server = createServer((req, res) => {
  const url = decodeURIComponent((req.url || "/").split("?")[0]);
  if (url === "/health" || url === "/api/status") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify(status(), null, 2));
  }
  if (existsSync(distDir)) {
    const rel = normalize(url === "/" ? "index.html" : url.slice(1));
    const file = join(distDir, rel);
    if (file.startsWith(distDir) && existsSync(file) && statSync(file).isFile()) {
      res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
      return res.end(readFileSync(file));
    }
    const index = join(distDir, "index.html");
    if (existsSync(index)) {
      res.writeHead(200, { "content-type": MIME[".html"] });
      return res.end(readFileSync(index));
    }
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><meta charset="utf-8"><title>qqbot-ayasanko</title><h1>qqbot-ayasanko 服务运行中</h1><p>健康检查：<a href="/health">/health</a></p><p>完整应用需 Muse 空间运行时，见仓库 README。</p>`);
});
server.listen(port, host, () => {
  console.log(`[serve] qqbot-ayasanko 监听 http://${host}:${port}（API 配置${process.env.API_KEY ? "已设置" : "未设置"}，日志级别 ${cfg.logLevel}）`);
});
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(() => process.exit(0)));

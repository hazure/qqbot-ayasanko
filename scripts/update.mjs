#!/usr/bin/env node
// AI 角色群聊 — 全自动更新器（零依赖，Node >= 18 或 Bun 均可运行）
//
// 机制：
//   1. 从 GitHub 仓库 raw 拉取云端 version.json（版本号 + 每文件 sha256 清单）
//   2. 与本地文件逐个对比 hash，生成差异报告（新增/变更/删除/一致）
//   3. 自动下载新增/变更文件到暂存目录，逐文件校验 sha256 与云端清单一致；
//      任一不一致立即中止，本地文件原封不动（不进入替换阶段）
//   4. 备份将被覆盖/删除的旧文件到 .update-backup/<时间戳>/，再原子替换
//   5. 更新后全量复核 hash；复核失败自动从备份回滚
//   6. 只动清单内文件：用户数据（*.db、.env*、本地配置）永不触碰
//
// 用法：
//   node scripts/update.mjs            # 检查并自动更新（默认）
//   node scripts/update.mjs --check    # 只检查并输出差异报告，不改文件
//   node scripts/update.mjs --force    # 版本相同也强制按清单修复差异文件
//   node scripts/update.mjs --base-url <url>   # 自定义清单源（测试/镜像用，支持 file://）
//   node scripts/update.mjs --dir <path>       # 指定项目根目录（默认脚本上级目录）
//
// 配置：update.config.json（repo / branch / autoUpdate / checkOnStart），
//       环境变量 UPDATE_REPO / UPDATE_BRANCH / UPDATE_BASE_URL 可覆盖。

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, rmSync, copyFileSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };

const root = resolve(opt("--dir") || join(dirname(fileURLToPath(import.meta.url)), ".."));
const checkOnly = has("--check");
const force = has("--force");

// ---------- 配置 ----------
const { loadConfig } = await import("./config.mjs");
const config = loadConfig(root).update; // config.json 的 update 节（兼容旧 update.config.json）
const repo = process.env.UPDATE_REPO || config.repo;
const branch = process.env.UPDATE_BRANCH || config.branch;
const baseUrl = (opt("--base-url") || process.env.UPDATE_BASE_URL ||
  `https://raw.githubusercontent.com/${repo}/${branch}`).replace(/\/$/, "");

// ---------- 工具 ----------
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const log = (...a) => console.log("[update]", ...a);

// 路径安全：清单路径必须是项目内的相对路径，且绝不碰用户数据/密钥
function safeRel(p) {
  if (typeof p !== "string" || !p || p.startsWith("/") || p.includes("\\")) return false;
  const parts = p.split("/");
  if (parts.some((s) => s === ".." || s === "" || s === ".git" || s === "node_modules")) return false;
  const base = parts[parts.length - 1];
  if ((/^\.env/.test(base) && base !== ".env.example") || /\.(db|sqlite|sqlite3|log)$/.test(base)) return false;
  if (p === "config.json" || base === "app-config.ts") return false; // 本地配置与生成文件，更新永不触碰
  if (p === "version.json") return false; // 清单本身最后单独写入
  return true;
}

async function fetchBytes(url) {
  if (url.startsWith("file://")) return readFileSync(fileURLToPath(url));
  const res = await fetch(url, { headers: { "user-agent": "qqbot-ayasanko-updater" } });
  if (!res.ok) throw new Error(`下载失败 ${res.status}: ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function localHash(rel) {
  const p = join(root, rel);
  if (!existsSync(p) || !statSync(p).isFile()) return null;
  return sha256(readFileSync(p));
}

function readLocalManifest() {
  try { return JSON.parse(readFileSync(join(root, "version.json"), "utf8")); }
  catch { return { version: "0.0.0", files: {} }; }
}

function diffReport(local, remote) {
  const added = [], changed = [], removed = [], same = [];
  for (const [rel, hash] of Object.entries(remote.files)) {
    const lh = localHash(rel);
    if (lh === null) added.push(rel);
    else if (lh !== hash) changed.push(rel);
    else same.push(rel);
  }
  for (const rel of Object.keys(local.files || {})) {
    if (!(rel in remote.files) && existsSync(join(root, rel))) removed.push(rel);
  }
  return { added, changed, removed, same };
}

function printReport(localVer, remoteVer, d) {
  log(`本地版本 ${localVer} → 云端版本 ${remoteVer}`);
  log(`差异：新增 ${d.added.length}，变更 ${d.changed.length}，删除 ${d.removed.length}，一致 ${d.same.length}`);
  for (const p of d.added) log(`  + 新增 ${p}`);
  for (const p of d.changed) log(`  ~ 变更 ${p}`);
  for (const p of d.removed) log(`  - 删除 ${p}`);
}

function cmpVer(a, b) {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
}

// ---------- 主流程 ----------
async function main() {
  log(`清单源：${baseUrl}/version.json`);
  const remote = JSON.parse((await fetchBytes(`${baseUrl}/version.json`)).toString("utf8"));
  if (!remote.version || typeof remote.files !== "object") throw new Error("云端 version.json 格式不正确");
  for (const rel of Object.keys(remote.files)) {
    if (!safeRel(rel)) throw new Error(`云端清单含不安全路径，已中止：${rel}`);
    if (!/^[0-9a-f]{64}$/.test(remote.files[rel])) throw new Error(`云端清单 hash 不合法：${rel}`);
  }

  const local = readLocalManifest();
  const d = diffReport(local, remote);
  printReport(local.version, remote.version, d);

  const hasDiff = d.added.length + d.changed.length + d.removed.length > 0;
  if (!hasDiff) { log("已是最新，本地与云端 hash 全部一致。"); return { updated: false, diff: d }; }
  if (cmpVer(remote.version, local.version) <= 0 && !force) {
    log("云端版本不高于本地（且未加 --force），不自动更新。如需按清单修复差异文件请加 --force。");
    return { updated: false, diff: d };
  }
  if (checkOnly) { log("--check 模式：仅报告，不修改任何文件。"); return { updated: false, diff: d }; }
  if (!config.autoUpdate && !force) { log("config.json 中 update.autoUpdate=false，已跳过自动更新。"); return { updated: false, diff: d }; }

  // 1) 下载到暂存目录并逐文件校验（此阶段不碰本地文件）
  const staging = join(root, ".update-staging");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    for (const rel of [...d.added, ...d.changed]) {
      const buf = await fetchBytes(`${baseUrl}/${rel.split("/").map(encodeURIComponent).join("/")}`);
      const h = sha256(buf);
      if (h !== remote.files[rel]) {
        throw new Error(`hash 校验失败，已中止更新（本地未改动）：${rel}\n  期望 ${remote.files[rel]}\n  实际 ${h}`);
      }
      const dest = join(staging, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, buf);
      log(`  ↓ 已下载并校验 ${rel}`);
    }
  } catch (e) {
    rmSync(staging, { recursive: true, force: true });
    throw e;
  }

  // 2) 备份旧文件
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = join(root, ".update-backup", stamp);
  mkdirSync(backup, { recursive: true });
  const backedUp = [];
  for (const rel of [...d.changed, ...d.removed]) {
    const src = join(root, rel);
    if (!existsSync(src)) continue;
    const dest = join(backup, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    backedUp.push(rel);
  }
  log(`旧版已备份到 .update-backup/${stamp}/（${backedUp.length} 个文件）`);

  // 3) 原子替换 + 删除已移除文件 + 写新清单
  try {
    for (const rel of [...d.added, ...d.changed]) {
      const dest = join(root, rel);
      mkdirSync(dirname(dest), { recursive: true });
      renameSync(join(staging, rel), dest); // 同文件系统内 rename 为原子操作
    }
    for (const rel of d.removed) rmSync(join(root, rel), { force: true });
    writeFileSync(join(root, "version.json"), JSON.stringify(remote, null, 2) + "\n");
  } catch (e) {
    log(`替换阶段出错，正在回滚：${e.message}`);
    rollback(backup, backedUp, d.added);
    throw e;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }

  // 4) 更新后全量复核
  const after = diffReport(remote, remote);
  const bad = [...after.added, ...after.changed];
  if (bad.length) {
    log(`更新后复核失败（${bad.join(", ")}），正在回滚到旧版…`);
    rollback(backup, backedUp, d.added);
    writeFileSync(join(root, "version.json"), JSON.stringify(local, null, 2) + "\n");
    throw new Error("更新后 hash 复核失败，已回滚。");
  }
  log(`更新完成：${local.version} → ${remote.version}，全量 hash 复核通过（${after.same.length} 个文件与云端一致）。`);
  return { updated: true, diff: d };
}

function rollback(backup, backedUp, added) {
  for (const rel of backedUp) {
    const dest = join(root, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(backup, rel), dest);
  }
  for (const rel of added) rmSync(join(root, rel), { force: true });
  log("已回滚到更新前状态。");
}

main().catch((e) => { console.error("[update] 失败：", e.message); process.exit(1); });

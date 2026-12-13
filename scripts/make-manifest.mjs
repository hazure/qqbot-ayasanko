#!/usr/bin/env node
// 生成 version.json：版本号 + 仓库内每个发布文件的 sha256 清单。
// 发布新版前运行：node scripts/make-manifest.mjs [版本号]
// 不传版本号则用 package.json 的 version。清单随代码一起提交到 GitHub，
// 更新器（scripts/update.mjs）靠它对比本地与云端差异并校验下载完整性。

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(process.argv[3] || join(dirname(fileURLToPath(import.meta.url)), ".."));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = process.argv[2] || pkg.version;

const EXCLUDE_DIRS = new Set([".git", "node_modules", "dist", "dist-cvm", ".update-staging", ".update-backup", ".harness", "audits", ".space-build", ".space-build-cvm", ".bun-cache"]);
const EXCLUDE_FILE = /(^\.env(?!\.example$)|\.(db|sqlite|sqlite3|log|tsbuildinfo.*)$|^\.DS_Store$|^config\.json$|^app-config\.ts$)/;

const files = {};
function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const rel = relative(root, p).split(sep).join("/");
    if (statSync(p).isDirectory()) {
      if (!EXCLUDE_DIRS.has(name)) walk(p);
    } else {
      if (rel === "version.json" || EXCLUDE_FILE.test(name)) continue;
      files[rel] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  }
}
walk(root);

const manifest = { name: pkg.name, version, generatedAt: new Date().toISOString(), files };
writeFileSync(join(root, "version.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`version.json 已生成：版本 ${version}，共 ${Object.keys(files).length} 个文件。`);

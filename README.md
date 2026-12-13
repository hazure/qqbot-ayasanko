# AI 角色群聊

一个多 AI 角色群聊应用：所有角色共享同一段聊天记录，每轮按调度策略选出一位角色发言，只把当前发言者的角色卡临时注入模型（Swap 模式），回复写回共享记录。复杂度藏在后台导演台，界面是 QQ 群聊式的极简入口：选故事 → 直接说话 → 点头像换人。

## 功能

- **自己设计故事**：场景、1–8 张角色卡（描述/性格/场景/说话示例/状态）、开场白、可选世界书
- **选人策略**：Natural Order（提及优先 + 按健谈度抢话）、List Order 轮流、Pooled Order、Manual 手动指定（点头像让 TA 说话 / 单独聊聊 / 静音）
- **Swap / Join 角色卡注入**：默认 Swap 防串味；Join 合并全员角色卡（有混淆风险）
- **世界书**：角色 Lore 全员扫描、Chat Lore 优先级最高、按 Insertion Order 合并、Include Names 开关
- **看戏模式**（默认关）、剧情提示、长按回退、整批重生成、上下文自动摘要压缩
- **自定义 API**：OpenAI 兼容接口，多套配置（Base URL / 密钥 / 模型 / 温度 / 最大 token），密钥仅服务端保存、界面只显示末四位；每个故事可单独选接口，未配置时用内置模型
- **全自动更新**：见下文

## 运行方式（如实说明）

本仓库是 **Muse 空间（Space）源码**：服务端 `server/src/actions.ts` 依赖 Muse 内部运行时 SDK（`@hatch/space-sdk`，提供数据库、内置模型推理与类型化 RPC），该 SDK 不在 npm 公开分发。因此：

- 在 Muse 里作为空间导入本源码即可完整运行（`client/` + `server/` + `drizzle/` 迁移齐全）；
- 脱离 Muse 运行时**不能直接独立部署**——需要自行实现一个兼容层：为 `defineAction`/`Ctx`（`ctx.db` 为 Drizzle SQLite、`ctx.inference.complete` 为模型调用）提供等价实现，并替换客户端的 `createActionClient` 与构建脚本。配置了自定义 API 时，模型调用走你自己的 OpenAI 兼容接口，不依赖内置模型。

技术栈：Bun + TypeScript、React 19、Drizzle ORM（SQLite）、Tailwind CSS 4。

## 自动更新（全自动）

仓库内置零依赖更新器（Node ≥ 18 或 Bun 均可），机制如下：

1. **版本清单**：`version.json` 记录版本号与每个发布文件的 sha256，由 `scripts/make-manifest.mjs` 生成，随代码提交到 GitHub；
2. **检查差异**：更新器从 GitHub raw 拉取云端 `version.json`，与本地文件逐个对比 hash，输出差异报告（新增 / 变更 / 删除 / 一致）；
3. **下载校验**：自动下载新增/变更文件到暂存目录，逐文件校验 sha256 与云端清单一致；任一不一致立即中止，本地文件原封不动；
4. **备份与原子替换**：旧文件先备份到 `.update-backup/<时间戳>/`，再用原子 rename 替换，删除云端已移除的文件；
5. **更新后复核**：全量复核 hash，失败自动从备份回滚；
6. **不碰用户数据**：只动清单内文件，`*.db`、`.env*`、本地配置永不触碰，清单含不安全路径会直接拒绝。

用法：

```bash
node scripts/update.mjs           # 检查并自动更新（或 bun run update）
node scripts/update.mjs --check   # 只输出差异报告，不改文件
node scripts/update.mjs --force   # 版本相同也按清单修复差异文件
node scripts/start.mjs            # 启动入口：先自动检查更新（可配置）
```

配置在 `update.config.json`：`repo`（GitHub 仓库）、`branch`、`autoUpdate`（发现新版是否自动应用）、`checkOnStart`（启动时是否检查）。也可用环境变量 `UPDATE_REPO` / `UPDATE_BRANCH` / `UPDATE_BASE_URL` 覆盖。

发布新版（维护者）：改完代码后运行 `node scripts/make-manifest.mjs <新版本号>` 重新生成清单，连同代码一起提交推送，用户端下次检查即自动更新。

## 配置（自定义 API）

在应用内「幕后」导演台添加 API 配置：名称、Base URL（OpenAI 兼容，如 `https://api.deepseek.com/v1`）、API 密钥、模型名、温度、最大 token。可保存多套、设一套为当前生效，每个故事也能单独指定接口。密钥只保存在服务端数据库，界面仅显示末四位；仓库与更新清单中不含任何密钥。

## 目录结构

```
client/src/    前端（App.tsx 界面、api.ts 类型化 RPC 客户端）
server/src/    服务端（actions.ts 调度器核心、schema.ts 数据库结构）
drizzle/       数据库迁移
scripts/       自动更新器、清单生成、启动入口
version.json   版本 + 文件 sha256 清单
update.config.json  自动更新配置
```

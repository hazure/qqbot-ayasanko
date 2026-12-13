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


## 一键部署

```bash
curl -fsSL https://raw.githubusercontent.com/hazure/qqbot-ayasanko/main/install.sh | bash
```

脚本自动完成：检测并补齐依赖（系统包 curl/git/unzip 按 apt/dnf/yum/pacman/apk 安装；缺 Bun/Node≥18 时自动装 Bun 到用户目录；再装项目依赖）→ 交互询问 API 节点配置（接口地址 / API Key / 模型 / 温度 / 最大输出 / 端口，带默认值与校验）→ 生成配置 → 按权限生成 systemd 服务并自启运行：

- **root**：系统级服务 `/etc/systemd/system/qqbot-ayasanko.service`，`systemctl enable --now`；
- **非 root**：用户级服务 `~/.config/systemd/user/qqbot-ayasanko.service`，`systemctl --user enable --now` 并尝试 `loginctl enable-linger`（注销后继续运行）；
- 无 systemd 时降级 nohup 后台启动。重复运行幂等，不覆盖已有配置与数据。

全程显示**具体进度值**（不是转圈动画）：整体百分比 + ASCII 进度条 + 当前步骤，如 `[########------------] 40% (3/9) 运行时 · 下载 Bun 13.4 MB/32.0 MB 42% · 速度 8.0 MB/s · 已用时 2s`。9 步按权重推进（环境检测/系统包/运行时/获取项目/项目依赖/API 配置/生成配置/服务安装/启动验证）；下载显示已下载/总大小/速度，包管理器与 git 解析其输出的百分比，解析不到时保持真实进度、显示当前阶段与持续增长的已用时（不用假进度）；失败时报卡在百分之几、第几步；结束汇总每步耗时与总耗时。进度行按终端宽度截断，窄屏（如手机 Termux）自动缩短进度条、只留百分比+步骤+已用时，不超宽换行叠印；重绘节流至多 4 次/秒。终端下原地刷新，管道模式逐行打印。子命令 60 秒无输出会提示可能网络慢并显示其真实输出尾部；项目依赖（bun/npm install）默认源停滞 120 秒或失败时自动换 npmmirror 镜像重试（可用 `INSTALL_STALL_WARN_SECONDS` / `INSTALL_DEPS_STALL_KILL_SECONDS` / `INSTALL_DEPS_TIMEOUT_SECONDS` 调整）。先看效果可跑 `bash install.sh --progress-demo`（模拟数据，不改动系统）；`INSTALL_VERBOSE=1` 显示子命令原始输出。

非交互（自动化预填）：

```bash
API_BASE_URL=https://api.deepseek.com/v1 API_KEY=sk-xxx API_MODEL=deepseek-chat bash install.sh --non-interactive
# 参数：--dir <目录> / --skip-service / --skip-deps / --dry-run（只演练不落地）
```

### 配置分工

- **`.env`（敏感，600 权限，已 gitignore）**：API 节点配置，含 API Key，绝不进仓库。模板 `.env.example`。
- **`config.json`（全部可控功能参数，已 gitignore）**：模板 `config.example.json`，每节带 `_comment` 说明。包含服务（端口/主机/数据目录/日志级别）、自动更新（开关/启动检查/仓库/分支/定时检查间隔）、API 非敏感默认值与超时、群聊（上下文条数/世界书扫描条数/历史上限/槽位容量/默认策略/角色卡模式/健谈度/摘要参数/消息字数上限）、前端（看戏间隔/提示时长/长按/防抖）。**代码实际读取**：`scripts/*` 直接读 config.json；服务端与前端经 `scripts/configure.mjs` 同步生成的 `app-config.ts` 读取——改完 config.json 后重跑 `node scripts/configure.mjs` 并重启服务即生效（install.sh 与启动流程会自动同步/读取）。字段校验范围等结构性限制不在配置内。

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

配置在 `config.json` 的 `update` 节：`repo`、`branch`、`autoUpdate`、`checkOnStart`、`intervalHours`（运行中定时检查）。也可用环境变量 `UPDATE_REPO` / `UPDATE_BRANCH` / `UPDATE_BASE_URL` 覆盖。本地 `config.json`、`.env` 与生成的 `app-config.ts` 更新时永不触碰。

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
config.example.json  全部功能参数模板（本地 config.json 由 install.sh 生成）
install.sh     一键部署脚本
```

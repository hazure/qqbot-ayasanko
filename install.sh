#!/usr/bin/env bash
# qqbot-ayasanko 一键部署：补依赖（含软件包安装）→ 交互填 API 节点配置 → 生成 config.json
# → 按 root/非 root 生成 systemd 服务并自启运行。幂等：重复运行不破坏已有配置和数据。
# 一行命令见 README「一键部署」。参数：--dir <目录>；--non-interactive 不提问；
# --skip-service 不装服务；--skip-deps 跳过依赖安装；--dry-run 只演练。
set -u
REPO="hazure/qqbot-ayasanko"
SERVICE_NAME="qqbot-ayasanko"
BUN_URL="https://bun"".sh/install"
DRY_RUN=0; NON_INTERACTIVE=0; SKIP_SERVICE=0; SKIP_DEPS=0
INSTALL_DIR="${INSTALL_DIR:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --non-interactive|-y) NON_INTERACTIVE=1 ;;
    --skip-service) SKIP_SERVICE=1 ;;
    --skip-deps) SKIP_DEPS=1 ;;
    --dir) shift; INSTALL_DIR="${1:-}" ;;
    -h|--help) echo "用法见 README「一键部署」"; exit 0 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
  shift
done
say()  { printf '\033[1;36m[install]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[install] 警告：\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[install] 错误：\033[0m %s\n' "$*" >&2; exit 1; }
run()  { if [ "$DRY_RUN" = 1 ]; then say "[dry-run] $*"; else "$@"; fi; }
IS_ROOT=0; [ "$(id -u)" = 0 ] && IS_ROOT=1
SUDO=""
if [ "$IS_ROOT" = 0 ] && command -v sudo >/dev/null 2>&1; then SUDO="sudo"; fi
PKG=""
for p in apt-get dnf yum pacman apk; do command -v "$p" >/dev/null 2>&1 && { PKG="$p"; break; }; done
say "环境：$([ "$IS_ROOT" = 1 ] && echo 'root（系统级服务）' || echo '非 root（用户级服务）')，包管理器 ${PKG:-无}，sudo ${SUDO:-无}$([ "$DRY_RUN" = 1 ] && echo '，dry-run 演练模式')"
pkg_install() {
  [ $# -eq 0 ] && return 0
  if [ -z "$PKG" ]; then warn "没有可用包管理器，跳过系统包：$*"; return 0; fi
  if [ "$IS_ROOT" = 0 ] && [ -z "$SUDO" ]; then warn "非 root 且无 sudo，跳过系统包：$*（降级用户目录安装）"; return 0; fi
  say "安装系统包：$*"
  case "$PKG" in
    apt-get) run $SUDO apt-get update -qq && run $SUDO apt-get install -y -qq "$@" ;;
    dnf) run $SUDO dnf install -y -q "$@" ;;
    yum) run $SUDO yum install -y -q "$@" ;;
    pacman) run $SUDO pacman -Sy --noconfirm "$@" ;;
    apk) run $SUDO apk add --no-cache "$@" ;;
  esac || warn "系统包安装未完全成功：$*（继续）"
}
if [ "$SKIP_DEPS" = 0 ]; then
  MISSING=""
  for c in curl git unzip; do command -v "$c" >/dev/null 2>&1 || MISSING="$MISSING $c"; done
  # shellcheck disable=SC2086
  [ -n "$MISSING" ] && pkg_install $MISSING ca-certificates
  [ -z "$MISSING" ] && say "系统包齐全（curl/git/unzip）"
fi
export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
export PATH="$BUN_INSTALL/bin:$HOME/.local/bin:$PATH"
RUNTIME=""
if command -v bun >/dev/null 2>&1; then RUNTIME="bun"
elif command -v node >/dev/null 2>&1 && [ "$(node -e 'console.log(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)" -ge 18 ]; then RUNTIME="node"; fi
if [ -z "$RUNTIME" ] && [ "$SKIP_DEPS" = 0 ]; then
  say "未检测到 Bun / Node≥18，自动安装 Bun（官方脚本，装到 $BUN_INSTALL）…"
  if [ "$DRY_RUN" = 1 ]; then say "[dry-run] 下载并运行 Bun 官方安装脚本"
  else curl -fsSL "$BUN_URL" -o /tmp/bun-install.sh && bash /tmp/bun-install.sh || warn "Bun 安装失败"; fi
  command -v bun >/dev/null 2>&1 && RUNTIME="bun"
  if [ -z "$RUNTIME" ]; then
    say "改装 Node.js（包管理器）…"
    case "$PKG" in apt-get|dnf|yum|pacman|apk) pkg_install nodejs npm ;; esac
    command -v node >/dev/null 2>&1 && RUNTIME="node"
  fi
fi
[ -n "$RUNTIME" ] || die "没有可用运行时（需要 Bun 或 Node≥18），请手动安装后重跑"
say "运行时：$RUNTIME $($RUNTIME --version 2>/dev/null)"

# ---------- 定位/获取项目 ----------
if [ -z "$INSTALL_DIR" ]; then
  if [ -f "./package.json" ] && grep -q '"qqbot-ayasanko"' ./package.json 2>/dev/null; then
    INSTALL_DIR="$(pwd)"
  elif [ "$IS_ROOT" = 1 ]; then INSTALL_DIR="/opt/$SERVICE_NAME"
  else INSTALL_DIR="$HOME/$SERVICE_NAME"; fi
fi
if [ ! -f "$INSTALL_DIR/package.json" ]; then
  say "克隆项目到 $INSTALL_DIR …"
  run git clone --depth 1 "https://github.com/$REPO.git" "$INSTALL_DIR" \
    || die "克隆失败（检查网络/git），或先手动克隆后在仓库目录内运行本脚本"
elif [ -d "$INSTALL_DIR/.git" ] && [ "$DRY_RUN" = 0 ]; then
  say "已有项目目录，拉取最新代码（不覆盖本地配置/数据）…"
  git -C "$INSTALL_DIR" pull --ff-only 2>/dev/null || warn "git pull 未成功，继续用现有代码"
fi
say "安装目录：$INSTALL_DIR"

# ---------- 项目依赖 ----------
if [ "$SKIP_DEPS" = 0 ]; then
  say "安装项目依赖…"
  if [ "$RUNTIME" = bun ]; then (cd "$INSTALL_DIR" && run bun install) || warn "bun install 未成功"
  else (cd "$INSTALL_DIR" && run npm install --no-audit --no-fund) || warn "npm install 未成功"; fi
fi

# ---------- API 节点配置（交互 / 环境变量预填）----------
ask() { # ask 变量名 提示 默认值 [secret]
  local var="$1" prompt="$2" def="$3" secret="${4:-}" val=""
  val="$(printenv "$var" 2>/dev/null || true)"
  if [ -z "$val" ] && [ "$NON_INTERACTIVE" = 0 ] && [ -r /dev/tty ]; then
    if [ "$secret" = secret ]; then
      printf '%s（回车保留已有/留空）: ' "$prompt" > /dev/tty; read -rs val < /dev/tty; printf '\n' > /dev/tty
    else
      printf '%s [%s]: ' "$prompt" "$def" > /dev/tty; read -r val < /dev/tty
    fi
  fi
  [ -z "$val" ] && val="$def"
  export "$var=$val"
}
say "配置 API 节点（OpenAI 兼容接口；回车用默认值，Key 只写本地 .env，绝不进仓库）"
ask API_BASE_URL "接口地址 Base URL" "https://api.deepseek.com/v1"
ask API_KEY "API Key" "" secret
ask API_MODEL "模型名" "deepseek-chat"
ask API_TEMPERATURE "温度（0-2）" "0.8"
ask API_MAX_TOKENS "最大输出 token（64-32000）" "800"
ask PORT "服务端口" "3000"

if [ "$DRY_RUN" = 1 ]; then
  say "[dry-run] 将写入 $INSTALL_DIR/.env（API 配置，600 权限）与 config.json（端口 $PORT 等功能配置）"
else
  INSTALL_DIR="$INSTALL_DIR" "$RUNTIME" "$INSTALL_DIR/scripts/configure.mjs" || die "配置生成失败（见上方错误）"
fi

# ---------- systemd 服务：root 系统级 / 非 root 用户级 ----------
RUNTIME_BIN="$(command -v "$RUNTIME")"
WANTED_BY="default.target"; [ "$IS_ROOT" = 1 ] && WANTED_BY="multi-user.target"
UNIT_CONTENT="[Unit]
Description=qqbot-ayasanko AI role group chat
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$INSTALL_DIR
EnvironmentFile=-$INSTALL_DIR/.env
ExecStart=$RUNTIME_BIN $INSTALL_DIR/scripts/start.mjs
Restart=on-failure
RestartSec=3
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=$WANTED_BY
"

if [ "$SKIP_SERVICE" = 1 ]; then
  say "已跳过服务安装（--skip-service）。手动启动：cd $INSTALL_DIR && $RUNTIME scripts/start.mjs"
elif ! command -v systemctl >/dev/null 2>&1; then
  warn "无 systemd，降级为 nohup 后台启动"
  if [ "$DRY_RUN" = 1 ]; then say "[dry-run] nohup $RUNTIME_BIN scripts/start.mjs &"
  else
    (cd "$INSTALL_DIR" && set -a && [ -f .env ] && . ./.env; set +a; nohup "$RUNTIME_BIN" scripts/start.mjs > "$INSTALL_DIR/nohup.log" 2>&1 &)
    say "已后台启动，日志 $INSTALL_DIR/nohup.log"
  fi
elif [ "$IS_ROOT" = 1 ]; then
  UNIT_PATH="/etc/systemd/system/$SERVICE_NAME.service"
  say "生成系统级服务 $UNIT_PATH 并 enable + start…"
  if [ "$DRY_RUN" = 1 ]; then printf '%s\n' "$UNIT_CONTENT" | sed 's/^/    /'; say "[dry-run] systemctl daemon-reload && systemctl enable --now $SERVICE_NAME"
  else
    printf '%s\n' "$UNIT_CONTENT" > "$UNIT_PATH"
    systemctl daemon-reload
    systemctl enable --now "$SERVICE_NAME" || warn "服务启动未成功，看日志：journalctl -u $SERVICE_NAME -n 50"
    systemctl --no-pager --lines=0 status "$SERVICE_NAME" || true
  fi
else
  UNIT_DIR="$HOME/.config/systemd/user"
  UNIT_PATH="$UNIT_DIR/$SERVICE_NAME.service"
  say "生成用户级服务 $UNIT_PATH 并 enable + start…"
  if [ "$DRY_RUN" = 1 ]; then printf '%s\n' "$UNIT_CONTENT" | sed 's/^/    /'; say "[dry-run] systemctl --user daemon-reload && systemctl --user enable --now $SERVICE_NAME && loginctl enable-linger $USER"
  else
    mkdir -p "$UNIT_DIR"
    printf '%s\n' "$UNIT_CONTENT" > "$UNIT_PATH"
    systemctl --user daemon-reload 2>/dev/null || warn "用户级 systemd 不可用，可手动启动：cd $INSTALL_DIR && $RUNTIME scripts/start.mjs"
    systemctl --user enable --now "$SERVICE_NAME" 2>/dev/null || warn "服务启动未成功，看日志：journalctl --user -u $SERVICE_NAME -n 50"
    loginctl enable-linger "$USER" 2>/dev/null || warn "enable-linger 未成功（可让管理员执行 sudo loginctl enable-linger $USER），否则注销后服务会停"
    systemctl --user --no-pager --lines=0 status "$SERVICE_NAME" 2>/dev/null || true
  fi
fi

say "完成。目录 $INSTALL_DIR，端口 $PORT，健康检查 http://127.0.0.1:$PORT/health"
say "改 API 配置：编辑 $INSTALL_DIR/.env 后重启服务；改功能配置：编辑 $INSTALL_DIR/config.json"

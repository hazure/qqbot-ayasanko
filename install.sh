#!/usr/bin/env bash
# qqbot-ayasanko 一键部署：补依赖（含软件包安装）→ 交互填 API 节点配置 → 生成 config.json
# → 按 root/非 root 生成 systemd 服务并自启运行。幂等：重复运行不破坏已有配置和数据。
# 全程显示具体进度值：整体百分比 + 进度条 + 当前步骤（i/N），下载显示已下载/总大小/速度，
# 包管理器/依赖安装解析其输出的百分比（解析不到则显示阶段与已用时），结束汇总每步耗时。
# TTY 下原地刷新；非 TTY（curl | bash 管道）逐行打印百分比变化，不依赖光标动画。
# 一行命令见 README「一键部署」。参数：--dir <目录>；--non-interactive 不提问；
# --skip-service 不装服务；--skip-deps 跳过依赖安装；--dry-run 只演练；
# --progress-demo 只演示进度展示（不改动系统）。INSTALL_VERBOSE=1 显示子命令原始输出。
set -u
REPO="hazure/qqbot-ayasanko"
SERVICE_NAME="qqbot-ayasanko"
BUN_URL="https://bun"".sh/install"
DRY_RUN=0; NON_INTERACTIVE=0; SKIP_SERVICE=0; SKIP_DEPS=0; PROGRESS_DEMO=0
INSTALL_DIR="${INSTALL_DIR:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --non-interactive|-y) NON_INTERACTIVE=1 ;;
    --skip-service) SKIP_SERVICE=1 ;;
    --skip-deps) SKIP_DEPS=1 ;;
    --progress-demo) PROGRESS_DEMO=1 ;;
    --dir) shift; INSTALL_DIR="${1:-}" ;;
    -h|--help) echo "用法见 README「一键部署」"; exit 0 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
  shift
done

# ================= 进度展示 =================
# 全部步骤及权重（合计 100），整体百分比 = 已完成权重 + 当前步权重 × 步内完成比例。
STEP_NAMES=("环境检测" "系统包" "运行时" "获取项目" "项目依赖" "API 节点配置" "生成配置" "服务安装" "启动验证")
STEP_WEIGHTS=(5 15 20 15 20 5 5 10 5)
STEP_TOTAL=${#STEP_NAMES[@]}
STEP_DURATIONS=(); STEP_STATUS=()
CUR_STEP=0; CUR_PCT=0; STEP_START_PCT=0; STEP_START_TS=0; INSTALL_START_TS=$(date +%s)
IS_TTY=0; [ -t 1 ] && IS_TTY=1
LAST_RENDER_KEY=""
C1=""; C2=""; CW=""; CR=""; CG=""
if [ "$IS_TTY" = 1 ]; then C1=$'\033[1;36m'; C2=$'\033[1;33m'; CW=$'\033[1;31m'; CG=$'\033[1;32m'; CR=$'\033[0m'; fi

fmt_dur() { local s=$1; if [ "$s" -ge 60 ]; then printf '%dm%02ds' $((s/60)) $((s%60)); else printf '%ds' "$s"; fi; }
human_bytes() { awk -v b="$1" 'BEGIN{ split("B KB MB GB",u," "); i=1; while(b>=1024 && i<4){b/=1024;i++} printf (i==1?"%d %s":"%.1f %s"), b, u[i] }'; }
bar() { # bar 百分比 → 20 格进度条
  local pct=$1 filled=$(( $1 * 20 / 100 )) i out=""
  [ "$filled" -gt 20 ] && filled=20
  for ((i=0;i<filled;i++)); do out="${out}█"; done
  for ((i=filled;i<20;i++)); do out="${out}░"; done
  printf '%s' "$out"
}
render_progress() { # render_progress 整体百分比 子信息 [force]
  local pct=$1 sub="${2:-}" force="${3:-}" key
  [ "$pct" -gt 100 ] && pct=100; [ "$pct" -lt 0 ] && pct=0
  CUR_PCT=$pct
  local name=""; [ "$CUR_STEP" -ge 1 ] && name="${STEP_NAMES[$((CUR_STEP-1))]}"
  local line="[$(bar "$pct")] ${pct}% (${CUR_STEP}/${STEP_TOTAL}) ${name}"
  [ -n "$sub" ] && line="$line · $sub"
  if [ "$IS_TTY" = 1 ]; then
    printf '\r\033[K%s%s%s' "$C1" "$line" "$CR"
  else
    # 管道模式：百分比变化、或子信息中的已用时每 5 秒变化时逐行打印（不刷屏、不靠动画）
    key="$pct|$CUR_STEP|$sub"
    if [ "$force" = force ] || [ "$key" != "$LAST_RENDER_KEY" ]; then
      # 子信息只含已用时秒数时按 5 秒节流：把秒数归一化后再比较
      local norm; norm=$(printf '%s' "$key" | sed -E 's/已用时 [0-9]+s/已用时 Ns/')
      if [ "$force" = force ] || [ "$norm" != "${LAST_RENDER_NORM:-}" ] || [ $(( $(date +%s) - ${LAST_RENDER_TS:-0} )) -ge 5 ]; then
        printf '%s\n' "$line"; LAST_RENDER_NORM="$norm"; LAST_RENDER_TS=$(date +%s)
      fi
    fi
    LAST_RENDER_KEY="$key"
  fi
}
clear_progress_line() { [ "$IS_TTY" = 1 ] && printf '\r\033[K'; }
say()  { clear_progress_line; printf '%s[install]%s %s\n' "$C1" "$CR" "$*"; }
warn() { clear_progress_line; printf '%s[install] 警告：%s %s\n' "$C2" "$CR" "$*"; }
die()  {
  clear_progress_line
  local name=""; [ "$CUR_STEP" -ge 1 ] && name="${STEP_NAMES[$((CUR_STEP-1))]}"
  printf '%s[install] 错误：%s %s\n' "$CW" "$CR" "$*" >&2
  printf '%s[install] 失败于 %s%%，第 %s/%s 步「%s」，本步已用时 %s，总已用时 %s。修复后重跑本脚本即可（幂等）。%s\n' \
    "$CW" "$CUR_PCT" "$CUR_STEP" "$STEP_TOTAL" "$name" \
    "$(fmt_dur $(( $(date +%s) - STEP_START_TS )))" "$(fmt_dur $(( $(date +%s) - INSTALL_START_TS )))" "$CR" >&2
  exit 1
}
run()  { if [ "$DRY_RUN" = 1 ]; then say "[dry-run] $*"; else "$@"; fi; }

step_begin() { # step_begin 序号
  CUR_STEP=$1; STEP_START_TS=$(date +%s); STEP_START_PCT=0
  local i; for ((i=0;i<CUR_STEP-1;i++)); do STEP_START_PCT=$((STEP_START_PCT + STEP_WEIGHTS[i])); done
  render_progress "$STEP_START_PCT" "开始…" force
}
step_progress() { # step_progress 步内百分比(0-100) 子信息
  local frac=$1; [ "$frac" -gt 100 ] && frac=100; [ "$frac" -lt 0 ] && frac=0
  local w=${STEP_WEIGHTS[$((CUR_STEP-1))]}
  render_progress $(( STEP_START_PCT + w * frac / 100 )) "${2:-}"
}
step_done() { # step_done [状态说明]
  local dur=$(( $(date +%s) - STEP_START_TS )) w=${STEP_WEIGHTS[$((CUR_STEP-1))]}
  STEP_DURATIONS[$((CUR_STEP-1))]=$dur; STEP_STATUS[$((CUR_STEP-1))]="${1:-完成}"
  CUR_PCT=$((STEP_START_PCT + w))
  clear_progress_line
  printf '%s[install]%s [%s] %s%% (%s/%s) %s ✓ %s（本步 %s）\n' \
    "$CG" "$CR" "$(bar "$CUR_PCT")" "$CUR_PCT" "$CUR_STEP" "$STEP_TOTAL" \
    "${STEP_NAMES[$((CUR_STEP-1))]}" "${1:-完成}" "$(fmt_dur "$dur")"
  LAST_RENDER_KEY=""; LAST_RENDER_NORM=""
}
progress_summary() {
  local total=$(( $(date +%s) - INSTALL_START_TS )) i
  clear_progress_line
  printf '%s[install]%s [%s] 100%% (%s/%s) 全部完成，总耗时 %s\n' "$CG" "$CR" "$(bar 100)" "$STEP_TOTAL" "$STEP_TOTAL" "$(fmt_dur "$total")"
  for ((i=0;i<STEP_TOTAL;i++)); do
    printf '  %s/%s %-12s %6s  %s\n' "$((i+1))" "$STEP_TOTAL" "${STEP_NAMES[$i]}" \
      "$(fmt_dur "${STEP_DURATIONS[$i]:-0}")" "${STEP_STATUS[$i]:-完成}"
  done
}

# 子命令进度：解析输出中的百分比（apt/dnf 的 NN%、pacman/apk 的 (n/m)、git 的 Receiving objects: NN%），
# 解析不到时显示当前阶段（最后一行）+ 已用时，绝不只转圈。原始输出存日志，失败时回显尾部。
# 用法：run_with_progress 阶段名 步内起始% 步内跨度% 命令...
run_with_progress() {
  local label="$1" base=$2 span=$3; shift 3
  if [ "$DRY_RUN" = 1 ]; then say "[dry-run] $label：$*"; step_progress $((base + span)) "$label（dry-run）"; return 0; fi
  local log; log=$(mktemp "${TMPDIR:-/tmp}/qqbot-install.XXXXXX")
  local start_ts=$(date +%s) rc=1 line clean pct frac elapsed stage=""
  step_progress "$base" "$label · 已用时 0s"
  exec 3< <( "$@" </dev/null 2>&1; printf '__RC__%s\n' "$?" )
  while :; do
    if IFS= read -r -t 1 line <&3; then
      case "$line" in __RC__*) rc="${line#__RC__}"; break ;; esac
      printf '%s\n' "$line" >> "$log"
      [ "${INSTALL_VERBOSE:-0}" = 1 ] && { clear_progress_line; printf '  %s\n' "$line"; }
      clean=$(printf '%s' "$line" | sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g; s/^[[:space:]]+//; s/[[:space:]]+$//')
      [ -n "$clean" ] && stage=$(printf '%s' "$clean" | cut -c1-60)
      pct=""
      if [[ "$clean" =~ ([0-9]{1,3})% ]]; then pct=${BASH_REMATCH[1]}
      elif [[ "$clean" =~ \(([0-9]+)/([0-9]+)\) ]] && [ "${BASH_REMATCH[2]}" -gt 0 ]; then
        pct=$(( 100 * BASH_REMATCH[1] / BASH_REMATCH[2] ))
      fi
      elapsed=$(( $(date +%s) - start_ts ))
      if [ -n "$pct" ]; then
        [ "$pct" -gt 100 ] && pct=100
        frac=$(( base + span * pct / 100 ))
        step_progress "$frac" "$label ${pct}% · ${stage} · 已用时 ${elapsed}s"
      else
        # 无百分比可解析：按已用时渐近推进（上限为本段 90%），并明示阶段与已用时
        frac=$(( base + span * 90 * elapsed / (elapsed + 30) / 100 ))
        step_progress "$frac" "$label · ${stage:-处理中} · 已用时 ${elapsed}s"
      fi
    else
      local st=$?
      if [ "$st" -gt 128 ]; then
        elapsed=$(( $(date +%s) - start_ts ))
        frac=$(( base + span * 90 * elapsed / (elapsed + 30) / 100 ))
        step_progress "$frac" "$label · ${stage:-处理中} · 已用时 ${elapsed}s"
        continue
      fi
      break
    fi
  done
  exec 3<&-
  elapsed=$(( $(date +%s) - start_ts ))
  if [ "$rc" != 0 ]; then
    warn "$label 失败（退出码 $rc，已用时 ${elapsed}s），最后输出："
    tail -n 20 "$log" | sed 's/^/  /'
  else
    step_progress $((base + span)) "$label 完成 · 已用时 ${elapsed}s"
  fi
  rm -f "$log"
  return "$rc"
}

# 下载进度：轮询已下载字节，显示已下载/总大小/百分比/速度/已用时（总大小取 Content-Length，取不到则只报已下载与速度）。
# 用法：download_with_progress 阶段名 步内起始% 步内跨度% URL 目标文件
download_with_progress() {
  local label="$1" base=$2 span=$3 url="$4" dest="$5"
  if [ "$DRY_RUN" = 1 ]; then say "[dry-run] 下载 $url → $dest"; step_progress $((base + span)) "$label（dry-run）"; return 0; fi
  local total=0
  total=$(curl -fsIL --max-time 15 "$url" 2>/dev/null | tr -d '\r' | awk 'tolower($1)=="content-length:"{v=$2} END{print v+0}')
  local start_ts=$(date +%s) prev_size=0 size=0 speed=0 pct frac elapsed now
  local prev_ts=$start_ts
  curl -fsSL "$url" -o "$dest" </dev/null &
  local pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    sleep 0.5
    size=$(stat -c%s "$dest" 2>/dev/null || stat -f%z "$dest" 2>/dev/null || echo 0)
    now=$(date +%s); elapsed=$((now - start_ts))
    if [ "$now" -gt "$prev_ts" ]; then speed=$(( (size - prev_size) / (now - prev_ts) )); prev_size=$size; prev_ts=$now; fi
    if [ "$total" -gt 0 ]; then
      pct=$(( size * 100 / total )); [ "$pct" -gt 100 ] && pct=100
      frac=$(( base + span * pct / 100 ))
      step_progress "$frac" "$label $(human_bytes "$size")/$(human_bytes "$total") ${pct}% · 速度 $(human_bytes "$speed")/s · 已用时 ${elapsed}s"
    else
      frac=$(( base + span * 90 * elapsed / (elapsed + 30) / 100 ))
      step_progress "$frac" "$label 已下载 $(human_bytes "$size") · 速度 $(human_bytes "$speed")/s · 已用时 ${elapsed}s"
    fi
  done
  wait "$pid"; local rc=$?
  elapsed=$(( $(date +%s) - start_ts ))
  size=$(stat -c%s "$dest" 2>/dev/null || stat -f%z "$dest" 2>/dev/null || echo 0)
  if [ "$rc" = 0 ]; then
    step_progress $((base + span)) "$label 完成 $(human_bytes "$size") · 已用时 ${elapsed}s"
  else
    warn "$label 下载失败（退出码 $rc，已下载 $(human_bytes "$size")，已用时 ${elapsed}s）"
  fi
  return "$rc"
}

# 仅演示进度展示（模拟下载与各步推进，不改动系统）
if [ "$PROGRESS_DEMO" = 1 ]; then
  say "进度展示演示（模拟数据，不改动系统）"
  step_begin 1; sleep 0.3; step_done "环境：非 root，包管理器 apt-get"
  step_begin 2
  for p in 10 35 60 85 100; do step_progress "$p" "安装系统包 ${p}% · Setting up curl · 已用时 $((p/10))s"; sleep 0.3; done
  step_done "系统包齐全"
  step_begin 3
  total_demo=33554432
  for p in 0 18 42 67 89 100; do
    step_progress "$p" "下载 Bun $(human_bytes $((total_demo*p/100)))/$(human_bytes $total_demo) ${p}% · 速度 8.0 MB/s · 已用时 $((p/20))s"; sleep 0.3
  done
  step_done "运行时 bun 1.x"
  step_begin 4
  for p in 25 55 90 100; do step_progress "$p" "克隆项目 Receiving objects: ${p}% · 已用时 $((p/25))s"; sleep 0.25; done
  step_done "已克隆"
  step_begin 5
  for e in 1 3 6 9; do step_progress $((e*9)) "安装项目依赖 · Resolving dependencies · 已用时 ${e}s"; sleep 0.3; done
  step_progress 100 "安装项目依赖完成 · 已用时 10s"; step_done
  step_begin 6; step_progress 50 "已填 3/6 项"; sleep 0.3; step_progress 100 "已填 6/6 项"; step_done
  step_begin 7; step_progress 100 ".env + config.json 已生成"; step_done
  step_begin 8; step_progress 60 "写入用户级服务并 enable"; sleep 0.3; step_progress 100 "服务已启动"; step_done
  step_begin 9; step_progress 100 "健康检查通过"; step_done
  progress_summary
  exit 0
fi

# ================= 1/9 环境检测 =================
step_begin 1
IS_ROOT=0; [ "$(id -u)" = 0 ] && IS_ROOT=1
SUDO=""
if [ "$IS_ROOT" = 0 ] && command -v sudo >/dev/null 2>&1; then SUDO="sudo"; fi
PKG=""
for p in apt-get dnf yum pacman apk; do command -v "$p" >/dev/null 2>&1 && { PKG="$p"; break; }; done
ENV_DESC="$([ "$IS_ROOT" = 1 ] && echo 'root（系统级服务）' || echo '非 root（用户级服务）')，包管理器 ${PKG:-无}，sudo ${SUDO:-无}$([ "$DRY_RUN" = 1 ] && echo '，dry-run 演练模式')"
say "环境：$ENV_DESC"
step_done "$ENV_DESC"

# ================= 2/9 系统包 =================
step_begin 2
pkg_install() {
  [ $# -eq 0 ] && return 0
  if [ -z "$PKG" ]; then warn "没有可用包管理器，跳过系统包：$*"; return 0; fi
  if [ "$IS_ROOT" = 0 ] && [ -z "$SUDO" ]; then warn "非 root 且无 sudo，跳过系统包：$*（降级用户目录安装）"; return 0; fi
  say "安装系统包：$*"
  case "$PKG" in
    apt-get)
      run_with_progress "apt-get update" 0 30 $SUDO apt-get update
      run_with_progress "apt-get install $*" 30 70 $SUDO apt-get install -y "$@"
      ;;
    dnf)    run_with_progress "dnf install $*" 0 100 $SUDO dnf install -y "$@" ;;
    yum)    run_with_progress "yum install $*" 0 100 $SUDO yum install -y "$@" ;;
    pacman) run_with_progress "pacman -Sy $*" 0 100 $SUDO pacman -Sy --noconfirm "$@" ;;
    apk)    run_with_progress "apk add $*" 0 100 $SUDO apk add --no-cache "$@" ;;
  esac || warn "系统包安装未完全成功：$*（继续）"
}
if [ "$SKIP_DEPS" = 1 ]; then
  step_done "已跳过（--skip-deps）"
else
  MISSING=""
  for c in curl git unzip; do command -v "$c" >/dev/null 2>&1 || MISSING="$MISSING $c"; done
  if [ -n "$MISSING" ]; then
    # shellcheck disable=SC2086
    pkg_install $MISSING ca-certificates
    step_done "已补齐：$MISSING"
  else
    step_progress 100 "curl/git/unzip 齐全"
    step_done "系统包齐全（curl/git/unzip）"
  fi
fi

# ================= 3/9 运行时 =================
step_begin 3
export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
export PATH="$BUN_INSTALL/bin:$HOME/.local/bin:$PATH"
RUNTIME=""
detect_runtime() {
  RUNTIME=""
  if command -v bun >/dev/null 2>&1; then RUNTIME="bun"
  elif command -v node >/dev/null 2>&1 && [ "$(node -e 'console.log(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)" -ge 18 ]; then RUNTIME="node"; fi
}
detect_runtime
if [ -z "$RUNTIME" ] && [ "$SKIP_DEPS" = 0 ]; then
  say "未检测到 Bun / Node≥18，自动安装 Bun（官方脚本，装到 $BUN_INSTALL）…"
  if download_with_progress "下载 Bun 安装脚本" 0 20 "$BUN_URL" /tmp/bun-install.sh; then
    run_with_progress "运行 Bun 安装器（下载 Bun 本体）" 20 80 bash /tmp/bun-install.sh || warn "Bun 安装失败"
  else
    warn "Bun 安装脚本下载失败"
  fi
  detect_runtime
  if [ -z "$RUNTIME" ]; then
    say "改装 Node.js（包管理器）…"
    case "$PKG" in apt-get|dnf|yum|pacman|apk) pkg_install nodejs npm ;; esac
    detect_runtime
  fi
fi
[ -n "$RUNTIME" ] || die "没有可用运行时（需要 Bun 或 Node≥18），请手动安装后重跑"
RUNTIME_VER="$($RUNTIME --version 2>/dev/null)"
step_progress 100 "运行时 $RUNTIME $RUNTIME_VER"
step_done "运行时 $RUNTIME $RUNTIME_VER"

# ================= 4/9 获取项目 =================
step_begin 4
if [ -z "$INSTALL_DIR" ]; then
  if [ -f "./package.json" ] && grep -q '"qqbot-ayasanko"' ./package.json 2>/dev/null; then
    INSTALL_DIR="$(pwd)"
  elif [ "$IS_ROOT" = 1 ]; then INSTALL_DIR="/opt/$SERVICE_NAME"
  else INSTALL_DIR="$HOME/$SERVICE_NAME"; fi
fi
if [ ! -f "$INSTALL_DIR/package.json" ]; then
  say "克隆项目到 $INSTALL_DIR …"
  run_with_progress "克隆项目" 0 100 git clone --progress --depth 1 "https://github.com/$REPO.git" "$INSTALL_DIR" \
    || die "克隆失败（检查网络/git），或先手动克隆后在仓库目录内运行本脚本"
elif [ -d "$INSTALL_DIR/.git" ] && [ "$DRY_RUN" = 0 ]; then
  say "已有项目目录，拉取最新代码（不覆盖本地配置/数据）…"
  run_with_progress "拉取最新代码" 0 100 git -C "$INSTALL_DIR" pull --ff-only \
    || warn "git pull 未成功，继续用现有代码"
else
  step_progress 100 "使用现有目录 $INSTALL_DIR"
fi
say "安装目录：$INSTALL_DIR"
step_done "目录 $INSTALL_DIR"

# ================= 5/9 项目依赖 =================
step_begin 5
if [ "$SKIP_DEPS" = 1 ]; then
  step_done "已跳过（--skip-deps）"
else
  say "安装项目依赖…"
  if [ "$RUNTIME" = bun ]; then
    (cd "$INSTALL_DIR" && run_with_progress "bun install" 0 100 bun install) || warn "bun install 未成功"
  else
    (cd "$INSTALL_DIR" && run_with_progress "npm install" 0 100 npm install --no-audit --no-fund) || warn "npm install 未成功"
  fi
  step_done "项目依赖安装结束"
fi

# ================= 6/9 API 节点配置 =================
step_begin 6
ASK_COUNT=0; ASK_TOTAL=6
ask() { # ask 变量名 提示 默认值 [secret]
  local var="$1" prompt="$2" def="$3" secret="${4:-}" val=""
  val="$(printenv "$var" 2>/dev/null || true)"
  if [ -z "$val" ] && [ "$NON_INTERACTIVE" = 0 ] && [ -r /dev/tty ]; then
    clear_progress_line
    if [ "$secret" = secret ]; then
      printf '%s（回车保留已有/留空）: ' "$prompt" > /dev/tty; read -rs val < /dev/tty; printf '\n' > /dev/tty
    else
      printf '%s [%s]: ' "$prompt" "$def" > /dev/tty; read -r val < /dev/tty
    fi
  fi
  [ -z "$val" ] && val="$def"
  export "$var=$val"
  ASK_COUNT=$((ASK_COUNT + 1))
  step_progress $((ASK_COUNT * 100 / ASK_TOTAL)) "已填 $ASK_COUNT/$ASK_TOTAL 项（$prompt）"
}
say "配置 API 节点（OpenAI 兼容接口；回车用默认值，Key 只写本地 .env，绝不进仓库）"
ask API_BASE_URL "接口地址 Base URL" "https://api.deepseek.com/v1"
ask API_KEY "API Key" "" secret
ask API_MODEL "模型名" "deepseek-chat"
ask API_TEMPERATURE "温度（0-2）" "0.8"
ask API_MAX_TOKENS "最大输出 token（64-32000）" "800"
ask PORT "服务端口" "3000"
step_done "API 节点：$API_BASE_URL / $API_MODEL，端口 $PORT"

# ================= 7/9 生成配置 =================
step_begin 7
if [ "$DRY_RUN" = 1 ]; then
  say "[dry-run] 将写入 $INSTALL_DIR/.env（API 配置，600 权限）与 config.json（端口 $PORT 等功能配置）"
  step_progress 100 ".env + config.json（dry-run）"
else
  step_progress 30 "生成 .env 与 config.json…"
  INSTALL_DIR="$INSTALL_DIR" "$RUNTIME" "$INSTALL_DIR/scripts/configure.mjs" || die "配置生成失败（见上方错误）"
  step_progress 100 ".env + config.json 已生成"
fi
step_done ".env（敏感）+ config.json（功能参数）"

# ================= 8/9 服务安装 =================
step_begin 8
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
SERVICE_DESC=""
if [ "$SKIP_SERVICE" = 1 ]; then
  SERVICE_DESC="已跳过（--skip-service），手动启动：cd $INSTALL_DIR && $RUNTIME scripts/start.mjs"
  step_progress 100 "$SERVICE_DESC"
elif ! command -v systemctl >/dev/null 2>&1; then
  warn "无 systemd，降级为 nohup 后台启动"
  if [ "$DRY_RUN" = 1 ]; then say "[dry-run] nohup $RUNTIME_BIN scripts/start.mjs &"
  else
    (cd "$INSTALL_DIR" && set -a && [ -f .env ] && . ./.env; set +a; nohup "$RUNTIME_BIN" scripts/start.mjs > "$INSTALL_DIR/nohup.log" 2>&1 &)
  fi
  SERVICE_DESC="nohup 后台启动，日志 $INSTALL_DIR/nohup.log"
  step_progress 100 "$SERVICE_DESC"
elif [ "$IS_ROOT" = 1 ]; then
  UNIT_PATH="/etc/systemd/system/$SERVICE_NAME.service"
  say "生成系统级服务 $UNIT_PATH 并 enable + start…"
  if [ "$DRY_RUN" = 1 ]; then
    printf '%s\n' "$UNIT_CONTENT" | sed 's/^/    /'
    say "[dry-run] systemctl daemon-reload && systemctl enable --now $SERVICE_NAME"
    step_progress 100 "系统级服务（dry-run）"
  else
    step_progress 30 "写入 $UNIT_PATH"
    printf '%s\n' "$UNIT_CONTENT" > "$UNIT_PATH"
    systemctl daemon-reload
    step_progress 60 "systemctl enable --now $SERVICE_NAME"
    systemctl enable --now "$SERVICE_NAME" || warn "服务启动未成功，看日志：journalctl -u $SERVICE_NAME -n 50"
    step_progress 100 "系统级服务已 enable + start"
    clear_progress_line; systemctl --no-pager --lines=0 status "$SERVICE_NAME" || true
  fi
  SERVICE_DESC="系统级服务 $UNIT_PATH，自启已开启"
else
  UNIT_DIR="$HOME/.config/systemd/user"
  UNIT_PATH="$UNIT_DIR/$SERVICE_NAME.service"
  say "生成用户级服务 $UNIT_PATH 并 enable + start…"
  if [ "$DRY_RUN" = 1 ]; then
    printf '%s\n' "$UNIT_CONTENT" | sed 's/^/    /'
    say "[dry-run] systemctl --user daemon-reload && systemctl --user enable --now $SERVICE_NAME && loginctl enable-linger $USER"
    step_progress 100 "用户级服务（dry-run）"
  else
    step_progress 30 "写入 $UNIT_PATH"
    mkdir -p "$UNIT_DIR"
    printf '%s\n' "$UNIT_CONTENT" > "$UNIT_PATH"
    systemctl --user daemon-reload 2>/dev/null || warn "用户级 systemd 不可用，可手动启动：cd $INSTALL_DIR && $RUNTIME scripts/start.mjs"
    step_progress 60 "systemctl --user enable --now $SERVICE_NAME"
    systemctl --user enable --now "$SERVICE_NAME" 2>/dev/null || warn "服务启动未成功，看日志：journalctl --user -u $SERVICE_NAME -n 50"
    step_progress 85 "loginctl enable-linger $USER"
    loginctl enable-linger "$USER" 2>/dev/null || warn "enable-linger 未成功（可让管理员执行 sudo loginctl enable-linger $USER），否则注销后服务会停"
    step_progress 100 "用户级服务已 enable + start"
    clear_progress_line; systemctl --user --no-pager --lines=0 status "$SERVICE_NAME" 2>/dev/null || true
  fi
  SERVICE_DESC="用户级服务 $UNIT_PATH，自启已开启"
fi
step_done "$SERVICE_DESC"

# ================= 9/9 启动验证 =================
step_begin 9
if [ "$DRY_RUN" = 1 ] || [ "$SKIP_SERVICE" = 1 ]; then
  step_progress 100 "跳过健康检查（$([ "$DRY_RUN" = 1 ] && echo dry-run || echo 未装服务)）"
  step_done "健康检查跳过，启动后访问 http://127.0.0.1:$PORT/health"
else
  HEALTH_OK=0
  for i in 1 2 3 4 5 6 7 8 9 10; do
    step_progress $((i * 10)) "等待服务就绪，健康检查第 $i/10 次（http://127.0.0.1:$PORT/health）"
    if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then HEALTH_OK=1; break; fi
    sleep 1
  done
  if [ "$HEALTH_OK" = 1 ]; then
    step_progress 100 "健康检查通过"
    step_done "健康检查通过 http://127.0.0.1:$PORT/health"
  else
    warn "健康检查未通过（服务可能还在启动或启动失败），看日志：journalctl $([ "$IS_ROOT" = 1 ] || echo --user) -u $SERVICE_NAME -n 50"
    step_done "健康检查未通过（见上方警告）"
  fi
fi

progress_summary
say "完成。目录 $INSTALL_DIR，端口 $PORT，健康检查 http://127.0.0.1:$PORT/health"
say "改 API 配置：编辑 $INSTALL_DIR/.env 后重启服务；改功能配置：编辑 $INSTALL_DIR/config.json"

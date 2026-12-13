#!/usr/bin/env bash
# qqbot-ayasanko 一键部署：补依赖（含软件包安装）→ 交互填 API 节点配置 → 生成 config.json
# → 按 root/非 root 生成 systemd 服务并自启运行。幂等：重复运行不破坏已有配置和数据。
# 全程显示具体进度值：整体百分比 + 进度条 + 当前步骤（i/N），下载显示已下载/总大小/速度，
# 包管理器/依赖安装解析其输出的百分比（解析不到则保持真实进度、显示阶段与持续增长的已用时，
# 不用假进度），结束汇总每步耗时。进度行按终端宽度截断（窄屏自动缩短进度条与详情，中文按
# 2 列计宽，进度条用 ASCII），重绘节流至多 4 次/秒，避免窄终端换行后层层叠印。
# 子命令长时间无输出会提示可能网络慢并显示其真实输出尾部；项目依赖默认源失败/停滞超时后
# 自动换 npmmirror 镜像重试。TTY 下原地刷新；非 TTY（管道）逐行打印，不依赖光标动画。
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
LAST_RENDER_KEY=""; LAST_RENDER_NORM=""; LAST_RENDER_TS=0; LAST_RENDER_MS=0
C1=""; C2=""; CW=""; CR=""; CG=""
# 颜色只在确认终端支持时启用：TTY + TERM 已知且非 dumb + tput 报支持颜色 + 未设 NO_COLOR。
if [ "$IS_TTY" = 1 ] && [ -n "${TERM:-}" ] && [ "$TERM" != dumb ] && [ -z "${NO_COLOR:-}" ] \
   && [ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ] 2>/dev/null; then
  C1=$'\033[1;36m'; C2=$'\033[1;33m'; CW=$'\033[1;31m'; CG=$'\033[1;32m'; CR=$'\033[0m'
fi

fmt_dur() { local s=$1; if [ "$s" -ge 60 ]; then printf '%dm%02ds' $((s/60)) $((s%60)); else printf '%ds' "$s"; fi; }
human_bytes() { awk -v b="$1" 'BEGIN{ split("B KB MB GB",u," "); i=1; while(b>=1024 && i<4){b/=1024;i++} printf (i==1?"%d %s":"%.1f %s"), b, u[i] }'; }
now_ms() { local t; t=$(date +%s%3N 2>/dev/null); case "$t" in *[!0-9]*|'') echo $(( $(date +%s) * 1000 )) ;; *) echo "$t" ;; esac; }
term_cols() { # 终端宽度：优先 $COLUMNS（可手动指定/测试），其次 tput，最后 80；钳制 20-200
  local c="${COLUMNS:-}"
  case "$c" in ''|*[!0-9]*) c=$(tput cols 2>/dev/null || echo 80) ;; esac
  case "$c" in ''|*[!0-9]*) c=80 ;; esac
  [ "$c" -lt 20 ] && c=20; [ "$c" -gt 200 ] && c=200
  echo "$c"
}
# 显示宽度/截断：与 locale 无关的 UTF-8 字节解码（C locale 下 bash 按字节切片，
# 直接用 ${#s} 会切碎中文）。中文等宽字符按 2 列计，其余 1 列。内联解码避免逐字子进程。
disp_width() {
  local LC_ALL=C; local s="$1" i=0 total=0 b0 len cp w
  local -a bytes; read -ra bytes <<< "$(printf '%s' "$s" | od -An -tu1 | tr '\n' ' ')"
  while [ "$i" -lt "${#bytes[@]}" ]; do
    b0=${bytes[$i]}
    if [ "$b0" -lt 128 ]; then len=1; cp=$b0
    elif [ "$b0" -lt 224 ]; then len=2; cp=$(( (b0 & 31) * 64 + (${bytes[$((i+1))]:-128} & 63) ))
    elif [ "$b0" -lt 240 ]; then len=3; cp=$(( (b0 & 15) * 4096 + (${bytes[$((i+1))]:-128} & 63) * 64 + (${bytes[$((i+2))]:-128} & 63) ))
    else len=4; cp=$(( (b0 & 7) * 262144 + (${bytes[$((i+1))]:-128} & 63) * 4096 + (${bytes[$((i+2))]:-128} & 63) * 64 + (${bytes[$((i+3))]:-128} & 63) ))
    fi
    if { [ "$cp" -ge 4352 ] && [ "$cp" -le 4607 ]; } || [ "$cp" -ge 11904 ] \
       || { [ "$cp" -ge 12288 ] && [ "$cp" -le 12351 ]; } \
       || { [ "$cp" -ge 65280 ] && [ "$cp" -le 65376 ]; }; then w=2; else w=1; fi
    total=$((total + w)); i=$((i + len))
  done
  echo "$total"
}
truncate_disp() { # truncate_disp 字符串 最大显示宽度 → 按显示宽度截断（不切碎多字节字符）
  local LC_ALL=C; local s="$1" max="$2" i=0 total=0 b0 len cp w out=""
  [ "$max" -lt 1 ] && max=1
  local -a bytes; read -ra bytes <<< "$(printf '%s' "$s" | od -An -tu1 | tr '\n' ' ')"
  while [ "$i" -lt "${#bytes[@]}" ]; do
    b0=${bytes[$i]}
    if [ "$b0" -lt 128 ]; then len=1; cp=$b0
    elif [ "$b0" -lt 224 ]; then len=2; cp=$(( (b0 & 31) * 64 + (${bytes[$((i+1))]:-128} & 63) ))
    elif [ "$b0" -lt 240 ]; then len=3; cp=$(( (b0 & 15) * 4096 + (${bytes[$((i+1))]:-128} & 63) * 64 + (${bytes[$((i+2))]:-128} & 63) ))
    else len=4; cp=$(( (b0 & 7) * 262144 + (${bytes[$((i+1))]:-128} & 63) * 4096 + (${bytes[$((i+2))]:-128} & 63) * 64 + (${bytes[$((i+3))]:-128} & 63) ))
    fi
    if { [ "$cp" -ge 4352 ] && [ "$cp" -le 4607 ]; } || [ "$cp" -ge 11904 ] \
       || { [ "$cp" -ge 12288 ] && [ "$cp" -le 12351 ]; } \
       || { [ "$cp" -ge 65280 ] && [ "$cp" -le 65376 ]; }; then w=2; else w=1; fi
    [ $((total + w)) -gt "$max" ] && break
    total=$((total + w)); out="${out}${s:i:len}"; i=$((i + len))
  done
  printf '%s' "$out"
}
bar_width_for() { # 按终端宽度选进度条格数：窄屏自动变短
  local cols=$1
  if [ "$cols" -ge 90 ]; then echo 20
  elif [ "$cols" -ge 70 ]; then echo 12
  elif [ "$cols" -ge 55 ]; then echo 8
  else echo 6; fi
}
bar() { # bar 百分比 [格数] → ASCII 进度条（# 已完成 / - 未完成，避免块字符宽度与颜色问题）
  local pct=$1 width="${2:-20}" filled i out=""
  filled=$(( pct * width / 100 ))
  [ "$filled" -gt "$width" ] && filled=$width; [ "$filled" -lt 0 ] && filled=0
  for ((i=0;i<filled;i++)); do out="${out}#"; done
  for ((i=filled;i<width;i++)); do out="${out}-"; done
  printf '%s' "$out"
}
render_progress() { # render_progress 整体百分比 子信息 [force]
  local pct=$1 sub="${2:-}" force="${3:-}" key
  [ "$pct" -gt 100 ] && pct=100; [ "$pct" -lt 0 ] && pct=0
  CUR_PCT=$pct
  # 节流：百分比/步骤/子信息（含已用时秒数）全不变时不重绘；非 force 重绘至多 4 次/秒。
  key="$pct|$CUR_STEP|$sub"
  if [ "$force" != force ]; then
    [ "$key" = "$LAST_RENDER_KEY" ] && return 0
    local ms; ms=$(now_ms)
    [ $((ms - LAST_RENDER_MS)) -lt 250 ] && return 0
  fi
  local name=""; [ "$CUR_STEP" -ge 1 ] && name="${STEP_NAMES[$((CUR_STEP-1))]}"
  local cols; cols=$(term_cols)
  local bw; bw=$(bar_width_for "$cols")
  local line
  if [ "$cols" -ge 70 ]; then
    line="[$(bar "$pct" "$bw")] ${pct}% (${CUR_STEP}/${STEP_TOTAL}) ${name}"
    [ -n "$sub" ] && line="$line · $sub"
  else
    # 窄屏：只留进度条+百分比+步骤+已用时/停滞提示，去掉子任务详情，绝不超宽换行。
    local keep=""
    if [[ "$sub" =~ 无输出\ ([0-9]+)s ]]; then keep=" 无输出${BASH_REMATCH[1]}s"
    elif [[ "$sub" =~ 已用时\ ([0-9]+)s ]]; then keep=" $(fmt_dur "${BASH_REMATCH[1]}")"; fi
    line="[$(bar "$pct" "$bw")] ${pct}% ${CUR_STEP}/${STEP_TOTAL} ${name}${keep}"
  fi
  line=$(truncate_disp "$line" $((cols - 1)))
  LAST_RENDER_KEY="$key"; LAST_RENDER_MS=$(now_ms)
  if [ "$IS_TTY" = 1 ]; then
    printf '\r\033[K%s%s%s' "$C1" "$line" "$CR"
  else
    # 管道模式：逐行打印；仅已用时秒数变化时按 5 秒节流（不刷屏、不靠动画）
    local norm; norm=$(printf '%s' "$key" | sed -E 's/已用时 [0-9]+s/已用时 Ns/; s/无输出 [0-9]+s/无输出 Ns/')
    if [ "$force" = force ] || [ "$norm" != "$LAST_RENDER_NORM" ] || [ $(( $(date +%s) - LAST_RENDER_TS )) -ge 5 ]; then
      printf '%s\n' "$line"; LAST_RENDER_NORM="$norm"; LAST_RENDER_TS=$(date +%s)
    fi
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
  local cols; cols=$(term_cols)
  local line="[install] [$(bar "$CUR_PCT" "$(bar_width_for "$cols")")] ${CUR_PCT}% (${CUR_STEP}/${STEP_TOTAL}) ${STEP_NAMES[$((CUR_STEP-1))]} ✓ ${1:-完成}（本步 $(fmt_dur "$dur")）"
  printf '%s%s%s\n' "$CG" "$(truncate_disp "$line" $((cols - 1)))" "$CR"
  LAST_RENDER_KEY=""; LAST_RENDER_NORM=""; LAST_RENDER_MS=0
}
progress_summary() {
  local total=$(( $(date +%s) - INSTALL_START_TS )) i
  clear_progress_line
  local cols; cols=$(term_cols)
  local line="[install] [$(bar 100 "$(bar_width_for "$cols")")] 100% (${STEP_TOTAL}/${STEP_TOTAL}) 全部完成，总耗时 $(fmt_dur "$total")"
  printf '%s%s%s\n' "$CG" "$(truncate_disp "$line" $((cols - 1)))" "$CR"
  for ((i=0;i<STEP_TOTAL;i++)); do
    line=$(printf '  %s/%s %s %s  %s' "$((i+1))" "$STEP_TOTAL" "${STEP_NAMES[$i]}" \
      "$(fmt_dur "${STEP_DURATIONS[$i]:-0}")" "${STEP_STATUS[$i]:-完成}")
    printf '%s\n' "$(truncate_disp "$line" $((cols - 1)))"
  done
}

# 子命令进度：解析输出中的百分比（apt/dnf 的 NN%、pacman/apk 的 (n/m)、git 的 Receiving objects: NN%），
# 解析不到时保持真实进度不假装推进，显示当前阶段（最后一行）+ 持续增长的已用时。
# 整体进度单调不回退（子任务百分比上下跳动时取历史最大值）。原始输出存日志。
# 停滞检测：INSTALL_STALL_WARN_SECONDS（默认 60）无新输出 → 提示可能网络慢并显示真实输出尾部；
# INSTALL_STALL_KILL_SECONDS（默认 0=不杀）无新输出 → 终止该命令并返回 124（供镜像回退等处理）；
# INSTALL_CMD_TIMEOUT_SECONDS（默认 0=不限）为单命令总超时，超时同样终止并返回 124。
# 用法：run_with_progress 阶段名 步内起始% 步内跨度% 命令...
run_with_progress() {
  local label="$1" base=$2 span=$3; shift 3
  if [ "$DRY_RUN" = 1 ]; then say "[dry-run] $label：$*"; step_progress $((base + span)) "$label（dry-run）"; return 0; fi
  local log; log=$(mktemp "${TMPDIR:-/tmp}/qqbot-install.XXXXXX")
  local start_ts; start_ts=$(date +%s)
  local last_out_ts=$start_ts last_warn_ts=0
  local rc=1 line clean pct frac=$base max_frac=$base max_pct="" elapsed stage="" stall=0
  local stall_warn="${INSTALL_STALL_WARN_SECONDS:-60}"
  local stall_kill="${INSTALL_STALL_KILL_SECONDS:-0}"
  local cmd_timeout="${INSTALL_CMD_TIMEOUT_SECONDS:-0}"
  local processed=0 total_lines=0 killed="" last_size=0 cur_size=0 tail_chunk=""
  step_progress "$base" "$label · 已用时 0s"
  # setsid 建独立进程组，停滞/超时时能整组终止（含其子进程）；无 setsid 则直接后台运行。
  if command -v setsid >/dev/null 2>&1; then
    setsid "$@" </dev/null >"$log" 2>&1 &
  else
    "$@" </dev/null >"$log" 2>&1 &
  fi
  local pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    # 处理日志新增行
    total_lines=$(wc -l < "$log" 2>/dev/null || echo 0); total_lines=${total_lines//[[:space:]]/}
    if [ "$total_lines" -gt "$processed" ]; then
      while IFS= read -r line; do
        [ "${INSTALL_VERBOSE:-0}" = 1 ] && { clear_progress_line; printf '  %s\n' "$line"; }
        clean=$(printf '%s' "$line" | sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g; s/\r.*$//; s/^[[:space:]]+//; s/[[:space:]]+$//')
        [ -n "$clean" ] && stage=$(truncate_disp "$clean" 48)
        pct=""
        if [[ "$clean" =~ ([0-9]{1,3})% ]]; then pct=${BASH_REMATCH[1]}
        elif [[ "$clean" =~ \(([0-9]+)/([0-9]+)\) ]] && [ "${BASH_REMATCH[2]}" -gt 0 ]; then
          pct=$(( 100 * BASH_REMATCH[1] / BASH_REMATCH[2] ))
        fi
        if [ -n "$pct" ]; then
          [ "$pct" -gt 100 ] && pct=100
          if [ -z "$max_pct" ] || [ "$pct" -gt "$max_pct" ]; then max_pct=$pct; fi
        fi
      done <<EOF_LINES
$(sed -n "$((processed + 1)),${total_lines}p" "$log")
EOF_LINES
      processed=$total_lines
      last_out_ts=$(date +%s)
    fi
    # 无换行的进度输出（如 \r 刷新）也要算活动，并从尾部解析百分比/阶段，避免误判停滞。
    cur_size=$(stat -c%s "$log" 2>/dev/null || stat -f%z "$log" 2>/dev/null || echo 0)
    if [ "$cur_size" != "$last_size" ]; then
      last_size=$cur_size; last_out_ts=$(date +%s)
      tail_chunk=$(tail -c 512 "$log" 2>/dev/null | tr '\r' '\n' | sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g' | grep -v '^[[:space:]]*$' | tail -n 1)
      if [ -n "$tail_chunk" ]; then
        stage=$(truncate_disp "$(printf '%s' "$tail_chunk" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')" 48)
        if [[ "$tail_chunk" =~ ([0-9]{1,3})% ]]; then
          pct=${BASH_REMATCH[1]}; [ "$pct" -gt 100 ] && pct=100
          if [ -z "$max_pct" ] || [ "$pct" -gt "$max_pct" ]; then max_pct=$pct; fi
        fi
      fi
    fi
    elapsed=$(( $(date +%s) - start_ts ))
    stall=$(( $(date +%s) - last_out_ts ))
    # 真实进度：有解析到的百分比才推进（单调取最大值）；没有就停在起始值，只让已用时增长。
    if [ -n "$max_pct" ]; then frac=$(( base + span * max_pct / 100 )); else frac=$base; fi
    [ "$frac" -gt "$max_frac" ] && max_frac=$frac
    if [ "$stall" -ge "$stall_warn" ]; then
      step_progress "$max_frac" "$label · 无输出 ${stall}s · 已用时 ${elapsed}s"
      if [ $(( $(date +%s) - last_warn_ts )) -ge "$stall_warn" ]; then
        last_warn_ts=$(date +%s)
        warn "$label 已 ${stall}s 无新输出（已用时 ${elapsed}s），可能网络慢或源站无响应；其最近输出："
        tail -n 5 "$log" | sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g; s/^/  /'
        if [ "$stall_kill" -gt 0 ]; then
          say "若再无输出，满 ${stall_kill}s 将终止本次尝试并走回退处理（可设 INSTALL_STALL_KILL_SECONDS 调整）。"
        else
          say "仍在等待；长时间不动可 Ctrl+C 中断后重跑（幂等），或换网络/镜像再试。"
        fi
      fi
    elif [ -n "$max_pct" ]; then
      step_progress "$max_frac" "$label ${max_pct}% · ${stage} · 已用时 ${elapsed}s"
    else
      step_progress "$max_frac" "$label · ${stage:-处理中} · 已用时 ${elapsed}s"
    fi
    # 停滞终止 / 总超时
    if [ "$stall_kill" -gt 0 ] && [ "$stall" -ge "$stall_kill" ]; then killed="停滞 ${stall}s"; break; fi
    if [ "$cmd_timeout" -gt 0 ] && [ "$elapsed" -ge "$cmd_timeout" ]; then killed="总超时 ${elapsed}s"; break; fi
    sleep 0.25
  done
  if [ -n "$killed" ]; then
    warn "$label $killed，终止本次尝试（进程组 $pid）。"
    kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null
    sleep 2
    kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null; rc=124
  else
    wait "$pid"; rc=$?
  fi
  elapsed=$(( $(date +%s) - start_ts ))
  if [ "$rc" != 0 ]; then
    warn "$label 未成功（退出码 $rc，已用时 ${elapsed}s），最后输出："
    tail -n 20 "$log" | sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g; s/^/  /'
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
      # 总大小未知：不假装推进，保持起始进度，已下载量/速度/已用时如实增长。
      step_progress "$base" "$label 已下载 $(human_bytes "$size") · 速度 $(human_bytes "$speed")/s · 已用时 ${elapsed}s"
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
  say "进度演示（模拟，不改系统）"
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
  for e in 1 3 6 9; do step_progress 0 "安装项目依赖 · Resolving dependencies · 已用时 ${e}s"; sleep 0.3; done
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
  say "安装项目依赖…（默认源停滞/失败会自动换 npmmirror 镜像重试）"
  # 停滞 60s 提示、120s 终止本次尝试走镜像；单次总超时 900s。均可用环境变量调整。
  export INSTALL_STALL_WARN_SECONDS="${INSTALL_STALL_WARN_SECONDS:-60}"
  export INSTALL_STALL_KILL_SECONDS="${INSTALL_DEPS_STALL_KILL_SECONDS:-120}"
  export INSTALL_CMD_TIMEOUT_SECONDS="${INSTALL_DEPS_TIMEOUT_SECONDS:-900}"
  DEPS_OK=0
  if [ "$RUNTIME" = bun ]; then
    if (cd "$INSTALL_DIR" && run_with_progress "bun install（默认源）" 0 70 bun install); then
      DEPS_OK=1
    else
      warn "bun install 默认源未成功，换 npmmirror 镜像重试…"
      (cd "$INSTALL_DIR" && run_with_progress "bun install（npmmirror）" 70 30 bun install --registry https://registry.npmmirror.com) && DEPS_OK=1
    fi
  else
    if (cd "$INSTALL_DIR" && run_with_progress "npm install（默认源）" 0 70 npm install --no-audit --no-fund); then
      DEPS_OK=1
    else
      warn "npm install 默认源未成功，换 npmmirror 镜像重试…"
      (cd "$INSTALL_DIR" && run_with_progress "npm install（npmmirror）" 70 30 npm install --no-audit --no-fund --registry https://registry.npmmirror.com) && DEPS_OK=1
    fi
  fi
  unset INSTALL_STALL_KILL_SECONDS INSTALL_CMD_TIMEOUT_SECONDS
  if [ "$DEPS_OK" = 1 ]; then
    step_progress 100 "项目依赖完成"
    step_done "项目依赖安装完成"
  else
    warn "项目依赖两个源都未成功（上方有真实输出尾部）。可换网络后重跑本脚本（幂等），或手动：cd $INSTALL_DIR && $RUNTIME install --registry https://registry.npmmirror.com"
    step_done "项目依赖未成功（见上方警告）"
  fi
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

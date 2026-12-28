#!/system/bin/sh
# Process Sentinel shared library.
# Target shell: Android mksh (/system/bin/sh). Do not replace with bash.

PC_VERSION="1.3.8"
PC_CONFIG_VERSION=3
PC_POLL_SAVER="${SENTINEL_POLL_SAVER:-10}"
PC_POLL_BALANCED="${SENTINEL_POLL_BALANCED:-5}"
PC_CUSTOM_DEFAULT_MS=500
PC_OFF_INTERVAL="${SENTINEL_OFF_INTERVAL:-1800}"
PC_PULSE_SECONDS="${SENTINEL_PULSE_SECONDS:-5}"
PC_SCREEN_TICK="${SENTINEL_SCREEN_TICK:-30}"
PC_SCAN_FULL_INTERVAL="${SENTINEL_SCAN_FULL_INTERVAL:-1800}"
PC_PKG_REFRESH_INTERVAL="${SENTINEL_PKG_REFRESH_INTERVAL:-600}"
PC_SCAN_MAX_RANGE="${SENTINEL_SCAN_MAX_RANGE:-2048}"
PC_KILL_COOLDOWN_BASE="${SENTINEL_KILL_COOLDOWN_BASE:-30}"
PC_KILL_COOLDOWN_MAX="${SENTINEL_KILL_COOLDOWN_MAX:-600}"
PC_KILL_COOLDOWN_RESET="${SENTINEL_KILL_COOLDOWN_RESET:-1800}"
PC_IDLE_LOG_INTERVAL="${SENTINEL_IDLE_LOG_INTERVAL:-60}"
PC_IDLE_LOG_LAST=0
PC_LOG_MAX_BYTES=524288
PC_LOG_KEEP_LINES=2000

PC_DATA_DIR="${SENTINEL_DATA:-/data/adb/process_sentinel}"
PC_PROC_ROOT="${SENTINEL_PROC:-/proc}"
PC_SDCARD_DIR="${SENTINEL_SDCARD_DIR:-/sdcard/Download/ProcessSentinel}"
PC_BACKLIGHT="${SENTINEL_BACKLIGHT:-}"

PC_CONFIG="$PC_DATA_DIR/config.conf"
PC_RULES="$PC_DATA_DIR/rules.tsv"
PC_APPS="$PC_DATA_DIR/apps.tsv"
PC_KEEP="$PC_DATA_DIR/keep.tsv"
PC_KILL_COOLDOWN="$PC_DATA_DIR/state/kill-cooldown.tsv"
PC_STATE="$PC_DATA_DIR/state/state.conf"
PC_PID="$PC_DATA_DIR/state/watchdog.pid"
PC_WATCHER_PID="$PC_DATA_DIR/state/watcher.pid"
PC_WAKE_FIFO="$PC_DATA_DIR/state/wake.fifo"
PC_EVENT_STATE="$PC_DATA_DIR/state/backlight.state"
PC_RELOAD_INFO="$PC_DATA_DIR/state/reload.info"
PC_PHASE_FILE="$PC_DATA_DIR/state/phase"
PC_LOCK="$PC_DATA_DIR/.lock"
PC_LOGS="$PC_DATA_DIR/logs"
PC_DETAIL_LOG="$PC_LOGS/detail.log"
PC_SIMPLE_LOG="$PC_LOGS/simple.log"
PC_CLEANED_LOG="$PC_LOGS/cleaned.log"
PC_DAEMON_LOG="$PC_LOGS/watchdog.log"
PC_RESOURCE_LOG="$PC_LOGS/resource.log"
PC_SCAN_DIRTY="$PC_DATA_DIR/state/scan.dirty"
PC_PKG_CACHE="$PC_DATA_DIR/state/packages"
PC_PKG_CACHE_ALL="$PC_PKG_CACHE/all"
PC_PKG_CACHE_USER="$PC_PKG_CACHE/user"
PC_BACKUP_DIR="$PC_DATA_DIR/backups"
PC_MIGRATION_MARKER="$PC_DATA_DIR/state/.v110-migrated"
PC_SETUP_MARKER="$PC_DATA_DIR/state/.v130-ready"
PC_GUIDE_SEEN="$PC_DATA_DIR/state/guide.seen"
PC_SCREEN_SOURCE=""
PC_TEST_PROCS="$PC_DATA_DIR/state/test-procs.tsv"
PC_TEST_FIFO="$PC_DATA_DIR/state/test-proc.fifo"
PC_TEST_TTL="${SENTINEL_TEST_TTL:-900}"

# mksh's printf is not a builtin in every build (Debian's is an external
# binary, and Android shells commonly resolve printf through toybox). The
# scripts print a lot of short lines; forking for each one dominated CPU on
# phones and in proot. `print` is a mksh builtin, so use it when available and
# keep printf as a portability fallback for non-mksh test shells.
if command -v print >/dev/null 2>&1; then
	pc_emit() { print -r -- "$1"; }
	pc_emit_n() { print -rn -- "$1"; }
else
	pc_emit() { printf '%s\n' "$1"; }
	pc_emit_n() { printf '%s' "$1"; }
fi

pc_resolve_shell() {
	PC_SHELL=${SENTINEL_SH:-/system/bin/sh}
	if [ ! -x "$PC_SHELL" ]; then
		_prs_resolved=$(command -v "$PC_SHELL" 2>/dev/null || true)
		if [ -n "$_prs_resolved" ] && [ -x "$_prs_resolved" ]; then
			PC_SHELL=$_prs_resolved
		else
			PC_SHELL=$(command -v mksh 2>/dev/null || command -v sh 2>/dev/null || printf 'sh')
		fi
	fi
	[ -n "$PC_SHELL" ]
}

# ---------------------------------------------------------------------------
# Data directory, atomic writes
# ---------------------------------------------------------------------------

pc_ensure_data() {
	# Hot path: every pcctl call (the WebUI polls status) only does cheap
	# builtin tests. mkdir/chmod/cp are needed only for first setup or repair;
	# running those external commands on every poll dominated command startup.
	if [ -f "$PC_SETUP_MARKER" ] && [ -f "$PC_CONFIG" ] && [ -f "$PC_RULES" ] \
		&& [ -f "$PC_APPS" ] && [ -f "$PC_KEEP" ] && [ -f "$PC_STATE" ] && [ -d "$PC_LOGS" ] \
		&& [ -d "$PC_BACKUP_DIR" ]; then
		return 0
	fi
	[ -d "$PC_DATA_DIR" ] || mkdir -p "$PC_DATA_DIR" 2>/dev/null || return 1
	mkdir -p "$PC_LOGS" "$PC_DATA_DIR/state" "$PC_BACKUP_DIR" 2>/dev/null || return 1
	chmod 0700 "$PC_DATA_DIR" "$PC_LOGS" "$PC_DATA_DIR/state" "$PC_BACKUP_DIR" 2>/dev/null
	if [ -n "${MODDIR:-}" ] && [ -d "$MODDIR/defaults" ]; then
		[ -f "$PC_CONFIG" ] || cp "$MODDIR/defaults/config.conf" "$PC_CONFIG" 2>/dev/null
		[ -f "$PC_RULES" ] || cp "$MODDIR/defaults/rules.tsv" "$PC_RULES" 2>/dev/null
		[ -f "$PC_APPS" ] || cp "$MODDIR/defaults/apps.tsv" "$PC_APPS" 2>/dev/null
	fi
	[ -f "$PC_CONFIG" ] || printf 'CONFIG_VERSION=3\nENABLED=1\nMODE=saver\nCUSTOM_MS=500\nCLEAN_PRESET=rules\nCLEAN_TARGET=child\n' > "$PC_CONFIG"
	[ -f "$PC_RULES" ] || : > "$PC_RULES"
	[ -f "$PC_APPS" ] || : > "$PC_APPS"
	[ -f "$PC_KEEP" ] || : > "$PC_KEEP"
	[ -f "$PC_STATE" ] || : > "$PC_STATE"
	chmod 0600 "$PC_CONFIG" "$PC_RULES" "$PC_APPS" "$PC_KEEP" "$PC_STATE" 2>/dev/null
	pc_migrate_legacy_scope
	printf 'ready=v130\n' > "$PC_SETUP_MARKER" 2>/dev/null
	chmod 0600 "$PC_SETUP_MARKER" 2>/dev/null
	return 0
}

pc_atomic_write() {
	_pw_path=$1
	_pw_tmp="${_pw_path}.tmp.$$"
	cat > "$_pw_tmp" 2>/dev/null || {
		rm -f "$_pw_tmp" 2>/dev/null
		return 1
	}
	chmod 0600 "$_pw_tmp" 2>/dev/null
	mv -f "$_pw_tmp" "$_pw_path" 2>/dev/null || {
		rm -f "$_pw_tmp" 2>/dev/null
		return 1
	}
}

# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

pc_mode_interval() {
	case "${MODE:-saver}" in
		balanced)
			pc_emit_n "$PC_POLL_BALANCED"
			;;
		custom)
			_mi_ms=${CUSTOM_MS:-$PC_CUSTOM_DEFAULT_MS}
			pc_valid_custom_ms "$_mi_ms" || _mi_ms=$PC_CUSTOM_DEFAULT_MS
			pc_emit_n "$(( _mi_ms / 1000 )).$(( (_mi_ms % 1000) / 100 ))"
			;;
		*)
			pc_emit_n "$PC_POLL_SAVER"
			;;
	esac
}

pc_mode_interval_ms() {
	case "${MODE:-saver}" in
		balanced)
			pc_emit_n "$(( PC_POLL_BALANCED * 1000 ))"
			;;
		custom)
			_mi2_ms=${CUSTOM_MS:-$PC_CUSTOM_DEFAULT_MS}
			pc_valid_custom_ms "$_mi2_ms" || _mi2_ms=$PC_CUSTOM_DEFAULT_MS
			pc_emit_n "$_mi2_ms"
			;;
		*)
			pc_emit_n "$(( PC_POLL_SAVER * 1000 ))"
			;;
	esac
}

# Centisecond monotonic clock for sub-second custom polling. /proc/uptime has
# two decimal places on Android/Linux and reading it via the shell builtin
# avoids a `date` fork on every loop while awake.
pc_now_cs() {
	NOW_CS=0
	if IFS=' ' read -r _pnc_up _pnc_idle < /proc/uptime 2>/dev/null; then
		_pnc_sec=${_pnc_up%%.*}
		_pnc_frac=${_pnc_up#*.}
		case "$_pnc_sec" in ''|*[!0-9]*) _pnc_sec=0 ;; esac
		case "$_pnc_frac" in
			[0-9][0-9]*) _pnc_frac=${_pnc_frac:0:2} ;;
			[0-9]) _pnc_frac="${_pnc_frac}0" ;;
			*) _pnc_frac="00" ;;
		esac
		NOW_CS=$(( _pnc_sec * 100 + 1${_pnc_frac} - 100 ))
		return 0
	fi
	NOW_CS=$(( $(date +%s) * 100 ))
	return 0
}

# Linux exposes the most recently created task ID as the last field of
# /proc/loadavg. The automatic scanner uses it as a monotonically increasing
# watermark and scans only the new ID range. A periodic full scan still
# handles PID reuse, renames/exec and namespace rollback.
pc_read_last_created_pid() {
	LAST_CREATED_PID=""
	[ -r "$PC_PROC_ROOT/loadavg" ] || return 1
	if IFS=' ' read -r _plc_1 _plc_2 _plc_3 _plc_4 LAST_CREATED_PID < "$PC_PROC_ROOT/loadavg" 2>/dev/null; then
		pc_is_uint "$LAST_CREATED_PID" || {
			LAST_CREATED_PID=""
			return 1
		}
		return 0
	fi
	return 1
}

pc_wake_watchdog_now() {
	[ -p "$PC_WAKE_FIFO" ] || return 0
	(
		exec 8<> "$PC_WAKE_FIFO" 2>/dev/null || exit 0
		pc_emit wake >&8 2>/dev/null
		exec 8>&- 2>/dev/null
	) 2>/dev/null
	return 0
}

pc_is_uint() {
	case "${1:-}" in
		''|*[!0-9]*) return 1 ;;
	esac
	return 0
}

pc_is_flag() {
	case "${1:-}" in
		0|1) return 0 ;;
	esac
	return 1
}

pc_valid_mode() {
	case "${1:-}" in
		saver|balanced|custom) return 0 ;;
	esac
	return 1
}

pc_valid_custom_ms() {
	_pv_custom=${1:-}
	pc_is_uint "$_pv_custom" || return 1
	# Sub-second mode: 0.1–0.9 s in 100 ms steps. Custom durations from one
	# second up are whole seconds entered as H/M/S in the UI, up to 23:59:59.
	if [ "$_pv_custom" -ge 100 ] && [ "$_pv_custom" -le 900 ]; then
		[ $(( _pv_custom % 100 )) -eq 0 ] || return 1
		return 0
	fi
	if [ "$_pv_custom" -ge 1000 ] && [ "$_pv_custom" -le 86399000 ]; then
		[ $(( _pv_custom % 1000 )) -eq 0 ] || return 1
		return 0
	fi
	return 1
}

pc_valid_pkg() {
	_pv_pkg=${1:-}
	case "$_pv_pkg" in
		''|*[!A-Za-z0-9_.]*) return 1 ;;
		[A-Za-z]*) ;;
		*) return 1 ;;
	esac
	case "$_pv_pkg" in
		*.*) ;;
		*) return 1 ;;
	esac
	case "$_pv_pkg" in
		*..*|*._*|*_.) return 1 ;;
	esac
	return 0
}

pc_valid_rule_name() {
	_pv_name=${1:-}
	[ -n "$_pv_name" ] || return 1
	# Any printable text (Unicode, spaces, punctuation, one character, ...)
	# is allowed. Only ASCII control characters are rejected because the rule
	# store is tab-separated and JSON backups must remain valid.
	_pv_clean=$(printf '%s' "$_pv_name" | LC_ALL=C tr -d '\000-\037\177')
	[ "$_pv_clean" = "$_pv_name" ] || return 1
	return 0
}

pc_valid_clean_preset() {
	case "${1:-}" in rules|normal|deep) return 0 ;; esac
	return 1
}

pc_valid_clean_target() {
	case "${1:-}" in child|both) return 0 ;; esac
	return 1
}

# Write commands touch this marker so the long-lived watchdog knows that
# already-scanned PIDs must be re-evaluated (rules or preset changed).
pc_mark_scan_dirty() {
	[ -d "$PC_DATA_DIR/state" ] || return 0
	: > "$PC_SCAN_DIRTY" 2>/dev/null
	chmod 0600 "$PC_SCAN_DIRTY" 2>/dev/null
	return 0
}

pc_packages_cache_ready() {
	[ -d "$PC_PKG_CACHE_ALL" ] && [ -d "$PC_PKG_CACHE_USER" ]
}

# Build the package classification once, not on every polling pass. Each
# package becomes an empty marker file so process matching only costs a
# single stat instead of a linear scan through hundreds of package names.
pc_packages_refresh() {
	_pr_pm=$(command -v pm 2>/dev/null || true)
	[ -n "$_pr_pm" ] || _pr_pm=/system/bin/pm
	[ -x "$_pr_pm" ] || return 1
	_pr_tmp="${PC_PKG_CACHE}.tmp.$$"
	rm -rf "$_pr_tmp" 2>/dev/null
	mkdir -p "$_pr_tmp/all" "$_pr_tmp/user" 2>/dev/null || {
		rm -rf "$_pr_tmp" 2>/dev/null
		return 1
	}
	_pr_count=0
	for _pr_line in $("$_pr_pm" list packages 2>/dev/null); do
		_pr_pkg=${_pr_line#package:}
		pc_valid_pkg "$_pr_pkg" || continue
		: > "$_pr_tmp/all/$_pr_pkg" 2>/dev/null || continue
		_pr_count=$(( _pr_count + 1 ))
	done
	if [ "$_pr_count" -le 0 ]; then
		rm -rf "$_pr_tmp" 2>/dev/null
		return 1
	fi
	for _pr_line in $("$_pr_pm" list packages -3 2>/dev/null); do
		_pr_pkg=${_pr_line#package:}
		pc_valid_pkg "$_pr_pkg" || continue
		[ -e "$_pr_tmp/all/$_pr_pkg" ] || continue
		: > "$_pr_tmp/user/$_pr_pkg" 2>/dev/null
	done
	chmod 0700 "$_pr_tmp" "$_pr_tmp/all" "$_pr_tmp/user" 2>/dev/null
	rm -rf "$PC_PKG_CACHE" 2>/dev/null
	mv "$_pr_tmp" "$PC_PKG_CACHE" 2>/dev/null || {
		rm -rf "$_pr_tmp" 2>/dev/null
		return 1
	}
	pc_mark_scan_dirty
	return 0
}

pc_match_pkg_level() {
	case "${1:-}" in normal|deep) ;; *) return 1 ;; esac
	pc_valid_pkg "$PI_BASE" || return 1
	if [ "$1" = "normal" ]; then
		[ -e "$PC_PKG_CACHE_USER/$PI_BASE" ]
	else
		[ -e "$PC_PKG_CACHE_ALL/$PI_BASE" ]
	fi
}

pc_fmt_mb() {
	_fm_kb=${1:-0}
	pc_is_uint "$_fm_kb" || _fm_kb=0
	_fm_t=$(( (_fm_kb * 10 + 512) / 1024 ))
	pc_emit_n "$(( _fm_t / 10 )).$(( _fm_t % 10 )) MB"
}

# ---------------------------------------------------------------------------
# Configuration and state (line based, validated, never sourced)
# ---------------------------------------------------------------------------

pc_load_config() {
	ENABLED=1
	MODE=saver
	CUSTOM_MS=$PC_CUSTOM_DEFAULT_MS
	CLEAN_PRESET=rules
	CLEAN_TARGET=child
	CONFIG_VERSION=0
	[ -r "$PC_CONFIG" ] || return 0
	while IFS='=' read -r _lc_key _lc_val || [ -n "$_lc_key" ]; do
		case "$_lc_key" in
			ENABLED)
				if pc_is_flag "$_lc_val"; then ENABLED=$_lc_val; fi
				;;
			MODE)
				if pc_valid_mode "$_lc_val"; then MODE=$_lc_val; fi
				;;
			CUSTOM_MS)
				if pc_valid_custom_ms "$_lc_val"; then CUSTOM_MS=$_lc_val; fi
				;;
			CLEAN_PRESET)
				if pc_valid_clean_preset "$_lc_val"; then CLEAN_PRESET=$_lc_val; fi
				;;
			CLEAN_TARGET)
				if pc_valid_clean_target "$_lc_val"; then CLEAN_TARGET=$_lc_val; fi
				;;
			CONFIG_VERSION) pc_is_uint "$_lc_val" && CONFIG_VERSION=$_lc_val ;;
		esac
	done < "$PC_CONFIG"
	return 0
}

pc_save_config() {
	pc_emit "# Process Sentinel user configuration.
# Values are validated by pcctl; keep one KEY=VALUE per line.
ENABLED=$ENABLED
MODE=$MODE
CUSTOM_MS=$CUSTOM_MS
CLEAN_PRESET=$CLEAN_PRESET
CLEAN_TARGET=$CLEAN_TARGET
CONFIG_VERSION=$PC_CONFIG_VERSION" | pc_atomic_write "$PC_CONFIG"
}

# v1.0.0 had two global scope flags. v1.1.0 keeps exclusions per application
# and per rule; bake the old global exclusion into selected apps once so an
# upgrade cannot silently widen what gets cleaned.
pc_migrate_legacy_scope() {
	[ -f "$PC_MIGRATION_MARKER" ] && return 0
	_mg_ver=0
	_mg_has_legacy=0
	_mg_main=1
	_mg_child=1
	if [ -r "$PC_CONFIG" ]; then
		while IFS='=' read -r _mg_key _mg_val || [ -n "$_mg_key" ]; do
			case "$_mg_key" in
				CONFIG_VERSION) pc_is_uint "$_mg_val" && _mg_ver=$_mg_val ;;
				CLEAN_MAIN)
					_mg_has_legacy=1
					pc_is_flag "$_mg_val" && _mg_main=$_mg_val
					;;
				CLEAN_CHILD)
					_mg_has_legacy=1
					pc_is_flag "$_mg_val" && _mg_child=$_mg_val
					;;
			esac
		done < "$PC_CONFIG"
	fi
	if [ "$_mg_has_legacy" = "1" ] && [ -r "$PC_APPS" ]; then
		_mg_tmp="${PC_APPS}.migrate.$$"
		: > "$_mg_tmp" || return 1
		while IFS='	' read -r _mg_pkg _mg_am _mg_ac || [ -n "$_mg_pkg" ]; do
			[ -n "$_mg_pkg" ] || continue
			case "$_mg_pkg" in \#*) continue ;; esac
			_mg_nm=0
			_mg_nc=0
			[ "$_mg_main" = "1" ] && [ "$_mg_am" = "1" ] && _mg_nm=1
			[ "$_mg_child" = "1" ] && [ "$_mg_ac" = "1" ] && _mg_nc=1
			printf '%s\t%s\t%s\t1\n' "$_mg_pkg" "$_mg_nm" "$_mg_nc" >> "$_mg_tmp"
		done < "$PC_APPS"
		chmod 0600 "$_mg_tmp" 2>/dev/null
		mv -f "$_mg_tmp" "$PC_APPS" 2>/dev/null || return 1
	fi
	if [ "$_mg_ver" -lt "$PC_CONFIG_VERSION" ]; then
		pc_load_config
		pc_save_config || return 1
	fi
	printf 'migrated=v110\n' > "$PC_MIGRATION_MARKER" 2>/dev/null
	chmod 0600 "$PC_MIGRATION_MARKER" 2>/dev/null
	return 0
}

pc_load_state() {
	S_STARTED=0
	S_SCREEN=unknown
	S_PHASE=idle
	S_LAST_POLL=0
	S_LAST_CLEAN=0
	S_LAST_SOURCE=""
	S_TODAY=""
	S_TODAY_KILLS=0
	S_TODAY_FREED_KB=0
	S_TODAY_PASSES=0
	S_TOTAL_KILLS=0
	S_RELOADS=0
	S_LAST_RELOAD_AT=0
	S_LAST_RELOAD_OLD=""
	S_LAST_RELOAD_NEW=""
	S_LAST_RELOAD_RESIDUE=0
	[ -r "$PC_STATE" ] || return 0
	while IFS='=' read -r _ls_key _ls_val || [ -n "$_ls_key" ]; do
		case "$_ls_key" in
			STARTED) pc_is_uint "$_ls_val" && S_STARTED=$_ls_val ;;
			SCREEN) S_SCREEN=$_ls_val ;;
			PHASE) S_PHASE=$_ls_val ;;
			LAST_POLL) pc_is_uint "$_ls_val" && S_LAST_POLL=$_ls_val ;;
			LAST_CLEAN) pc_is_uint "$_ls_val" && S_LAST_CLEAN=$_ls_val ;;
			LAST_SOURCE) S_LAST_SOURCE=$_ls_val ;;
			TODAY) S_TODAY=$_ls_val ;;
			TODAY_KILLS) pc_is_uint "$_ls_val" && S_TODAY_KILLS=$_ls_val ;;
			TODAY_FREED_KB) pc_is_uint "$_ls_val" && S_TODAY_FREED_KB=$_ls_val ;;
			TODAY_PASSES) pc_is_uint "$_ls_val" && S_TODAY_PASSES=$_ls_val ;;
			TOTAL_KILLS) pc_is_uint "$_ls_val" && S_TOTAL_KILLS=$_ls_val ;;
			RELOADS) pc_is_uint "$_ls_val" && S_RELOADS=$_ls_val ;;
			LAST_RELOAD_AT) pc_is_uint "$_ls_val" && S_LAST_RELOAD_AT=$_ls_val ;;
			LAST_RELOAD_OLD) S_LAST_RELOAD_OLD=$_ls_val ;;
			LAST_RELOAD_NEW) S_LAST_RELOAD_NEW=$_ls_val ;;
			LAST_RELOAD_RESIDUE) pc_is_uint "$_ls_val" && S_LAST_RELOAD_RESIDUE=$_ls_val ;;
		esac
	done < "$PC_STATE"
	return 0
}

pc_save_state() {
	# The state file is a small derived runtime snapshot, not user configuration.
	# A builtin print keeps the hot path free of cat/chmod/mv child processes;
	# config/rules/apps/keep still use the atomic helper.
	pc_emit "STARTED=$S_STARTED
SCREEN=$S_SCREEN
PHASE=$S_PHASE
LAST_POLL=$S_LAST_POLL
LAST_CLEAN=$S_LAST_CLEAN
LAST_SOURCE=$S_LAST_SOURCE
TODAY=$S_TODAY
TODAY_KILLS=$S_TODAY_KILLS
TODAY_FREED_KB=$S_TODAY_FREED_KB
TODAY_PASSES=$S_TODAY_PASSES
TOTAL_KILLS=$S_TOTAL_KILLS
RELOADS=$S_RELOADS
LAST_RELOAD_AT=$S_LAST_RELOAD_AT
LAST_RELOAD_OLD=$S_LAST_RELOAD_OLD
LAST_RELOAD_NEW=$S_LAST_RELOAD_NEW
LAST_RELOAD_RESIDUE=$S_LAST_RELOAD_RESIDUE" > "$PC_STATE"
}

pc_roll_day() {
	# An optional human timestamp lets the watchdog reuse the date(1) call that
	# pc_clean_pass already made for its log/heartbeat, avoiding one fork per
	# poll (noticeable in custom sub-second polling).
	if [ -n "${1:-}" ]; then
		_rd_today=${1%% *}
	else
		_rd_today=$(date +%Y-%m-%d)
	fi
	if [ "$S_TODAY" != "$_rd_today" ]; then
		S_TODAY=$_rd_today
		S_TODAY_KILLS=0
		S_TODAY_FREED_KB=0
		S_TODAY_PASSES=0
		return 0
	fi
	return 1
}

# ---------------------------------------------------------------------------
# Lock: mkdir is atomic and available on every Android shell.
# ---------------------------------------------------------------------------

pc_lock_proc_start() {
	_lps_pid=${1:-}
	LOCK_PROC_START=""
	pc_is_uint "$_lps_pid" || return 1
	[ -r "/proc/$_lps_pid/stat" ] || return 1
	IFS= read -r _lps_stat < "/proc/$_lps_pid/stat" 2>/dev/null || return 1
	_lps_rest=${_lps_stat##*) }
	set -- $_lps_rest
	pc_is_uint "${20:-}" || return 1
	LOCK_PROC_START=${20}
	return 0
}

pc_lock_process_live() {
	_lpl_pid=${1:-}
	pc_is_uint "$_lpl_pid" || return 1
	kill -0 "$_lpl_pid" 2>/dev/null || return 1
	[ -r "/proc/$_lpl_pid/stat" ] || return 0
	IFS= read -r _lpl_stat < "/proc/$_lpl_pid/stat" 2>/dev/null || return 0
	_lpl_rest=${_lpl_stat##*) }
	set -- $_lpl_rest
	case "${1:-}" in
		Z|X|x) return 1 ;;
	esac
	return 0
}

pc_lock_owner_is_module() {
	_lom_pid=${1:-}
	pc_is_uint "$_lom_pid" || return 1
	[ -r "/proc/$_lom_pid/cmdline" ] || return 1
	_lom_cmd=$(tr '\0' ' ' < "/proc/$_lom_pid/cmdline" 2>/dev/null)
	case "$_lom_cmd" in
		*"watchdog.sh"*|*"pcctl"*) return 0 ;;
	esac
	return 1
}

pc_escape_app_cgroup() {
	_ea_pid=${1:-}
	pc_is_uint "$_ea_pid" || return 0
	[ -r "/proc/$_ea_pid/cgroup" ] || return 0
	_ea_is_app=0
	while IFS= read -r _ea_line || [ -n "$_ea_line" ]; do
		case "$_ea_line" in
			*:/apps/*) _ea_is_app=1 ;;
		esac
	done < "/proc/$_ea_pid/cgroup"
	[ "$_ea_is_app" = "1" ] || return 0
	# KernelSU/APatch manager WebUI root shells can keep app cgroup
	# membership. If the manager process group is reaped, Android kills
	# long-lived children such as the watchdog. Move our own daemon to the
	# root cgroup so it behaves like a boot-service daemon.
	if [ -w /sys/fs/cgroup/cgroup.procs ]; then
		pc_emit "$_ea_pid" > /sys/fs/cgroup/cgroup.procs 2>/dev/null
	fi
	for _ea_root in /dev/cpuset /dev/cpuctl /dev/blkio /dev/freezer /dev/memcg; do
		[ -w "$_ea_root/cgroup.procs" ] || continue
		pc_emit "$_ea_pid" > "$_ea_root/cgroup.procs" 2>/dev/null
	done
	return 0
}

pc_lock_acquire() {
	_la_try=0
	_la_self_start=""
	pc_lock_proc_start $$ && _la_self_start=$LOCK_PROC_START
	while ! mkdir "$PC_LOCK" 2>/dev/null; do
		_la_owner=""
		_la_start=""
		if [ -r "$PC_LOCK/pid" ]; then
			IFS=' ' read -r _la_owner _la_start < "$PC_LOCK/pid" 2>/dev/null
		fi
		_la_stale=0
		if [ -z "$_la_owner" ]; then
			[ "$_la_try" -ge 40 ] && _la_stale=1
		elif ! pc_lock_process_live "$_la_owner"; then
			_la_stale=1
		elif [ -n "$_la_start" ]; then
			if pc_lock_proc_start "$_la_owner"; then
				[ "$LOCK_PROC_START" = "$_la_start" ] || _la_stale=1
			fi
		elif ! pc_lock_owner_is_module "$_la_owner"; then
			# Legacy lock format (PID only). If that PID was reused by an
			# unrelated app, it can never be our lock holder.
			_la_stale=1
		fi
		if [ "$_la_stale" = "1" ]; then
			rm -rf "$PC_LOCK" 2>/dev/null
			continue
		fi
		_la_try=$(( _la_try + 1 ))
		if [ "$_la_try" -ge 100 ]; then
			return 1
		fi
		sleep 0.05
	done
	if [ -n "$_la_self_start" ]; then
		pc_emit "$$ $_la_self_start" > "$PC_LOCK/pid" || {
			rm -rf "$PC_LOCK" 2>/dev/null
			return 1
		}
	else
		pc_emit "$$" > "$PC_LOCK/pid" || {
			rm -rf "$PC_LOCK" 2>/dev/null
			return 1
		}
	fi
	return 0
}

pc_lock_release() {
	_lr_owner=""
	_lr_start=""
	if [ -r "$PC_LOCK/pid" ]; then
		IFS=' ' read -r _lr_owner _lr_start < "$PC_LOCK/pid" 2>/dev/null
	fi
	[ "$_lr_owner" = "$$" ] || return 0
	if [ -n "$_lr_start" ]; then
		_lr_self=""
		pc_lock_proc_start $$ && _lr_self=$LOCK_PROC_START
		[ "$_lr_self" = "$_lr_start" ] || return 0
	fi
	rm -f "$PC_LOCK/pid" 2>/dev/null
	rmdir "$PC_LOCK" 2>/dev/null
	return 0
}

# ---------------------------------------------------------------------------
# Logging (tab separated so the WebUI can parse without JSON tools)
# ---------------------------------------------------------------------------

pc_log_detail() {
	_ld_stamp=$1
	_ld_source=$2
	shift 2
	pc_emit "$_ld_stamp	[$_ld_source]	$*" >> "$PC_DETAIL_LOG"
}

pc_log_simple() {
	_ls_stamp=$1
	_ls_source=$2
	_ls_msg=$3
	pc_emit "$_ls_stamp	[$_ls_source]	$_ls_msg" >> "$PC_SIMPLE_LOG"
}

pc_log_cleaned() {
	# timestamp, pid, uid, process name, freed Kbytes, matched rule/app, source
	pc_emit "$1	$2	$3	$4	$5	$6	$7" >> "$PC_CLEANED_LOG"
}

pc_log_daemon() {
	pc_emit "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$PC_DAEMON_LOG"
}

pc_resource_log_append() {
	_ra_pid=${1:-$$}
	_ra_ts=${2:-}
	pc_is_uint "$_ra_ts" || _ra_ts=$(date +%s)
	pc_proc_rss_kb "$_ra_pid"
	_ra_rss=$PI_RSS_KB
	pc_proc_cpu_ticks "$_ra_pid"
	_ra_cpu=$PI_CPU_TICKS
	pc_emit "$_ra_ts	$_ra_pid	$_ra_rss	$_ra_cpu" >> "$PC_RESOURCE_LOG"
}

pc_rotate_logs() {
	for _rl_file in "$PC_DETAIL_LOG" "$PC_SIMPLE_LOG" "$PC_CLEANED_LOG" "$PC_DAEMON_LOG" "$PC_RESOURCE_LOG"; do
		[ -f "$_rl_file" ] || continue
		_rl_size=$(wc -c < "$_rl_file" 2>/dev/null) || continue
		pc_is_uint "$_rl_size" || continue
		if [ "$_rl_size" -gt "$PC_LOG_MAX_BYTES" ]; then
			if tail -n "$PC_LOG_KEEP_LINES" "$_rl_file" > "${_rl_file}.tmp" 2>/dev/null; then
				_rl_new=$(wc -c < "${_rl_file}.tmp" 2>/dev/null)
				pc_is_uint "$_rl_new" || _rl_new=$_rl_size
				# A single oversized line (or very long lines) must not defeat
				# the byte cap. Keep the newest bytes, even if that cuts a line;
				# normal logs are line-oriented and will not hit this branch.
				if [ "$_rl_new" -gt "$PC_LOG_MAX_BYTES" ]; then
					tail -c "$PC_LOG_MAX_BYTES" "$_rl_file" > "${_rl_file}.tmp" 2>/dev/null
				fi
				mv -f "${_rl_file}.tmp" "$_rl_file" 2>/dev/null
			else
				rm -f "${_rl_file}.tmp" 2>/dev/null
			fi
		fi
	done
}

# ---------------------------------------------------------------------------
# Screen state and process identity
# ---------------------------------------------------------------------------

pc_discover_backlight() {
	[ -n "$PC_BACKLIGHT" ] && [ -e "$PC_BACKLIGHT" ] && return 0
	for _db_path in \
		/sys/class/leds/lcd-backlight/brightness \
		/sys/class/backlight/*/brightness \
		/sys/class/leds/*panel*/brightness \
		/sys/class/leds/*lcd*/brightness; do
		if [ -r "$_db_path" ]; then
			PC_BACKLIGHT=$_db_path
			return 0
		fi
	done
	PC_BACKLIGHT=""
	return 1
}

# Returns 0 when the screen is interactive, 1 when asleep. Unknown is treated
# as awake so a working autostart never turns into a permanent sleep.
pc_screen_on() {
	# The brightness node is the cheap path: one builtin read, no child process.
	# The previous implementation forked getprop every screen tick (5 s) on
	# almost every phone, and also invalidated the loadavg gate.
	if [ -n "$PC_BACKLIGHT" ] && [ -r "$PC_BACKLIGHT" ]; then
		IFS= read -r _sc_level < "$PC_BACKLIGHT" 2>/dev/null
		case "$_sc_level" in
			''|*[!0-9]*) ;;
			*)
				PC_SCREEN_SOURCE=backlight
				if [ "$_sc_level" -gt 0 ]; then
					return 0
				fi
				return 1
				;;
		esac
	fi
	# Some devices do not expose a readable brightness node (or it is not
	# numeric). Fall back to the system property, then dumpsys.
	_sc_prop=$(getprop debug.tracing.screen_state 2>/dev/null)
	case "$_sc_prop" in
		2|3) return 0 ;;
		0|1) return 1 ;;
	esac
	_sc_dump=$(dumpsys power 2>/dev/null)
	case "$_sc_dump" in
		*mWakefulness=Awake*|*mInteractive=true*|*mScreenOn=true*) return 0 ;;
		*mWakefulness=Asleep*|*mWakefulness=Dozing*|*mInteractive=false*) return 1 ;;
	esac
	return 0
}

pc_screen_text() {
	if pc_screen_on; then
		pc_emit_n 'on'
	else
		pc_emit_n 'off'
	fi
}

pc_pid_alive() {
	pc_is_uint "${1:-}" || return 1
	kill -0 "$1" 2>/dev/null
}

pc_cmdline_has() {
	_cm_pid=${1:-}
	_cm_needle=${2:-}
	pc_is_uint "$_cm_pid" || return 1
	[ -r "$PC_PROC_ROOT/$_cm_pid/cmdline" ] || return 1
	_cm_got=0
	while IFS= read -r -d '' _cm_arg; do
		_cm_got=1
		[ "$_cm_arg" = "$_cm_needle" ] && return 0
	done < "$PC_PROC_ROOT/$_cm_pid/cmdline" 2>/dev/null
	# Some Android/mksh combinations return EOF on the direct procfs read for
	# a freshly backgrounded shell-script child. Fall back to a NUL-to-newline
	# conversion, but only when the direct pass saw no arguments at all.
	[ "$_cm_got" = "1" ] && return 1
	_cm_text="
$(tr '\0' '\n' < "$PC_PROC_ROOT/$_cm_pid/cmdline" 2>/dev/null)
"
	case "$_cm_text" in
		*"
$_cm_needle
"*) return 0 ;;
	esac
	return 1
}

pc_pid_is_watchdog() {
	_pw_pid=${1:-}
	pc_pid_alive "$_pw_pid" || return 1
	pc_cmdline_has "$_pw_pid" "$MODDIR/bin/watchdog.sh"
}

pc_pid_is_watcher() {
	_pw_pid=${1:-}
	pc_pid_alive "$_pw_pid" || return 1
	pc_cmdline_has "$_pw_pid" "$MODDIR/bin/screen_event.sh"
}

pc_pid_from_file() {
	_pf_file=$1
	_pf_pid=""
	[ -r "$_pf_file" ] && IFS= read -r _pf_pid < "$_pf_file"
	pc_is_uint "$_pf_pid" || _pf_pid=""
	pc_emit_n "$_pf_pid"
}

pc_proc_rss_kb() {
	_pr_pid=$1
	PI_RSS_KB=0
	# VmRSS is already in KiB and is independent of the kernel page size
	# (important on 16 KiB page devices). statm remains a fallback for old or
	# restricted procfs mounts.
	if [ -r "$PC_PROC_ROOT/$_pr_pid/status" ]; then
		while read -r _pr_key _pr_val _pr_rest; do
			if [ "$_pr_key" = "VmRSS:" ]; then
				pc_is_uint "$_pr_val" && PI_RSS_KB=$_pr_val
				return 0
			fi
		done < "$PC_PROC_ROOT/$_pr_pid/status"
	fi
	if IFS=' ' read -r _pr_size _pr_res _pr_rest < "$PC_PROC_ROOT/$_pr_pid/statm" 2>/dev/null; then
		pc_is_uint "$_pr_res" || _pr_res=0
		# Fallback only: statm reports pages; assume the common 4 KiB size.
		PI_RSS_KB=$(( _pr_res * 4 ))
	fi
	return 0
}

pc_proc_cpu_ticks() {
	_pc_pid=$1
	PI_CPU_TICKS=0
	[ -r "$PC_PROC_ROOT/$_pc_pid/stat" ] || return 0
	IFS= read -r _pc_stat < "$PC_PROC_ROOT/$_pc_pid/stat" 2>/dev/null || return 0
	_pc_rest=${_pc_stat##*) }
	set -- $_pc_rest
	_pc_utime=${12:-0}
	_pc_stime=${13:-0}
	if pc_is_uint "$_pc_utime" && pc_is_uint "$_pc_stime"; then
		PI_CPU_TICKS=$(( _pc_utime + _pc_stime ))
	fi
	return 0
}

pc_proc_start_time() {
	PST_START=""
	_pst_pid=${1:-}
	[ -r "$PC_PROC_ROOT/$_pst_pid/stat" ] || return 1
	IFS= read -r _pst_stat < "$PC_PROC_ROOT/$_pst_pid/stat" 2>/dev/null || return 1
	_pst_rest=${_pst_stat##*) }
	set -- $_pst_rest
	pc_is_uint "${20:-}" || return 1
	PST_START=${20}
	return 0
}

# Test processes are root UID. They are exempt from the UID-0 clean guard only
# while their PID and /proc start time still match an entry written by the
# explicit "test-proc" feature. This prevents PID reuse from exposing an
# unrelated root process.
pc_test_proc_is_registered() {
	_tpr_pid=${1:-}
	_tpr_name=${2:-}
	[ -r "$PC_TEST_PROCS" ] || return 1
	pc_proc_start_time "$_tpr_pid" || return 1
	while IFS='	' read -r _tpr_rpid _tpr_rstart _tpr_rname || [ -n "$_tpr_rpid" ]; do
		[ "$_tpr_rpid" = "$_tpr_pid" ] || continue
		[ "$_tpr_rstart" = "$PST_START" ] || continue
		[ "$_tpr_rname" = "$_tpr_name" ] || return 1
		return 0
	done < "$PC_TEST_PROCS"
	return 1
}

pc_test_proc_count() {
	TEST_PROCS=0
	[ -r "$PC_TEST_PROCS" ] || return 0
	while IFS='	' read -r _tpc_pid _tpc_start _tpc_name || [ -n "$_tpc_pid" ]; do
		pc_is_uint "$_tpc_pid" || continue
		pc_proc_start_time "$_tpc_pid" || continue
		[ "$PST_START" = "$_tpc_start" ] || continue
		TEST_PROCS=$(( TEST_PROCS + 1 ))
	done < "$PC_TEST_PROCS"
	return 0
}

pc_stop_test_procs() {
	TEST_PROCS_STOPPED=0
	if [ -r "$PC_TEST_PROCS" ]; then
		while IFS='	' read -r _tps_pid _tps_start _tps_name || [ -n "$_tps_pid" ]; do
			pc_is_uint "$_tps_pid" || continue
			pc_is_uint "$_tps_start" || continue
			pc_proc_start_time "$_tps_pid" || continue
			[ "$PST_START" = "$_tps_start" ] || continue
			if kill -9 "$_tps_pid" 2>/dev/null; then
				TEST_PROCS_STOPPED=$(( TEST_PROCS_STOPPED + 1 ))
			fi
		done < "$PC_TEST_PROCS"
	fi
	rm -f "$PC_TEST_PROCS" "$PC_TEST_FIFO" 2>/dev/null
	return 0
}

pc_proc_pgid() {
	PROC_PGID=0
	[ -r "$PC_PROC_ROOT/${1:-}/stat" ] || return 1
	IFS= read -r _pg_stat < "$PC_PROC_ROOT/${1:-}/stat" 2>/dev/null || return 1
	_pg_rest=${_pg_stat##*) }
	set -- $_pg_rest
	pc_is_uint "${3:-}" || return 1
	PROC_PGID=${3}
	[ "$PROC_PGID" -gt 1 ]
}

# Only shells and inotifyd can carry watchdog.sh / screen_event.sh arguments.
# Prefiltering on /proc/<pid>/comm keeps reload's residue sweep O(processes)
# with shell builtins only, avoiding a fork per kernel thread.
pc_comm_is_script() {
	_cs_comm=""
	[ -r "$PC_PROC_ROOT/${1:-}/comm" ] || return 1
	IFS= read -r _cs_comm < "$PC_PROC_ROOT/${1:-}/comm" 2>/dev/null || return 1
	case "$_cs_comm" in
		sh|mksh|dash|bash|ash|inotifyd|toybox|busybox) return 0 ;;
	esac
	return 1
}

pc_pid_is_protected_pkg() {
	case "${1:-}" in
		android|\
		com.android.systemui|com.android.phone|com.android.settings|\
		com.android.providers.*|com.android.server.*|\
		com.android.networkstack|com.google.android.networkstack|\
		com.android.networkstack.tethering|com.android.networkstack.permissionconfig|\
		com.android.bluetooth|com.android.nfc|com.android.se|\
		com.android.shell|com.android.permissioncontroller|\
		com.google.android.permissioncontroller|com.android.externalstorage|\
		com.android.documentsui|com.android.server.telecom|com.android.localtransport|\
		com.android.keychain|com.android.certinstaller|com.android.vpndialogs|\
		com.android.wifi.resources|com.android.safetycenter.resources|\
		com.google.android.gms|com.google.android.gsf|com.android.vending|\
		com.android.inputmethod.*|com.google.android.inputmethod.*|\
		com.sohu.inputmethod.*|com.baidu.input*|com.iflytek.inputmethod*|\
		com.oplus.inputmethod*|com.coloros.inputmethod*|com.miui.inputmethod*|\
		com.samsung.android.honeyboard*|\
		com.android.launcher|com.android.launcher3|com.android.launcher3.*|\
		com.google.android.apps.nexuslauncher|\
		com.oppo.launcher|com.coloros.launcher|com.oplus.launcher|\
		com.huawei.android.launcher|com.hihonor.android.launcher|\
		com.sec.android.app.launcher|com.vivo.launcher|com.bbk.launcher2|\
		com.motorola.launcher3|com.android.keyguard|com.android.keyguard*|\
		com.android.webview|com.google.android.webview|\
		com.android.cellbroadcastreceiver|com.android.cellbroadcastreceiver.*|\
		com.android.mtp|com.android.sharedstoragebackup|\
		com.miui.home|com.miui.securitycenter|com.miui.securitycore|\
		com.miui.powerkeeper|com.miui.rom|\
		com.topjohnwu.magisk|io.github.a13e300.ksuwebui|\
		com.dergoogler.mmrl|com.dergoogler.mmrl.webui|\
		me.weishu.kernelsu|com.rifsxd.ksunext|me.bmax.apatch|\
		me.yuki.fina|\
		com.kingroot.kinguser|eu.chainfire.supersu|com.kingo.root)
			return 0
			;;
	esac
	return 1
}

# Reads /proc/<pid>/cmdline only, setting PI_NAME/PI_BASE/PI_IS_MAIN and the
# name-based protection flags. The UID is read separately so full cleaning scans
# only pay for /proc/<pid>/status when a process actually matches something.
pc_proc_name() {
	PI_PID=${1:-}
	PI_NAME=""
	PI_UID=""
	PI_BASE=""
	PI_IS_MAIN=0
	PI_PROTECTED=0
	PI_REASON=""
	pc_is_uint "$PI_PID" || return 1
	[ -r "$PC_PROC_ROOT/$PI_PID/cmdline" ] || return 1
	IFS= read -r -d '' PI_NAME < "$PC_PROC_ROOT/$PI_PID/cmdline" 2>/dev/null
	[ -n "$PI_NAME" ] || return 1
	PI_BASE=${PI_NAME%%:*}
	if [ "$PI_NAME" = "$PI_BASE" ]; then
		PI_IS_MAIN=1
	fi
	if [ "${PI_NAME#/}" != "$PI_NAME" ]; then
		PI_PROTECTED=1
		PI_REASON=path
	else
		case "$PI_NAME" in
			init|kthreadd|ksoftirqd*|migration*|rcu_*|\
			zygote|zygote64|system_server|servicemanager|hwservicemanager|\
			vndservicemanager|surfaceflinger|audioserver|cameraserver|\
			mediaserver|mediaextractor|mediametrics|drmserver|gatekeeperd|\
			installd|keystore|keystore2|lmkd|logd|healthd|charger|adbd|\
			statsd|traced|traced_probes|traced_perf|tombstoned|dumpstate|\
			bugreportd|credstore|netd|vold|vold_prepare_subdirs|wificond|\
			wlansupplicant|vendor_modprobe|ueventd|watchdogd)
				PI_PROTECTED=1
				PI_REASON=system
			;;
		esac
		if [ "$PI_PROTECTED" = "0" ] && pc_pid_is_protected_pkg "$PI_BASE"; then
			PI_PROTECTED=1
			PI_REASON=system
		fi
	fi
	return 0
}

# Some native/vendor processes clear argv after startup, leaving cmdline empty
# while /proc/<pid>/comm still carries their name. Full mode is the manual
# process browser, so it may fall back to comm for a userspace process with an
# executable link. Kernel threads have no exe link and are still skipped.
# These entries are marked protected: they are visible in full mode, but normal
# cleaning and the rule picker remain conservative.
pc_proc_name_from_comm() {
	_pn_pid=${1:-}
	PI_PID=$_pn_pid
	PI_NAME=""
	PI_UID=""
	PI_BASE=""
	PI_IS_MAIN=0
	PI_PROTECTED=1
	PI_REASON=cmdline
	pc_is_uint "$_pn_pid" || return 1
	[ -L "$PC_PROC_ROOT/$_pn_pid/exe" ] || return 1
	[ -r "$PC_PROC_ROOT/$_pn_pid/comm" ] || return 1
	IFS= read -r PI_NAME < "$PC_PROC_ROOT/$_pn_pid/comm" 2>/dev/null || return 1
	[ -n "$PI_NAME" ] || return 1
	PI_BASE=${PI_NAME%%:*}
	[ "$PI_NAME" = "$PI_BASE" ] && PI_IS_MAIN=1
	return 0
}

# Kernel threads have no cmdline or exe; their comm is the only name we can
# expose on the process-management page. Reading comm is still a cheap builtin
# operation and lets the app page show all running tasks like a task manager.
pc_proc_name_kernel() {
	_pk_pid=${1:-}
	PI_PID=$_pk_pid
	PI_NAME=""
	PI_UID=0
	PI_BASE=""
	PI_IS_MAIN=1
	PI_PROTECTED=1
	PI_REASON=kernel
	pc_is_uint "$_pk_pid" || return 1
	[ -r "$PC_PROC_ROOT/$_pk_pid/comm" ] || return 1
	IFS= read -r PI_NAME < "$PC_PROC_ROOT/$_pk_pid/comm" 2>/dev/null || return 1
	[ -n "$PI_NAME" ] || return 1
	PI_BASE=${PI_NAME%%:*}
	return 0
}

pc_proc_page_info() {
	PI_KIND=""
	if pc_proc_name "${1:-}"; then
		PI_KIND=u
		return 0
	fi
	if [ -L "$PC_PROC_ROOT/${1:-}/exe" ]; then
		pc_proc_name_from_comm "${1:-}" || return 1
		PI_KIND=u
		return 0
	fi
	pc_proc_name_kernel "${1:-}" || return 1
	PI_KIND=k
	return 0
}

pc_proc_read_uid() {
	PI_UID=""
	_pu_pid=${1:-}
	[ -r "$PC_PROC_ROOT/$_pu_pid/status" ] || return 1
	while read -r _pi_key _pi_val _pi_rest; do
		if [ "$_pi_key" = "Uid:" ]; then
			PI_UID=$_pi_val
			break
		fi
	done < "$PC_PROC_ROOT/$_pu_pid/status"
	pc_is_uint "$PI_UID" || return 1
	return 0
}

# Full process info (name + UID). Absolute path processes, uid 0 and protected
# package/system names are protected. This deliberately keeps shells, magiskd,
# ksud, native daemons and our own scripts out of reach.
pc_proc_info() {
	if ! pc_proc_name "${1:-}"; then
		[ "${2:-}" = "allow-comm" ] || return 1
		pc_proc_name_from_comm "${1:-}" || return 1
	fi
	pc_proc_read_uid "$PI_PID" || return 1
	if [ "$PI_UID" = "0" ]; then
		PI_PROTECTED=1
		PI_REASON=root
	fi
	return 0
}

# ---------------------------------------------------------------------------
# Rule and app list caches (used by status and the cleaner)
# ---------------------------------------------------------------------------

pc_load_rule_lists() {
	set -A RL_EXACT_MAIN --
	set -A RL_EXACT_CHILD --
	set -A RL_FUZZY_MAIN --
	set -A RL_FUZZY_CHILD --
	RL_ACTIVE=0
	RL_TOTAL=0
	[ -r "$PC_RULES" ] || return 0
	while IFS='	' read -r _lr_id _lr_en _lr_mode _lr_name _lr_main _lr_child || [ -n "$_lr_id" ]; do
		[ -n "$_lr_id" ] || continue
		case "$_lr_id" in \#*) continue ;; esac
		RL_TOTAL=$(( RL_TOTAL + 1 ))
		[ "$_lr_en" = "1" ] || continue
		case "$_lr_main" in 0) ;; *) _lr_main=1 ;; esac
		case "$_lr_child" in 0) ;; *) _lr_child=1 ;; esac
		case "$_lr_mode" in
			exact)
				if [ "$_lr_main" = "1" ]; then
					RL_EXACT_MAIN[${#RL_EXACT_MAIN[@]}]="$_lr_name"
				fi
				if [ "$_lr_child" = "1" ]; then
					RL_EXACT_CHILD[${#RL_EXACT_CHILD[@]}]="$_lr_name"
				fi
				RL_ACTIVE=$(( RL_ACTIVE + 1 ))
				;;
			fuzzy)
				if [ "$_lr_main" = "1" ]; then
					RL_FUZZY_MAIN[${#RL_FUZZY_MAIN[@]}]="$_lr_name"
				fi
				if [ "$_lr_child" = "1" ]; then
					RL_FUZZY_CHILD[${#RL_FUZZY_CHILD[@]}]="$_lr_name"
				fi
				RL_ACTIVE=$(( RL_ACTIVE + 1 ))
				;;
		esac
	done < "$PC_RULES"
	return 0
}

pc_load_app_lists() {
	AL_MAIN=""
	AL_CHILD=""
	AL_SELECTED=0
	AL_ENABLED=0
	[ -r "$PC_APPS" ] || return 0
	while IFS='	' read -r _la_pkg _la_main _la_child _la_enabled || [ -n "$_la_pkg" ]; do
		[ -n "$_la_pkg" ] || continue
		case "$_la_pkg" in \#*) continue ;; esac
		AL_SELECTED=$(( AL_SELECTED + 1 ))
		case "${_la_enabled:-1}" in 0) _la_enabled=0 ;; *) _la_enabled=1 ;; esac
		[ "$_la_enabled" = "1" ] || continue
		AL_ENABLED=$(( AL_ENABLED + 1 ))
		if [ "$_la_main" = "1" ]; then
			AL_MAIN="$AL_MAIN $_la_pkg"
		fi
		if [ "$_la_child" = "1" ]; then
			AL_CHILD="$AL_CHILD $_la_pkg"
		fi
	done < "$PC_APPS"
	return 0
}

pc_load_keep_list() {
	set -A KP_NAMES --
	KN_TOTAL=0
	[ -r "$PC_KEEP" ] || return 0
	while IFS= read -r _kp_name || [ -n "$_kp_name" ]; do
		[ -n "$_kp_name" ] || continue
		case "$_kp_name" in \#*) continue ;; esac
		KP_NAMES[${#KP_NAMES[@]}]="$_kp_name"
		KN_TOTAL=$(( KN_TOTAL + 1 ))
	done < "$PC_KEEP"
	return 0
}

pc_keep_contains() {
	[ "$KN_TOTAL" -gt 0 ] || return 1
	for _kp_name in "${KP_NAMES[@]}"; do
		if [ "$PI_NAME" = "$_kp_name" ]; then
			return 0
		fi
	done
	return 1
}

pc_match_rule() {
	if [ "$PI_IS_MAIN" = "1" ]; then
		_mr_exact="RL_EXACT_MAIN"
		_mr_fuzzy="RL_FUZZY_MAIN"
	else
		_mr_exact="RL_EXACT_CHILD"
		_mr_fuzzy="RL_FUZZY_CHILD"
	fi
	if [ "$_mr_exact" = "RL_EXACT_MAIN" ]; then
		set -- "${RL_EXACT_MAIN[@]}"
	else
		set -- "${RL_EXACT_CHILD[@]}"
	fi
	for _mr_rule in "$@"; do
		if [ "$PI_NAME" = "$_mr_rule" ]; then
			PM_MATCH="rule:$_mr_rule"
			return 0
		fi
	done
	if [ "$_mr_fuzzy" = "RL_FUZZY_MAIN" ]; then
		set -- "${RL_FUZZY_MAIN[@]}"
	else
		set -- "${RL_FUZZY_CHILD[@]}"
	fi
	for _mr_rule in "$@"; do
		case "$PI_NAME" in
			*"$_mr_rule"*)
				PM_MATCH="rule:$_mr_rule (模糊)"
				return 0
				;;
		esac
	done
	return 1
}

pc_match_app() {
	if [ "$PI_IS_MAIN" = "1" ]; then
		_ma_list=$AL_MAIN
	else
		_ma_list=$AL_CHILD
	fi
	for _ma_pkg in $_ma_list; do
		if [ "$PI_BASE" = "$_ma_pkg" ]; then
			PM_MATCH="app:$_ma_pkg"
			return 0
		fi
	done
	return 1
}

# ---------------------------------------------------------------------------
# One bounded cleaning pass.
# pc_clean_pass <source> <mode:all|apps|app> <target> <main> <child> <budget_s>
# Updates S_* counters and PL_* results. Caller must hold the lock and must
# ---------------------------------------------------------------------------
# Per-process-name respawn guard
# ---------------------------------------------------------------------------

pc_cooldown_enabled() {
	pc_is_uint "${PC_KILL_COOLDOWN_BASE:-}" || return 1
	[ "$PC_KILL_COOLDOWN_BASE" -gt 0 ]
}

pc_cooldown_load() {
	set -A KC_NAMES --
	set -A KC_LAST --
	set -A KC_COUNT --
	KC_DIRTY=0
	[ -r "$PC_KILL_COOLDOWN" ] || return 0
	_kcl_reset=0
	for _kcl_file in "$PC_CONFIG" "$PC_RULES" "$PC_APPS" "$PC_KEEP"; do
		[ -e "$_kcl_file" ] || continue
		if [ "$PC_KILL_COOLDOWN" -ot "$_kcl_file" ]; then
			_kcl_reset=1
		fi
	done
	if [ "$_kcl_reset" = "1" ]; then
		KC_DIRTY=1
		return 0
	fi
	while IFS='	' read -r _kcl_name _kcl_last _kcl_count || [ -n "$_kcl_name" ]; do
		[ -n "$_kcl_name" ] || continue
		pc_is_uint "$_kcl_last" || continue
		pc_is_uint "$_kcl_count" || continue
		KC_NAMES[${#KC_NAMES[@]}]="$_kcl_name"
		KC_LAST[${#KC_LAST[@]}]="$_kcl_last"
		KC_COUNT[${#KC_COUNT[@]}]="$_kcl_count"
	done < "$PC_KILL_COOLDOWN"
	return 0
}

pc_cooldown_allowed() {
	pc_cooldown_enabled || return 0
	_kca_name=${1:-}
	_kca_now=${2:-}
	if ! pc_is_uint "$_kca_now"; then
		pc_now_cs
		_kca_now=$NOW_CS
	fi
	_kca_i=0
	while [ "$_kca_i" -lt "${#KC_NAMES[@]}" ]; do
		if [ "${KC_NAMES[$_kca_i]:-}" = "$_kca_name" ]; then
			_kca_last=${KC_LAST[$_kca_i]:-0}
			_kca_cnt=${KC_COUNT[$_kca_i]:-0}
			# Several instances with the same name in one pass should all be
			# allowed; the first kill marks the name with CP_START.
			[ "$_kca_last" = "$_kca_now" ] && return 0
			_kca_elapsed=$(( _kca_now - _kca_last ))
			[ "$_kca_elapsed" -lt 0 ] && return 0
			if [ "$_kca_elapsed" -gt $(( PC_KILL_COOLDOWN_RESET * 100 )) ]; then
				return 0
			fi
			_kca_cd=$(( PC_KILL_COOLDOWN_BASE * 100 ))
			_kca_j=$_kca_cnt
			while [ "$_kca_j" -gt 1 ] && [ "$_kca_cd" -lt $(( PC_KILL_COOLDOWN_MAX * 100 )) ]; do
				_kca_cd=$(( _kca_cd * 2 ))
				_kca_j=$(( _kca_j - 1 ))
			done
			[ "$_kca_cd" -gt $(( PC_KILL_COOLDOWN_MAX * 100 )) ] && _kca_cd=$(( PC_KILL_COOLDOWN_MAX * 100 ))
			if [ "$_kca_elapsed" -lt "$_kca_cd" ]; then
				return 1
			fi
			return 0
		fi
		_kca_i=$(( _kca_i + 1 ))
	done
	return 0
}

pc_cooldown_mark() {
	pc_cooldown_enabled || return 0
	_kcm_name=${1:-}
	_kcm_now=${2:-}
	if ! pc_is_uint "$_kcm_now"; then
		pc_now_cs
		_kcm_now=$NOW_CS
	fi
	_kcm_i=0
	while [ "$_kcm_i" -lt "${#KC_NAMES[@]}" ]; do
		if [ "${KC_NAMES[$_kcm_i]:-}" = "$_kcm_name" ]; then
			_kcm_last=${KC_LAST[$_kcm_i]:-0}
			[ "$_kcm_last" = "$_kcm_now" ] && return 0
			_kcm_cnt=${KC_COUNT[$_kcm_i]:-0}
			_kcm_elapsed=$(( _kcm_now - _kcm_last ))
			if [ "$_kcm_elapsed" -lt 0 ] || [ "$_kcm_elapsed" -gt $(( PC_KILL_COOLDOWN_RESET * 100 )) ]; then
				_kcm_cnt=0
			fi
			KC_LAST[$_kcm_i]=$_kcm_now
			KC_COUNT[$_kcm_i]=$(( _kcm_cnt + 1 ))
			KC_DIRTY=1
			return 0
		fi
		_kcm_i=$(( _kcm_i + 1 ))
	done
	KC_NAMES[${#KC_NAMES[@]}]="$_kcm_name"
	KC_LAST[${#KC_LAST[@]}]=$_kcm_now
	KC_COUNT[${#KC_COUNT[@]}]=1
	KC_DIRTY=1
	return 0
}

pc_cooldown_save() {
	pc_cooldown_enabled || return 0
	[ "${KC_DIRTY:-0}" = "1" ] || return 0
	_kcs_now=${1:-}
	if ! pc_is_uint "$_kcs_now"; then
		pc_now_cs
		_kcs_now=$NOW_CS
	fi
	{
		_kcs_i=0
		while [ "$_kcs_i" -lt "${#KC_NAMES[@]}" ]; do
			_kcs_name=${KC_NAMES[$_kcs_i]:-}
			_kcs_last=${KC_LAST[$_kcs_i]:-0}
			_kcs_cnt=${KC_COUNT[$_kcs_i]:-0}
			_kcs_i=$(( _kcs_i + 1 ))
			[ -n "$_kcs_name" ] || continue
			pc_is_uint "$_kcs_last" || continue
			pc_is_uint "$_kcs_cnt" || continue
			[ "$_kcs_cnt" -gt 0 ] || continue
			pc_valid_rule_name "$_kcs_name" || continue
			_kcs_age=$(( _kcs_now - _kcs_last ))
			[ "$_kcs_age" -gt $(( PC_KILL_COOLDOWN_RESET * 100 )) ] && continue
			pc_emit "$_kcs_name	$_kcs_last	$_kcs_cnt"
		done
	} | pc_atomic_write "$PC_KILL_COOLDOWN" || return 1
	KC_DIRTY=0
	return 0
}

# call pc_roll_day + pc_save_state around it.
# ---------------------------------------------------------------------------

pc_clean_try_pid() {
	_cp_pid=${1:-}
	pc_proc_name "$_cp_pid" || return 0
	[ "$PI_PROTECTED" = "0" ] || return 0
	CP_MATCH=""
	case "$CP_MODE" in
		all)
			if [ "$CP_PRESET" != "rules" ]; then
				_cp_scope_ok=1
				if [ "$PI_IS_MAIN" = "1" ] && [ "$CLEAN_TARGET" != "both" ]; then
					_cp_scope_ok=0
				fi
				if [ "$_cp_scope_ok" = "1" ] && pc_match_pkg_level "$CP_PRESET"; then
					CP_MATCH="$CP_PRESET:$PI_BASE"
				fi
			elif pc_match_rule; then
				CP_MATCH=$PM_MATCH
			elif pc_match_app; then
				CP_MATCH=$PM_MATCH
			fi
			;;
		apps)
			if pc_match_app; then CP_MATCH=$PM_MATCH; fi
			;;
		app)
			if [ "$PI_BASE" = "$CP_TARGET" ]; then
				if [ "$PI_IS_MAIN" = "1" ] && [ "$CP_WANT_MAIN" = "1" ]; then
					CP_MATCH="app:$CP_TARGET"
				elif [ "$PI_IS_MAIN" = "0" ] && [ "$CP_WANT_CHILD" = "1" ]; then
					CP_MATCH="app:$CP_TARGET"
				fi
			fi
			;;
	esac
	[ -n "$CP_MATCH" ] || return 0
	if [ "$CP_MODE" = "all" ] && [ "$CP_PRESET" != "rules" ] && pc_keep_contains; then
		return 0
	fi
	# UID 0 is protected. Reading status is deferred until a process actually
	# matched, avoiding hundreds of needless status reads. Registered test
	# processes are the one explicit exception (PID, name and /proc start time
	# must all match the registry).
	pc_proc_read_uid "$_cp_pid" || return 0
	if [ "$PI_UID" = "0" ] && ! pc_test_proc_is_registered "$_cp_pid" "$PI_NAME"; then
		return 0
	fi
	# Automatic passes remember a recently killed process name and back off
	# exponentially if that name is recreated immediately. This prevents a
	# persistent service (for example com.tencent.soter.soterserver) from
	# becoming a kill/respawn loop that burns CPU far more than the cleanup
	# itself. Manual commands source=manual do not load or honor this guard.
	if [ "$CP_COOLDOWN_ON" = "1" ] && ! pc_cooldown_allowed "$PI_NAME" "$CP_START_CS"; then
		CP_THROTTLED=$(( CP_THROTTLED + 1 ))
		return 0
	fi
	pc_proc_rss_kb "$_cp_pid"
	_cp_rss=$PI_RSS_KB
	if kill -9 "$_cp_pid" 2>/dev/null; then
		CP_KILLED=$(( CP_KILLED + 1 ))
		CP_FREED=$(( CP_FREED + _cp_rss ))
		if [ "$CP_COOLDOWN_ON" = "1" ]; then
			pc_cooldown_mark "$PI_NAME" "$CP_START_CS"
		fi
		pc_log_detail "$CP_STAMP" "$CP_SOURCE" \
			"KILL pid=$_cp_pid uid=$PI_UID name=$PI_NAME match=$CP_MATCH freed_kb=$_cp_rss"
		pc_log_cleaned "$CP_STAMP" "$_cp_pid" "$PI_UID" "$PI_NAME" "$_cp_rss" "$CP_MATCH" "$CP_SOURCE"
	else
		pc_log_detail "$CP_STAMP" "$CP_SOURCE" \
			"GONE pid=$_cp_pid name=$PI_NAME match=$CP_MATCH (already exited)"
	fi
	return 0
}

pc_clean_pass() {
	CP_SOURCE=${1:-manual}
	CP_MODE=${2:-all}
	CP_TARGET=${3:-}
	CP_WANT_MAIN=${4:-1}
	CP_WANT_CHILD=${5:-1}
	CP_BUDGET=${6:-0}
	# One date(1) child gives both epoch and the human timestamp; the pass end
	# is derived from /proc/uptime, saving two forks on every automatic pass.
	_cp_date=$(date '+%s %Y-%m-%d %H:%M:%S')
	CP_START=${_cp_date%% *}
	CP_STAMP=${_cp_date#* }
	pc_now_cs
	CP_START_CS=$NOW_CS
	CP_DEADLINE=0
	CP_CLOCK=epoch
	if pc_is_uint "$CP_BUDGET" && [ "$CP_BUDGET" -gt 0 ]; then
		if [ -n "${KSH_VERSION:-}" ] && [ -n "${SECONDS+x}" ]; then
			# Avoid forking date every few processes: mksh's SECONDS is free.
			CP_CLOCK=seconds
			CP_DEADLINE=$(( SECONDS + CP_BUDGET ))
		else
			CP_DEADLINE=$(( CP_START + CP_BUDGET ))
		fi
	fi
	CP_KILLED=0
	CP_FREED=0
	CP_SCANNED=0
	CP_TRUNCATED=0
	CP_THROTTLED=0
	CP_COOLDOWN_ON=0
	pc_load_config
	pc_roll_day "$CP_STAMP"
	if pc_cooldown_enabled; then
		case "$CP_SOURCE" in
			auto|pulse)
				pc_cooldown_load
				CP_COOLDOWN_ON=1
				;;
		esac
	fi

	# Automatic passes keep a persistent PID cache: process names rarely
	# change, so only new PIDs need a cmdline read. A full pass still runs at
	# startup, after rule/config changes, and at a bounded interval so PID
	# reuse and missed changes are repaired. Manual and pulse passes always do
	# a full scan.
	CP_PRESET=rules
	CP_USE_CACHE=0
	CP_FULL=1
	_cp_force_full=0
	case "$CP_MODE" in
		all)
			if [ "$CLEAN_PRESET" = "normal" ] || [ "$CLEAN_PRESET" = "deep" ]; then
				CP_PRESET=$CLEAN_PRESET
			fi
			;;
	esac
	if [ "$CP_PRESET" != "rules" ]; then
		_cp_pkg_refresh=0
		if ! pc_packages_cache_ready; then
			_cp_pkg_refresh=1
		elif [ "$CP_SOURCE" = "manual" ]; then
			_cp_pkg_refresh=1
		elif [ -n "${SECONDS+x}" ]; then
			_cp_pkg_last=${PC_PKG_LAST_REFRESH:-0}
			if [ "$_cp_pkg_last" -eq 0 ]; then
				PC_PKG_LAST_REFRESH=$SECONDS
			elif [ $(( SECONDS - _cp_pkg_last )) -ge "$PC_PKG_REFRESH_INTERVAL" ]; then
				_cp_pkg_refresh=1
			fi
		fi
		if [ "$_cp_pkg_refresh" = "1" ]; then
			if pc_packages_refresh; then
				_cp_force_full=1
				if [ -n "${SECONDS+x}" ]; then PC_PKG_LAST_REFRESH=$SECONDS; fi
			fi
		fi
	fi
	case "$CP_SOURCE" in
		auto)
			CP_USE_CACHE=1
			CP_FULL=0
			if [ "${PC_SCAN_HAS_FULL:-0}" != "1" ] || [ -f "$PC_SCAN_DIRTY" ]; then
				CP_FULL=1
			fi
			if [ "$CP_PRESET" != "${PC_LAST_PRESET:-$CP_PRESET}" ]; then
				CP_FULL=1
			fi
			if [ "$CP_PRESET" != "rules" ] && [ "$CLEAN_TARGET" != "${PC_LAST_TARGET:-$CLEAN_TARGET}" ]; then
				CP_FULL=1
			fi
			if [ -n "${SECONDS+x}" ]; then
				if [ $(( SECONDS - ${PC_SCAN_LAST_FULL:-0} )) -ge "$PC_SCAN_FULL_INTERVAL" ]; then
					CP_FULL=1
				fi
			else
				PC_SCAN_PASS_COUNT=$(( ${PC_SCAN_PASS_COUNT:-0} + 1 ))
				if [ "$PC_SCAN_PASS_COUNT" -ge 20 ]; then
					CP_FULL=1
					PC_SCAN_PASS_COUNT=0
				fi
			fi
			;;
	esac
	if [ "$_cp_force_full" = "1" ]; then CP_FULL=1; fi
	CP_SKIPPED=0
	CP_RANGE_SCAN=0
	CP_RANGE_START=0
	CP_RANGE_END=0
	CP_LISTS_LOADED=0
	CP_LAST_PID_OK=0
	_cp_last_pid=0
	if [ "$CP_USE_CACHE" = "1" ] && pc_read_last_created_pid; then
		CP_LAST_PID_OK=1
		_cp_last_pid=$LAST_CREATED_PID
	fi
	if [ "$CP_USE_CACHE" = "1" ]; then
		if [ "$CP_FULL" != "1" ] && [ "$CP_LAST_PID_OK" = "1" ] && [ -n "${PC_SCAN_LAST_CREATED_PID:-}" ]; then
			if [ "$_cp_last_pid" -lt "$PC_SCAN_LAST_CREATED_PID" ]; then
				CP_FULL=1
			else
				_cp_gap=$(( _cp_last_pid - PC_SCAN_LAST_CREATED_PID ))
				if [ "$_cp_gap" -eq 0 ]; then
					CP_SKIPPED=1
				elif [ "$_cp_gap" -le "$PC_SCAN_MAX_RANGE" ]; then
					# Scan only the newly allocated PID range instead of walking
					# every /proc entry. Threads that have no /proc directory are
					# skipped by the cheap existence test below.
					CP_RANGE_SCAN=1
					CP_RANGE_START=$(( PC_SCAN_LAST_CREATED_PID + 1 ))
					CP_RANGE_END=$_cp_last_pid
				else
					CP_FULL=1
				fi
			fi
		fi
		if [ "$CP_LAST_PID_OK" = "1" ]; then
			PC_SCAN_LAST_CREATED_PID=$_cp_last_pid
		fi
		if [ "$CP_FULL" = "1" ]; then
			set -A PC_SCAN_SEEN --
			rm -f "$PC_SCAN_DIRTY" 2>/dev/null
			PC_SCAN_HAS_FULL=1
			if [ -n "${SECONDS+x}" ]; then PC_SCAN_LAST_FULL=$SECONDS; fi
		fi
	fi
	PC_LAST_PRESET=$CP_PRESET
	if [ "$CP_PRESET" != "rules" ]; then PC_LAST_TARGET=$CLEAN_TARGET; fi

	if [ "$CP_SKIPPED" != "1" ] && [ "$CP_RANGE_SCAN" = "1" ]; then
		_cp_i=$CP_RANGE_START
		while [ "$_cp_i" -le "$CP_RANGE_END" ]; do
			_cp_pid=$_cp_i
			_cp_i=$(( _cp_i + 1 ))
			[ -d "$PC_PROC_ROOT/$_cp_pid" ] || continue
			if [ "$CP_DEADLINE" -gt 0 ] && [ $(( CP_SCANNED % 8 )) -eq 0 ]; then
				if [ "$CP_CLOCK" = "seconds" ]; then
					_cp_now=$SECONDS
				else
					_cp_now=$(date +%s)
				fi
				if [ "$_cp_now" -ge "$CP_DEADLINE" ]; then
					CP_TRUNCATED=1
					break
				fi
			fi
			CP_SCANNED=$(( CP_SCANNED + 1 ))
			if [ "$CP_USE_CACHE" = "1" ]; then PC_SCAN_SEEN[$_cp_pid]=1; fi
			if [ "$CP_LISTS_LOADED" != "1" ]; then
				pc_load_rule_lists
				pc_load_app_lists
				pc_load_keep_list
				CP_LISTS_LOADED=1
			fi
			pc_clean_try_pid "$_cp_pid"
		done
	elif [ "$CP_SKIPPED" != "1" ]; then
		for _cp_path in "$PC_PROC_ROOT"/[0-9]*; do
			[ -d "$_cp_path" ] || continue
			_cp_pid=${_cp_path##*/}
			pc_is_uint "$_cp_pid" || continue
			if [ "$CP_USE_CACHE" = "1" ] && [ "$CP_FULL" != "1" ] && [ "${PC_SCAN_SEEN[$_cp_pid]:-0}" = "1" ]; then
				continue
			fi
			if [ "$CP_DEADLINE" -gt 0 ] && [ $(( CP_SCANNED % 8 )) -eq 0 ]; then
				if [ "$CP_CLOCK" = "seconds" ]; then
					_cp_now=$SECONDS
				else
					_cp_now=$(date +%s)
				fi
				if [ "$_cp_now" -ge "$CP_DEADLINE" ]; then
					CP_TRUNCATED=1
					break
				fi
			fi
			CP_SCANNED=$(( CP_SCANNED + 1 ))
			if [ "$CP_USE_CACHE" = "1" ]; then PC_SCAN_SEEN[$_cp_pid]=1; fi
			if [ "$CP_LISTS_LOADED" != "1" ]; then
				pc_load_rule_lists
				pc_load_app_lists
				pc_load_keep_list
				CP_LISTS_LOADED=1
			fi
			pc_clean_try_pid "$_cp_pid"
		done
	fi

	pc_now_cs
	CP_END=$(( CP_START + (NOW_CS - CP_START_CS) / 100 ))
	[ "$CP_END" -lt "$CP_START" ] && CP_END=$CP_START
	CP_DURATION=$(( CP_END - CP_START ))
	S_LAST_POLL=$CP_START
	if [ "$CP_KILLED" -gt 0 ] || [ "$CP_MODE" != "all" ] || [ "$CP_SOURCE" != "auto" ]; then
		S_LAST_CLEAN=$CP_END
		S_LAST_SOURCE=$CP_SOURCE
	fi
	S_TODAY_KILLS=$(( S_TODAY_KILLS + CP_KILLED ))
	S_TODAY_FREED_KB=$(( S_TODAY_FREED_KB + CP_FREED ))
	S_TODAY_PASSES=$(( S_TODAY_PASSES + 1 ))
	S_TOTAL_KILLS=$(( S_TOTAL_KILLS + CP_KILLED ))

	_cp_mb=$(pc_fmt_mb "$CP_FREED")
	if [ "$CP_KILLED" -gt 0 ] || [ "$CP_SOURCE" != "auto" ]; then
		pc_log_simple "$CP_STAMP" "$CP_SOURCE" \
			"清理 $CP_KILLED 个进程 · 释放 $_cp_mb"
	fi
	if [ "$CP_TRUNCATED" = "1" ]; then
		pc_log_detail "$CP_STAMP" "GUARD" \
			"budget ${CP_BUDGET}s reached after $CP_SCANNED processes; remaining work skipped"
	fi
	# Idle automatic passes are heartbeats, not real cleanup work. Logging every
	# custom-mode pass (up to 10/s) made the log I/O itself a CPU hotspot, so
	# keep one heartbeat per interval; kills/full scans/truncation log at once.
	_cp_write_pass=1
	if [ "$CP_SOURCE" = "auto" ] && [ "$CP_KILLED" -le 0 ] && [ "$CP_FULL" != "1" ] && [ "$CP_TRUNCATED" != "1" ] && [ "${SENTINEL_LOG_ALL_PASSES:-0}" != "1" ]; then
		if [ "${PC_IDLE_LOG_LAST:-0}" -gt 0 ] && [ $(( CP_START - PC_IDLE_LOG_LAST )) -lt "$PC_IDLE_LOG_INTERVAL" ]; then
			_cp_write_pass=0
		fi
	fi
	if [ "$_cp_write_pass" = "1" ]; then
		pc_log_detail "$CP_STAMP" "$CP_SOURCE" \
			"PASS mode=$CP_MODE preset=$CP_PRESET scanned=$CP_SCANNED killed=$CP_KILLED freed_kb=$CP_FREED duration=${CP_DURATION}s truncated=$CP_TRUNCATED full=$CP_FULL cache=$CP_USE_CACHE skipped=$CP_SKIPPED throttled=$CP_THROTTLED"
		PC_IDLE_LOG_LAST=$CP_START
	fi
	if [ "$CP_COOLDOWN_ON" = "1" ]; then
		pc_cooldown_save "$CP_START_CS"
	fi

	PL_KILLED=$CP_KILLED
	PL_FREED_KB=$CP_FREED
	PL_TRUNCATED=$CP_TRUNCATED
	PL_SCANNED=$CP_SCANNED
	PL_DURATION=$CP_DURATION
	PL_PASS_START=$CP_START
	PL_PASS_START_CS=$CP_START_CS
	# Do not keep the loaded rule/app lists resident between passes.
	set -A RL_EXACT_MAIN --
	set -A RL_EXACT_CHILD --
	set -A RL_FUZZY_MAIN --
	set -A RL_FUZZY_CHILD --
	AL_MAIN=""
	AL_CHILD=""
	set -A KP_NAMES --
	set -A KC_NAMES --
	set -A KC_LAST --
	set -A KC_COUNT --
	return 0
}

# Clean a concrete PID. Caller holds the lock and has loaded/rolled state.
pc_clean_pid() {
	_pcp_pid=${1:-}
	_pcp_expect_uid=${2:-}
	_pcp_stamp=$(date '+%Y-%m-%d %H:%M:%S')
	_pcp_now=$(date +%s)
	PL_KILLED=0
	PL_FREED_KB=0
	PL_ERROR=""
	if ! pc_is_uint "$_pcp_pid"; then
		PL_ERROR="invalid"
		return 2
	fi
	if ! pc_proc_info "$_pcp_pid"; then
		PL_ERROR="gone"
		return 2
	fi
	if [ "$PI_PROTECTED" = "1" ]; then
		PL_ERROR="protected"
		return 3
	fi
	if [ -n "$_pcp_expect_uid" ] && [ "$_pcp_expect_uid" != "$PI_UID" ]; then
		PL_ERROR="uid-mismatch"
		return 4
	fi
	pc_proc_rss_kb "$_pcp_pid"
	_pcp_rss=$PI_RSS_KB
	if kill -9 "$_pcp_pid" 2>/dev/null; then
		PL_KILLED=1
		PL_FREED_KB=$_pcp_rss
		pc_log_detail "$_pcp_stamp" "pid" \
			"KILL pid=$_pcp_pid uid=$PI_UID name=$PI_NAME match=pid:$_pcp_pid freed_kb=$_pcp_rss"
		pc_log_cleaned "$_pcp_stamp" "$_pcp_pid" "$PI_UID" "$PI_NAME" "$_pcp_rss" "pid:$_pcp_pid" "pid"
		S_LAST_CLEAN=$_pcp_now
		S_LAST_SOURCE=pid
		S_LAST_POLL=$_pcp_now
		S_TODAY_KILLS=$(( S_TODAY_KILLS + 1 ))
		S_TODAY_FREED_KB=$(( S_TODAY_FREED_KB + _pcp_rss ))
		S_TODAY_PASSES=$(( S_TODAY_PASSES + 1 ))
		S_TOTAL_KILLS=$(( S_TOTAL_KILLS + 1 ))
		pc_log_simple "$_pcp_stamp" "pid" "清理 PID $_pcp_pid（$PI_NAME）· 释放 $(pc_fmt_mb "$_pcp_rss")"
		return 0
	fi
	pc_log_detail "$_pcp_stamp" "pid" "GONE pid=$_pcp_pid name=$PI_NAME (already exited)"
	PL_ERROR="gone"
	return 2
}

# ---------------------------------------------------------------------------
# Runtime process management
# ---------------------------------------------------------------------------

pc_stop_runtime() {
	_sr_residue=0
	_sr_pid=$(pc_pid_from_file "$PC_PID")
	_sr_wpid=$(pc_pid_from_file "$PC_WATCHER_PID")
	_sr_own_pgid=0
	pc_proc_pgid "$$" && _sr_own_pgid=$PROC_PGID
	_sr_group_killed=0
	if [ -n "$_sr_pid" ] && pc_pid_is_watchdog "$_sr_pid"; then
		_sr_pgid=0
		pc_proc_pgid "$_sr_pid" && _sr_pgid=$PROC_PGID
		# setsid makes the watchdog a session/group leader. One group signal
		# retires the watchdog and every helper (inotifyd, callbacks) without
		# scanning the whole process table.
		if [ "$_sr_pgid" = "$_sr_pid" ] && [ "$_sr_pgid" != "$_sr_own_pgid" ]; then
			kill -s TERM -- "-$_sr_pgid" 2>/dev/null
			_sr_i=0
			while kill -0 -- "-$_sr_pgid" 2>/dev/null && [ "$_sr_i" -lt 12 ]; do
				sleep 0.05
				_sr_i=$(( _sr_i + 1 ))
			done
			if kill -0 -- "-$_sr_pgid" 2>/dev/null; then
				kill -s KILL -- "-$_sr_pgid" 2>/dev/null && _sr_residue=$(( _sr_residue + 1 ))
			fi
			_sr_group_killed=1
		else
			# No dedicated process group (setsid unavailable): fall back to
			# individual validated PIDs.
			if [ -n "$_sr_wpid" ] && pc_pid_is_watcher "$_sr_wpid"; then
				kill -9 "$_sr_wpid" 2>/dev/null && _sr_residue=$(( _sr_residue + 1 ))
			fi
			kill -TERM "$_sr_pid" 2>/dev/null
			_sr_i=0
			while kill -0 "$_sr_pid" 2>/dev/null && [ "$_sr_i" -lt 20 ]; do
				sleep 0.05
				_sr_i=$(( _sr_i + 1 ))
			done
			if kill -0 "$_sr_pid" 2>/dev/null; then
				kill -9 "$_sr_pid" 2>/dev/null && _sr_residue=$(( _sr_residue + 1 ))
			fi
		fi
	elif [ -n "$_sr_wpid" ] && pc_pid_is_watcher "$_sr_wpid"; then
		kill -9 "$_sr_wpid" 2>/dev/null && _sr_residue=$(( _sr_residue + 1 ))
	fi
	# Cheap safety sweep for orphans whose pid file was lost. Kernel threads and
	# app processes are rejected by comm before any cmdline parsing happens.
	for _sr_path in "$PC_PROC_ROOT"/[0-9]*; do
		[ -d "$_sr_path" ] || continue
		_sr_other=${_sr_path##*/}
		pc_is_uint "$_sr_other" || continue
		[ "$_sr_other" = "$$" ] && continue
		pc_comm_is_script "$_sr_other" || continue
		if pc_cmdline_has "$_sr_other" "$MODDIR/bin/screen_event.sh"; then
			kill -9 "$_sr_other" 2>/dev/null && _sr_residue=$(( _sr_residue + 1 ))
		elif pc_cmdline_has "$_sr_other" "$MODDIR/bin/watchdog.sh"; then
			kill -9 "$_sr_other" 2>/dev/null && _sr_residue=$(( _sr_residue + 1 ))
		fi
	done
	rm -f "$PC_WATCHER_PID" "$PC_PID" "$PC_WAKE_FIFO" 2>/dev/null
	SR_RESIDUE=$_sr_residue
	return 0
}

pc_start_runtime() {
	pc_load_config
	if [ "$ENABLED" != "1" ]; then
		return 3
	fi
	_sr_pid=$(pc_pid_from_file "$PC_PID")
	if [ -n "$_sr_pid" ] && pc_pid_is_watchdog "$_sr_pid"; then
		return 0
	fi
	rm -f "$PC_PID" "$PC_WATCHER_PID" "$PC_WAKE_FIFO" 2>/dev/null
	: > "$PC_DAEMON_LOG" 2>/dev/null
	mkfifo "$PC_WAKE_FIFO" 2>/dev/null
	pc_resolve_shell
	_sr_sh=$PC_SHELL
	_sr_setsid=""
	command -v setsid >/dev/null 2>&1 && _sr_setsid=setsid
	# Run the launch in a throw-away `sh -c` process (no script fd), close every
	# inherited fd above stderr, then exec. KernelSU/WebUI exec pipes and other
	# manager internals therefore cannot be held open by the long-lived
	# watchdog, which used to leave a WebUI exec callback pending after reload.
	_sr_launch='
for _sfd_path in /proc/self/fd/*; do
	_sfd=${_sfd_path##*/}
	case "$_sfd" in ""|*[!0-9]*|0|1|2) continue ;; esac
	[ -p "$_sfd_path" ] || [ -S "$_sfd_path" ] || continue
	eval "exec $_sfd>&-" 2>/dev/null
done
if [ -n "$4" ]; then
	exec setsid "$1" "$2" >> "$3" 2>&1 < /dev/null
else
	exec "$1" "$2" >> "$3" 2>&1 < /dev/null
fi
'
	"$_sr_sh" -c "$_sr_launch" pslaunch "$_sr_sh" "$MODDIR/bin/watchdog.sh" "$PC_DAEMON_LOG" "$_sr_setsid" &
	_sr_i=0
	while [ "$_sr_i" -lt 80 ]; do
		_sr_new=$(pc_pid_from_file "$PC_PID")
		if [ -n "$_sr_new" ] && pc_pid_is_watchdog "$_sr_new"; then
			pc_escape_app_cgroup "$_sr_new"
			return 0
		fi
		sleep 0.05
		_sr_i=$(( _sr_i + 1 ))
	done
	return 1
}

# ---------------------------------------------------------------------------
# JSON backup (all user supplied fields are validated; no escaping library)
# ---------------------------------------------------------------------------

pc_json_escape() {
	pc_emit_n "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/	/\\t/g'
}

pc_write_backup() {
	_wb_prefix=${1:-manual}
	_wb_ts=$(date '+%Y%m%d-%H%M%S')
	_wb_name="powerclean-${_wb_prefix}-${_wb_ts}.json"
	_wb_path="$PC_BACKUP_DIR/$_wb_name"
	_wb_iso=$(date '+%Y-%m-%dT%H:%M:%S%z')
	pc_load_config
	if [ "$ENABLED" = "1" ]; then _wb_enabled=true; else _wb_enabled=false; fi
	{
		pc_emit '{'
		pc_emit '  "schema": 1,'
		pc_emit '  "id": "process_sentinel",'
		pc_emit '  "name": "进程哨兵",'
		pc_emit "  \"version\": \"$PC_VERSION\","
		pc_emit "  \"exportedAt\": \"$_wb_iso\","
		pc_emit '  "config": {'
		pc_emit "    \"enabled\": $_wb_enabled,"
		pc_emit "    \"mode\": \"$MODE\","
		pc_emit "    \"custom_ms\": $CUSTOM_MS,"
		pc_emit "    \"clean_preset\": \"$CLEAN_PRESET\","
		pc_emit "    \"clean_target\": \"$CLEAN_TARGET\""
		pc_emit '  },'
		pc_emit '  "rules": ['
		_wb_first=1
		if [ -r "$PC_RULES" ]; then
			while IFS='	' read -r _wb_id _wb_en _wb_mode _wb_rule _wb_main _wb_child || [ -n "$_wb_id" ]; do
				[ -n "$_wb_id" ] || continue
				case "$_wb_id" in \#*) continue ;; esac
				case "$_wb_main" in 0) ;; *) _wb_main=1 ;; esac
				case "$_wb_child" in 0) ;; *) _wb_child=1 ;; esac
				_wb_rule_json=$(pc_json_escape "$_wb_rule")
				case "$_wb_en" in 1) _wb_en_json=true ;; *) _wb_en_json=false ;; esac
				case "$_wb_main" in 1) _wb_main_json=true ;; *) _wb_main_json=false ;; esac
				case "$_wb_child" in 1) _wb_child_json=true ;; *) _wb_child_json=false ;; esac
				if [ "$_wb_first" = "1" ]; then _wb_first=0; else pc_emit ','; fi
				pc_emit "    {\"id\":\"$_wb_id\",\"enabled\":$_wb_en_json,\"mode\":\"$_wb_mode\",\"name\":\"$_wb_rule_json\",\"main\":$_wb_main_json,\"child\":$_wb_child_json}"
			done < "$PC_RULES"
		fi
		pc_emit '  ],'
		pc_emit '  "apps": ['
		_wb_first=1
		if [ -r "$PC_APPS" ]; then
			while IFS='	' read -r _wb_pkg _wb_main _wb_child _wb_enabled || [ -n "$_wb_pkg" ]; do
				[ -n "$_wb_pkg" ] || continue
				case "$_wb_pkg" in \#*) continue ;; esac
				case "$_wb_main" in 1) _wb_main_json=true ;; *) _wb_main_json=false ;; esac
				case "$_wb_child" in 1) _wb_child_json=true ;; *) _wb_child_json=false ;; esac
				case "${_wb_enabled:-1}" in 1) _wb_enabled_json=true ;; *) _wb_enabled_json=false ;; esac
				if [ "$_wb_first" = "1" ]; then _wb_first=0; else pc_emit ','; fi
				pc_emit "    {\"package\":\"$_wb_pkg\",\"main\":$_wb_main_json,\"child\":$_wb_child_json,\"enabled\":$_wb_enabled_json}"
			done < "$PC_APPS"
		fi
		pc_emit '  ],'
		pc_emit '  "keep": ['
		_wb_first=1
		if [ -r "$PC_KEEP" ]; then
			while IFS= read -r _wb_name || [ -n "$_wb_name" ]; do
				[ -n "$_wb_name" ] || continue
				case "$_wb_name" in \#*) continue ;; esac
				_wb_name_json=$(pc_json_escape "$_wb_name")
				if [ "$_wb_first" = "1" ]; then _wb_first=0; else pc_emit ','; fi
				pc_emit "    \"$_wb_name_json\""
			done < "$PC_KEEP"
		fi
		pc_emit '  ]'
		pc_emit '}'
	} > "$_wb_path" 2>/dev/null || return 1
	chmod 0600 "$_wb_path" 2>/dev/null
	WB_PATH=$_wb_path
	WB_SDCARD=""
	if [ -n "$PC_SDCARD_DIR" ]; then
		mkdir -p "$PC_SDCARD_DIR" 2>/dev/null
		if cp "$_wb_path" "$PC_SDCARD_DIR/$_wb_name" 2>/dev/null; then
			WB_SDCARD="$PC_SDCARD_DIR/$_wb_name"
		fi
	fi
	return 0
}

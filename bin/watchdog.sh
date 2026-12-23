#!/system/bin/sh
# Process Sentinel watchdog.
#
# Design notes
# - One long-lived shell process. Cleaning runs inline, so there are no worker
#   processes to collect, signal or wake up.
# - Screen ON : poll at 180 s (saver) or 45 s (balanced). A lightweight inotify
#   child watches the backlight node; its only job is waking this blocking
#   `read` on a screen transition. Without it the loop falls back to a 30 s
#   screen check.
# - Screen OFF: stop all polling. A blocking read on a FIFO either wakes on the
#   inotify backlight event (screen became interactive) or times out after
#   30 minutes. On timeout we run one cleaning pass with a hard 5 second budget
#   and then sleep again. CPU is idle in between.
# - Hot reload is managed by `pcctl reload`, which kills this process tree and
#   starts a fresh watchdog. The new pid is verified by the WebUI.

_self=${0##*/}
_dir=${0%/*}
[ "$_dir" = "$0" ] && _dir=.
[ "$_dir" = "bin" ] && _dir=.
MODDIR=${_dir%/bin}
. "$MODDIR/bin/lib.sh"

pc_ensure_data || exit 1
pc_discover_backlight

_fifo_fd_open=0
_watcher_pid=""

kill_watcher() {
	if [ -n "$_watcher_pid" ] && pc_pid_is_watcher "$_watcher_pid"; then
		kill -9 "$_watcher_pid" 2>/dev/null
	fi
	rm -f "$PC_WATCHER_PID" 2>/dev/null
	_watcher_pid=""
}

open_wake_fifo() {
	[ "$_fifo_fd_open" = "1" ] && return 0
	rm -f "$PC_WAKE_FIFO" 2>/dev/null
	mkfifo "$PC_WAKE_FIFO" 2>/dev/null || return 1
	exec 9<> "$PC_WAKE_FIFO" 2>/dev/null || {
		rm -f "$PC_WAKE_FIFO" 2>/dev/null
		return 1
	}
	_fifo_fd_open=1
	return 0
}

cleanup() {
	kill_watcher
	pc_lock_release
	rm -f "$PC_EVENT_STATE" 2>/dev/null
	if [ "$_fifo_fd_open" = "1" ]; then
		exec 9>&- 2>/dev/null
		_fifo_fd_open=0
	fi
	rm -f "$PC_WAKE_FIFO" 2>/dev/null
	_own_pid=$(pc_pid_from_file "$PC_PID")
	if [ "$_own_pid" = "$$" ]; then
		rm -f "$PC_PID" 2>/dev/null
	fi
}
# A daemon must survive the manager/launcher shell closing its session.
# TERM/INT are the controlled stop/reload path; SIGHUP is ignored just like
# after a normal double-fork daemonization.
trap '' HUP
trap 'cleanup; exit 0' TERM INT

# If another watchdog is alive, never run two copies. The PID file is removed
# by pcctl before a hot reload starts a replacement.
_old_pid=$(pc_pid_from_file "$PC_PID")
if [ -n "$_old_pid" ] && [ "$_old_pid" != "$$" ] && pc_pid_is_watchdog "$_old_pid"; then
	pc_log_daemon "another watchdog is alive (pid $_old_pid); refusing duplicate"
	exit 0
fi

# A SIGKILLed previous watchdog can leave an inotify child with a lost pid file.
# Reap only processes whose cmdline carries this module's screen_event path.
for _rp in "$PC_PROC_ROOT"/[0-9]*; do
	[ -d "$_rp" ] || continue
	_rpid=${_rp##*/}
	pc_is_uint "$_rpid" || continue
	[ "$_rpid" = "$$" ] && continue
	pc_comm_is_script "$_rpid" || continue
	if pc_cmdline_has "$_rpid" "$MODDIR/bin/screen_event.sh"; then
		kill -9 "$_rpid" 2>/dev/null
	fi
done

sync_last_poll_cs() {
	pc_now_cs
	if [ "${_last_poll:-0}" -le 0 ]; then
		_last_poll_cs=0
		return 0
	fi
	_sync_now=$(date +%s)
	_sync_elapsed=$(( _sync_now - _last_poll ))
	[ "$_sync_elapsed" -lt 0 ] && _sync_elapsed=0
	_last_poll_cs=$(( NOW_CS - _sync_elapsed * 100 ))
	[ "$_last_poll_cs" -lt 0 ] && _last_poll_cs=0
	return 0
}

echo "$$" > "$PC_PID"
_boot_stamp=$(date '+%Y-%m-%d %H:%M:%S')
_now=$(date +%s)
pc_load_config
if pc_screen_on; then _boot_screen=on; _boot_phase=active; else _boot_screen=off; _boot_phase=sleep; fi
_last_poll=0
_last_poll_cs=0

if pc_lock_acquire; then
	pc_load_state
	pc_roll_day
	S_STARTED=$_now
	S_SCREEN=$_boot_screen
	S_PHASE=$_boot_phase
	_last_poll=$S_LAST_POLL
	sync_last_poll_cs
	pc_save_state
	pc_lock_release
else
	pc_log_daemon "state lock busy during startup; continuing"
fi
pc_rotate_logs

save_phase() {
	# save_phase <screen> <phase>
	pc_lock_acquire || return 1
	pc_load_state
	S_SCREEN=$1
	S_PHASE=$2
	pc_save_state
	pc_lock_release
}

start_watcher() {
	open_wake_fifo || return 1
	# The watcher is started only for screen-off sleep. The initial on/off state
	# lets the tiny callback suppress brightness-only changes until the screen
	# actually turns back on.
	echo off > "$PC_EVENT_STATE" 2>/dev/null
	if command -v inotifyd >/dev/null 2>&1 && [ -n "$PC_BACKLIGHT" ] && [ -e "$PC_BACKLIGHT" ]; then
		SENTINEL_DATA="$PC_DATA_DIR" SENTINEL_WAKE_FIFO="$PC_WAKE_FIFO" \
			SENTINEL_EVENT_STATE="$PC_EVENT_STATE" SENTINEL_BACKLIGHT="$PC_BACKLIGHT" \
			inotifyd "$MODDIR/bin/screen_event.sh" "$PC_BACKLIGHT" >/dev/null 2>&1 &
		_watcher_pid=$!
		echo "$_watcher_pid" > "$PC_WATCHER_PID"
		_sw_try=0
		while [ "$_sw_try" -lt 40 ]; do
			if pc_pid_is_watcher "$_watcher_pid"; then
				return 0
			fi
			if ! kill -0 "$_watcher_pid" 2>/dev/null; then
				break
			fi
			sleep 0.05
			_sw_try=$(( _sw_try + 1 ))
		done
		kill -9 "$_watcher_pid" 2>/dev/null
		_watcher_pid=""
		rm -f "$PC_WATCHER_PID" 2>/dev/null
	fi
	rm -f "$PC_EVENT_STATE" 2>/dev/null
	return 1
}

stop_watcher() {
	kill_watcher
	rm -f "$PC_EVENT_STATE" 2>/dev/null
}

run_auto_pass() {
	# Caller is in screen-on mode. The lock is held only for the pass.
	pc_lock_acquire || return 1
	pc_load_state
	pc_roll_day
	pc_clean_pass auto all "" 1 1 0
	pc_save_state
	pc_lock_release
	_last_poll=$PL_PASS_START
	_last_poll_cs=$PL_PASS_START_CS
	_rotate_count=$(( _rotate_count + 1 ))
	if [ $(( _rotate_count % 64 )) -eq 0 ]; then
		pc_rotate_logs
	fi
	return 0
}

run_pulse_pass() {
	# Hard 5 second budget. pc_clean_pass checks its deadline while scanning.
	_pulse_start=$(date +%s)
	pc_lock_acquire || return 1
	pc_load_state
	pc_roll_day
	pc_clean_pass pulse all "" 1 1 "$PC_PULSE_SECONDS"
	pc_save_state
	pc_lock_release
	_rotate_count=$(( _rotate_count + 1 ))
	if [ $(( _rotate_count % 64 )) -eq 0 ]; then
		pc_rotate_logs
	fi
	return 0
}

_rotate_count=0
_last_resource_cs=0
_next_pulse=0
_watcher_warned=0

# Open the FIFO once. While the screen is on the watchdog uses it only as a
# timeout-capable blocking read; an inotifyd process is started only when the
# screen goes off, so awake usage stays a single resident process.
open_wake_fifo || true

# With a readable backlight node, check every few seconds while awake. Closing
# the screen is then noticed quickly without any extra helper. Without a
# backlight node fall back to the older 30 second check.
_screen_tick=$PC_SCREEN_TICK
if [ -z "${SENTINEL_SCREEN_TICK:-}" ] && [ -n "$PC_BACKLIGHT" ] && [ -r "$PC_BACKLIGHT" ]; then
	_screen_tick=5
fi
pc_log_detail "$_boot_stamp" "watcher" "START pid=$$ screen=$_boot_screen mode=$MODE interval=$(pc_mode_interval) backlight=${PC_BACKLIGHT:-none} event=on-sleep"

# Main state machine ---------------------------------------------------------
while :; do
	pc_load_config
	if [ "$ENABLED" != "1" ]; then
		pc_log_detail "$(date '+%Y-%m-%d %H:%M:%S')" "watcher" "DISABLED exit pid=$$"
		if pc_lock_acquire; then
			pc_load_state
			S_PHASE=idle
			S_SCREEN=unknown
			pc_save_state
			pc_lock_release
		fi
		break
	fi

	# ---- screen ON ---------------------------------------------------------
	if pc_screen_on; then
		if [ "$_screen_state" != "on" ]; then
			stop_watcher
			pc_log_detail "$(date '+%Y-%m-%d %H:%M:%S')" "watcher" "SCREEN on pid=$$"
			save_phase on active
			_screen_state=on
			# Pick up manual clean counters and the real last poll.
			if pc_lock_acquire; then
				pc_load_state
				_last_poll=$S_LAST_POLL
				sync_last_poll_cs
				pc_lock_release
			fi
		fi
		# Sub-second aware loop. Config is re-read so a mode change takes
		# effect without a restart; screen probing is kept on its own slower
		# cadence so 10 Hz custom polling does not fork getprop every loop.
		pc_now_cs
		_screen_tick_cs=$(( _screen_tick * 100 ))
		_screen_check_cs=$(( NOW_CS + _screen_tick_cs ))
		while :; do
			pc_load_config
			[ "$ENABLED" = "1" ] || break
			pc_now_cs
			_now_cs=$NOW_CS
			if [ "$_last_resource_cs" -le 0 ] || [ $(( _now_cs - _last_resource_cs )) -ge 100 ]; then
				pc_resource_log_append $$ ""
				_last_resource_cs=$_now_cs
			fi
			if [ "$_now_cs" -ge "$_screen_check_cs" ]; then
				if ! pc_screen_on; then
					break
				fi
				_screen_check_cs=$(( _now_cs + _screen_tick_cs ))
			fi
			_interval_ms=$(pc_mode_interval_ms)
			_interval_cs=$(( _interval_ms / 10 ))
			[ "$_interval_cs" -lt 1 ] && _interval_cs=1
			_due_cs=$(( _last_poll_cs + _interval_cs ))
			if [ "$_last_poll_cs" -le 0 ] || [ "$_now_cs" -ge "$_due_cs" ]; then
				if run_auto_pass; then
					_last_poll=$PL_PASS_START
					_last_poll_cs=$PL_PASS_START_CS
				else
					# Avoid a tight retry loop if a WebUI/manual command holds
					# the state lock for a while.
					_last_poll_cs=$(( _now_cs - _interval_cs + 100 ))
				fi
				continue
			fi
			_remain_cs=$(( _due_cs - _now_cs ))
			_screen_remain_cs=$(( _screen_check_cs - _now_cs ))
			_sleep_cs=$_remain_cs
			[ "$_sleep_cs" -gt "$_screen_remain_cs" ] && _sleep_cs=$_screen_remain_cs
			[ "$_sleep_cs" -lt 1 ] && _sleep_cs=1
			_sleep_sec=$(( _sleep_cs / 100 ))
			_sleep_frac=$(( _sleep_cs % 100 ))
			case "$_sleep_frac" in [0-9]) _sleep_frac="0${_sleep_frac}" ;; esac
			_sleep_for="${_sleep_sec}.${_sleep_frac}"
			# No event watcher while awake: use the builtin timeout read on the
			# wake FIFO to avoid spawning sleep on every loop.
			if [ "$_fifo_fd_open" = "1" ]; then
				IFS= read -r -t "$_sleep_for" _wake_byte <&9 2>/dev/null
			else
				sleep "$_sleep_for"
			fi
		done
		# Screen went off or the module was disabled. Loop to decide.
		continue
	fi

	# ---- screen OFF --------------------------------------------------------
	_now=$(date +%s)
	if [ "$_screen_state" != "off" ]; then
		_screen_state=off
		pc_log_detail "$(date '+%Y-%m-%d %H:%M:%S')" "watcher" "SCREEN off pid=$$ entering deep sleep; pulse=${PC_OFF_INTERVAL}s budget=${PC_PULSE_SECONDS}s"
		if start_watcher; then
			_watcher_warned=0
		elif [ "$_watcher_warned" != "1" ]; then
			pc_log_daemon "screen event watcher unavailable; next screen-on check is the 30 minute pulse"
			_watcher_warned=1
		fi
		save_phase off sleep
		_next_pulse=$(( _now + PC_OFF_INTERVAL ))
	else
		# If the watcher died while we were asleep, only a later wake (pulse or
		# an event) can detect it. Try to restore it before blocking again.
		if [ -z "$_watcher_pid" ] || ! pc_pid_is_watcher "$_watcher_pid"; then
			if start_watcher; then
				_watcher_warned=0
			elif [ "$_watcher_warned" != "1" ]; then
				pc_log_daemon "screen event watcher unavailable; next screen-on check is the 30 minute pulse"
				_watcher_warned=1
			fi
		fi
		# Phase may have been left as "pulse" by an interrupted run.
		save_phase off sleep
	fi

	# Blocking wait: a backlight event wakes us immediately, otherwise the
	# read times out at the next 30 minute pulse. No polling happens here.
	_now=$(date +%s)
	if [ "$_next_pulse" -le 0 ]; then
		_next_pulse=$(( _now + PC_OFF_INTERVAL ))
	fi
	if [ "$_now" -lt "$_next_pulse" ]; then
		_remain=$(( _next_pulse - _now ))
		if [ "$_fifo_fd_open" = "1" ]; then
			IFS= read -r -t "$_remain" _wake_byte <&9 2>/dev/null
		else
			sleep "$_remain"
		fi
		# On an event, re-check screen first. On timeout, continue to pulse.
		if pc_screen_on; then
			continue
		fi
		_now=$(date +%s)
		if [ "$_now" -lt "$_next_pulse" ]; then
			continue
		fi
	fi

	# A pulse may have been scheduled while the screen turned on; never clean
	# while interactive in the screen-off branch.
	if pc_screen_on; then
		continue
	fi
	_pulse_at=$(date +%s)
	save_phase off pulse
	if ! run_pulse_pass; then
		pc_log_daemon "pulse skipped: state lock unavailable"
	fi
	_next_pulse=$(( _pulse_at + PC_OFF_INTERVAL ))
	_now=$(date +%s)
	if [ "$_next_pulse" -le "$_now" ]; then
		_next_pulse=$(( _now + PC_OFF_INTERVAL ))
	fi
	save_phase off sleep
done

cleanup
exit 0

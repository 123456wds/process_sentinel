#!/usr/bin/env bash
# Backend / watchdog integration tests for local development.
# Requirements: bash, mksh, coreutils. Runs against a fake /proc and fake
# getprop/inotifyd/pm; never touches the real root manager installation.

set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d /tmp/process-sentinel-test.XXXXXX)"
SHIM="$WORK/fakebin"
mkdir -p "$SHIM"
CID=0
PASS=0
FAIL=0
declare -a SLEEPERS=()

cleanup() {
	for p in "${SLEEPERS[@]:-}"; do kill -9 "$p" 2>/dev/null || true; done
	for f in "$WORK"/*/state/watchdog.pid; do
		[ -f "$f" ] || continue
		kill -9 "$(cat "$f" 2>/dev/null)" 2>/dev/null || true
	done
	for f in "$WORK"/*/state/watcher.pid; do
		[ -f "$f" ] || continue
		kill -9 "$(cat "$f" 2>/dev/null)" 2>/dev/null || true
	done
	pkill -f "$SHIM/inotifyd" 2>/dev/null || true
	rm -rf "$WORK"
}
trap cleanup EXIT

cat > "$SHIM/getprop" <<'EOF'
#!/bin/sh
case "$1" in
	debug.tracing.screen_state) cat "$SENTINEL_TEST_SCREEN_STATE" 2>/dev/null || echo 2 ;;
	sys.boot_completed) echo 1 ;;
	ro.build.version.release) echo 15 ;;
	ro.build.version.sdk) echo 35 ;;
	ro.product.cpu.abi) echo arm64-v8a ;;
	*) echo "" ;;
esac
EOF
cat > "$SHIM/pm" <<'EOF'
#!/bin/sh
case "$*" in
	"list packages -3")
		printf 'package:com.test.app\npackage:com.test.other\n' ;;
	"list packages")
		printf 'package:android\npackage:com.android.systemui\npackage:com.test.app\npackage:com.test.other\npackage:com.google.android.gms\n' ;;
esac
EOF
cat > "$SHIM/inotifyd" <<'EOF'
#!/bin/sh
# Test shim with inotifyd's calling convention. It polls a 0.1 s interval only
# in tests; the device uses the real toybox inotifyd.
prog=$1; spec=$2; file=${spec%%:*}; prev=x
while :; do
	if [ -r "$file" ]; then IFS= read -r cur < "$file" || cur=""; else cur=missing; fi
	if [ "$cur" != "$prev" ]; then
		mksh "$prog" w "$file" >/dev/null 2>&1
		prev=$cur
	fi
	sleep 0.1
done
EOF
chmod 0755 "$SHIM"/*

export PATH="$SHIM:$PATH"
export SENTINEL_SH=mksh
SENTINEL_TEST_SCREEN_STATE="$WORK/screen_state"
export SENTINEL_TEST_SCREEN_STATE
unset SENTINEL_POLL_SAVER SENTINEL_POLL_BALANCED SENTINEL_OFF_INTERVAL SENTINEL_PULSE_SECONDS SENTINEL_SCREEN_TICK

PCTL() { mksh "$ROOT/bin/pcctl" "$@"; }

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (expected [$3], got [$2])"; fi; }
has() { case "$2" in *"$3"*) ok "$1" ;; *) bad "$1 (missing [$3] in [$2])" ;; esac; }
rc_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (expected rc $3, got $2: $4)"; fi; }

new_env() {
	CID=$((CID + 1))
	export SENTINEL_DATA="$WORK/data$CID"
	export SENTINEL_PROC="$WORK/proc$CID"
	export SENTINEL_SDCARD_DIR="$WORK/sd$CID"
	export SENTINEL_BACKLIGHT="$WORK/brightness$CID"
	mkdir -p "$SENTINEL_PROC"
	printf '2\n' > "$SENTINEL_TEST_SCREEN_STATE"
	printf '150\n' > "$SENTINEL_BACKLIGHT"
}
new_realproc_env() {
	new_env
	export SENTINEL_PROC=/proc
}

wait_for() {
	local seconds=$1; shift
	local end=$((SECONDS + seconds))
	while [ "$SECONDS" -lt "$end" ]; do
		if "$@" >/dev/null 2>&1; then return 0; fi
		sleep 0.1
	done
	return 1
}

status_has() { PCTL status 2>/dev/null | grep -q "^$1=$2$"; }

mkfake() {
	# mkfake <pid> <process-name> <uid>
	local pid=$1 name=$2 uid=$3 d="$SENTINEL_PROC/$1"
	mkdir -p "$d"
	printf '%s\0' "$name" > "$d/cmdline"
	printf 'Name:\t%s\nUid:\t%s\t%s\t%s\t%s\n' "${name%%:*}" "$uid" "$uid" "$uid" "$uid" > "$d/status"
	printf '1000 500 0 0 0 0 0 0 0 0\n' > "$d/statm"
	printf '%s (%s) S 1 1 1 0 -1 0 0 0 0 0 0 0 0 0 5 0 1 0 100 1000 500 0\n' "$pid" "$name" > "$d/stat"
}
spawn_sleeper() {
	sleep 300 &
	LAST_PID=$!
	SLEEPERS+=("$LAST_PID")
	disown "$LAST_PID" 2>/dev/null || true
}

echo "== 1. defaults and protected configuration =="
new_env
S=$(PCTL status)
has "default saver poll = 180s" "$S" "poll_interval=180"
has "screen-off timer = 1800s" "$S" "off_interval=1800"
has "screen-off pulse budget = 5s" "$S" "pulse_seconds=5"
has "default rules" "$S" "rules_active=5"
has "default master enabled" "$S" "enabled=1"
OUT=$(PCTL set mode fast 2>&1); RC=$?; rc_eq "invalid mode rejected" "$RC" 2 "$OUT"; has "invalid mode code" "$OUT" "error=invalid-mode"
PCTL set clean-child 0 >/dev/null
OUT=$(PCTL set clean-main 0 2>&1); RC=$?; rc_eq "both scopes off rejected" "$RC" 2 "$OUT"; has "both scopes error" "$OUT" "error=min-one"
PCTL set clean-main 1 >/dev/null; PCTL set clean-child 1 >/dev/null
OUT=$(PCTL set mode balanced 2>&1); has "balanced interval" "$OUT" "poll_interval=45"

echo "== 2. rule and app safety =="
new_env
OUT=$(PCTL rule-add fuzzy abc 2>&1); RC=$?; has "short fuzzy rejected" "$OUT" "error=fuzzy-too-short"
OUT=$(PCTL rule-add exact 'bad name' 2>&1); RC=$?; has "bad chars rejected" "$OUT" "error=invalid-name"
OUT=$(PCTL rule-add exact com.android.systemui 2>&1); RC=$?; has "protected name rejected" "$OUT" "error=protected-name"
OUT=$(PCTL rule-add exact com.miui.analytics 2>&1); RC=$?; has "duplicate rejected" "$OUT" "error=duplicate"
OUT=$(PCTL app-set com.android.systemui 1 1 1 2>&1); RC=$?; has "protected app rejected" "$OUT" "error=protected-app"
OUT=$(PCTL app-set com.test.app 1 0 0 2>&1); RC=$?; has "empty app scope rejected" "$OUT" "error=min-one"
PCTL set clean-child 0 >/dev/null
PCTL app-set com.test.app 1 1 1 >/dev/null
OUT=$(PCTL set clean-main 0 2>&1); has "global scope guard" "$OUT" "error=min-one"
PCTL set clean-main 1 >/dev/null; PCTL set clean-child 1 >/dev/null
OUT=$(PCTL app-set com.test.app 1 1 1 2>&1); has "fresh app set" "$OUT" "ok=1"
OUT=$(PCTL rule-add fuzzy analytics 2>&1); has "valid fuzzy added" "$OUT" "ok=1"
ID=$(PCTL rules | awk -F '\t' '$4=="analytics"{print $1}')
OUT=$(PCTL rule-toggle "$ID" 0 2>&1); has "rule toggled" "$OUT" "ok=1"; PCTL rules | grep -q "^$ID	0	fuzzy	analytics$" && ok "toggle persisted" || bad "toggle persisted"
PCTL rule-toggle "$ID" 1 >/dev/null; PCTL rule-delete "$ID" >/dev/null
if PCTL rules | grep -q "	analytics$"; then bad "rule delete persisted"; else ok "rule delete persisted"; fi
OUT=$(PCTL rules-reset 2>&1); has "reset succeeds" "$OUT" "total=10"; has "reset reports backup" "$OUT" "backup="

echo "== 3. cleaning by rule, app, scope and PID =="
new_env
mkfake 999 system_server 1000
spawn_sleeper; A=$LAST_PID; mkfake "$A" "com.test.app:push" 10123
spawn_sleeper; B=$LAST_PID; mkfake "$B" "com.test.app" 10123
spawn_sleeper; C=$LAST_PID; mkfake "$C" "com.other.svc:remote" 10124
spawn_sleeper; D=$LAST_PID; mkfake "$D" "com.test.app:worker" 10123
PCTL rule-add fuzzy push >/dev/null
PCTL app-set com.test.app 1 1 0 >/dev/null
OUT=$(PCTL clean-now 2>&1)
has "fuzzy + app cleanup counts" "$OUT" "killed=2"
if kill -0 "$A" 2>/dev/null; then bad "fuzzy rule process should die"; else ok "fuzzy rule process died"; fi
if kill -0 "$B" 2>/dev/null; then bad "main process should die"; else ok "main process died"; fi
if kill -0 "$D" 2>/dev/null; then ok "excluded child stayed alive"; else bad "excluded child should stay alive"; fi
OUT=$(PCTL clean-app com.test.app 0 1 2>&1); has "explicit child-only app cleanup" "$OUT" "killed=1"
if kill -0 "$D" 2>/dev/null; then bad "explicit child should die"; else ok "explicit child died"; fi
if kill -0 "$C" 2>/dev/null; then ok "unrelated process untouched"; else bad "unrelated process should stay alive"; fi
spawn_sleeper; E=$LAST_PID; mkfake "$E" "com.test.app" 10123
PCTL app-set com.test.app 1 1 1 >/dev/null
PCTL set clean-main 0 >/dev/null
OUT=$(PCTL clean-apps 2>&1); has "global main exclusion kills child only" "$OUT" "killed=0"
if kill -0 "$E" 2>/dev/null; then ok "main survived global exclusion"; else bad "main should survive global exclusion"; fi
PCTL set clean-main 1 >/dev/null
OUT=$(PCTL clean-pid "$E" 99999 2>&1); RC=$?; has "PID UID mismatch rejected" "$OUT" "error=uid-mismatch"; rc_eq "PID mismatch rc" "$RC" 3 "$OUT"
if kill -0 "$E" 2>/dev/null; then ok "UID mismatch did not kill"; else bad "UID mismatch killed process"; fi
OUT=$(PCTL clean-pid "$E" 10123 2>&1); has "PID cleanup succeeds" "$OUT" "killed=1"
if kill -0 "$E" 2>/dev/null; then bad "PID cleanup should kill"; else ok "PID cleanup killed"; fi
OUT=$(PCTL clean-pid 999 2>&1); RC=$?; has "protected PID rejected" "$OUT" "error=protected"; rc_eq "protected PID rc" "$RC" 3 "$OUT"
PCTL set enabled 0 >/dev/null
spawn_sleeper; F=$LAST_PID; mkfake "$F" "com.test.app:push" 10123
OUT=$(PCTL clean-now 2>&1); has "manual cleanup works with master off" "$OUT" "ok=1"; has "manual cleanup count with master off" "$OUT" "killed=1"
S=$(PCTL status); has "master remains off" "$S" "enabled=0"; has "master-off runtime is zero" "$S" "running=0"

echo "== 4. backup JSON, rollover and log rotation =="
new_env
PCTL app-set com.test.app 1 1 0 >/dev/null
PCTL rule-add fuzzy analytics >/dev/null
OUT=$(PCTL backup 2>&1)
BP=$(printf '%s\n' "$OUT" | sed -n 's/^path=//p')
if python3 - "$BP" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as f:
    data = json.load(f)
assert data["schema"] == 1 and data["name"] == "进程哨兵"
assert len(data["rules"]) == 11 and data["apps"][0]["package"] == "com.test.app"
assert data["config"]["mode"] == "saver"
PY
then ok "backup JSON structure and content"; else bad "backup JSON structure and content"; fi
printf 'STARTED=1\nTODAY=1999-01-01\nTODAY_KILLS=99\nTODAY_FREED_KB=999\nTODAY_PASSES=9\nTOTAL_KILLS=123\n' > "$SENTINEL_DATA/state/state.conf"
PCTL clean-now >/dev/null
S=$(PCTL status); has "day rollover clears today's kills" "$S" "today_kills=0"; has "day rollover keeps total kills" "$S" "total_kills=123"
head -c 560000 /dev/zero | tr '\0' 'x' > "$SENTINEL_DATA/logs/detail.log"
mksh -c ". \"$ROOT/bin/lib.sh\"; pc_rotate_logs"
BYTES=$(wc -c < "$SENTINEL_DATA/logs/detail.log")
if [ "$BYTES" -le 524288 ]; then ok "log rotation shrinks oversized log ($BYTES bytes)"; else bad "log rotation left $BYTES bytes"; fi
if [ ! -e "$SENTINEL_DATA/.lock" ]; then ok "lock released"; else bad "stale lock left"; fi

echo "== 5. daemon, screen state, event wake and hot reload =="
new_realproc_env
OUT=$(PCTL start 2>&1); has "watchdog starts" "$OUT" "ok=1"
if wait_for 4 status_has running 1; then ok "watchdog running state"; else bad "watchdog running state timeout"; fi
if wait_for 4 status_has watcher 1; then ok "backlight event watcher running"; else bad "backlight event watcher did not start"; fi
if wait_for 2 status_has phase active; then ok "initial screen-on phase"; else bad "initial screen-on phase timeout"; fi
OLD=$(PCTL status | sed -n 's/^pid=//p')
K0=$(PCTL status | sed -n 's/^today_kills=//p'); R0=$(PCTL status | sed -n 's/^rules_active=//p')
printf '1\n' > "$SENTINEL_TEST_SCREEN_STATE"; printf '0\n' > "$SENTINEL_BACKLIGHT"
if wait_for 3 status_has phase sleep; then ok "screen off enters deep sleep via event"; else bad "screen off did not enter sleep"; fi
if status_has screen off; then ok "screen state is off"; else bad "screen state is not off"; fi
printf '2\n' > "$SENTINEL_TEST_SCREEN_STATE"; printf '160\n' > "$SENTINEL_BACKLIGHT"
if wait_for 3 status_has phase active; then ok "screen on wakes before the 30 minute timer"; else bad "screen on wake timeout"; fi
OUT=$(PCTL reload 2>&1)
has "reload reports old pid" "$OUT" "old_pid=$OLD"
NEW=$(printf '%s\n' "$OUT" | sed -n 's/^new_pid=//p')
if [ -n "$NEW" ] && [ "$NEW" != "$OLD" ]; then ok "reload changes PID ($OLD -> $NEW)"; else bad "reload PID did not change"; fi
if kill -0 "$OLD" 2>/dev/null; then bad "old watchdog still alive"; else ok "old watchdog is gone"; fi
if wait_for 3 status_has running 1; then ok "new watchdog running"; else bad "new watchdog did not run"; fi
if wait_for 4 status_has watcher 1; then ok "new event watcher running"; else bad "new event watcher missing"; fi
eq "today kills preserved across reload" "$(PCTL status | sed -n 's/^today_kills=//p')" "$K0"
eq "active rules preserved across reload" "$(PCTL status | sed -n 's/^rules_active=//p')" "$R0"
OUT=$(PCTL set enabled 0 2>&1); has "master off stops watchdog" "$OUT" "running=0"
if wait_for 2 status_has running 0; then ok "status reports stopped"; else bad "status still running after disable"; fi
OUT=$(PCTL set enabled 1 2>&1); has "master on restarts watchdog" "$OUT" "running=1"
if wait_for 4 status_has running 1; then ok "watchdog restarted from master switch"; else bad "watchdog did not restart"; fi
PCTL stop >/dev/null
sleep 0.3
if PCTL status | grep -q '^running=1$'; then bad "stop left watchdog running"; else ok "stop leaves watchdog stopped"; fi
if [ -n "$(ps -eo args | grep '[w]atchdog.sh' | grep -v 'test_backend' || true)" ]; then bad "watchdog process leftover"; else ok "no watchdog process leftover"; fi
if [ -n "$(ps -eo args | grep '[s]creen_event.sh' | grep -v 'test_backend' || true)" ]; then bad "screen_event process leftover"; else ok "no watcher process leftover"; fi

echo "== 6. screen-off pulse budget (accelerated test only) =="
new_env
PCTL rule-add fuzzy budget-target >/dev/null
for i in $(seq 1 420); do mkfake "$((900000 + i))" "com.budget-target:child$i" 10999; done
printf '1\n' > "$SENTINEL_TEST_SCREEN_STATE"; printf '0\n' > "$SENTINEL_BACKLIGHT"
export SENTINEL_OFF_INTERVAL=1 SENTINEL_PULSE_SECONDS=1 SENTINEL_POLL_SAVER=1 SENTINEL_SCREEN_TICK=1
setsid mksh "$ROOT/bin/watchdog.sh" > "$WORK/budget-daemon.log" 2>&1 < /dev/null &
BUDGET_LAUNCH=$!
found=0
for i in $(seq 1 140); do
	if [ -r "$SENTINEL_DATA/logs/detail.log" ] && grep -q 'budget 1s reached' "$SENTINEL_DATA/logs/detail.log"; then found=1; break; fi
	sleep 0.1
done
eq "pulse scan is cut off at its budget" "$found" 1
if grep -q 'truncated=1' "$SENTINEL_DATA/logs/detail.log" 2>/dev/null; then ok "pulse logs truncated=1"; else bad "pulse truncation was not logged"; fi
if [ -r "$SENTINEL_DATA/state/watchdog.pid" ]; then kill -9 "$(cat "$SENTINEL_DATA/state/watchdog.pid")" 2>/dev/null || true; fi
kill -9 "$BUDGET_LAUNCH" 2>/dev/null || true
wait "$BUDGET_LAUNCH" 2>/dev/null || true
unset SENTINEL_OFF_INTERVAL SENTINEL_PULSE_SECONDS SENTINEL_POLL_SAVER SENTINEL_SCREEN_TICK

echo
printf 'RESULT: %s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]

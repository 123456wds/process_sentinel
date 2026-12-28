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
	for f in "$WORK"/*/state/test-procs.tsv; do
		[ -f "$f" ] || continue
		_d=${f%/state/test-procs.tsv}
		SENTINEL_DATA=$_d SENTINEL_PROC=/proc SENTINEL_SH=mksh SENTINEL_SDCARD_DIR="$_d-sd" \
			SENTINEL_BACKLIGHT="$_d-bright" mksh "$ROOT/bin/pcctl" test-proc stop >/dev/null 2>&1 || true
	done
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
		printf 'package:android\npackage:com.android.systemui\npackage:com.test.app\npackage:com.test.other\npackage:com.test.sys\npackage:com.google.android.gms\n' ;;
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
	has "version is 1.3.8" "$S" "version=1.3.8"
	has "default saver poll = 10s" "$S" "poll_interval=10"
has "screen-off timer = 1800s" "$S" "off_interval=1800"
has "screen-off pulse budget = 5s" "$S" "pulse_seconds=5"
has "default rules" "$S" "rules_active=5"
	has "default master enabled" "$S" "enabled=1"
	has "default clean preset" "$S" "clean_preset=rules"
	has "default clean target" "$S" "clean_target=child"
	has "guide starts unseen" "$S" "guide_seen=0"
	PCTL guide-seen >/dev/null 2>&1
	S=$(PCTL status)
	if printf '%s\n' "$S" | grep -q '^guide_seen=1$'; then ok "guide-seen marker persists in status"; else bad "guide-seen marker did not persist"; fi
	OUT=$(PCTL set mode fast 2>&1); RC=$?; rc_eq "invalid mode rejected" "$RC" 2 "$OUT"; has "invalid mode code" "$OUT" "error=invalid-mode"
	OUT=$(PCTL set clean-main 0 2>&1); has "legacy global scope key rejected" "$OUT" "error=invalid-key"
	if PCTL status | grep -q '^app_main='; then bad "global app_main field removed"; else ok "global app_main field removed"; fi
	OUT=$(PCTL set mode balanced 2>&1); has "balanced interval = 5s" "$OUT" "poll_interval=5"
	OUT=$(PCTL set mode custom 2>&1); has "custom mode accepted" "$OUT" "mode=custom"; has "custom default interval = 0.5s" "$OUT" "poll_interval=0.5"
	OUT=$(PCTL set custom-ms 100 2>&1); has "custom minimum = every 0.1s" "$OUT" "poll_interval=0.1"; has "custom minimum persists" "$OUT" "custom_ms=100"
	OUT=$(PCTL set custom-ms 1000 2>&1); has "custom 1.0s accepted" "$OUT" "poll_interval=1.0"
	OUT=$(PCTL set custom-ms 900 2>&1); has "custom 0.9s accepted" "$OUT" "poll_interval=0.9"
	OUT=$(PCTL set custom-ms 1500 2>&1); has "partial-second long interval rejected" "$OUT" "error=invalid-custom-ms"
	OUT=$(PCTL set custom-ms 3723000 2>&1); has "custom 1h2m3s accepted" "$OUT" "poll_interval=3723.0"
	OUT=$(PCTL set custom-ms 86399000 2>&1); has "custom 23:59:59 accepted" "$OUT" "poll_interval=86399.0"
	OUT=$(PCTL set custom-ms 86400000 2>&1); has "custom 24h rejected" "$OUT" "error=invalid-custom-ms"
	OUT=$(PCTL set custom-ms 99 2>&1); has "custom interval below range rejected" "$OUT" "error=invalid-custom-ms"
	OUT=$(PCTL set custom-ms 250 2>&1); has "custom interval requires 0.1s steps" "$OUT" "error=invalid-custom-ms"
	OUT=$(PCTL set custom-ms 1001 2>&1); has "custom interval above range rejected" "$OUT" "error=invalid-custom-ms"
	PCTL set mode saver >/dev/null
	mkdir -p "$SENTINEL_DATA/.lock"
	printf '%s 999999999\n' "$$" > "$SENTINEL_DATA/.lock/pid"
	OUT=$(PCTL set mode saver 2>&1); has "stale lock with reused PID is cleared" "$OUT" "ok=1"
	mkdir -p "$SENTINEL_DATA/.lock"
	printf '%s\n' "$$" > "$SENTINEL_DATA/.lock/pid"
	OUT=$(PCTL set mode saver 2>&1); has "legacy lock with unrelated live PID is cleared" "$OUT" "ok=1"

echo "== 2. rule and app safety =="
new_env
OUT=$(PCTL rule-add fuzzy a 1 1 2>&1); has "one-character fuzzy rule allowed" "$OUT" "ok=1"
OUT=$(PCTL rule-add exact '含 空格 "x" \ y' 1 0 2>&1); has "spaces quotes and backslash allowed" "$OUT" "ok=1"
OUT=$(PCTL rule-add exact com.android.systemui 1 1 2>&1); has "protected name can still be stored (ignored by cleaner)" "$OUT" "ok=1"
OUT=$(PCTL rule-add exact 'needs a scope' 0 0 2>&1); RC=$?; has "rule needs a main/child scope" "$OUT" "error=min-one"
OUT=$(PCTL rule-add exact com.miui.analytics 2>&1); RC=$?; has "duplicate rejected" "$OUT" "error=duplicate"
OUT=$(PCTL app-set com.android.systemui 1 1 1 2>&1); RC=$?; has "protected app rejected" "$OUT" "error=protected-app"
OUT=$(PCTL app-set com.test.app 1 0 0 2>&1); RC=$?; has "empty app scope rejected" "$OUT" "error=min-one"
OUT=$(PCTL app-set com.test.app 1 1 1 2>&1); has "fresh app set" "$OUT" "ok=1"
OUT=$(PCTL rule-add fuzzy analytics 1 1 2>&1); has "valid fuzzy added" "$OUT" "ok=1"
ID=$(PCTL rules | awk -F '\t' '$4=="analytics"{print $1}')
OUT=$(PCTL rule-toggle "$ID" 0 2>&1); has "rule toggled" "$OUT" "ok=1"; PCTL rules | grep -q "^$ID	0	fuzzy	analytics	1	1$" && ok "toggle persisted with scope flags" || bad "toggle persisted with scope flags"
PCTL rule-toggle "$ID" 1 >/dev/null; PCTL rule-delete "$ID" >/dev/null
if PCTL rules | grep -q "	analytics	"; then bad "rule delete persisted"; else ok "rule delete persisted"; fi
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
spawn_sleeper; G=$LAST_PID; mkfake "$G" "com.test.app:sync" 10123
PCTL app-set com.test.app 1 0 1 >/dev/null
OUT=$(PCTL clean-apps 2>&1); has "per-app exclusion kills child only" "$OUT" "killed=1"
if kill -0 "$E" 2>/dev/null; then ok "main survived per-app exclusion"; else bad "main should survive per-app exclusion"; fi
if kill -0 "$G" 2>/dev/null; then bad "child should die under per-app exclusion"; else ok "per-app scope is stored and enforced"; fi
OUT=$(PCTL clean-pid "$E" 99999 2>&1); RC=$?; has "PID UID mismatch rejected" "$OUT" "error=uid-mismatch"; rc_eq "PID mismatch rc" "$RC" 3 "$OUT"
if kill -0 "$E" 2>/dev/null; then ok "UID mismatch did not kill"; else bad "UID mismatch killed process"; fi
OUT=$(PCTL clean-pid "$E" 10123 2>&1); has "PID cleanup succeeds" "$OUT" "killed=1"
if kill -0 "$E" 2>/dev/null; then bad "PID cleanup should kill"; else ok "PID cleanup killed"; fi
OUT=$(PCTL clean-pid 999 2>&1); RC=$?; has "protected PID rejected" "$OUT" "error=protected"; rc_eq "protected PID rc" "$RC" 3 "$OUT"
PCTL set enabled 0 >/dev/null
spawn_sleeper; F=$LAST_PID; mkfake "$F" "com.test.app:push" 10123
OUT=$(PCTL clean-now 2>&1); has "manual cleanup works with master off" "$OUT" "ok=1"; has "manual cleanup count with master off" "$OUT" "killed=1"
S=$(PCTL status); has "master remains off" "$S" "enabled=0"; has "master-off runtime is zero" "$S" "running=0"

echo "== 3b. per-rule main/child flags and unrestricted names =="
new_env
spawn_sleeper; H=$LAST_PID; mkfake "$H" "com.flagtest" 10301
spawn_sleeper; I=$LAST_PID; mkfake "$I" "com.flagtest:child" 10301
spawn_sleeper; J=$LAST_PID; mkfake "$J" "a" 10302
spawn_sleeper; K=$LAST_PID; mkfake "$K" "含 空格 子" 10303
PCTL rule-add fuzzy flagtest 0 1 >/dev/null
PCTL rule-add exact a 1 0 >/dev/null
PCTL rule-add fuzzy '含 空格' 1 1 >/dev/null
OUT=$(PCTL clean-now 2>&1); has "rule flags + unrestricted names cleanup count" "$OUT" "killed=3"
if kill -0 "$H" 2>/dev/null; then ok "rule with child-only scope spares main process"; else bad "rule child-only scope killed main"; fi
if kill -0 "$I" 2>/dev/null; then bad "rule child-only scope missed child"; else ok "rule with child-only scope kills child"; fi
if kill -0 "$J" 2>/dev/null; then bad "one-character exact rule missed process"; else ok "one-character exact rule works"; fi
if kill -0 "$K" 2>/dev/null; then bad "fuzzy rule with spaces missed process"; else ok "fuzzy rule with spaces works"; fi
APP_PROCS=$(PCTL processes apps)
if printf '%s\n' "$APP_PROCS" | awk -F '\t' '$4=="com.flagtest"{ok=1} END{exit !ok}'; then
	ok "apps process scan keeps package-like names"
else
	bad "apps process scan dropped com.flagtest"
fi
if printf '%s\n' "$APP_PROCS" | awk -F '\t' '$4=="a"{ok=1} END{exit !ok}'; then
	bad "apps process scan included a native one-character name"
else
	ok "apps process scan skips native names"
fi

echo "== 3c. app rule switch and live rule scope =="
new_env
spawn_sleeper; L=$LAST_PID; mkfake "$L" "com.test.app" 10123
spawn_sleeper; M=$LAST_PID; mkfake "$M" "com.test.app:worker" 10123
PCTL app-set com.test.app 1 1 1 >/dev/null
S=$(PCTL status)
has "app rule counts as selected" "$S" "apps_selected=1"
has "app rule enabled by default" "$S" "apps_enabled=1"
if PCTL apps | grep -q '^selected	com.test.app	1	1	1$'; then ok "apps output carries enabled flag"; else bad "apps output missing enabled flag"; fi
PCTL app-enable com.test.app 0 >/dev/null
S=$(PCTL status); has "disabled app rule counted as not enabled" "$S" "apps_enabled=0"
if PCTL apps | grep -q '^selected	com.test.app	1	1	0$'; then ok "app rule scope retained while paused"; else bad "app rule scope lost while paused"; fi
OUT=$(PCTL clean-apps 2>&1); has "disabled app rule is skipped by clean-apps" "$OUT" "killed=0"
if kill -0 "$L" 2>/dev/null && kill -0 "$M" 2>/dev/null; then ok "paused app rule leaves both scopes alive"; else bad "paused app rule cleaned a process"; fi
OUT=$(PCTL clean-app com.test.app 1 0 2>&1); has "manual clean of paused app rule still works" "$OUT" "killed=1"
if kill -0 "$L" 2>/dev/null; then bad "manual main clean did not kill"; else ok "manual main clean killed while app rule paused"; fi
if kill -0 "$M" 2>/dev/null; then ok "manual main-only clean spared child"; else bad "manual main-only clean killed child"; fi
PCTL app-enable com.test.app 1 >/dev/null
OUT=$(PCTL clean-apps 2>&1); has "re-enabled app rule cleans remaining child" "$OUT" "killed=1"
if kill -0 "$M" 2>/dev/null; then bad "re-enabled app rule did not clean child"; else ok "re-enabled app rule cleaned child"; fi
OUT=$(PCTL app-set com.test.app 0 0 0 0 2>&1); has "app rule can be removed" "$OUT" "ok=1"
S=$(PCTL status)
has "removed app rule not counted as selected" "$S" "apps_selected=0"
has "removed app rule not counted as enabled" "$S" "apps_enabled=0"

new_env
spawn_sleeper; N=$LAST_PID; mkfake "$N" "com.scopetest" 10401
spawn_sleeper; O=$LAST_PID; mkfake "$O" "com.scopetest:child" 10401
PCTL rule-add fuzzy scopetest 1 1 >/dev/null
ID=$(PCTL rules | awk -F '\t' '$4=="scopetest"{print $1}')
OUT=$(PCTL rule-scope "$ID" 0 1 2>&1); has "live rule scope switches to child-only" "$OUT" "ok=1"
OUT=$(PCTL clean-now 2>&1); has "child-only live rule scope cleans one" "$OUT" "killed=1"
if kill -0 "$N" 2>/dev/null && ! kill -0 "$O" 2>/dev/null; then ok "child-only rule scope spared main"; else bad "child-only rule scope did not spare main"; fi
OUT=$(PCTL rule-scope "$ID" 1 0 2>&1); has "live rule scope switches to main-only" "$OUT" "ok=1"
OUT=$(PCTL clean-now 2>&1); has "main-only live rule scope cleans one" "$OUT" "killed=1"
if kill -0 "$N" 2>/dev/null; then bad "main-only rule scope did not clean main"; else ok "main-only rule scope cleaned main"; fi
if PCTL rules | grep -q "^$ID	1	fuzzy	scopetest	1	0$"; then ok "rule-scope persisted in six-column store"; else bad "rule-scope failed to persist"; fi
OUT=$(PCTL rule-scope "$ID" 0 0 2>&1); has "rule-scope rejects empty scope" "$OUT" "error=min-one"

new_env
mkdir -p "$SENTINEL_DATA"
printf 'com.test.app\t1\t0\n' > "$SENTINEL_DATA/apps.tsv"
if PCTL apps | grep -q '^selected	com.test.app	1	0	1$'; then ok "three-column legacy app row defaults to enabled"; else bad "legacy app row enabled default failed"; fi
S=$(PCTL status); has "legacy app row counted as enabled" "$S" "apps_enabled=1"

echo "== 3d. ordinary and deep cleanup presets =="
new_env
spawn_sleeper; PA=$LAST_PID; mkfake "$PA" "com.test.app" 10123
spawn_sleeper; PB=$LAST_PID; mkfake "$PB" "com.test.app:push" 10123
spawn_sleeper; PC=$LAST_PID; mkfake "$PC" "com.test.other" 10124
spawn_sleeper; PD=$LAST_PID; mkfake "$PD" "com.test.sys" 10125
spawn_sleeper; PE=$LAST_PID; mkfake "$PE" "com.test.sys:svc" 10125
spawn_sleeper; PF=$LAST_PID; mkfake "$PF" "com.android.systemui" 1000
PCTL rule-add exact com.test.app 1 0 >/dev/null
OUT=$(PCTL set clean-preset nope 2>&1); RC=$?; rc_eq "invalid clean preset rejected" "$RC" 2 "$OUT"; has "invalid clean preset code" "$OUT" "error=invalid-clean-preset"
OUT=$(PCTL set clean-target nope 2>&1); RC=$?; rc_eq "invalid clean target rejected" "$RC" 2 "$OUT"; has "invalid clean target code" "$OUT" "error=invalid-clean-target"
OUT=$(PCTL set clean-preset normal 2>&1); has "ordinary preset accepted" "$OUT" "clean_preset=normal"
OUT=$(PCTL set clean-target child 2>&1); has "child-only scope accepted" "$OUT" "clean_target=child"
S=$(PCTL status); has "status carries clean preset" "$S" "clean_preset=normal"
OUT=$(PCTL clean-now 2>&1); has "ordinary child cleanup kills only user children" "$OUT" "killed=1"
if kill -0 "$PA" 2>/dev/null && ! kill -0 "$PB" 2>/dev/null && kill -0 "$PC" 2>/dev/null; then ok "ordinary child scope keeps user mains"; else bad "ordinary child scope mis-scoped user processes"; fi
if kill -0 "$PD" 2>/dev/null && kill -0 "$PE" 2>/dev/null && kill -0 "$PF" 2>/dev/null; then ok "ordinary cleanup leaves system apps untouched"; else bad "ordinary cleanup touched system apps"; fi
PCTL set clean-target both >/dev/null
OUT=$(PCTL clean-now 2>&1); has "ordinary both cleanup kills user mains and children" "$OUT" "killed=2"
if ! kill -0 "$PA" 2>/dev/null && ! kill -0 "$PC" 2>/dev/null; then ok "ordinary both scope cleans user mains"; else bad "ordinary both scope missed user mains"; fi
if kill -0 "$PD" 2>/dev/null && kill -0 "$PE" 2>/dev/null; then ok "ordinary both scope still excludes system apps"; else bad "ordinary both scope touched system processes"; fi
PCTL set clean-target child >/dev/null
PCTL set clean-preset deep >/dev/null
spawn_sleeper; PG=$LAST_PID; mkfake "$PG" "com.test.sys" 10125
spawn_sleeper; PH=$LAST_PID; mkfake "$PH" "com.test.sys:worker" 10125
OUT=$(PCTL clean-now 2>&1); has "deep child cleanup includes system children" "$OUT" "killed=2"
if kill -0 "$PD" 2>/dev/null && kill -0 "$PG" 2>/dev/null && ! kill -0 "$PE" 2>/dev/null && ! kill -0 "$PH" 2>/dev/null; then ok "deep child scope cleans system children only"; else bad "deep child scope mis-scoped system processes"; fi
if kill -0 "$PF" 2>/dev/null; then ok "protected system component survives deep cleanup"; else bad "protected system component was killed"; fi
PCTL set clean-preset rules >/dev/null
S=$(PCTL status); has "rules preset can be restored" "$S" "clean_preset=rules"

echo "== 3e. incremental scan cache =="
new_env
mkfake 9801 "com.cachetest:a" 10901
mkfake 9802 "com.cachetest:b" 10901
SENTINEL_DATA="$SENTINEL_DATA" SENTINEL_PROC="$SENTINEL_PROC" SENTINEL_SDCARD_DIR="$SENTINEL_SDCARD_DIR" SENTINEL_LOG_ALL_PASSES=1 \
mksh -c '
	. "$1/bin/lib.sh"
	pc_ensure_data
	pc_load_state
	pc_clean_pass auto all "" 1 1 0
	pc_clean_pass auto all "" 1 1 0
	: > "$PC_SCAN_DIRTY"
	pc_clean_pass auto all "" 1 1 0
	printf "0.00 0.00 0.00 1/1 4242\n" > "$SENTINEL_PROC/loadavg"
	pc_clean_pass auto all "" 1 1 0
	pc_clean_pass auto all "" 1 1 0
' test "$ROOT"
CACHELOG="$SENTINEL_DATA/logs/detail.log"
if [ "$(grep -cE 'PASS mode=all preset=rules scanned=2 .*full=1 cache=1' "$CACHELOG")" = "2" ]; then
	ok "incremental scan runs full at startup and after dirty marker"
else
	bad "scan cache did not run expected full passes"
fi
if grep -qE 'PASS mode=all preset=rules scanned=0 .*full=0 cache=1' "$CACHELOG"; then
	ok "scan cache skips already scanned PIDs"
else
	bad "scan cache did not skip known PIDs"
fi
if grep -qE 'PASS mode=all .*full=0 cache=1 skipped=1' "$CACHELOG"; then
	ok "unchanged /proc/loadavg skips the automatic scan entirely"
else
	bad "unchanged /proc/loadavg did not skip the automatic scan"
fi

echo "== 3f. per-process keep list =="
new_env
OUT=$(PCTL keep-add 'com.test.app:push' 2>&1); has "keep add accepts an exact process name" "$OUT" "ok=1"
OUT=$(PCTL keep-add 'com.test.app' 2>&1); has "keep add accepts another exact process name" "$OUT" "ok=1"
OUT=$(PCTL keep-add 'com.test.app:push' 2>&1); RC=$?; has "duplicate keep entry rejected" "$OUT" "error=duplicate"
OUT=$(PCTL keep-add '#not-a-name' 2>&1); RC=$?; has "keep entry cannot look like a comment" "$OUT" "error=invalid-name"
S=$(PCTL status); has "status reports keep total" "$S" "keep_total=2"
if [ "$(PCTL keep | wc -l)" = "2" ]; then ok "keep list command returns entries"; else bad "keep list command count"; fi
spawn_sleeper; KA=$LAST_PID; mkfake "$KA" "com.test.app" 10123
spawn_sleeper; KB=$LAST_PID; mkfake "$KB" "com.test.app:push" 10123
spawn_sleeper; KC=$LAST_PID; mkfake "$KC" "com.test.app:other" 10123
spawn_sleeper; KD=$LAST_PID; mkfake "$KD" "com.test.other:push" 10124
PCTL set clean-preset normal >/dev/null
PCTL set clean-target child >/dev/null
OUT=$(PCTL clean-now 2>&1); has "normal child cleanup skips kept child processes" "$OUT" "killed=2"
if kill -0 "$KA" 2>/dev/null && kill -0 "$KB" 2>/dev/null && ! kill -0 "$KC" 2>/dev/null && ! kill -0 "$KD" 2>/dev/null; then
	ok "keep is matched by full process name, not by application base"
else
	bad "keep list did not precisely protect one child process"
fi
spawn_sleeper; KE=$LAST_PID; mkfake "$KE" "com.test.sys" 10125
spawn_sleeper; KF=$LAST_PID; mkfake "$KF" "com.test.sys:worker" 10125
PCTL set clean-preset deep >/dev/null
PCTL set clean-target both >/dev/null
OUT=$(PCTL clean-now 2>&1); has "deep both cleanup still honors keep list" "$OUT" "killed=2"
if kill -0 "$KA" 2>/dev/null && kill -0 "$KB" 2>/dev/null && ! kill -0 "$KE" 2>/dev/null && ! kill -0 "$KF" 2>/dev/null; then
	ok "kept main/child survive deep cleanup while system apps are cleaned"
else
	bad "deep cleanup bypassed keep list or skipped system targets"
fi
PCTL rule-add exact 'com.test.app:push' 0 1 >/dev/null
PCTL set clean-preset rules >/dev/null
OUT=$(PCTL clean-now 2>&1); has "rules mode ignores the normal/deep keep list" "$OUT" "killed=1"
if kill -0 "$KB" 2>/dev/null; then bad "rules mode honored keep (unexpected)"; else ok "rules mode killed a kept process"; fi
OUT=$(PCTL keep-remove 'com.test.app:push' 2>&1); has "keep remove works" "$OUT" "ok=1"
OUT=$(PCTL keep-remove 'com.test.app:push' 2>&1); has "keep remove missing entry reports not-found" "$OUT" "error=not-found"
OUT=$(PCTL keep-clear 2>&1); has "keep clear works" "$OUT" "ok=1"
S=$(PCTL status); has "keep total becomes zero after clear" "$S" "keep_total=0"

echo "== 3g. bulk process/app rule operations =="
new_env
PCTL rules-reset >/dev/null
R1=$(PCTL rules | awk -F '\t' '$2=="1"{print $1; exit}')
R2=$(PCTL rules | awk -F '\t' '$2=="1" && $1!="'$R1'"{print $1; exit}')
OUT=$(PCTL rule-bulk disable "$R1" "$R2" 2>&1); has "bulk disable reports updated count" "$OUT" "updated=2"
S=$(PCTL status); has "bulk disable lowers active rule count" "$S" "rules_active=3"
OUT=$(PCTL rule-bulk child "$R1" 2>&1); has "bulk scope update succeeds" "$OUT" "ok=1"
if PCTL rules | awk -F '\t' -v id="$R1" '$1==id && $2==0 && $5==0 && $6==1{ok=1} END{exit !ok}'; then
	ok "bulk scope changes main/child flags and preserves enabled"
else
	bad "bulk scope did not persist expected flags"
fi
OUT=$(PCTL rule-bulk enable "$R1" 2>&1); has "bulk enable succeeds" "$OUT" "ok=1"
OUT=$(PCTL rule-bulk nope "$R1" 2>&1); has "bulk invalid action rejected" "$OUT" "error=invalid-action"
OUT=$(PCTL rule-bulk enable r-does-not-exist 2>&1); has "bulk unknown rule reports not-found" "$OUT" "error=not-found"
PCTL app-set com.test.app 1 1 1 >/dev/null
PCTL app-set com.test.other 1 1 1 >/dev/null
OUT=$(PCTL app-rule-bulk disable com.test.app com.test.other 2>&1); has "bulk app rule disable reports updated count" "$OUT" "updated=2"
S=$(PCTL status); has "bulk app disable updates enabled count" "$S" "apps_enabled=0"
OUT=$(PCTL app-rule-bulk both com.test.app 2>&1); has "bulk app scope update succeeds" "$OUT" "ok=1"
if PCTL apps | grep -q '^selected	com.test.app	1	1	0$'; then
	ok "bulk app scope update persists and keeps disabled state"
else
	bad "bulk app scope update did not persist"
fi

echo "== 3h. manual full mode =="
new_env
spawn_sleeper; FA=$LAST_PID; mkfake "$FA" "com.full.target" 12345
spawn_sleeper; FB=$LAST_PID; mkfake "$FB" "system_server" 0
FULL=$(PCTL processes full)
if printf '%s\n' "$FULL" | awk -F '\t' '$4=="com.full.target" && NF==6{ok=1} END{exit !ok}'; then
	ok "full process list includes process names and start time"
else
	bad "full process list did not include expected six fields"
fi
if printf '%s\n' "$FULL" | awk -F '\t' '$4=="system_server" && $5==1 && NF==6{ok=1} END{exit !ok}'; then
	ok "full process list keeps protected/root processes visible"
else
	bad "full process list hid protected process"
fi
# A native vendor process may clear argv. Full mode falls back to comm for a
# userspace exe, but kernel threads (no exe link) stay out.
EMP=$SENTINEL_PROC/19991
mkdir -p "$EMP"
: > "$EMP/cmdline"
printf 'dolbycodec2\n' > "$EMP/comm"
printf 'Name:\tdolbycodec2\nUid:\t1047\t1047\t1047\t1047\n' > "$EMP/status"
printf '19991 (dolbycodec2) S 1 1 1 0 -1 0 0 0 0 0 0 0 0 0 5 0 1 0 100 1000 500 0\n' > "$EMP/stat"
printf '1000 500 0 0 0 0 0 0 0 0\n' > "$EMP/statm"
ln -s /vendor/bin/hw/dolbycodec2 "$EMP/exe"
KTH=$SENTINEL_PROC/19992
mkdir -p "$KTH"
: > "$KTH/cmdline"
printf 'pc_test_kthread_comm\n' > "$KTH/comm"
printf 'Name:\tpc_test_kthread_comm\nUid:\t0\t0\t0\t0\n' > "$KTH/status"
printf '19992 (pc_test_kthread_comm) S 2 0 0 0 -1 0 0 0 0 0 0 0 0 0 5 0 1 0 100 1000 500 0\n' > "$KTH/stat"
printf '0 0 0 0 0 0 0 0 0 0\n' > "$KTH/statm"
FULL2=$(PCTL processes full)
if printf '%s\n' "$FULL2" | awk -F '\t' '$4=="dolbycodec2" && $2==1047 && $5==1 && NF==6{ok=1} END{exit !ok}'; then
	ok "full process list falls back to comm for userspace without cmdline"
else
	bad "full process list missed empty-cmdline userspace process"
fi
if printf '%s\n' "$FULL2" | awk -F '\t' '$4=="pc_test_kthread_comm"{ok=1} END{exit ok}'; then
	ok "full process list still excludes kernel threads without cmdline"
else
	bad "full process list included kernel thread without cmdline"
fi
PAGE=$(PCTL processes page)
if printf '%s\n' "$PAGE" | awk -F '\t' '$4=="com.full.target" && $6=="u" && NF==6{ok=1} END{exit !ok}' && \
   printf '%s\n' "$PAGE" | awk -F '\t' '$4=="dolbycodec2" && $6=="u" && $5==1{ok=1} END{exit !ok}'; then
	ok "page process list includes app and empty-cmdline userspace entries"
else
	bad "page process list missed app/userspace entries"
fi
if printf '%s\n' "$PAGE" | awk -F '\t' '$4=="pc_test_kthread_comm" && $6=="k" && $2==0 && $5==1{ok=1} END{exit !ok}'; then
	ok "page process list includes kernel threads with kind k"
else
	bad "page process list did not classify kernel thread"
fi
FSTART=$(printf '%s\n' "$FULL" | awk -F '\t' '$4=="com.full.target"{print $6; exit}')
FUID=$(printf '%s\n' "$FULL" | awk -F '\t' '$4=="com.full.target"{print $2; exit}')
OUT=$(PCTL full-clean "$FA:$FSTART:$FUID" 2>&1); has "manual full cleanup schedules selected PID" "$OUT" "scheduled=1"
if wait_for 4 sh -c '! kill -0 "$1" 2>/dev/null' sh "$FA"; then
	ok "manual full cleanup kills the user-selected process"
else
	bad "manual full cleanup did not kill selected process"
fi
if kill -0 "$FB" 2>/dev/null; then
	ok "manual full cleanup leaves unselected processes alone"
else
	bad "manual full cleanup killed an unselected process"
fi
OUT=$(PCTL full-clean 2>&1); RC=$?; has "full cleanup requires explicit targets" "$OUT" "error=argument-count"
OUT=$(PCTL full-clean bad:token:x 2>&1); RC=$?; has "full cleanup rejects malformed targets" "$OUT" "error=invalid-target"

echo "== 3i. respawn cooldown =="
new_env
PCTL rule-add exact com.cool.service 1 1 >/dev/null
AUTO_COOL() {
	SENTINEL_DATA="$SENTINEL_DATA" SENTINEL_PROC="$SENTINEL_PROC" \
	SENTINEL_SDCARD_DIR="$SENTINEL_SDCARD_DIR" SENTINEL_BACKLIGHT="$SENTINEL_BACKLIGHT" \
	SENTINEL_KILL_COOLDOWN_BASE=60 SENTINEL_KILL_COOLDOWN_MAX=600 SENTINEL_KILL_COOLDOWN_RESET=1800 \
	SENTINEL_LOG_ALL_PASSES=1 \
	mksh -c '
		. "$1/bin/lib.sh"
		pc_ensure_data
		pc_load_state
		pc_clean_pass auto all "" 1 1 0
	' test "$ROOT"
}
spawn_sleeper; C1=$LAST_PID; mkfake "$C1" "com.cool.service" 10999
AUTO_COOL
if kill -0 "$C1" 2>/dev/null; then bad "first automatic kill missed cooldown target"; else ok "first automatic kill succeeds"; fi
spawn_sleeper; C2=$LAST_PID; mkfake "$C2" "com.cool.service" 10999
sleep 0.2
AUTO_COOL
if kill -0 "$C2" 2>/dev/null; then ok "same name respawn is skipped during cooldown"; else bad "cooldown did not suppress rapid respawn kill"; fi
if [ -r "$SENTINEL_DATA/state/kill-cooldown.tsv" ] && grep -q '^com.cool.service	' "$SENTINEL_DATA/state/kill-cooldown.tsv"; then
	ok "cooldown state is persisted by process name"
else
	bad "cooldown state was not persisted"
fi
OUT=$(PCTL clean-now 2>&1); has "manual cleanup bypasses cooldown" "$OUT" "killed=1"
if kill -0 "$C2" 2>/dev/null; then bad "manual cleanup honored auto cooldown"; else ok "manual cleanup kills the respawned target"; fi

echo "== 3j. PID range incremental scan =="
new_env
cat > "$WORK/range.mksh" <<'EOS'
. "$ROOT/bin/lib.sh"
pc_ensure_data
pc_load_state
mkfake() {
	d="$SENTINEL_PROC/$1"
	mkdir -p "$d"
	printf '%s\0' "$2" > "$d/cmdline"
	printf 'Name:\t%s\nUid:\t%s\t%s\t%s\t%s\n' "${2%%:*}" "$3" "$3" "$3" "$3" > "$d/status"
	printf '1000 500 0 0 0 0 0 0 0 0\n' > "$d/statm"
	printf '%s (%s) S 1 1 1 0 -1 0 0 0 0 0 0 0 0 0 5 0 1 0 100 1000 500 0\n' "$1" "$2" > "$d/stat"
}
mkfake 9801 "com.range.one" 10999
mkfake 9802 "com.range.two" 10999
printf '0.00 0.00 0.00 1/1 9802\n' > "$SENTINEL_PROC/loadavg"
pc_clean_pass auto all "" 1 1 0
mkfake 9805 "com.range.new" 10999
printf '0.00 0.00 0.00 1/1 9805\n' > "$SENTINEL_PROC/loadavg"
pc_clean_pass auto all "" 1 1 0
pc_clean_pass auto all "" 1 1 0
EOS
ROOT="$ROOT" SENTINEL_DATA="$SENTINEL_DATA" SENTINEL_PROC="$SENTINEL_PROC" \
	SENTINEL_SDCARD_DIR="$SENTINEL_SDCARD_DIR" SENTINEL_BACKLIGHT="$SENTINEL_BACKLIGHT" \
	SENTINEL_LOG_ALL_PASSES=1 mksh "$WORK/range.mksh"
RLOG="$SENTINEL_DATA/logs/detail.log"
if grep -qE 'PASS mode=all preset=rules scanned=2 .*full=1 cache=1' "$RLOG"; then
	ok "PID range test starts with a full scan"
else
	bad "PID range test did not start full"
fi
if grep -qE 'PASS mode=all preset=rules scanned=1 .*full=0 cache=1 skipped=0' "$RLOG"; then
	ok "new PIDs are scanned through the loadavg range"
else
	bad "PID range did not scan only the new PID window"
fi
if grep -qE 'PASS mode=all .*full=0 cache=1 skipped=1' "$RLOG"; then
	ok "unchanged loadavg watermark skips the scan"
else
	bad "unchanged loadavg did not skip"
fi

echo "== 4. backup JSON, log export, rules clear, migration, rollover =="
new_env
PCTL app-set com.test.app 1 1 0 >/dev/null
PCTL rule-add fuzzy analytics 1 1 >/dev/null
PCTL rule-add exact 'weird "name" \ x' 0 1 >/dev/null
PCTL keep-add 'com.test.app:push' >/dev/null
OUT=$(PCTL backup 2>&1)
BP=$(printf '%s\n' "$OUT" | sed -n 's/^path=//p')
if python3 - "$BP" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as f:
    data = json.load(f)
assert data["schema"] == 1 and data["name"] == "进程哨兵"
assert len(data["rules"]) == 12 and data["apps"][0]["package"] == "com.test.app"
assert data["apps"][0]["enabled"] is True
assert data["config"]["mode"] == "saver"
assert data["config"]["clean_preset"] == "rules"
assert data["config"]["clean_target"] == "child"
assert "cleanMain" not in data["config"] and "cleanChild" not in data["config"]
weird = [r for r in data["rules"] if r["name"] == 'weird "name" \\ x'][0]
assert weird["main"] is False and weird["child"] is True
assert data["keep"] == ["com.test.app:push"]
PY
then ok "backup JSON structure and content"; else bad "backup JSON structure and content"; fi
OUT=$(PCTL export-logs 2>&1)
LP=$(printf '%s\n' "$OUT" | sed -n 's/^path=//p')
LSD=$(printf '%s\n' "$OUT" | sed -n 's/^sdcard=//p')
if [ -f "$LP" ] && grep -q '\[1/4\] 详细日志' "$LP" && grep -q '\[2/4\] 简洁日志' "$LP" && grep -q '\[3/4\] 已清除进程' "$LP" && grep -q '\[4/4\] 看门狗诊断' "$LP"; then
	ok "exported log has all three views plus diagnostics"
else
	bad "exported log sections missing"
fi
if [ -f "$LSD" ]; then ok "exported log copied to shared storage"; else bad "exported log not copied to shared storage"; fi
OUT=$(PCTL rules-clear 2>&1)
has "rules-clear reports total 0" "$OUT" "total=0"
[ "$(PCTL rules | wc -l)" -eq 0 ] && ok "rules-clear empties rule file" || bad "rules-clear left rules"
CBK=$(printf '%s\n' "$OUT" | sed -n 's/^backup=//p')
if [ -s "$CBK" ]; then ok "rules-clear created backup first"; else bad "rules-clear backup missing"; fi
printf 'STARTED=1\nTODAY=1999-01-01\nTODAY_KILLS=99\nTODAY_FREED_KB=999\nTODAY_PASSES=9\nTOTAL_KILLS=123\n' > "$SENTINEL_DATA/state/state.conf"
PCTL clean-now >/dev/null
S=$(PCTL status); has "day rollover clears today's kills" "$S" "today_kills=0"; has "day rollover keeps total kills" "$S" "total_kills=123"
head -c 560000 /dev/zero | tr '\0' 'x' > "$SENTINEL_DATA/logs/detail.log"
mksh -c ". \"$ROOT/bin/lib.sh\"; pc_rotate_logs"
BYTES=$(wc -c < "$SENTINEL_DATA/logs/detail.log")
if [ "$BYTES" -le 524288 ]; then ok "log rotation shrinks oversized log ($BYTES bytes)"; else bad "log rotation left $BYTES bytes"; fi
if [ ! -e "$SENTINEL_DATA/.lock" ]; then ok "lock released"; else bad "stale lock left"; fi
new_env
mkdir -p "$SENTINEL_DATA/logs" "$SENTINEL_DATA/state" "$SENTINEL_DATA/backups"
printf 'ENABLED=1\nMODE=saver\nCLEAN_MAIN=0\nCLEAN_CHILD=1\n' > "$SENTINEL_DATA/config.conf"
printf 'com.test.app\t1\t1\n' > "$SENTINEL_DATA/apps.tsv"
PCTL status >/dev/null
if grep -q '^com.test.app	0	1	1$' "$SENTINEL_DATA/apps.tsv"; then ok "legacy global exclusion baked into app flags"; else bad "legacy scope migration failed"; fi
if grep -q '^CLEAN_MAIN=' "$SENTINEL_DATA/config.conf"; then bad "legacy config keys removed"; else ok "legacy config keys removed"; fi
grep -q '^CONFIG_VERSION=3$' "$SENTINEL_DATA/config.conf" && ok "config upgraded to version 3" || bad "config version missing"

echo "== 5. daemon, screen state, event wake and hot reload =="
new_realproc_env
# Keep a PTY master open across the launch. A previous fd-hygiene loop closed
# every fd > 2, which made mksh exit when it held a carrier/terminal fd.
PTY_FD=0
if exec 7<>/dev/ptmx 2>/dev/null; then PTY_FD=1; fi
OUT=$(PCTL start 2>&1); has "watchdog starts" "$OUT" "ok=1"
if [ "$PTY_FD" = "1" ]; then exec 7>&- 2>/dev/null; fi
if wait_for 4 status_has running 1; then ok "watchdog running state"; else bad "watchdog running state timeout"; fi
if wait_for 2 status_has phase active; then ok "initial screen-on phase"; else bad "initial screen-on phase timeout"; fi
sleep 0.3
if status_has watcher 0; then ok "no event watcher while screen is awake"; else bad "event watcher active while awake"; fi
OLD=$(PCTL status | sed -n 's/^pid=//p')
K0=$(PCTL status | sed -n 's/^today_kills=//p'); R0=$(PCTL status | sed -n 's/^rules_active=//p')
printf '1\n' > "$SENTINEL_TEST_SCREEN_STATE"; printf '0\n' > "$SENTINEL_BACKLIGHT"
if wait_for 12 status_has phase sleep; then ok "screen off enters deep sleep"; else bad "screen off did not enter sleep"; fi
if wait_for 4 status_has watcher 1; then ok "event watcher starts for deep sleep"; else bad "event watcher missing in sleep"; fi
if status_has screen off; then ok "screen state is off"; else bad "screen state is not off"; fi
printf '2\n' > "$SENTINEL_TEST_SCREEN_STATE"; printf '160\n' > "$SENTINEL_BACKLIGHT"
if wait_for 6 status_has phase active; then ok "screen on wakes before the 30 minute timer"; else bad "screen on wake timeout"; fi
if wait_for 4 status_has watcher 0; then ok "event watcher stops after wake"; else bad "event watcher still active while awake"; fi
OUT=$(PCTL reload 2>&1)
has "reload reports old pid" "$OUT" "old_pid=$OLD"
NEW=$(printf '%s\n' "$OUT" | sed -n 's/^new_pid=//p')
if [ -n "$NEW" ] && [ "$NEW" != "$OLD" ]; then ok "reload changes PID ($OLD -> $NEW)"; else bad "reload PID did not change"; fi
if kill -0 "$OLD" 2>/dev/null; then bad "old watchdog still alive"; else ok "old watchdog is gone"; fi
if wait_for 3 status_has running 1; then ok "new watchdog running"; else bad "new watchdog did not run"; fi
if wait_for 4 status_has watcher 0; then ok "new watchdog starts without a watcher while awake"; else bad "new watchdog unexpectedly has a watcher while awake"; fi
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

echo "== 5b. explicit test processes =="
new_realproc_env
export SENTINEL_TEST_TTL=60
OUT=$(PCTL test-proc add 'bad:name' 1 1 2>&1); has "test process base rejects colon" "$OUT" "error=invalid-name"
OUT=$(PCTL test-proc add 'bad/name' 1 1 2>&1); has "test process base rejects slash" "$OUT" "error=invalid-name"
OUT=$(PCTL test-proc add 'com.test.tp' 0 0 2>&1); has "test process needs a scope" "$OUT" "error=min-one"
OUT=$(PCTL test-proc add 'com.test.tp' 1 1 2>&1); has "test processes created" "$OUT" "ok=1"
TP_PIDS=(); TP_NAMES=()
while IFS=$'\t' read -r _tp_pid _tp_start _tp_name; do TP_PIDS+=("$_tp_pid"); TP_NAMES+=("$_tp_name"); done < "$SENTINEL_DATA/state/test-procs.tsv"
eq "two test processes registered" "${#TP_PIDS[@]}" "2"
eq "test process main name" "${TP_NAMES[0]:-}" "com.test.tp"
eq "test process child name" "${TP_NAMES[1]:-}" "com.test.tp:child"
for _i in 0 1; do
	_p=${TP_PIDS[$_i]:-}
	if [ -n "$_p" ] && [ "$(tr '\0' '\n' < "/proc/$_p/cmdline" 2>/dev/null | head -n 1)" = "${TP_NAMES[$_i]}" ]; then
		ok "test process argv0 is ${TP_NAMES[$_i]}"
	else
		bad "test process argv0 is ${TP_NAMES[$_i]}"
	fi
done
has "status reports registered test processes" "$(PCTL status)" "test_procs=2"
PCTL rule-add fuzzy com.test.tp 1 1 >/dev/null
OUT=$(PCTL clean-now 2>&1); has "rules clean registered test processes" "$OUT" "killed=2"
for _p in "${TP_PIDS[@]}"; do
	if kill -0 "$_p" 2>/dev/null; then bad "test process $_p survived matching rule"; else ok "test process $_p cleaned"; fi
done
has "cleaned test processes leave count zero" "$(PCTL status)" "test_procs=0"
OUT=$(PCTL test-proc add com.test.stop 1 1 2>&1); has "test processes recreated" "$OUT" "ok=1"
STOP_PIDS=()
while IFS=$'\t' read -r _tp_pid _tp_start _tp_name; do STOP_PIDS+=("$_tp_pid"); done < "$SENTINEL_DATA/state/test-procs.tsv"
OUT=$(PCTL test-proc stop 2>&1); has "test processes stop command" "$OUT" "stopped=2"
for _p in "${STOP_PIDS[@]}"; do
	if kill -0 "$_p" 2>/dev/null; then bad "stopped test process $_p still alive"; else ok "test process $_p stopped manually"; fi
done
has "stop leaves zero test processes" "$(PCTL status)" "test_procs=0"
export SENTINEL_TEST_TTL=2
OUT=$(PCTL test-proc add com.test.ttl 1 0 2>&1); has "short-TTL test process created" "$OUT" "ok=1"
if wait_for 6 status_has test_procs 0; then ok "test process expires after its TTL"; else bad "test process did not expire"; fi
PCTL test-proc stop >/dev/null 2>&1
unset SENTINEL_TEST_TTL

# Root UID test processes need the registry exemption. The local proot process
# is not host-UID 0, so simulate root with the fake proc tree while using real
# sleepers for the kill.
new_env
spawn_sleeper; R1=$LAST_PID; mkfake "$R1" "com.test.rootproc" 0
spawn_sleeper; R2=$LAST_PID; mkfake "$R2" "com.test.rootproc:other" 0
PCTL status >/dev/null
printf '%s\t100\tcom.test.rootproc\n' "$R1" > "$SENTINEL_DATA/state/test-procs.tsv"
PCTL rule-add fuzzy com.test.rootproc 1 1 >/dev/null
OUT=$(PCTL clean-now 2>&1); has "registered UID-0 test process is cleaned" "$OUT" "killed=1"
if kill -0 "$R1" 2>/dev/null; then bad "registered UID-0 test process survived"; else ok "registered UID-0 test process cleaned"; fi
if kill -0 "$R2" 2>/dev/null; then ok "unregistered UID-0 lookalike survives"; else bad "unregistered UID-0 process was killed"; fi

echo "== 5c. custom polling cadence =="
new_realproc_env
OUT=$(PCTL set custom-ms 200 2>&1); has "custom 0.2s mode set" "$OUT" "ok=1"
printf 'old daemon error\n' > "$SENTINEL_DATA/logs/watchdog.log"
OUT=$(PCTL start 2>&1); has "custom watchdog starts" "$OUT" "ok=1"
if ! grep -q 'old daemon error' "$SENTINEL_DATA/logs/watchdog.log" 2>/dev/null; then ok "daemon stderr log resets on start"; else bad "old daemon error survived restart"; fi
if wait_for 4 status_has running 1; then ok "custom watchdog running"; else bad "custom watchdog running timeout"; fi
sleep 1.4
	CP=$(PCTL status | sed -n 's/^today_passes=//p')
	if [ "${CP:-0}" -ge 2 ]; then ok "custom polling runs multiple passes per second"; else bad "custom polling cadence too slow (passes=${CP:-0})"; fi
	if [ -s "$SENTINEL_DATA/logs/resource.log" ]; then ok "watchdog records resource samples"; else bad "resource log missing"; fi
	if tail -n 1 "$SENTINEL_DATA/logs/resource.log" 2>/dev/null | awk -F '\t' 'NF == 4 && $1 > 0 && $2 > 0 { ok = 1 } END { exit ok ? 0 : 1 }'; then
		ok "resource samples have timestamp, pid, rss and cpu ticks"
	else
		bad "resource sample format invalid"
	fi
	OUT=$(PCTL resources 5 2>&1)
	if printf '%s\n' "$OUT" | grep -q '^[0-9][0-9]*	[0-9][0-9]*	[0-9][0-9]*	[0-9][0-9]*$'; then ok "resources command returns samples"; else bad "resources command returned no samples"; fi
	PCTL stop >/dev/null
sleep 0.2

echo "== 6. screen-off pulse budget (accelerated test only) =="
new_env
PCTL rule-add fuzzy budget-target >/dev/null
# This has to exceed one second of scanning on a low-CPU-rate fake /proc
# tree; the budget boundary is intentionally coarse (whole seconds).
for i in $(seq 1 6000); do mkfake "$((900000 + i))" "com.budget-target:child$i" 10999; done
printf '1\n' > "$SENTINEL_TEST_SCREEN_STATE"; printf '0\n' > "$SENTINEL_BACKLIGHT"
export SENTINEL_OFF_INTERVAL=1 SENTINEL_PULSE_SECONDS=1 SENTINEL_POLL_SAVER=1 SENTINEL_SCREEN_TICK=1
setsid mksh "$ROOT/bin/watchdog.sh" > "$WORK/budget-daemon.log" 2>&1 < /dev/null &
BUDGET_LAUNCH=$!
found=0
for i in $(seq 1 300); do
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

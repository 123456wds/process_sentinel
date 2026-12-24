#!/system/bin/sh
# Manual-only "full mode" executor. This helper is deliberately not referenced
# by watchdog.sh or any automatic cleanup path.
#
# The user selects every PID in the WebUI; pcctl validates the basic shape and
# writes "pid<TAB>start<TAB>uid" lines. This helper waits briefly so the UI can
# receive its response, escapes the manager app cgroup, then rechecks start
# time and UID before each SIGKILL to avoid targeting a recycled PID.

_fk_list=${1:-}
[ -n "$_fk_list" ] && [ -r "$_fk_list" ] || exit 1

_fk_dir=${0%/*}
_fk_dir=${_fk_dir%/*}
MODDIR=$_fk_dir
. "$MODDIR/bin/lib.sh"

# Give the parent pcctl / WebUI enough time to receive the "scheduled" reply.
sleep 0.4

# If the requester selected its own manager application, detach from that app
# cgroup first so the rest of the kill list can still run.
pc_escape_app_cgroup $$ >/dev/null 2>&1 || true

while IFS='	' read -r _fk_pid _fk_start _fk_uid || [ -n "$_fk_pid" ]; do
	pc_is_uint "$_fk_pid" || continue
	pc_is_uint "$_fk_start" || continue
	pc_is_uint "$_fk_uid" || continue
	pc_proc_start_time "$_fk_pid" || continue
	[ "$PST_START" = "$_fk_start" ] || continue
	pc_proc_read_uid "$_fk_pid" || continue
	[ "$PI_UID" = "$_fk_uid" ] || continue
	kill -9 "$_fk_pid" 2>/dev/null
done < "$_fk_list"

rm -f "$_fk_list" 2>/dev/null
exit 0

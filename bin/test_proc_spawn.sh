#!/system/bin/sh
# Spawn helper for the explicit "create test process" feature.
# usage: test_proc_spawn.sh <pidfile> <name> <ttl> <shell> <fifo>
#
# The final process is a single shell waiting on the test FIFO. Its argv[0] is
# replaced with the requested test name so the cleaner can match it exactly.
# Inherited manager pipe/socket fds are closed before exec; only /dev/null and
# the test FIFO remain.

_pidfile=$1
_name=$2
_ttl=$3
_shell=$4
_fifo=$5
[ -n "$_pidfile" ] && [ -n "$_name" ] && [ -n "$_ttl" ] && [ -n "$_shell" ] && [ -n "$_fifo" ] || exit 1

for _fd_path in /proc/self/fd/*; do
	_fd=${_fd_path##*/}
	case "$_fd" in ""|*[!0-9]*|0|1|2) continue ;; esac
	[ -p "$_fd_path" ] || [ -S "$_fd_path" ] || continue
	eval "exec $_fd>&-" 2>/dev/null
done

[ -p "$_fifo" ] || exit 1
echo "$$" > "$_pidfile" 2>/dev/null || exit 1
exec -a "$_name" "$_shell" -c 'exec 9<> "$1" || exit 1; IFS= read -r -t "$2" _test_wait <&9' testproc "$_fifo" "$_ttl"

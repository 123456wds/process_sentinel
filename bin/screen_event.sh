#!/system/bin/sh
# Tiny inotifyd callback. It intentionally does not source lib.sh: on devices
# where the backlight node changes for adaptive brightness this script may run
# many times per second, so startup and parse cost must stay minimal.
#
# Signal the watchdog only when the on/off state actually changes. This keeps
# brightness adjustments from waking the daemon.

_data=${SENTINEL_DATA:-/data/adb/process_sentinel}
_fifo=${SENTINEL_WAKE_FIFO:-$_data/state/wake.fifo}
[ -p "$_fifo" ] || exit 0
_state=${SENTINEL_EVENT_STATE:-$_data/state/backlight.state}
_node=${SENTINEL_BACKLIGHT:-${2:-}}

# If the watched node cannot be classified, keep the old (always wake) behavior
# rather than risk missing a screen transition.
if [ -z "$_node" ] || [ ! -r "$_node" ]; then
	echo > "$_fifo" 2>/dev/null
	exit 0
fi
IFS= read -r _level < "$_node" 2>/dev/null || {
	echo > "$_fifo" 2>/dev/null
	exit 0
}
case "$_level" in
	''|*[!0-9]*)
		echo > "$_fifo" 2>/dev/null
		exit 0
		;;
esac
if [ "$_level" -gt 0 ]; then _now=on; else _now=off; fi
_prev=""
[ -r "$_state" ] && IFS= read -r _prev < "$_state" 2>/dev/null
[ "$_prev" = "$_now" ] && exit 0
echo "$_now" > "$_state" 2>/dev/null
echo > "$_fifo" 2>/dev/null
exit 0

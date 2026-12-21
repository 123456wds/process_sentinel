#!/system/bin/sh
# inotifyd callback: wake the watchdog's blocking FIFO read when the backlight
# brightness node changes. This script contains no busy loop and exits at once.

_self=${0##*/}
_dir=${0%/*}
[ "$_dir" = "$0" ] && _dir=.
[ "$_dir" = "bin" ] && _dir=.
MODDIR=${_dir%/bin}
. "$MODDIR/bin/lib.sh"

if [ -p "$PC_WAKE_FIFO" ]; then
	printf '\n' > "$PC_WAKE_FIFO" 2>/dev/null
fi
exit 0

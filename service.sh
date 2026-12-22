#!/system/bin/sh
# Late-start service. Waits for Android boot completion, then starts the
# watchdog once. The watchdog itself handles sleep/screen schedules.

MODDIR=${0%/*}
[ "$MODDIR" = "$0" ] && MODDIR=.

# Avoid running before the package manager and /data are fully usable.
_i=0
while [ "$(getprop sys.boot_completed 2>/dev/null)" != "1" ] && [ "$_i" -lt 180 ]; do
	sleep 1
	_i=$(( _i + 1 ))
done
sleep 2

if [ -x "$MODDIR/bin/pcctl" ]; then
	"$MODDIR/bin/pcctl" start >/dev/null 2>&1
fi
exit 0

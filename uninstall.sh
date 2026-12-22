#!/system/bin/sh
# Remove runtime state and logs. Configuration backups on shared storage are
# intentionally left alone; they are user-visible exports.

MODDIR=${0%/*}
[ "$MODDIR" = "$0" ] && MODDIR=.

if [ -x "$MODDIR/bin/pcctl" ]; then
	"$MODDIR/bin/pcctl" test-proc stop >/dev/null 2>&1
	"$MODDIR/bin/pcctl" stop >/dev/null 2>&1
fi
rm -rf /data/adb/process_sentinel
exit 0

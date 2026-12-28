#!/system/bin/sh
# Process Sentinel installer hook. Runs in the root manager's installer shell.

if [ "${API:-0}" -lt 28 ]; then
	abort "进程哨兵需要 Android 9 (API 28) 或更高版本"
fi

DATA=/data/adb/process_sentinel
MODID=process_sentinel

# Detect an overwrite/update install before stopping the old service. The stop
# call can initialize the data directory; checking before it ensures a truly
# fresh install (where the directory is absent) still gets the one-time guide.
if [ -d "$DATA" ]; then
	mkdir -p "$DATA/state" 2>/dev/null
	: > "$DATA/state/guide.seen" 2>/dev/null
fi

# Stop the previous installation before replacing its files. The old module
# files are still present at this moment.
if [ -x "/data/adb/modules/$MODID/bin/pcctl" ]; then
	"/data/adb/modules/$MODID/bin/pcctl" stop >/dev/null 2>&1 || true
fi

mkdir -p "$DATA" "$DATA/state" "$DATA/logs" "$DATA/backups" 2>/dev/null
chmod 0700 "$DATA" "$DATA/state" "$DATA/logs" "$DATA/backups" 2>/dev/null

# Keep existing configuration and logs across upgrades; only seed missing files.
[ -f "$DATA/config.conf" ] || cp "$MODPATH/defaults/config.conf" "$DATA/config.conf"
[ -f "$DATA/rules.tsv" ] || cp "$MODPATH/defaults/rules.tsv" "$DATA/rules.tsv"
[ -f "$DATA/apps.tsv" ] || cp "$MODPATH/defaults/apps.tsv" "$DATA/apps.tsv"
chmod 0600 "$DATA/config.conf" "$DATA/rules.tsv" "$DATA/apps.tsv" 2>/dev/null

set_perm_recursive "$MODPATH" 0 0 0755 0644
for f in \
	customize.sh service.sh action.sh uninstall.sh \
	bin/lib.sh bin/pcctl bin/watchdog.sh bin/screen_event.sh bin/full_kill.sh; do
	[ -f "$MODPATH/$f" ] && chmod 0755 "$MODPATH/$f"
done

ui_print "- 进程哨兵 v1.3.8 已安装"
ui_print "- 守护进程会在下一次开机后自动启动"
ui_print "- 在 root 管理器的模块页打开 WebUI 进行配置"
ui_print "- 息屏后每 30 分钟只唤醒一次，单次最多 5 秒"

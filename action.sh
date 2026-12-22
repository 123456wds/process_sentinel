#!/system/bin/sh
# Root manager Action button. KernelSU/APatch expose the module WebUI directly;
# known standalone WebUI hosts are tried for Magisk.

MODDIR=${0%/*}
[ "$MODDIR" = "$0" ] && MODDIR=.
MODID=process_sentinel

echo "进程哨兵"
echo "自动清理状态：$("$MODDIR/bin/pcctl" status 2>/dev/null | sed -n 's/^running=//p')"
echo "正在尝试打开 WebUI…"

if command -v am >/dev/null 2>&1; then
	# KernelSU / APatch deep link (supported by managers exposing ksu://webui).
	am start -a android.intent.action.VIEW -d "kernelsu://webui/$MODID" >/dev/null 2>&1
	if [ "$?" = "0" ]; then
		echo "已请求 KernelSU/APatch 打开模块 WebUI"
		exit 0
	fi

	if command -v pm >/dev/null 2>&1; then
		# KSUWebUIStandalone (Magisk and other managers).
		if pm path io.github.a13e300.ksuwebui >/dev/null 2>&1; then
			am start -n "io.github.a13e300.ksuwebui/.WebUIActivity" -e id "$MODID" >/dev/null 2>&1 &&
				{ echo "已在 KSU WebUI 中打开"; exit 0; }
		fi
		# MMRL / WebUI X.
		if pm path com.dergoogler.mmrl >/dev/null 2>&1; then
			am start -n "com.dergoogler.mmrl/.ui.activity.webui.WebUIActivity" -e MOD_ID "$MODID" >/dev/null 2>&1 &&
				{ echo "已在 WebUI X 中打开"; exit 0; }
		fi
	fi
fi

echo "未能自动打开 WebUI。"
echo "KernelSU / APatch：在模块卡片上点「打开」。"
echo "Magisk：请先安装 KSUWebUIStandalone 或 WebUI X，再安装本模块并在其中选择「进程哨兵」。"
sleep 3
exit 0

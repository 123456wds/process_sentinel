# 验证记录与真机验收清单

## 1. 本地验证环境

- 开发环境：Ubuntu 24.04 proot（Android 上的免 root Linux 环境），内核命令行含 Android 15，但当前进程没有 root 管理器权限。
- Shell：`mksh`（Android `/system/bin/sh` 使用的 shell 系列），另用 `bash` 执行测试驱动。
- 静态检查：`mksh -n`、`node --check`、ShellCheck（仅错误级；变量跨文件使用会产生 SC2034 提示）。
- WebUI 渲染：Playwright 1.66.1 + Chromium Headless Shell，390×844 CSS 像素，2× 截图。
- 演示后端：没有 `window.ksu` 时启用，数据只存在 localStorage。
- 原生桥接演练：注入模拟 `window.ksu.exec`，由 Node 调用真实 `pcctl` 和真实看门狗，使用真实 `/proc` 与临时数据目录；不执行清理，避免误杀开发机进程。

## 2. 已执行结果

### 2.1 后端测试

命令：

```sh
bash tests/test_backend.sh
```

结果：**72 passed, 0 failed**。

覆盖项目：

- 默认值：深度省电 180 秒、息屏 1800 秒、脉冲预算 5 秒、默认 5 条启用规则、总开关默认开启。
- 参数校验：非法模式、完全关闭全局范围、非法规则名、过短模糊规则、重复规则、受保护规则/应用。
- 规则和应用的添加、开关、删除、默认还原、备份生成。
- 按模糊规则清理、按应用清理、只清理子进程、主进程排除、应用范围为空拒绝、UID 不匹配拒绝、受保护 PID 拒绝、手动清理在总开关关闭时仍可用。
- 跨日清零当日统计但保留累计统计。
- 单行 560 KB 日志轮转后不超过 512 KB。
- 背光事件：亮屏 → 息屏立即进入 sleep；事件唤醒后立即回到 active，不等待 30 分钟定时器。
- 热重载：PID 改变、旧看门狗消失、新看门狗和事件进程启动、今日统计和启用规则保留。
- 总开关关闭停止看门狗、重新开启启动新看门狗；停止后没有看门狗或事件监听进程残留。
- 加速脉冲测试：用 420 个伪进程和 1 秒测试预算验证扫描被截止，日志出现 `budget 1s reached` 与 `truncated=1`；生产默认仍为 30 分钟 / 5 秒。

说明：测试中把 30 分钟轮询间隔、5 秒预算降到 1 秒仅用于缩短测试时间，通过 `SENTINEL_*` 环境变量覆盖；真实安装默认值由第 1 项测试单独断言。

### 2.2 WebUI 演示模式

使用无头 Chromium 操作并检查 console/page error：

- 三种页面切换、演示徽标显示、应用详情、应用勾选、全局范围开关。
- 总开关关闭/再打开，关闭时手动清理仍然工作。
- 模式切换后文案与轮询时间更新。
- 添加/开关/删除规则、备份导出面板、从运行进程选择。
- 自检面板、主动清理、热重载确认/结果面板。
- 日志的详细、简洁、已清除进程切换。
- 应用详情与自检面板滚动；浅色/深色截图。
- **console error / pageerror 数量为 0**。

截图见 `docs/screenshots/`。均带“演示模式”标识。

### 2.3 原生桥接演练

使用模拟 `window.ksu.exec` 经 Node 启动真实看门狗后，在 WebUI 中验证：

- 能通过 `ksu.exec` 执行 `pcctl status/rules/apps/processes` 并解析结果；`mockBadge` 在原生模式隐藏。
- 通过 `ksu.getPackagesInfo` 旧接口获取应用标签（Alpha 应用、Beta 工具等）；7 个应用正常显示。
- 选择应用写回 `apps.tsv`；新增、停用规则写回 `rules.tsv`。
- 自检看到真实看门狗 PID、约 1.9 MB RSS、运行时间、规则与内存数据。
- 点击热重载后真实旧 PID 退出，新 PID 启动，结果面板显示“旧看门狗已退出 / 新看门狗已启动 / 配置与今日统计已保留”。
- **前端 console/page error 数量为 0**。

本次演练没有点击 `clean-now` / `clean-pid` 等会触碰真实 `/proc` 的按钮；这些路径由第 2.1 节用伪 `/proc` 和真实 dummy 进程验证。模拟器不是实际 Android WebView，WebView 版本差异仍需真机复核。

### 2.4 尚未验证

- Magisk / KernelSU / APatch 实际管理器中的安装、升级、卸载和 Action 按钮。
- Android WebView 对 `<use href>`、`dvh`、`backdrop-filter` 等特性的具体实现差异。
- 真实设备的 SELinux 策略、`ksu.exec` 可用性、`debug.tracing.screen_state`、`/sys/class/leds/lcd-backlight/brightness` 与 toybox `inotifyd`。
- 真实手机的待机功耗、唤醒次数、电量变化和基带/后台行为。

以上项目没有完成前，不应把本地测试结果当作“已通过真机验收”或“已实测省电”。

## 3. 真机安装验收

1. 安装 `process_sentinel-v1.0.0.zip`，确认管理器显示版本 `v1.0.0`。
2. 重启后执行：

   ```sh
   su -c '/data/adb/modules/process_sentinel/bin/pcctl status'
   ```

   期望：`enabled=1`、`running=1`，`pid` 非空。
3. 打开 WebUI：
   - KernelSU/APatch 从模块卡片“打开”；
   - Magisk 在 KSUWebUIStandalone / WebUI X 中选择“进程哨兵”。
4. 在自检中检查：看门狗运行、规则启用、数据目录可写、事件唤醒是否可用。
5. 应用页勾选一个测试应用，关闭“包含主进程”，到终端确认只清理 `:子进程`，不清理主进程。
6. 规则页添加一个仅为该测试进程名的规则，分别用完全匹配和模糊匹配验证；开关单条规则后确认行为变化。
7. 点击“按规则清除”，确认今日清除数增加、详细/简洁/已清除进程三页出现记录。
8. 点击“热重载”，确认弹窗结果中旧 PID 结束、新 PID 启动，且规则数和今日清除数保留。
9. 关闭总开关，确认看门狗进程消失、手动按规则清除仍可工作；再打开总开关确认出现新 PID。
10. 卸载模块：`/data/adb/process_sentinel` 被删除，没有 watchdog 或 inotify 子进程残留。

## 4. 息屏与低功耗验收

在 root shell 中观察：

```sh
PID=$(cat /data/adb/process_sentinel/state/watchdog.pid)
ps -o pid,ppid,rss,%cpu,etime,args -p "$PID"
su -c '/data/adb/modules/process_sentinel/bin/pcctl status'
```

1. 屏幕点亮并解锁，状态应为 `screen=on phase=active`。
2. 按电源键息屏，等待数秒后状态应为 `screen=off phase=sleep`，`running=1`。
3. 详细日志中应出现 `SCREEN off ... entering deep sleep; pulse=1800s budget=5s`。
4. 息屏至少 35 分钟，期间不要点亮屏幕；详细日志应按约 30 分钟间隔出现 `[pulse] PASS ... duration=...`，且时长不超过约 5 秒窗口。
5. 用 `logcat -b events`、`dumpsys batterystats` 或内核唤醒源统计对比开关模块前后的唤醒次数；不要只看某一次 `top` 的快照。
6. 点亮屏幕，确认状态很快回到 `phase=active`（存在事件监听时）。如果没有 `inotifyd`/背光节点，最多等待下一次脉冲再恢复，这属于已说明的回退行为。
7. 用 `dumpsys activity processes | grep <测试进程>` 或 `ps -A` 验证清理结果。

建议测量时长：息屏至少 2 小时、日常使用至少 1 个完整充电周期。记录：

- 设备型号、Android 版本、root 管理器与版本；
- 开启/关闭事件监听时的 `daemon_rss_kb`、`daemon_cpu_ticks`；
- 每小时脉冲次数、每次主清理耗时；
- 清理前后目标应用的进程和耗电数据；
- 是否出现清理后立即重启并反复唤醒。

## 5. 回归重点

- 系统保护进程、管理器进程、UID 0 和绝对路径进程不应被结束。
- UID 不匹配时不应结束 PID。
- 总开关关闭后不应有任何自动清理；手动清理仍应按用户操作执行。
- 热重载后旧 watchdog、旧 inotifyd 或 callback 进程不应残留。
- `config.conf`、`rules.tsv`、`apps.tsv` 的权限应为仅 root 可读写；日志和备份同样位于 0700 数据目录。
- 日志达到 512 KB 后继续增长应由轮转控制，不能让 WebUI 拉取整份无界日志。

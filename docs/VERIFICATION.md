# 验证记录与真机验收清单（v1.1.1）

## 1. 本地验证环境

- 开发环境：Ubuntu 24.04 proot（Android 上的免 root Linux 环境）；没有 root 管理器权限，不能把模块安装到真实 `/data/adb/modules`。
- Shell：`mksh`（测试显式指定 `SENTINEL_SH=mksh`，与本机 `sh` 区分），测试驱动使用 `bash`。
- 静态检查：`mksh -n`、`node --check`、ShellCheck 错误级检查。
- WebUI 渲染：Playwright 1.66.1 + Chromium Headless Shell，390×844 CSS 像素、2× 截图。
- 演示后端：没有 `window.ksu` 时启用，数据只存在 localStorage。
- 原生桥接演练：注入模拟 `window.ksu.exec`，由 Node 调用真实 `pcctl` 与真实看门狗，使用真实 `/proc` 和临时数据目录；不执行任何清理动作，避免误杀开发环境进程。
- 所有测试进程在结束时清理；测试使用独立临时目录和 `SENTINEL_*` 环境变量，不影响设备上的 root 模块。

## 2. 已执行结果

### 2.1 后端测试

```sh
bash tests/test_backend.sh
```

结果：**91 passed, 0 failed**。

v1.1.1 在前版基础上新增或强化的覆盖：

- 默认值：深度省电 180 秒、息屏 1800 秒、脉冲预算 5 秒、默认 5 条启用规则、总开关默认开启。
- 参数校验：非法模式、规则主/子范围全关、应用范围为空、受保护应用、重复规则、旧全局控制键已拒绝。
- 任意规则名：单字符 `a`、带空格/引号/反斜杠的名称可保存、匹配、导出 JSON（`json.load` 验证）；带空格的模糊规则可命中；系统保护名可作为规则保存但清理阶段仍跳过。
- 逐条规则范围：仅子进程规则不会清理主进程、能清理子进程；单字符完全匹配规则生效。
- 应用独立范围：仅主/仅子/全部、按应用清理、显式 child-only 清理；v1.0.0 的全局排除合并进应用独立范围。
- PID 与 UID：UID 不一致拒绝、进程已退出、受保护 PID 拒绝、正确 PID 清理成功。
- 总开关关闭后手动清理仍可用；重新开启启动新看门狗。
- 跨日清零当日统计但保留累计统计；单行 560 KB 日志轮转后不超过 512 KB。
- 规则清空：生成备份、规则条数归零。
- 日志导出：文件包含 `[1/4] 详细日志`、`[2/4] 简洁日志`、`[3/4] 已清除进程`、`[4/4] 看门狗诊断` 四个分区，并成功复制到测试用共享目录。
- 旧配置迁移：旧 `CLEAN_MAIN=0` 写入应用范围；旧键被移除；配置版本升级为 2。
- 亮屏/息屏监听生命周期：亮屏时 `watcher=0`；屏幕关闭后数秒内进入 sleep 并启动事件监听，`watcher=1`；屏幕点亮后回到 active 且监听停止。
- 继承 PTY/终端 fd 时，启动器只关闭管道/socket，守护进程仍能启动。
- `processes apps` 保留包名形式的进程、跳过单字符原生名；完整进程列表仍可用。
- 热重载：PID 改变、旧看门狗消失、新看门狗启动、今日统计和启用规则保留；亮屏时新看门狗不额外挂监听。
- 总开关关闭停止看门狗；停止后没有看门狗或事件监听进程残留。
- 加速脉冲测试：420 个伪进程 + 1 秒测试预算，日志出现 `budget 1s reached` 与 `truncated=1`；生产默认仍为 30 分钟 / 5 秒。

说明：测试中把 30 分钟间隔、5 秒预算降到 1 秒仅用于缩短测试时间，通过 `SENTINEL_*` 环境变量覆盖；真实安装默认值由第 1 组测试单独断言。

### 2.2 首屏与切页性能（Chromium 本地测量）

测试脚本人为把 `status` 延迟 1500 ms，其余接口正常返回，记录：

- 页面骨架可见：约 **176 ms**（无需等待 `status`）。
- 状态未返回时切到规则页：约 **4–8 ms**，规则页立即显示骨架。
- 状态未返回时切到日志页：立即可见。
- 数据加载后底栏“规则 / 日志 / 应用”切换：约 **1–16 ms**（含 `requestAnimationFrame` 回调）。
- 这些数字是开发机 Chromium 的结果，不是所有手机 WebView 的性能保证；关键变化是首屏和底栏切换不再同步执行 `pm`、全量应用名称查询或整页 DOM 重建。

### 2.3 资源占用复测（v1.1.1）

在同一台开发机、同一时段各运行 20 次（计时包含 mksh 启动和脚本解析；结果会随系统负载波动）：

| 操作 | 优化前约 | v1.1.1 约 |
| --- | --- | --- |
| `pcctl status`（无守护进程，数据目录已初始化） | 200 ms | 20–22 ms |
| `pcctl processes all` | 80 ms | 13–14 ms |
| `pcctl logs detail 160` | 20–30 ms | 13–17 ms |
| 裸 `mksh -c true` 基线 | 5 ms | 5–6 ms |

- 状态请求不再调用 `getprop` / `dumpsys`，而是读取看门狗写入的 `SCREEN/PHASE` 快照。
- 输出从每行一个外部 `printf` 改为内建 `print`（单个多行状态块；进程和日志也走内建输出）。这是状态命令与进程扫描耗时下降的主要来源。
- 启动后经 PTY/终端 fd 继承场景验证，新启动器只关闭管道/socket，不再误关终端 fd。
- 当前默认 `SENTINEL_SH=mksh` 环境实测，亮屏空闲 40 秒看门狗 CPU 增加约 4 ticks（`USER_HZ=100`，约 0.04 秒，折合约 0.1% 单核）；期间每 5 秒做一次屏幕状态检查，没有其它轮询。
- 亮屏时只存在看门狗进程，`VmRSS` 约 2.2–2.7 MB；息屏后才会增加一个事件监听进程（本机用 shell 模拟的 inotifyd 约 1.9 MB；真实 toybox 实现大小不同）。优化前亮屏也会常驻监听，合计约 4.5 MB。
- 测试脚本使用的 `pcctl` 进程是短命进程；以上内存不包含 WebView/Chromium。常驻内存下降到约 2 MB 下限的原因是 mksh 解释器本身；继续下降需要原生实现。

### 2.4 WebUI 演示模式

使用无头 Chromium 操作并检查 console/page error：

- 三种页面切换、演示徽标显示、应用详情、应用勾选、逐应用范围。
- 总开关关闭/再打开，关闭时手动清理仍然工作。
- 模式切换后文案与轮询时间更新。
- 添加单字符规则、添加带空格的模糊规则、逐条主/子开关、规则开关/删除、清空规则（含确认与自动备份）、还原默认、备份导出面板、从运行进程选择。
- 日志页导出面板、详细/简洁/已清除进程切换。
- 自检面板、主动清理、热重载确认/进度/结果面板。
- 模块详情面板显示 v1.1.1、作者 Fu＆DSH 与简介；自检文案显示“单看门狗 · 无 worker”。
- **console error / pageerror 数量为 0**。

截图见 `docs/screenshots/`（01–11），均带“演示模式”标识。

### 2.5 原生桥接演练

使用模拟 `window.ksu.exec` 经 Node 启动真实看门狗后，在 WebUI 中验证：

- 通过 `ksu.exec` 执行 `status/rules/apps/processes` 并解析结果；原生模式不显示演示徽标。应用页使用 `processes apps`，规则页挑选进程时使用完整列表。
- 通过 `ksu.getPackagesInfo` 旧接口异步获取应用标签；未加载标签时显示包名，加载后自动替换。
- 选择应用写回 `apps.tsv`；新增、停用规则写回六列 `rules.tsv`；规则行显示“主 + 子”范围。
- 自检看到真实看门狗 PID、约 2–3 MB RSS、运行时间、规则与内存数据。
- 点击热重载后，旧 PID 退出、新 PID 启动；结果面板显示旧/新 PID 与今日统计保留。
- 点击清空规则生成备份并归零；还原默认恢复 10 条；添加带空格/引号的规则成功。
- 日志导出生成真实文件，模块详情显示 v1.1.1 / Fu＆DSH。
- **前端 console/page error 数量为 0**。

本次演练没有点击 `clean-now` / `clean-pid` 等会触碰真实 `/proc` 的按钮；这些路径由第 2.1 节用伪 `/proc` 和真实 dummy 进程验证。模拟桥不是实际 Android WebView，版本差异仍需真机复核。

### 2.6 尚未验证

- Magisk / KernelSU / APatch 实际管理器中的安装、升级、卸载和 Action 按钮（当前交付环境没有 root 管理器）。
- Android WebView 对 `<use href>`、`dvh`、`backdrop-filter`、`content-visibility` 的具体实现差异。
- 真实设备的 SELinux 策略、`ksu.exec` 可用性、`debug.tracing.screen_state`、背光节点与 toybox `inotifyd`。
- 真实手机上“热重载崩溃”是否由与模拟环境相同的根因触发；本版本针对已定位的全表扫描、fd 继承和前端无反馈三个问题都做了修复，并有本地回归。
- 真实手机的待机功耗、唤醒次数、电量变化和基带/后台行为。

以上项目没有完成前，不应把本地测试结果当作“已通过真机验收”或“已实测省电”。

## 3. 真机安装验收

1. 安装 `process_sentinel-v1.1.1.zip`，确认管理器显示版本 `v1.1.1`、作者 `Fu＆DSH`。
2. 重启后执行：

   ```sh
   su -c '/data/adb/modules/process_sentinel/bin/pcctl status'
   ```

   期望：`version=1.1.1`、`enabled=1`、`running=1`，`pid` 非空；亮屏时 `watcher=0`。
3. 打开 WebUI：KernelSU/APatch 从模块卡片“打开”；Magisk 在 KSUWebUIStandalone / WebUI X 中选择“进程哨兵”。
4. 记录从点击到界面可交互的时间；检查应用列表逐渐出现应用名，底栏切换不出现白屏/长时间停顿。
5. 在自检中检查：看门狗运行、规则启用、数据目录可写、事件唤醒是否可用。
6. 应用页打开一个测试应用，切换“全部 / 仅主进程 / 仅子进程”，确认只清理对应范围；全局开关不应再出现。
7. 规则页添加一个单字符规则或带空格规则，分别用完全匹配和模糊匹配验证；添加时选择仅主或仅子，确认规则行显示对应范围。
8. 点击“清空规则”，确认出现备份且规则归零；再点“还原默认”确认恢复 10 条。
9. 点击“导出日志”，确认 `/sdcard/Download/ProcessSentinel/process_sentinel-logs-*.txt` 存在且包含四个分区。
10. 点击“热重载”，确认出现进度面板后显示结果：旧 PID 结束、新 PID 启动、旧 inotifyd/子进程无残留，规则/应用/今日统计保留；亮屏时新看门狗仍是 `watcher=0`。观察是否再出现卡死或 WebView 退出。
11. 关闭总开关，确认看门狗进程消失、手动按规则清除仍可用；再打开总开关确认出现新 PID。
12. 卸载模块：`/data/adb/process_sentinel` 被删除，没有 watchdog 或 inotify 子进程残留；共享存储中的备份/日志可保留。

## 4. 息屏与低功耗验收

```sh
PID=$(cat /data/adb/process_sentinel/state/watchdog.pid)
ps -o pid,ppid,rss,%cpu,etime,args -p "$PID"
su -c '/data/adb/modules/process_sentinel/bin/pcctl status'
```

1. 屏幕点亮并解锁，状态应为 `screen=on phase=active`。
2. 按电源键息屏，数秒后状态应为 `screen=off phase=sleep`、`running=1`、`watcher=1`。
3. 详细日志出现 `SCREEN off ... entering deep sleep; pulse=1800s budget=5s`。
4. 息屏至少 35 分钟不要点亮；详细日志应按约 30 分钟间隔出现 `[pulse] PASS ...`，每次最多约 5 秒窗口。
5. 用 `logcat -b events`、`dumpsys batterystats` 或内核唤醒源统计对比开关模块前后；不要只看一次 `top` 快照。
6. 点亮屏幕确认很快回到 `phase=active` 且 `watcher=0`（存在事件监听时）；若自检报告事件唤醒不可用，最多等待下一次脉冲，属于已说明回退。
7. 用 `dumpsys activity processes | grep <测试进程>` 或 `ps -A` 验证清理结果。

建议息屏至少观察 2 小时、日常使用至少一个完整充电周期，记录设备型号、系统、root 管理器版本、`daemon_rss_kb`、`daemon_cpu_ticks`、脉冲次数与主清理耗时。

## 5. 回归重点

- 系统保护进程、管理器进程、UID 0 和绝对路径进程不应被结束。
- UID 不匹配时不应结束 PID。
- 总开关关闭后不应有任何自动清理；手动清理仍按用户操作执行。
- 热重载后旧 watchdog、旧 inotifyd 或 callback 进程不应残留；亮屏时新看门狗不额外挂监听，息屏后 watcher 应能正常启动。
- 旧配置迁移后，原本因全局开关被排除的主/子范围不会因升级被放宽。
- 任意规则名经过 JSON 备份后应可被严格 JSON 解析器读取。
- 规则名称中的控制字符（换行、制表符）不可保存；其余可打印文本不应被 UI 或后端拒绝。
- `config.conf`、`rules.tsv`、`apps.tsv` 的权限应仅 root 可读写；日志和备份位于 0700 数据目录。
- 日志达到 512 KB 后继续增长应由轮转控制，不能让 WebUI 拉取无界日志。

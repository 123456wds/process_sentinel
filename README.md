# 进程哨兵

> 一个功耗优先的 Android root 进程清理模块：规则逐条标定主/子进程，应用独立排除，带双模式轮询、息屏休眠、热重载和 Miuix 风格 WebUI。

| 项目 | 值 |
| --- | --- |
| 显示名称 | 进程哨兵 |
| 模块 ID / 包标识 | `process_sentinel` |
| 版本 | `v1.3.1` (`versionCode 13001`) |
| 作者 | Fu＆DSH |
| GitHub 仓库 | <https://github.com/123456wds/process_sentinel> |
| 模块目录 | `/data/adb/modules/process_sentinel` |
| 数据目录 | `/data/adb/process_sentinel` |
| 支持系统 | Android 9+ (API 28+) |
| root 环境 | Magisk、KernelSU、APatch；不依赖元模块或挂载 |
| WebUI | KernelSU / APatch 内置；Magisk 用 KSUWebUIStandalone 或 WebUI X 打开 |
| 外部依赖 | 模块自身无网络请求、无 CDN、无 Node/Python、无 jq；在线更新由 root 管理器读取 GitHub 上的 `update.json` |

**模块简介（v1.3.1）**：进程哨兵把功耗放在第一位：只在规则明确命中时清理，不为“杀空后台”反复唤醒系统。它用单个看门狗管理秒级轮询、息屏休眠与短脉冲，让清理结果可见、可控、可回溯。

## 功能

1. **三种清理入口与测试进程**
   - 规则页按进程名清理：完全匹配 / 模糊匹配；每条规则单独选择清理主进程、子进程或两者，并可在运行中随时改范围。
   - 应用页按 APP 清理：每个应用规则有独立开关，暂停时保留配置；每个应用单独保存“全部 / 仅主进程 / 仅子进程”范围，选择后立即生效。
   - 应用详情或“按 PID 清理”卡片按 PID 清理：提交 UID 校验，避免 PID 复用误杀。
   - 应用页底部可**创建测试进程**：按基础名启动实际的主进程（`基础名`）与子进程（`基础名:child`），用于验证规则、应用规则和主/子范围是否按预期命中；15 分钟后自动退出，也可随时结束。
2. **两个轮询模式**
   - 深度省电：亮屏每 10 秒检查一次。
   - 均衡高效：亮屏每 3 秒检查一次。
   - 两个模式共用同一个单进程看门狗，只改变轮询节奏。
3. **热重载**
   - 直接向旧看门狗的独立进程组发信号，整体结束旧看门狗、inotifyd 和回调；再启动新的看门狗。
   - 新旧 PID 可以验证不同；今日统计、规则、应用、模式保留。
   - WebUI 先显示进度面板，9 秒后切换到“仍在重载”状态，失败会展示错误面板而不是卡住确认框。
4. **总开关与自检**
   - 总开关关闭时停止自动轮询和清理；手动“按规则清除”、按应用/PID 清理仍可用。
   - 自检显示今日清理数、释放内存、启用/全部规则数、当前运行时间、看门狗内存与累计 CPU。
   - 自检页可“按规则清除”和“热重载”。
5. **Miuix 风格 WebUI**
   - 底栏三页：应用 / 规则 / 日志。
   - 规则页：逐条开关、删除、添加、运行中修改主/子范围、**清空规则**、还原默认、导出 JSON 备份、从运行进程挑选。
   - 应用页：每个应用规则有开关（关闭保留父子范围，打开即启用/新建）；详情里可实时切换范围并移除规则。
   - 应用页还提供测试进程卡片：自定义基础名、选择主/子进程、创建/结束，并显示当前登记数量。
   - 日志页：详细 / 简洁 / 已清除进程三种视图，并新增**导出日志**（三种视图合并导出，附看门狗诊断）。
   - 顶栏信息按钮提供**模块详情**（简介、版本、作者、核心特性、当前运行状态）。
   - 底部面板与确认对话框；浅色/深色跟随系统。
6. **看门狗**
   - 亮屏时只有一个看门狗常驻进程；息屏时额外挂一个极小的 inotifyd 事件监听，用于立即感知亮屏。
   - 息屏后轮询停止；通过 FIFO 阻塞等待背光事件或 30 分钟定时器。
   - 每 30 分钟最多唤醒 5 秒执行一轮有硬预算的清理，随后继续休眠。
   - 看门狗与清理逻辑在同一个进程中，不创建 worker 子进程。
7. **实时显示与低延迟**
   - 状态 3 秒刷新；运行时间每秒本地递增；应用进程 8 秒刷新；日志页 4 秒刷新。
   - WebUI 连接阶段先显示界面骨架，只等待轻量的 `status`；应用列表、规则、日志、应用名称异步加载。
   - 底栏切换只切换已存在的页面节点，不重新渲染整页；应用名称缓存到 localStorage，只补查可见应用。
8. **不使用元模块挂载**
   - 没有 `system/`、`system.prop`、overlay 或 meta-module 配置。
   - 只写模块目录和 `/data/adb/process_sentinel`，备份/日志额外写到 `/sdcard/Download/ProcessSentinel/`。
9. **主题规范**
   - 颜色、字号、16dp 卡片/按钮圆角、底部导航、Switch、TabRow、浮层等按 Miuix 官方文档与源码默认值实现；详见下文“Miuix 实现说明”。

## 截图（浏览器演示模式）

截图通过 WebUI 的无 root 演示后端生成，所以右上角显示“演示模式”；设备上的正常 WebUI 不会显示这个标记。应用名、进程和数字为演示数据。

| 应用页 | 应用详情 | 自检 |
| --- | --- | --- |
| ![应用页](docs/screenshots/01-apps-light.png) | ![应用详情](docs/screenshots/02-app-detail-light.png) | ![自检](docs/screenshots/03-selfcheck-light.png) |

| 热重载结果 | 规则页 | 日志页 |
| --- | --- | --- |
| ![热重载结果](docs/screenshots/04-reload-light.png) | ![规则页](docs/screenshots/05-rules-light.png) | ![日志页](docs/screenshots/06-logs-detail-light.png) |

| 已清除进程 | 日志导出 | 模块详情 |
| --- | --- | --- |
| ![已清除进程](docs/screenshots/07-logs-cleaned-light.png) | ![日志导出](docs/screenshots/11-log-export-light.png) | ![模块详情](docs/screenshots/10-module-info-light.png) |

| 应用规则开关 | 规则范围实时修改 |
| --- | --- |
| ![应用规则开关](docs/screenshots/13-app-rules-light.png) | ![规则范围](docs/screenshots/12-rule-scope-light.png) |

| 测试进程卡片 |
| --- |
| ![测试进程](docs/screenshots/14-test-proc-light.png) |

深色模式：

![深色应用页](docs/screenshots/08-apps-dark.png)

## 安装与升级

1. 从 [GitHub Releases](https://github.com/123456wds/process_sentinel/releases) 下载最新安装包（或从本地交付目录取得 `process_sentinel-v1.3.1.zip`）。
2. 在 root 管理器里选择“安装模块”，选中 ZIP 并安装。
3. 重启设备。`service.sh` 会在开机完成后启动看门狗。
4. 打开 WebUI：
   - **KernelSU / KernelSU Next / APatch**：模块卡片上的“打开”按钮。
   - **Magisk**：先安装 KSUWebUIStandalone 或 WebUI X，再在其中选择“进程哨兵”；模块的 Action 按钮也会尝试打开已知 WebUI 宿主。
5. 在应用页确认总开关已打开。默认规则只包含 5 条常见广告/分析进程，另 5 条风险规则（GMS 常驻、应用推送进程）默认停用。

覆盖安装时保留 `config.conf`、`rules.tsv`、`apps.tsv`、状态和日志：

- v1.0.0 的 `config.conf` 中如果有 `CLEAN_MAIN` / `CLEAN_CHILD`，首次启动会自动把旧的全局排除合并进各已选应用的独立范围，然后删除这两个旧字段；不会因为升级而放宽清理范围。
- v1.0.0 的四列 `rules.tsv` 会按“主进程 + 子进程都允许”读取，之后被修改时自动写成六列。
- v1.1.0 / v1.1.1 / v1.2.0 可直接覆盖为 v1.3.1；v1.3.0 同样可升级，需手动安装一次带 `updateJson` 的 v1.3.1 或更新版本后，后续版本才可在线更新；旧的 3 列应用规则按“启用”读取，首次修改该应用规则时写成 4 列。规则、应用、日志和统计会保留。
- 卸载会停止看门狗并删除 `/data/adb/process_sentinel`；`/sdcard/Download/ProcessSentinel/` 中的备份/日志不会自动删除。

> 开发环境没有 Android root 权限，本地验证不能替代真机安装测试。SELinux/root 管理器兼容性和真实功耗需要按 [`docs/VERIFICATION.md`](docs/VERIFICATION.md) 在设备上复核。

### 在线更新

- 安装包的 `module.prop` 带有 `updateJson=https://raw.githubusercontent.com/123456wds/process_sentinel/main/update.json`。Magisk / KernelSU 管理器读取该文件后，会比较 `versionCode`，在发布新版本时提示更新。
- 每次推送 `v*` 标签，GitHub Actions 会构建安装包、创建 Release，并把新的版本信息和下载地址写回 `update.json`。发布流程见 [`docs/RELEASING.md`](docs/RELEASING.md)。
- **v1.3.0 及更早版本**的安装包没有这个字段；需要先手动安装一次 v1.3.1 或更新版本，之后才能收到后续的在线更新。
- GitHub 上的在线更新读取 `raw.githubusercontent.com`；如果网络无法访问 GitHub，管理器也无法检查更新。APatch 是否显示更新取决于其版本对 `updateJson` 的支持。

## 使用说明

### 应用页

- **自动清理开关**：总开关。
- **深度省电 / 均衡高效**：亮屏轮询间隔分别为 10 秒 / 3 秒。秒级轮询会更频繁地扫描进程，CPU 与耗电也会相应增加。
- 每个应用行左侧是**应用规则开关**：打开即创建并启用规则（默认主+子），关闭即暂停该规则但保留父子范围；要删除规则，点击应用行进入详情，使用“移除应用规则”。
- 应用范围在应用详情里设置：**全部 / 仅主进程 / 仅子进程**；主进程和子进程至少保留一种。点击分段按钮后立即保存，不需要额外确认。
- 关闭的应用规则不会被自动清理或“清理所选”清理；仍可在详情里点“立即清理此应用”手动清理。
- 点击“清理所选”会按已启用的应用规则及其范围清理一次；全部应用规则暂停时按钮不可用。
- 应用详情底部列出当前运行的主进程和子进程；每个非保护 PID 旁有“结束”按钮，即按应用 PID 清理。
- “按 PID 清理”卡片用于临时输入一个 PID，不会加入自动规则。

### 测试进程

- 应用页底部的“创建测试进程”卡片会按基础名启动真实进程：主进程名为 `基础名`，子进程名为 `基础名:child`；可只创建主进程或只创建子进程。基础名不能包含 `/`、`:` 或控制字符。
- 创建后在规则页添加匹配规则（例如完全匹配规则 `com.test.process_sentinel` 和 `com.test.process_sentinel:child`，或模糊规则 `com.test.process_sentinel` 同时命中两者），再执行“按规则清除”；也可以把基础名填成已加入应用规则的普通应用包名，用来验证应用规则。系统保护名仍不会被清理。
- 测试进程以 root UID 运行，是 **UID 0 保护规则的唯一例外**：只有同时满足“登记在 `state/test-procs.tsv`、PID 与 `/proc` 启动时间匹配、进程名匹配”的测试进程，才会被规则/应用清理；未登记的同名 root 进程仍然不会被清理。测试进程不是受保护系统名称时才会被清理。
- 测试进程独立于看门狗；关闭总开关不会自动结束它们，可在卡片上点“结束测试进程”、等待 15 分钟自动退出，或卸载模块时自动清理。默认测试超时可用 `SENTINEL_TEST_TTL` 环境变量覆盖（秒）。

### 规则页

- 规则是进程名（来自 `/proc/<pid>/cmdline` 的第一个参数）。
- **完全匹配**：`process_name == rule`。
- **模糊匹配**：`process_name` 包含规则文本即命中。例如规则 `analytics` 会命中 `com.miui.analytics` 和 `com.miui.analytics:remote`。
- **任意文本**：不再限制长度或字符集；空格、引号、反斜杠、中文、单个字符都可以。只有换行、制表符等 ASCII 控制字符不能保存（规则文件按制表符分列，日志/备份也需要有效文本）。
- **逐条范围**：添加规则时选择“主进程 / 子进程”（至少一项）。进程名带 `:` 的按子进程计，其余按主进程计。例如模糊规则只勾选“子进程”时，不会清理同名主进程。
- 每条规则可单独开关；删除为永久删除，先确认。
- 点击规则行的**范围标签**（如“主 + 子”）会打开范围面板，可在运行中实时改为主进程 / 子进程 / 全部；修改立即保存，下一次轮询生效。
- **清空规则**：删除全部进程规则（包括默认规则），不影响应用规则和总开关；清空前自动生成 JSON 备份。
- **还原默认**：只替换进程规则，不改变应用规则和总开关；替换前自动生成 JSON 备份。
- **导出备份**同时写入：
  - `/data/adb/process_sentinel/backups/powerclean-manual-<时间>.json`
  - `/sdcard/Download/ProcessSentinel/powerclean-manual-<时间>.json`（共享存储不可写时只保留内部文件）
- 默认规则中，广告/分析进程为启用；`com.google.android.gms:persistent`、`com.google.android.gms:unstable` 和三个应用推送进程默认停用，因为它们通常会被系统或宿主应用重新拉起，反复清理会增加唤醒与耗电。
- 从运行进程选择时，带 `:` 的进程会自动只勾选“子进程”，其余自动勾选两项；仍可在添加前手动调整。

### 日志页

- **详细**：看门狗启动/停止、屏幕切换、每轮 PASS 摘要、每次 KILL/GONE、配置变更、热重载、日志导出与预算截断。
- **简洁**：每轮实际有清理时生成的摘要，以及手动清理和热重载摘要。
- **已清除进程**：每一行一个成功清理的进程，包含时间、PID、UID、进程名、释放内存、规则/应用来源。
- **导出日志**：一次导出上述三种视图，并附带看门狗诊断日志；生成：
  - `/data/adb/process_sentinel/backups/process_sentinel-logs-<时间>.txt`
  - `/sdcard/Download/ProcessSentinel/process_sentinel-logs-<时间>.txt`
- 日志文件上限约 512 KB，超出后截取最后 2000 行；单行超长时会按字节截断。

### 总开关、手动清理与热重载

- 总开关关闭会停止看门狗（包括轮询和息屏唤醒），但**不删除规则或今日统计**；手动清理仍可使用。
- 再次打开总开关会启动一个新的看门狗 PID。
- 热重载会在总开关开启时更换看门狗 PID，并清理旧进程组残留下的 inotifyd / 回调；自检会记录上次重载。
- 本地测试热重载约 0.3 秒完成；界面会在等待期间显示进度面板，失败时显示可重试的错误面板。
- 跨过本地日期后，`today_kills`、`today_freed_kb`、`today_passes` 归零；`total_kills` 保留。

## 看门狗与功耗设计

### 进程模型

```text
init
 ├─ /system/bin/sh  watchdog.sh                 # 唯一常驻看门狗（亮屏、息屏都在）
 └─ inotifyd  screen_event.sh  <brightness>     # 仅息屏睡眠期间挂着，用于及时唤醒
```

- 没有清理 worker、轮询子进程、队列、数据库或 Web 服务。
- 清理扫描、计数、日志写入都在看门狗进程内完成。
- 清理扫描只读 `/proc/<pid>/cmdline`、`status`、`statm` 和本身份检查，不调用 `ps` / `top`；只有在没有屏幕属性和背光节点时才用 `dumpsys` 兜底。
- WebUI 的 `status` 使用看门狗更新的屏幕状态快照，不再每次轮询都调用 `getprop` / `dumpsys`。
- 新看门狗只关闭继承自 WebUI/管理器的管道和 socket，保留终端类 fd；避免持有执行回调管道，也避免误关 mksh 需要的终端 fd。

### 亮屏

- 省电模式：每 10 秒一轮；均衡模式：每 3 秒一轮。两个值都是亮屏秒级轮询；如需进一步调整，可修改模块的轮询常量后重新打包。
- 亮屏时只有一个看门狗进程，通过 FIFO 的定时读取（可读背光节点时每 5 秒，否则每 30 秒）重新确认屏幕状态；设备本来就处于唤醒状态，这次检查只是 `getprop` 或一次文件读取。
- 检测到屏幕关闭后才启动 `inotifyd`；因此亮屏使用期间不会因自适应亮度写入而反复唤醒 shell 回调。

### 息屏

- 停止轮询与清理；只保留一个对背光节点的 inotify 等待（阻塞、不耗 CPU）。
- 监听回调按亮/灭状态变化去重，并且不加载公共库，避免自适应亮度写入时产生大量 shell 启动开销。
- 如果 `inotifyd` 不可用，则最迟在下一次 30 分钟定时到达时检查屏幕状态。
- 每 30 分钟唤醒一次，执行一轮最多 **5 秒**的脉冲清理；`pc_clean_pass` 每扫描 8 个进程检查一次截止时间，超出预算立即退出并在详细日志写 `truncated=1`。清理通常在一秒内结束，不会为了凑满 5 秒继续运行。
- 屏幕重新点亮时，背光变化触发 FIFO 唤醒，立即停止事件监听并恢复亮屏轮询，不需要等到下一次定时脉冲。

### 热重载与残留清理

- 看门狗通过 `setsid` 启动时成为会话/进程组组长；热重载对旧组发送一次信号，整体回收看门狗、inotifyd 和回调，避免扫描整个进程表。
- 没有独立进程组时退化为按经过校验的 PID 停止，再以 `comm` 预过滤的轻量扫描清理残留（只检查 sh/mksh/dash/bash/ash/inotifyd/toybox/busybox）。
- 新看门狗由一次性 `sh -c` 启动器关闭继承的管道/socket 后 `exec setsid`；终端 fd 不被关闭，避免部分 shell 因继承终端被关闭而退出。
- 看门狗忽略 SIGHUP，只响应 TERM/INT 进行受控清理；因此管理器关闭命令会话不会意外终止它。

### 可测量项

`pcctl status` 提供 `running`、`pid`、`daemon_rss_kb`、`daemon_cpu_ticks`、`phase`、`screen`、`today_*` 和 `test_procs`（仍存活且登记匹配的测试进程数）。自检页直接显示这些值。`daemon_cpu_ticks` 单位为 1/100 秒（Android 常见的 `USER_HZ=100`）。

本地模拟测试中看门狗常驻约 2 MB RSS；这是开发容器中的结果，不是对真实手机续航的承诺。真机测量与验收步骤见 [`docs/VERIFICATION.md`](docs/VERIFICATION.md)。

### v1.1.1 起的低占用改动

- `pcctl status` 直接读取看门狗保存的屏幕阶段，不再在每次 WebUI 轮询时调用 `getprop` / `dumpsys`；状态输出改用一个 mksh 内建 `print`，避免为每行输出 fork 一次外部 `printf`。
- 进程/规则/安装列表和日志写入也改用内建输出；清理扫描先读 `/proc/<pid>/cmdline`，只有真正命中规则/应用时才读取 `status` 的 UID（之前每个进程都读一遍）。
- 应用页的周期进程扫描使用 `processes apps`，在读取 UID 前跳过内核线程、绝对路径和非包名进程；规则页的进程选择仍会请求完整列表。
- 清理预算计时优先使用 mksh 的 `SECONDS`，不再每扫描 8 个进程 fork 一次 `date`；每次扫描结束清空规则/应用缓存数组。
- 亮屏使用期间不运行 inotifyd：只保留看门狗，每 5 秒用一次轻量屏幕检查（没有可读背光节点时为 30 秒）。屏幕关闭后才启动事件监听，亮屏后立即停止；监听回调按开关状态去重且不加载公共库。
- 首次初始化/修复完成后写入 `.v130-ready`，之后每次 `pcctl` 只用内建测试判断文件是否存在，不再每次执行 `mkdir -p` / `chmod`。

本地同一 Chromium/proot 环境中的命令级测量（含 shell 启动，结果随主机负载波动）：

- `pcctl status`：约 **200 ms → 20 ms** 每次。
- `pcctl processes all`：约 **80 ms → 14 ms** 每次；应用页的 `processes apps` 在进程数多时更省。
- 在上述 v1.1.1 基线（亮屏 180/45 秒轮询）下空闲 40 秒：看门狗累计 CPU 约 **0.04 秒**（约单核 0.1%）；亮屏时总常驻脚本由“看门狗 + inotifyd”变为只有看门狗，约 **4.5 MB → 2.2–2.7 MB**。息屏时才会增加约 1.9 MB 的事件监听进程（不同系统的 inotifyd 实现会有差异）。
- **自 v1.2.0 改为亮屏 10/3 秒轮询后，自动清理扫描的频率大幅提高，CPU 会明显高于上述基线**；上面的内存与单次命令耗时结论仍成立，但不能再把 v1.1.1 的空闲 CPU 数值当作当前版本的亮屏功耗。

看门狗的常驻内存主体是 mksh 解释器本身（本地约 2 MB 下限）。在不引入原生二进制的前提下，已经通过“亮屏只留一个进程、事件监听按需启动”降低了总内存；若需要进一步压到 1 MB 以下，需要改成原生实现。

## 安全边界

以下对象不会被清理：

- UID 0 的任何进程（**唯一例外**：应用页“创建测试进程”登记、且 PID、`/proc` 启动时间和进程名都与 `state/test-procs.tsv` 匹配的测试进程）；
- 进程名以 `/` 开头的进程（系统原生 daemon、shell、模块脚本等）；
- 关键系统进程（`init`、`zygote`、`system_server`、`servicemanager`、`surfaceflinger`、`media*`、`netd`、`vold`、`installd`、`logd` 等）；
- 受保护应用及其进程名，例如 `android`、`com.android.systemui`、`com.android.phone`、`com.android.settings`、网络栈、蓝牙/NFC、输入法、`com.google.android.gms`、厂商桌面/安全中心/电源管理，以及 Magisk、KernelSU、APatch、KSUWebUIStandalone、MMRL/WebUI X 等管理器。

按 PID 清理还会校验调用方传入的 UID；若扫描后 PID 被复用，`clean-pid` 返回 `uid-mismatch` 并中止。手工清理和自动清理使用同一套保护判断。允许添加系统保护名作为规则，但清理时仍会跳过它们。

测试进程例外只绕开 **UID 0 保护**；名称保护、`/` 路径保护和受保护应用判断仍然优先。测试进程登记文件只能由 root 修改；PID 或启动时间不匹配、登记过期/被删除、或名称保护命中的进程都会回到普通 UID 0 保护。手动 `clean-pid` 不享受这个例外。

## 数据格式

### `/data/adb/process_sentinel/config.conf`

```ini
# Process Sentinel user configuration.
ENABLED=1
MODE=saver
CONFIG_VERSION=2
```

- `MODE`：`saver` 或 `balanced`。
- `CONFIG_VERSION=2`：v1.1.0 格式；不再包含全局主/子进程开关。
- 升级时会自动把 v1.0.0 的旧全局排除写入已选应用的独立范围。

### `rules.tsv`

制表符分隔：`id<TAB>enabled<TAB>mode<TAB>name<TAB>main<TAB>child`，例如：

```text
r001	1	exact	com.miui.analytics	1	1
r006	0	exact	com.google.android.gms:persistent	1	1
```

`name` 可包含空格、引号和任意可打印 Unicode；换行、制表符和控制字符不允许。

### `apps.tsv`

保存应用规则：`package<TAB>main<TAB>child<TAB>enabled`，例如：

```text
com.example.app	1	0	0
```

`enabled=0` 表示规则暂停但保留范围；旧的三列文件按 `enabled=1` 读取，修改时升级为四列。

### 状态与日志

- `state/state.conf`：当日计数、总计、阶段、最后轮询/清理时间、启动时间。
- `state/watchdog.pid`、`state/watcher.pid`、`state/wake.fifo`：运行期文件。
- `state/test-procs.tsv`：登记测试进程的 `PID<TAB>启动时间<TAB>进程名`；`state/test-proc.fifo`：测试进程等待超时的 FIFO。二者由测试进程功能按需创建，卸载时清理。
- `state/reload.info`：最近一次热重载的旧 PID、新 PID、时间和残留计数。
- `logs/detail.log`、`logs/simple.log`、`logs/cleaned.log`、`logs/watchdog.log`。
- `logs/detail.log`、`logs/simple.log`：`时间<TAB>[来源]<TAB>消息`。
- `logs/cleaned.log`：`时间<TAB>PID<TAB>UID<TAB>进程名<TAB>释放KB<TAB>命中项<TAB>来源`。

### 备份 JSON

```json
{
  "schema": 1,
  "id": "process_sentinel",
  "name": "进程哨兵",
  "version": "1.2.0",
  "exportedAt": "2026-12-21T20:00:00+0800",
  "config": { "enabled": true, "mode": "saver" },
  "rules": [{ "id": "r001", "enabled": true, "mode": "exact", "name": "com.miui.analytics", "main": true, "child": true }],
  "apps": [{ "package": "com.example.app", "main": true, "child": false, "enabled": false }]
}
```

## `pcctl` 接口

WebUI 的所有操作都经过模块内的 `bin/pcctl`；也可以从 root shell 手动调用。

| 命令 | 作用 |
| --- | --- |
| `pcctl status` | 输出 `key=value` 状态（WebUI 每 3 秒读取） |
| `pcctl processes [all\|apps]` | 扫描当前进程，输出 `pid, uid, isMain, name, protected`；`apps` 是应用页的轻量包名过滤 |
| `pcctl apps` | 输出 `installed` 和 `selected` 行，供 WebUI 合并 |
| `pcctl rules` | 输出六列规则 TSV |
| `pcctl rule-add <exact\|fuzzy> <name> [main] [child]` | 添加规则，`main/child` 默认 1，至少一个为 1 |
| `pcctl rule-toggle <id> <0\|1>` / `pcctl rule-delete <id>` | 开关 / 删除单条规则 |
| `pcctl rule-scope <id> <main> <child>` | 运行中修改单条进程规则的主/子范围 |
| `pcctl rules-reset` | 备份并恢复默认规则 |
| `pcctl rules-clear` | 备份并清空全部进程规则 |
| `pcctl app-set <pkg> <0\|1> [main] [child] [enabled]` | 添加/移除应用规则并设置范围；修改现有规则时省略 `enabled` 会保留原开关状态 |
| `pcctl app-enable <pkg> <0\|1>` | 暂停/启用已有应用规则，保留主/子范围 |
| `pcctl test-proc add <base> [main] [child]` | 创建测试主进程/子进程（`base` 与 `base:child`），默认两者都建；15 分钟有效 |
| `pcctl test-proc stop` | 结束并清理已登记的测试进程及登记文件 |
| `pcctl set enabled\|mode <value>` | 总开关、模式 |
| `pcctl start` / `stop` / `reload` | 启动、停止、热重载看门狗 |
| `pcctl clean-now` | 按全部规则主动清理一次 |
| `pcctl clean-apps` | 按已启用的应用规则和各自范围清理一次；暂停的规则跳过 |
| `pcctl clean-app <pkg> <main> <child>` | 立即清理指定应用 |
| `pcctl clean-pid <pid> [uid]` | 立即清理指定 PID，可选校验 UID |
| `pcctl backup` | 生成 JSON 备份 |
| `pcctl export-logs` | 导出详细/简洁/已清除进程日志并附看门狗诊断 |
| `pcctl doctor` | 输出自检信息（系统、root 管理器、inotifyd、背光节点等） |
| `pcctl logs detail\|simple\|cleaned\|watchdog [n]` | 读取日志尾部 |

出错时退出码非 0，并输出 `error=<code>`（例如 `protected`、`uid-mismatch`、`busy`、`min-one`）；WebUI 将其映射为中文提示。

## 目录结构

```text
process_sentinel/
├── module.prop
├── customize.sh
├── service.sh
├── action.sh
├── uninstall.sh
├── README.md
├── CHANGELOG.md
├── LICENSE
├── bin/
│   ├── lib.sh
│   ├── pcctl
│   ├── watchdog.sh
│   ├── screen_event.sh
│   └── test_proc_spawn.sh
├── defaults/
│   ├── config.conf
│   ├── rules.tsv
│   └── apps.tsv
├── webroot/
│   ├── index.html
│   ├── css/miuix.css
│   └── js/app.js
├── docs/
│   ├── RELEASING.md
│   ├── VERIFICATION.md
│   └── screenshots/
└── tests/
    └── test_backend.sh
```

安装包包含模块运行文件、README/LICENSE/CHANGELOG 和 `docs/`；`tests/` 只在源码包中。

## Miuix 实现说明

官方依据：

- Miuix 文档：<https://compose-miuix-ui.github.io/miuix/zh_CN/guide/colors>、`guide/textstyles`、`components/basic/*`。
- 主要 token：浅色主色 `#3482FF`、深色 `#277AF7`；浅色页面背景 `#F7F7F7`、卡片 `#FFFFFF`；深色页面背景 `#000000`、卡片 `#242424`；误差色 `#E94634`。
- 卡片和按钮圆角 16dp（源码 `CardDefaults.CornerRadius`、`ButtonDefaults.CornerRadius`）；Switch 使用 50×30dp 轨道、24dp 滑块；底栏为 58px 高度，选中项加粗，未选中降透明度。
- 文本层级采用 Miuix 的标题/正文/脚注比例：页面大标题 32px、卡片标题 18–21px、正文 14–16px、辅助文字 11–13px，数字使用等宽显示避免跳动。
- 图标为内联 SVG 线条图标；不加载图标字体或远程资源。字体栈优先 `MiSans`，随后是系统中文无衬线字体。
- 启用 `prefers-color-scheme`，无单独的“换肤”风格。
- v1.1.x 起的“添加规则”区域使用更大的 58px 输入框、明确标签与提示、匹配方式分段控件、主/子进程两项独立开关和通栏主按钮；v1.2.0 又给应用规则行加上 Miuix 风格开关，并让进程规则的范围标签可点击修改；v1.3.0 的测试进程卡片复用输入框、范围胶囊和主/次按钮。

## 本地测试

```sh
# 脚本与看门狗测试（无需 root，不需要真机）
bash tests/test_backend.sh
```

当前结果：**140 passed, 0 failed**。覆盖默认行为、任意规则名与逐条主/子范围、应用独立范围与开关、旧三列应用兼容、运行中修改进程规则范围、PID/UID、受保护对象、总开关、测试进程创建/命名/清理/停止/TTL、UID 0 测试进程登记例外与同名校验、备份 JSON、日志导出、规则清空、旧配置迁移、跨日、日志轮转、亮屏单进程/息屏事件监听生命周期、热重载进程组清理、应用页进程过滤、PTY fd 继承安全和脉冲预算截断。

脚本测试使用隔离的临时目录、伪 `/proc`、伪 `getprop/pm/inotifyd`，通过 `SENTINEL_SH` 等环境变量覆盖测试参数；生产默认值为亮屏 10 秒（深度省电）/ 3 秒（均衡高效）、息屏 1800 秒、脉冲预算 5 秒。

WebUI 本地预览：

```sh
cd webroot && python3 -m http.server 8765
# 浏览器打开 http://127.0.0.1:8765/
```

没有 root WebUI 桥时自动进入演示模式；所有按钮可操作，但数据只保存在浏览器内存/localStorage，不会执行任何真实清理。

## 已知限制

- 交付环境没有 Android root，无法替用户直接安装/重启验证；也无法在此测量真实手机的电量、待机时长和休眠唤醒次数。
- 亮屏轮询改为 **10 秒 / 3 秒**后，每一轮仍会扫描整机进程；与旧版 180 秒 / 45 秒相比，CPU 与耗电会显著增加。需要更省电时，可改回较长间隔或只用深度省电模式。
- 应用规则开关关闭时会保留主/子范围；要彻底删除配置需进入应用详情的“移除应用规则”。暂停的规则不会被“清理所选”或自动清理处理。
- 测试进程是真实的 root UID 进程，依赖 UID 0 登记例外才能被清理；它不会自动添加规则，必须由用户创建匹配规则或选择同名应用规则。名称命中系统保护判断时，即使已登记也不会被清理。
- 测试进程的创建依赖系统 shell 的 `exec -a`（用于设置进程名）。少数替换过 shell 的环境若不支持，会显示创建失败；15 分钟自动退出，关闭总开关不会提前结束它。
- 若设备没有 `inotifyd` 或可读的背光节点，息屏后的亮屏恢复要等到下一次 30 分钟定时脉冲；息屏动作本身的停止会在下一轮亮屏检查时生效。
- 亮屏时看门狗是单个常驻进程；息屏睡眠期间为了立即感知亮屏，会额外挂一个极小的 inotifyd 监听（这是内存与唤醒延迟的折中）。若看门狗被外部杀死，不会自动复活；重新打开总开关或热重载即可启动，开机时 `service.sh` 会再次启动。
- 清理采用 `SIGKILL`。被系统、推送服务或应用自身拉起的进程会再次出现；把这类进程加入规则可能造成“清理—重启”循环并增加耗电。
- 规则名称允许任意可打印文本，但模糊匹配过短或过宽（例如单个字符）会命中大量进程，需自行承担误清理风险。
- WebUI 的 `ksu.exec` 使用 KernelSU 3.x 的三参数回调形式；若使用旧版管理器，需确认其仍提供同样的 WebUI JS 桥。
- 新增 / 修改行为与卡顿修复的详细根因见 [`CHANGELOG.md`](CHANGELOG.md)。

## 许可

MIT，见 [`LICENSE`](LICENSE)。

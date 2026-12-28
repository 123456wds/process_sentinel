# 开发者与高级用户参考

普通使用说明请看 [README.md](../README.md)。本文面向维护者与高级用户，包含内部机制、文件格式、命令行接口、目录结构、本地测试与验证信息，内容可能随版本变化。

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

- 省电模式每 10 秒一轮，均衡模式每 5 秒一轮；自定义模式支持时/分/秒（1 秒–23:59:59，配置字段 `CUSTOM_MS` 为毫秒整秒值），或在时/分/秒全为 0 时使用 0.1–0.9 秒的亚秒滑条（100 毫秒步进）。
- 看门狗用 `/proc/uptime` 的厘秒时间统一调度（`pc_now_cs`）；自定义模式最低 0.1 秒，省电/均衡使用 10 秒/5 秒间隔。状态锁忙时单轮清理失败会退避 1 秒，避免高频空转。
- 自动轮询使用 PID 水位增量扫描：初次、策略/规则变化、全量周期到达（v1.3.6 默认 1800 秒）或水位回落/跳变过大时重新检查全部进程；其余轮次只检查 `/proc/loadavg` 最后创建 PID 之后的新 PID 范围，不遍历全部 `/proc`。`state/scan.dirty` 由规则/应用/策略/包缓存/名单变化写入，下一次自动轮询触发全量扫描。`pc_clean_pass` 的 `PASS` 日志带 `preset=... full=... cache=... skipped=... throttled=...`。
- v1.3.6 的 PID 水位：`/proc/loadavg` 最后字段不变时记录 `skipped=1`；新 PID 范围超过 `SENTINEL_SCAN_MAX_RANGE`（默认 2048）或水位回落时全量扫描。规则/应用/名单延迟到发现第一个存活的新 PID 才加载。手动、应用、PID 与息屏脉冲不使用该缓存。
- v1.3.6 的自动降温：自动/脉冲清理按完整进程名记录上次成功清理时间（`state/kill-cooldown.tsv`，`/proc/uptime` 厘秒）；同一名称反复拉起时按 30 秒起、逐次翻倍、最高 600 秒跳过，30 分钟不再命中则重置。手动清理、规则/应用/名单/配置变化后重置。
- 空闲自动 `PASS` 日志最多每 60 秒一条心跳；有清理、全量扫描、预算截断或非自动清理时立即记录。屏幕状态优先读背光节点，`pc_clean_pass` 用一次 `date` 同时取 epoch/时间戳。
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

`pcctl status` 提供 `running`、`pid`、`daemon_rss_kb`、`daemon_cpu_ticks`、`phase`、`screen`、`today_*`、`custom_ms`、`clean_preset`、`clean_target`、`keep_total` 和 `test_procs`（仍存活且登记匹配的测试进程数）。自定义模式的 `poll_interval` 是小数秒（如 `0.5`）。自检页直接显示这些值。`daemon_cpu_ticks` 单位为 1/100 秒（Android 常见的 `USER_HZ=100`）。

本地模拟测试中看门狗常驻约 2 MB RSS；这是开发容器中的结果，不是对真实手机续航的承诺。真机测量与验收步骤见 [`docs/VERIFICATION.md`](VERIFICATION.md)。

### v1.1.1 起的低占用改动

- `pcctl status` 直接读取看门狗保存的屏幕阶段，不再在每次 WebUI 轮询时调用 `getprop` / `dumpsys`；状态输出改用一个 mksh 内建 `print`，避免为每行输出 fork 一次外部 `printf`。
- 进程/规则/安装列表和日志写入也改用内建输出；清理扫描先读 `/proc/<pid>/cmdline`，只有真正命中规则/应用时才读取 `status` 的 UID（之前每个进程都读一遍）。
- 进程页的周期刷新使用两个轻量接口：`processes apps` 供应用分类的分组/规则管理，`processes page` 供“全部 / 原生 / 内核”视图（含内核线程 comm）。后者不参与自动清理；规则页的进程选择仍使用 `processes all`。
- 清理预算计时优先使用 mksh 的 `SECONDS`，不再每扫描 8 个进程 fork 一次 `date`；每次扫描结束清空规则/应用缓存数组。
- 亮屏使用期间不运行 inotifyd：只保留看门狗，每 5 秒用一次轻量屏幕检查（没有可读背光节点时为 30 秒）。屏幕关闭后才启动事件监听，亮屏后立即停止；监听回调按开关状态去重且不加载公共库。
- 首次初始化/修复完成后写入 `.v130-ready`，之后每次 `pcctl` 只用内建测试判断文件是否存在，不再每次执行 `mkdir -p` / `chmod`。

本地同一 Chromium/proot 环境中的命令级测量（含 shell 启动，结果随主机负载波动）：

- `pcctl status`：约 **200 ms → 20 ms** 每次。
- `pcctl processes all`：约 **80 ms → 14 ms** 每次；应用页的 `processes apps` 在进程数多时更省。
- 在上述 v1.1.1 基线（亮屏 180/45 秒轮询）下空闲 40 秒：看门狗累计 CPU 约 **0.04 秒**（约单核 0.1%）；亮屏时总常驻脚本由“看门狗 + inotifyd”变为只有看门狗，约 **4.5 MB → 2.2–2.7 MB**。息屏时才会增加约 1.9 MB 的事件监听进程（不同系统的 inotifyd 实现会有差异）。
- **自 v1.2.0 改为秒级亮屏轮询、v1.3.2 又加入最低 0.1 秒的自定义模式后，自动清理扫描的频率可大幅提高，CPU 会明显高于上述基线**；上面的内存与单次命令耗时结论仍成立，但不能再把 v1.1.1 的空闲 CPU 数值当作当前版本的亮屏功耗。v1.3.4 加入增量扫描与包缓存、均衡 5 秒；v1.3.6 改用 PID 水位范围扫描、背光优先检测、空闲日志限流、状态直接写回与 1800 秒全量兜底；长时间自定义模式不应作为默认日常模式。
- 本地合成 1000 个应用进程的 `/proc` 基准（仅比较扫描路径，非真机 CPU）：完整扫描约 226ms，跳过已知 PID 约 61ms；真机数值仍需安装后通过 `resource.log` / WebUI 复测。

看门狗的常驻内存主体是 mksh 解释器本身（本地约 2 MB 下限）。在不引入原生二进制的前提下，已经通过“亮屏只留一个进程、事件监听按需启动”降低了总内存；若需要进一步压到 1 MB 以下，需要改成原生实现。

## 安全边界

以下对象不会被清理：

- UID 0 的任何进程（**唯一例外**：“测试”页“创建测试进程”登记、且 PID、`/proc` 启动时间和进程名都与 `state/test-procs.tsv` 匹配的测试进程）；
- 进程名以 `/` 开头的进程（系统原生 daemon、shell、模块脚本等）；
- 关键系统进程（`init`、`zygote`、`system_server`、`servicemanager`、`surfaceflinger`、`media*`、`netd`、`vold`、`installd`、`logd` 等）；
- 受保护应用及其进程名，例如 `android`、`com.android.systemui`、`com.android.phone`、`com.android.settings`、`com.android.providers.*`、`com.android.server.*`、网络栈、蓝牙/NFC、输入法/桌面（包含 OEM 常见包名）、WebView、`com.google.android.gms`、厂商桌面/安全中心/电源管理，以及 Magisk、KernelSU、APatch、KSUWebUIStandalone、MMRL/WebUI X、FinaSU 等管理器。

按 PID 清理还会校验调用方传入的 UID；若扫描后 PID 被复用，`clean-pid` 返回 `uid-mismatch` 并中止。手工清理和自动清理使用同一套保护判断。允许添加系统保护名作为规则，但清理时仍会跳过它们。

测试进程例外只绕开 **UID 0 保护**；名称保护、`/` 路径保护和受保护应用判断仍然优先。测试进程登记文件只能由 root 修改；PID 或启动时间不匹配、登记过期/被删除、或名称保护命中的进程都会回到普通 UID 0 保护。手动 `clean-pid` 不享受这个例外。

v1.3.5 的**完全模式**是另一条独立边界，且只能由用户手动触发：

- 不受上述 UID 0、路径、系统关键进程和受保护应用判断限制；进程列表来自 `pcctl processes full`，包含 `/` 路径、原生、root 和受保护应用。没有 `/proc/<pid>/exe` 链接的内核线程仍然不会被列出；清空 argv 的用户态进程会回退读取 `comm`，标记为受保护。路径进程用短名作主标题、完整路径作元信息，搜索同时匹配两者；v1.3.8 起首屏显示 20 条，列表下方“查看更多”每次增加 50 条直到全部显示，选中的 PID 跨分页保留；
- 忽略内置保护名单和普通/深度的 `keep.tsv` 不清理名单；`watchdog.sh` 与自动清理不调用完全模式；
- UI 必须先通过两次确认才能打开进程列表，用户逐个勾选，执行前再确认一次，并持续显示免责声明；
- `pcctl full-clean` 只接受 `pid:start:uid` 三元组并交给独立后台助手；助手等待 UI 收到回执、脱离管理器 cgroup，然后重新校验启动时间与 UID 再结束进程。它不再做常规保护判断；
- 由于是用户明确要求的高风险手动能力，可能选中管理器、系统底座或模块自身相关进程，导致当前 WebUI、自动清理或设备可用性受损。文档与 UI 都明确由使用者承担风险。

## 数据格式

### `/data/adb/process_sentinel/config.conf`

```ini
# Process Sentinel user configuration.
ENABLED=1
MODE=saver
CUSTOM_MS=500
CLEAN_PRESET=rules
CLEAN_TARGET=child
CONFIG_VERSION=3
```

- `MODE`：`saver`、`balanced` 或 `custom`。
- `CUSTOM_MS`：自定义亮屏轮询间隔（毫秒）。0.1–0.9 秒用 100 毫秒步进；1 秒–23:59:59 用 1000 毫秒整秒步进（默认 500）。仅 `MODE=custom` 时生效，缺失时按 500 处理。
- `CLEAN_PRESET`：`rules`（按进程规则 + 应用规则）、`normal`（只处理用户安装应用）或 `deep`（用户应用 + 未被保护的系统应用）。默认 `rules`，升级不会自动改变现有清理行为。
- `CLEAN_TARGET`：`child`（仅子进程）或 `both`（主进程 + 子进程）；仅普通/深度清理使用，按规则模式由每条规则决定。默认 `child`。
- `CONFIG_VERSION=3`：v1.3.4 起的格式；不再包含 v1.0.0 的全局主/子进程开关。缺失新键时按默认值读取。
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


### `keep.tsv`

普通/深度清理的按进程不清理名单，每行一个完整进程名（UTF-8，禁止控制字符、制表符、换行和以 `#` 开头）。不做通配符或前缀匹配：

```text
com.tencent.mm:push
com.example.main
```

精确匹配只在 `CLEAN_PRESET=normal|deep` 且扫描整表时生效；按规则与完全模式不应用。`keep-add`/`keep-remove`/`keep-clear` 会写入扫描 dirty 标记。

### 状态与日志

- `state/state.conf`：当日计数、总计、阶段、最后轮询/清理时间、启动时间。
- `state/watchdog.pid`、`state/watcher.pid`、`state/wake.fifo`：运行期文件。
- `state/test-procs.tsv`：登记测试进程的 `PID<TAB>启动时间<TAB>进程名`；`state/test-proc.fifo`：测试进程等待超时的 FIFO。二者由测试进程功能按需创建，卸载时清理。
- `state/packages/all/<包名>` 与 `state/packages/user/<包名>`：包分类标记；全量目录包含所有已安装包，user 目录只包含 `pm list packages -3` 返回的用户包。`pc_packages_refresh` 会原子替换整个 `state/packages` 目录，并在成功后标记扫描 dirty。
- `state/scan.dirty`：规则、应用、策略、名单或包缓存发生变化时写入；看门狗下一次自动清理会执行全量扫描并删除该文件。
- `state/kill-cooldown.tsv`：自动/脉冲清理的按进程名冷却状态，`name<TAB>last_centiseconds<TAB>strikes`；由成功 kill 写入，规则/应用/名单/配置变化时清空。
- `state/guide.seen`：首次使用提示已显示标记。状态接口输出 `guide_seen=0|1`；`pcctl guide-seen` 写入。仅在全新安装（数据目录原本不存在）时缺失并触发一次；`customize.sh` 在已有数据目录的覆盖安装中预先写入，`uninstall.sh` 删除整个数据目录。
- `state/reload.info`：最近一次热重载的旧 PID、新 PID、时间和残留计数。
- `logs/detail.log`、`logs/simple.log`、`logs/cleaned.log`、`logs/watchdog.log`、`logs/resource.log`。
- `logs/resource.log`：看门狗资源采样 `时间<TAB>PID<TAB>RSS_KiB<TAB>CPU_ticks`；`CPU_ticks` 是进程累计 1/100 秒，界面用相邻采样的差值计算 CPU 占用。采样在亮屏主循环中最多每秒一次，省电/均衡模式的实际采样间隔跟随轮询睡眠周期；超过 512 KB 时随其他日志轮转。
- `logs/detail.log`、`logs/simple.log`：`时间<TAB>[来源]<TAB>消息`。
- `logs/cleaned.log`：`时间<TAB>PID<TAB>UID<TAB>进程名<TAB>释放KB<TAB>命中项<TAB>来源`。

### 备份 JSON

```json
{
  "schema": 1,
  "id": "process_sentinel",
  "name": "进程哨兵",
  "version": "1.3.8",
  "exportedAt": "2026-12-21T20:00:00+0800",
  "config": { "enabled": true, "mode": "custom", "custom_ms": 500, "clean_preset": "normal", "clean_target": "child" },
  "rules": [{ "id": "r001", "enabled": true, "mode": "exact", "name": "com.miui.analytics", "main": true, "child": true }],
  "apps": [{ "package": "com.example.app", "main": true, "child": false, "enabled": false }],
  "keep": ["com.tencent.mm:push"]
}
```

## `pcctl` 接口

WebUI 的所有操作都经过模块内的 `bin/pcctl`；也可以从 root shell 手动调用。

| 命令 | 作用 |
| --- | --- |
| `pcctl status` | 输出 `key=value` 状态（WebUI 每 1 秒读取） |
| `pcctl processes [all\|apps\|full\|page]` | 扫描当前进程；`all`/`apps` 输出 `pid, uid, isMain, name, protected`；`full` 追加启动时间，供完全模式手动选择；`page` 追加 `kind`（`u` 用户态 / `k` 内核线程），供进程管理页分类，包含无 cmdline 的内核线程 |
| `pcctl apps` | 输出 `installed` 和 `selected` 行，供 WebUI 合并 |
| `pcctl guide-seen` | 写入首次使用提示已显示标记；状态接口返回 `guide_seen` |
| `pcctl rules` | 输出六列规则 TSV |
| `pcctl rule-add <exact\|fuzzy> <name> [main] [child]` | 添加规则，`main/child` 默认 1，至少一个为 1 |
| `pcctl rule-toggle <id> <0\|1>` / `pcctl rule-delete <id>` | 开关 / 删除单条规则 |
| `pcctl rule-scope <id> <main> <child>` | 运行中修改单条进程规则的主/子范围 |
| `pcctl rules-reset` | 备份并恢复默认规则 |
| `pcctl rules-clear` | 备份并清空全部进程规则 |
| `pcctl rule-bulk <enable\|disable\|main\|child\|both> <id>...` | 批量修改进程规则开关或主/子范围 |
| `pcctl app-rule-bulk <enable\|disable\|main\|child\|both> <pkg>...` | 批量修改应用规则开关或主/子范围 |
| `pcctl keep` / `keep-add <name>` / `keep-remove <name>` / `keep-clear` | 查看与维护普通/深度清理的按进程不清理名单 |
| `pcctl app-set <pkg> <0\|1> [main] [child] [enabled]` | 添加/移除应用规则并设置范围；修改现有规则时省略 `enabled` 会保留原开关状态 |
| `pcctl app-enable <pkg> <0\|1>` | 暂停/启用已有应用规则，保留主/子范围 |
| `pcctl test-proc add <base> [main] [child]` | 创建测试主进程/子进程（`base` 与 `base:child`），默认两者都建；15 分钟有效 |
| `pcctl test-proc stop` | 结束并清理已登记的测试进程及登记文件 |
| `pcctl set enabled\|mode <value>` | 总开关、模式（`saver` / `balanced` / `custom`） |
| `pcctl set custom-ms <ms>` | 设置自定义轮询毫秒数并切换自定义模式；100–900 按 100 毫秒步进，1000–86399000 按 1000 毫秒步进 |
| `pcctl set clean-preset <rules\|normal\|deep>` | 切换清理策略；普通/深度模式下会刷新包缓存并标记全量扫描 |
| `pcctl set clean-target <child\|both>` | 选择仅子进程或主+子进程（只对普通/深度清理生效） |
| `pcctl start` / `stop` / `reload` | 启动、停止、热重载看门狗 |
| `pcctl clean-now` | 按当前清理策略（按规则 / 普通 / 深度）主动清理一次 |
| `pcctl clean-apps` | 按已启用的应用规则和各自范围清理一次；暂停的规则跳过 |
| `pcctl clean-app <pkg> <main> <child>` | 立即清理指定应用 |
| `pcctl clean-pid <pid> [uid]` | 立即清理指定 PID，可选校验 UID |
| `pcctl full-clean <pid:start:uid>...` | **仅手动完全模式**：把用户明确选中的目标交给独立助手重新校验后结束；不经过常规保护名单 |
| `pcctl backup` | 生成完整 JSON 配置（含 `keep`） |
| `pcctl export-logs` | 导出详细/简洁/已清除进程日志并附看门狗诊断 |
| `pcctl doctor` | 输出自检信息（系统、root 管理器、inotifyd、背光节点等） |
| `pcctl logs detail\|simple\|cleaned\|watchdog [n]` | 读取日志尾部 |
| `pcctl resources [n]` | 输出来自 `logs/resource.log` 的最近 n 条资源采样（时间、PID、RSS、累计 CPU ticks） |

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
├── update.json
├── .gitignore
├── .github/
│   └── workflows/release.yml
├── bin/
│   ├── lib.sh
│   ├── pcctl
│   ├── watchdog.sh
│   ├── screen_event.sh
│   ├── test_proc_spawn.sh
│   └── full_kill.sh
├── defaults/
│   ├── config.conf
│   ├── rules.tsv
│   └── apps.tsv
├── webroot/
│   ├── index.html
│   ├── css/miuix.css
│   └── js/app.js
├── docs/
│   ├── REFERENCE.md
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
- 主要 token：浅色主色 `#3482FF`；v1.3.3 起深色主题使用低对比灰黑，页面背景 `#18191C`、卡片 `#232529`、主色 `#3F78D8`、正文 `#D0D4DA`，避免旧版纯黑/纯白的高反差。
- 卡片和按钮圆角 16dp（源码 `CardDefaults.CornerRadius`、`ButtonDefaults.CornerRadius`）；Switch 使用 50×30dp 轨道、24dp 滑块；底栏为 58px 高度，选中项加粗，未选中降透明度。
- 文本层级采用 Miuix 的标题/正文/脚注比例：页面大标题 32px、卡片标题 18–21px、正文 14–16px、辅助文字 11–13px，数字使用等宽显示避免跳动。
- 图标为内联 SVG 线条图标；不加载图标字体或远程资源。字体栈优先 `MiSans`，随后是系统中文无衬线字体。
- 默认跟随 `prefers-color-scheme`；v1.3.2 起顶栏月亮/太阳按钮可手动切换浅色/深色，设置保存在 localStorage 的 `process_sentinel_theme`，通过 `html[data-theme]` 覆盖主题变量；v1.3.3 调整了深色主题的低对比配色。
- 看门狗启动后若仍处于管理器 WebUI 的 `/apps/...` cgroup，`pc_escape_app_cgroup` 会把守护进程移到 cgroup 根，避免管理器退出时被一并清理；锁文件记录 PID + `/proc` 启动时间，校验失败时清理脏锁。
- v1.3.3 新增 `logs/resource.log` 与 WebUI“功耗与内存”卡片：CPU 占用（按累计 ticks 差分）和 RSS 实时曲线，界面每秒刷新，历史记录随看门狗运行采样。
- v1.3.4 新增应用页“清理策略”卡片：普通清理、深度清理、按规则三选一，以及仅子进程 / 主+子进程；状态和备份同步 `CLEAN_PRESET` / `CLEAN_TARGET`。
- v1.3.5 将页面分为五个底栏分类（清理中心 / 应用进程 / 规则名单 / 工具测试 / 监控日志），清理策略卡改称“保守模式”；加入长按多选条、按进程不清理名单、配置导入面板，以及带二次确认和免责声明的完全模式手动选择器。
- v1.3.6 给自定义轮询加入时/分/秒独立输入框，保留时/分/秒为零时的 0.1–0.9 秒亚秒滑条；保守模式卡片注明自动降温机制。
- v1.3.7 的完全模式进程列表显示所有读到的进程行；`/vendor/bin/hw/dolbycodec2` 这类路径进程显示为 `dolbycodec2`，完整路径在 PID/UID 行；空 cmdline、有 exe 的用户态进程回退显示 comm。
- v1.3.8 将进程页改为“进程管理”：默认全部进程，按“全部 / 应用 / 原生 / 内核”分类，应用分类保留原筛选；全部视图分段应用进程、原生服务、内核线程，并支持应用详情入口和全字段搜索。完全模式改为首屏 20 条 + 每次“查看更多”50 条，直到全部显示。首次全新安装弹出使用提示（可跳过）；清理中心标题旁和右上角 ⓘ 中提供长期“使用说明”入口。
- v1.1.x 起的“添加规则”区域使用更大的 58px 输入框、明确标签与提示、匹配方式分段控件、主/子进程两项独立开关和通栏主按钮；v1.2.0 又给应用规则行加上 Miuix 风格开关，并让进程规则的范围标签可点击修改；v1.3.0 的测试进程卡片复用输入框、范围胶囊和主/次按钮；v1.3.2 将应用规则开关移到规则页、测试进程移到独立底栏“测试”页，并新增模式滑条和顶栏外观按钮；v1.3.3 在应用页增加资源卡片，使用低对比深色配色。

## 本地测试

```sh
# 脚本与看门狗测试（无需 root，不需要真机）
bash tests/test_backend.sh
```

当前结果：**233 passed, 0 failed**。覆盖默认行为、任意规则名与逐条主/子范围、应用独立范围与开关、旧三列应用兼容、运行中修改进程规则范围、批量规则开关/范围、PID/UID、受保护对象、总开关、测试进程创建/命名/清理/停止/TTL、UID 0 测试进程登记例外与同名校验、普通/深度清理范围与目标、按进程不清理名单及作用域、系统应用和保护名单、自定义亚秒/时分秒取值及实际 0.2 秒节奏、PID 复用/旧格式脏锁清理、看门狗资源采样与 `resources` 命令、增量 PID 扫描、PID 水位范围扫描与跳扫、dirty 重建、配置备份（含 `keep`）、日志导出、规则清空、旧配置迁移、跨日、日志轮转、亮屏单进程/息屏事件监听生命周期、热重载进程组清理、应用页进程过滤、PTY fd 继承安全、脉冲预算截断，以及完全模式进程列表与手动结束、空 cmdline 用户态的 comm 回退、无 exe 内核线程排除、进程管理页 `page` 数据的应用/用户态/内核线程分类、首次提示标记持久化、按名字冷却与手动绕过、自定义 H/M/S 边界。

脚本测试使用隔离的临时目录、伪 `/proc`、伪 `getprop/pm/inotifyd`，通过 `SENTINEL_SH` 等环境变量覆盖测试参数；生产默认值为亮屏 10 秒（深度省电）/ 5 秒（均衡高效）/ 自定义（0.1–0.9 秒亚秒或 1 秒–23:59:59 整秒，默认 0.5 秒）、息屏 1800 秒、脉冲预算 5 秒；自动清理全量扫描周期默认 1800 秒，包缓存刷新周期默认 600 秒，冷却 30 秒起/600 秒上限/1800 秒重置。

WebUI 本地预览：

```sh
cd webroot && python3 -m http.server 8765
# 浏览器打开 http://127.0.0.1:8765/
```

没有 root WebUI 桥时自动进入演示模式；所有按钮可操作，但数据只保存在浏览器内存/localStorage，不会执行任何真实清理。

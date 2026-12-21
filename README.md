# 进程哨兵

> 一个功耗优先的 Android root 进程清理模块：按进程名、应用或 PID 清理，带双模式轮询、息屏休眠、热重载和 Miuix 风格 WebUI。

| 项目 | 值 |
| --- | --- |
| 显示名称 | 进程哨兵 |
| 模块 ID / 包标识 | `process_sentinel` |
| 版本 | `v1.0.0` (`versionCode 10000`) |
| 模块目录 | `/data/adb/modules/process_sentinel` |
| 数据目录 | `/data/adb/process_sentinel` |
| 支持系统 | Android 9+ (API 28+) |
| root 环境 | Magisk、KernelSU、APatch；不依赖元模块或挂载 |
| WebUI | KernelSU / APatch 内置；Magisk 用 KSUWebUIStandalone 或 WebUI X 打开 |
| 外部依赖 | 无网络请求、无 CDN、无 Node/Python、无 jq；只使用 Android 系统自带工具 |

## 功能

1. **三种清理入口**
   - 规则页按进程名清理：支持完全匹配和模糊匹配。
   - 应用页按 APP 清理：可为每个应用选择“全部 / 仅主进程 / 仅子进程”，全局还可排除主进程或子进程。
   - 应用详情或“按 PID 清理”卡片按 PID 清理：提交 UID 校验，避免 PID 复用误杀。
2. **两个轮询模式**
   - 深度省电：亮屏每 180 秒检查一次。
   - 均衡高效：亮屏每 45 秒检查一次。
   - 两个模式共用同一个单进程看门狗，只改变轮询节奏。
3. **热重载**
   - 结束旧看门狗和旧的背光事件子进程，再启动新的看门狗。
   - 新旧 PID 不同；今日统计、规则、应用、模式保留。
   - `residue` 为结束旧进程树时强制清理的残留数量。
4. **总开关与自检**
   - 总开关关闭时停止自动轮询和清理；手动“按规则清除”、按应用/PID 清理仍可用。
   - 自检显示今日清理数、释放内存、启用/全部规则数、当前运行时间、看门狗内存与累计 CPU。
   - 自检页可“按规则清除”和“热重载”。
5. **Miuix 风格 WebUI**
   - 底栏三页：应用 / 规则 / 日志。
   - 规则页：逐条开关、删除、添加进程名、完全/模糊匹配、还原默认、导出 JSON 备份、从运行进程挑选。
   - 日志页：详细 / 简洁 / 已清除进程三种视图。
   - 底部面板与确认对话框；浅色/深色跟随系统。
6. **看门狗**
   - 息屏后轮询停止；通过 FIFO 阻塞等待背光事件或 30 分钟定时器。
   - 每 30 分钟最多唤醒 5 秒执行一轮有硬预算的清理，随后继续休眠。
   - 看门狗与清理逻辑在同一个进程中，不创建 worker 子进程。
7. **实时显示**
   - 状态 3 秒刷新；运行时间每秒本地递增；应用进程 8 秒刷新；日志页 4 秒刷新。
   - 页面不可见时暂停刷新。
8. **不使用元模块挂载**
   - 没有 `system/`、`system.prop`、overlay 或 meta-module 配置。
   - 只写模块目录和 `/data/adb/process_sentinel`，备份额外写到 `/sdcard/Download/ProcessSentinel/`。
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

深色模式：

![深色应用页](docs/screenshots/08-apps-dark.png)

## 安装

1. 从交付目录取得 `process_sentinel-v1.0.0.zip`。
2. 在 root 管理器里选择“安装模块”，选中 ZIP 并安装。
3. 重启设备。`service.sh` 会在开机完成后启动看门狗。
4. 打开 WebUI：
   - **KernelSU / KernelSU Next / APatch**：模块卡片上的“打开”按钮。
   - **Magisk**：先安装 KSUWebUIStandalone 或 WebUI X，再在其中选择“进程哨兵”；模块的 Action 按钮也会尝试打开已知 WebUI 宿主。
5. 在应用页确认总开关已打开。默认规则只包含 5 条常见广告/分析进程，另 5 条风险规则（GMS 常驻、应用推送进程）默认停用。

升级时保留 `config.conf`、`rules.tsv`、`apps.tsv`、状态和日志。卸载会停止看门狗并删除 `/data/adb/process_sentinel`；`/sdcard/Download/ProcessSentinel/` 中的备份不会自动删除。

> 当前开发环境没有 Android root 权限，因此本仓库的本地验证不能替代真机安装测试。安装、SELinux/root 管理器兼容性和真实功耗需要在设备上按 [`docs/VERIFICATION.md`](docs/VERIFICATION.md) 复核。

## 使用说明

### 应用页

- **自动清理开关**：总开关。
- **深度省电 / 均衡高效**：亮屏轮询间隔分别为 180 秒 / 45 秒。
- **包含主进程 / 包含子进程**：全局范围。关闭“包含主进程”即排除主进程，只清理 `:子进程`。
- 选择应用后，点击应用行打开详情，可把该应用的范围细分为“全部 / 仅主进程 / 仅子进程”。应用范围与全局范围同时生效（交集）。
- 点击应用行右侧的“清理所选”会按每个应用当前生效范围清理一次。
- 应用详情底部列出当前运行的主进程和子进程；每个非保护 PID 旁有“结束”按钮，即按应用 PID 清理。
- “按 PID 清理”卡片用于临时输入一个 PID，不会加入自动规则。

### 规则页

- 规则是进程名（来自 `/proc/<pid>/cmdline` 的第一个参数）。
- **完全匹配**：`process_name == rule`。
- **模糊匹配**：`process_name` 包含规则文本即命中。例如规则 `analytics` 会命中 `com.miui.analytics` 和 `com.miui.analytics:remote`。
- 规则名允许字母、数字、`.`、`_`、`:`、`-`；完全匹配至少 3 个字符，模糊匹配至少 4 个字符，避免过宽的规则。
- 每条规则可单独开关；删除为永久删除，先确认。
- “还原默认”只替换进程规则，不改变已选应用和总开关；替换前自动生成 JSON 备份。
- “导出备份”同时写入：
  - `/data/adb/process_sentinel/backups/powerclean-manual-<时间>.json`
  - `/sdcard/Download/ProcessSentinel/powerclean-manual-<时间>.json`（共享存储不可写时只保留内部文件）
- 默认规则中，广告/分析进程为启用；`com.google.android.gms:persistent`、`com.google.android.gms:unstable` 和三个应用推送进程默认停用，因为它们通常会被系统或宿主应用重新拉起，反复清理会增加唤醒与耗电。

### 日志页

- **详细**：看门狗启动/停止、屏幕状态切换、每轮 PASS 摘要、每次 KILL/GONE、配置变更、热重载与预算截断。
- **简洁**：每轮实际有清理时生成的摘要，以及手动清理和热重载摘要。
- **已清除进程**：每一行一个成功清理的进程，包含时间、PID、UID、进程名、释放内存、规则/应用来源。
- 日志文件上限约 512 KB，超出后截取最后 2000 行；单行超长时会按字节截断。

### 总开关、手动清理与热重载

- 总开关关闭会停止看门狗（包括轮询和息屏唤醒），但 **不删除规则或今日统计**；手动清理仍可使用。
- 再次打开总开关会启动一个新的看门狗 PID。
- 热重载会在总开关开启时更换看门狗 PID，并清理旧进程树；“自检”中会显示上次重载结果。
- 当前时间跨过本地日期后，`today_kills`、`today_freed_kb`、`today_passes` 归零；`total_kills` 保留。

## 看门狗与功耗设计

### 进程模型

```text
init
 └─ /system/bin/sh  watchdog.sh                 # 唯一常驻看门狗
     └─ inotifyd  screen_event.sh  <brightness>  # 仅在可用时存在的阻塞事件监听子进程
```

- 没有清理 worker、轮询子进程、队列、数据库或 Web 服务。
- 清理扫描、计数、日志写入都在看门狗进程内完成。
- 不使用 `ps`、`top`、`dumpsys` 做每轮扫描；正常轮询只读 `/proc/<pid>/cmdline`、`status`、`statm` 和本身份检查。
- CPU 占用主要发生在实际轮询/清理时，休眠期间进程阻塞，不产生定时轮转。

### 亮屏

- 省电模式：每 180 秒一轮；均衡模式：每 45 秒一轮。
- 有背光事件子进程时，看门狗在 FIFO 上阻塞到下一次轮询或屏幕事件，不按固定间隔唤醒。
- 没有 `inotifyd` 或背光节点时，回退为每 30 秒检查屏幕状态，轮询间隔本身不变。

### 息屏

- 停止轮询与清理；只保留对背光节点的 inotify 等待（阻塞、不耗 CPU）。
- 如果 `inotifyd` 不可用，则最迟在下一次 30 分钟定时到达时检查屏幕状态。
- 每 30 分钟（从进入息屏算起）唤醒一次，执行一轮最多 **5 秒** 的脉冲清理。`pc_clean_pass` 每扫描 8 个进程检查一次截止时间，超出预算立即退出并在详细日志写 `truncated=1`；清理通常在一秒内结束，不会为了凑满 5 秒继续运行。
- 脉冲只做一轮规则/应用清理，不重置当天的轮询节奏之外的其他配置。
- 屏幕重新点亮时，背光变化触发 FIFO 唤醒，立即恢复亮屏轮询，不需要等到下一次定时脉冲。

### 可测量项

`pcctl status` 提供 `running`、`pid`、`daemon_rss_kb`、`daemon_cpu_ticks`、`phase`、`screen`、`today_*`。自检页直接显示这些值。`daemon_cpu_ticks` 单位为 1/100 秒（Android 常见的 `USER_HZ=100`）。

本地模拟测试中看门狗常驻约 1.9–2.2 MB RSS；这是开发容器的结果，不是对真实手机续航的承诺。真机测量与验收步骤见 [`docs/VERIFICATION.md`](docs/VERIFICATION.md)。

## 安全边界

以下对象不会被清理：

- UID 0 的任何进程；
- 进程名以 `/` 开头的进程（系统原生 daemon、shell、模块脚本等）；
- 关键系统进程（`init`、`zygote`、`system_server`、`servicemanager`、`surfaceflinger`、`media*`、`netd`、`vold`、`installd`、`logd` 等）；
- 受保护应用及其进程名，例如 `android`、`com.android.systemui`、`com.android.phone`、`com.android.settings`、网络栈、蓝牙/NFC、输入法、`com.google.android.gms`、厂商桌面/安全中心/电源管理，以及 Magisk、KernelSU、APatch、KSUWebUIStandalone、MMRL/WebUI X 等人身管理器。

按 PID 清理还会校验调用方传入的 UID；若扫描后 PID 被复用，`clean-pid` 返回 `uid-mismatch` 并中止。手工清理和自动清理使用同一套保护判断。

规则或应用选择中的系统保护对象会在后端拒绝，并不是只在 UI 上隐藏。不要关闭系统关键进程；清理被系统重新拉起的进程通常会带来更多唤醒和耗电。

## 数据格式

### `/data/adb/process_sentinel/config.conf`

```ini
ENABLED=1
MODE=saver
CLEAN_MAIN=1
CLEAN_CHILD=1
```

- `MODE`：`saver` 或 `balanced`。
- `CLEAN_MAIN` / `CLEAN_CHILD`：全局范围；二者至少一个为 1。

### `rules.tsv`

制表符分隔：`id<TAB>enabled<TAB>mode<TAB>name`，例如：

```text
r001	1	exact	com.miui.analytics
r006	0	exact	com.google.android.gms:persistent
```

### `apps.tsv`

制表符分隔，只保存已选应用：`package<TAB>main<TAB>child`，例如：

```text
com.example.app	1	0
```

### 状态与日志

- `state/state.conf`：当日计数、总计、阶段、最后轮询/清理时间、启动时间。
- `state/watchdog.pid`、`state/watcher.pid`、`state/wake.fifo`：运行期文件。
- `state/reload.info`：最近一次热重载的旧 PID、新 PID、时间和残留数。
- `logs/detail.log`、`logs/simple.log`、`logs/cleaned.log`、`logs/watchdog.log`。
- `logs/detail.log`、`logs/simple.log`：`时间<TAB>[来源]<TAB>消息`。
- `logs/cleaned.log`：`时间<TAB>PID<TAB>UID<TAB>进程名<TAB>释放KB<TAB>命中项<TAB>来源`。

### 备份 JSON

```json
{
  "schema": 1,
  "id": "process_sentinel",
  "name": "进程哨兵",
  "version": "1.0.0",
  "exportedAt": "2026-12-21T14:03:35+0800",
  "config": { "enabled": true, "mode": "saver", "cleanMain": true, "cleanChild": true },
  "rules": [{ "id": "r001", "enabled": true, "mode": "exact", "name": "com.miui.analytics" }],
  "apps": [{ "package": "com.example.app", "main": true, "child": false }]
}
```

## `pcctl` 接口

WebUI 的所有操作都经过模块内的 `bin/pcctl`；也可以从 root shell 手动调用。所有命令都只通过参数接收数据，不使用 `eval`；规则名和包名在写入前校验字符集。

| 命令 | 作用 |
| --- | --- |
| `pcctl status` | 输出 `key=value` 状态（WebUI 每 3 秒读取） |
| `pcctl processes` | 扫描当前进程，输出 `pid, uid, isMain, name, protected` |
| `pcctl apps` | 输出 `installed` 和 `selected` 行，供 WebUI 合并 |
| `pcctl rules` | 输出规则 TSV |
| `pcctl rule-add <exact\|fuzzy> <name>` | 添加规则 |
| `pcctl rule-toggle <id> <0\|1>` / `pcctl rule-delete <id>` | 开关 / 删除单条规则 |
| `pcctl rules-reset` | 备份并恢复默认规则 |
| `pcctl app-set <pkg> <0\|1> [main] [child]` | 选择/取消应用并设置范围 |
| `pcctl set enabled\|mode\|clean-main\|clean-child <value>` | 总开关、模式、全局范围 |
| `pcctl start` / `stop` / `reload` | 启动、停止、热重载看门狗 |
| `pcctl clean-now` | 按全部规则主动清理一次 |
| `pcctl clean-apps` | 按已选应用清理一次 |
| `pcctl clean-app <pkg> <main> <child>` | 立即清理指定应用 |
| `pcctl clean-pid <pid> [uid]` | 立即清理指定 PID，可选校验 UID |
| `pcctl backup` | 生成 JSON 备份 |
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
├── LICENSE
├── bin/
│   ├── lib.sh
│   ├── pcctl
│   ├── watchdog.sh
│   └── screen_event.sh
├── defaults/
│   ├── config.conf
│   ├── rules.tsv
│   └── apps.tsv
├── webroot/
│   ├── index.html
│   ├── css/miuix.css
│   └── js/app.js
├── docs/
│   ├── VERIFICATION.md
│   └── screenshots/
└── tests/
    └── test_backend.sh
```

安装包包含模块运行文件、README/LICENSE 和 `docs/`（验证记录与截图）；`tests/` 只在源码包中。

## Miuix 实现说明

官方依据：

- Miuix 文档：<https://compose-miuix-ui.github.io/miuix/zh_CN/guide/colors>、`guide/textstyles`、`components/basic/*`。
- 主要 token：浅色主色 `#3482FF`、深色 `#277AF7`；浅色页面背景 `#F7F7F7`、卡片 `#FFFFFF`；深色页面背景 `#000000`、卡片 `#242424`；误差色 `#E94634`。
- 卡片和按钮圆角 16dp（源码 `CardDefaults.CornerRadius`、`ButtonDefaults.CornerRadius`）；卡片内部再按内容配置边距；Switch 使用 50×30dp 轨道、24dp 滑块；底栏为 58px 高度，选中项加粗，未选中降透明度。
- 文本层级采用 Miuix 的标题/正文/脚注比例：页面大标题 32px、卡片标题 18–21px、正文 14–16px、辅助文字 11–13px，数字使用等宽显示避免跳动。
- 图标为内联 SVG 线条图标；不加载图标字体或远程资源。字体栈优先 `MiSans`，随后是系统中文无衬线字体。
- 启用 `prefers-color-scheme`，无单独的“换肤”风格。

参考实现数据来自 Miuix 的公开文档和源码；WebUI 是 HTML/CSS/JS 实现，不是直接运行 Compose。所有页面、浮层、对话框和交互都使用同一套 token。

## 本地测试

```sh
# 脚本与看门狗测试（无需 root，不需要真机）
bash tests/test_backend.sh
```

该测试使用隔离的临时目录、伪 `/proc`、伪 `getprop/pm/inotifyd`，覆盖规则、应用、范围、PID、UID 校验、受保护对象、总开关、跨日、备份 JSON、日志轮转、息屏事件、30 分钟/5 秒配置、热重载和脉冲预算截断。测试不会触碰真实 root 管理器。

WebUI 本地预览：

```sh
cd webroot && python3 -m http.server 8765
# 浏览器打开 http://127.0.0.1:8765/
```

没有 root WebUI 桥时自动进入演示模式；所有按钮可操作，但数据只保存在浏览器内存/localStorage，不会执行任何真实清理。

## 已知限制

- 当前交付环境没有 Android root，无法替用户直接安装进 root 管理器；也无法在此测量真实手机的电量、待机时长和休眠唤醒次数。
- 若设备没有 `inotifyd` 或可读的背光节点，息屏后的亮屏恢复要等到下一次 30 分钟定时脉冲；息屏动作本身的停止仍会通过回退的屏幕检查生效。
- 看门狗设计为单进程，省去第二个常驻“监护进程”的内存和唤醒；若看门狗被外部杀死，不会自动复活，重新打开总开关或热重载即可启动，开机时 `service.sh` 会再次启动。
- 清理采用 `SIGKILL`。被系统、推送服务或应用自身拉起的进程会再次出现；把这类进程加入规则可能造成“清理—重启”循环并增加耗电。
- 默认只启用对常见广告/分析进程的规则，具体效果取决于设备上是否存在这些进程。
- WebUI 的 `ksu.exec` 使用 KernelSU 3.x 的三参数回调形式；若使用旧版管理器，需确认其仍提供同样的 WebUI JS 桥。

## 许可

MIT，见 [`LICENSE`](LICENSE)。

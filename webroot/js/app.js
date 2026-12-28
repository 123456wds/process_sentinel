/* 进程哨兵 WebUI — offline single-page app (no CDN, no framework). */
(function () {
	'use strict';

	var PCTL = '/data/adb/modules/process_sentinel/bin/pcctl';
	var PAGE_SIZE = 40;
	var MOCK_KEY = 'process_sentinel_mock_v9';
	var LABEL_CACHE_KEY = 'process_sentinel_labels_v1';
	var THEME_KEY = 'process_sentinel_theme';
	var MODULE_VERSION = '1.3.8';
	var POLL_SAVER = 10;
	var POLL_BALANCED = 5;
	var STATUS_REFRESH_MS = 1000;
	var MODULE_AUTHOR = 'Fu＆DSH';
	var CLEAN_PRESET_LABELS = { normal: '普通清理', deep: '深度清理', rules: '按规则' };
	var CLEAN_TARGET_LABELS = { child: '仅子进程', both: '主进程+子进程' };

	var $ = function (sel, root) { return (root || document).querySelector(sel); };
	var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

	function esc(value) {
		return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
			return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
		});
	}

	function q(value) {
		return "'" + String(value).replace(/'/g, "'\\''") + "'";
	}

	function pct() {
		var args = Array.prototype.slice.call(arguments);
		return q(PCTL) + ' ' + args.map(q).join(' ');
	}

	function ic(name, cls) {
		return '<svg class="icon' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
	}

	function parseKV(text) {
		var out = {};
		String(text || '').split(/\r?\n/).forEach(function (line) {
			var i = line.indexOf('=');
			if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
		});
		return out;
	}

	function toInt(value, fallback) {
		var n = Number(value);
		return Number.isFinite(n) ? Math.floor(n) : (fallback || 0);
	}

	function toNum(value, fallback) {
		var n = Number(value);
		return Number.isFinite(n) ? n : (fallback || 0);
	}

	function cleanPresetOf(st) {
		var value = st && st.clean_preset;
		return (value === 'normal' || value === 'deep') ? value : 'rules';
	}

	function cleanTargetOf(st) {
		return st && st.clean_target === 'both' ? 'both' : 'child';
	}

	function cleanActionLabel(st) {
		var preset = cleanPresetOf(st);
		return preset === 'normal' ? '普通清理' : (preset === 'deep' ? '深度清理' : '按规则清除');
	}

	function cleanStrategySummary(st) {
		var preset = cleanPresetOf(st);
		if (preset === 'rules') return '按规则 · 由各条规则决定范围';
		return CLEAN_PRESET_LABELS[preset] + ' · ' + CLEAN_TARGET_LABELS[cleanTargetOf(st)];
	}

	function fmtPollSeconds(seconds) {
		var n = toNum(seconds, POLL_SAVER);
		if (Math.abs(n - Math.round(n)) < 0.001) return String(Math.round(n));
		return String(Math.round(n * 100) / 100).replace(/0+$/, '').replace(/\.$/, '');
	}

	function validCustomMs(ms) {
		ms = toInt(ms, -1);
		if (ms >= 100 && ms <= 900) return ms % 100 === 0;
		if (ms >= 1000 && ms <= 86399000) return ms % 1000 === 0;
		return false;
	}

	function fmtPollDuration(seconds) {
		var n = toNum(seconds, 0);
		if (n > 0 && n < 1) return fmtPollSeconds(n) + ' 秒';
		var total = Math.max(0, Math.round(n));
		var h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
		var parts = [];
		if (h) parts.push(h + ' 小时');
		if (m) parts.push(m + ' 分');
		if (s) parts.push(s + ' 秒');
		return parts.join(' ') || '0 秒';
	}

	function fmtPollClock(seconds) {
		var n = toNum(seconds, 0);
		if (n > 0 && n < 1) return fmtPollSeconds(n) + ' 秒';
		var total = Math.max(0, Math.round(n));
		var h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
		if (h > 0) return pad2(h) + ':' + pad2(m) + ':' + pad2(s);
		return pad2(m) + ':' + pad2(s);
	}

	function pollRateFromMs(ms) {
		var value = Math.max(100, toNum(ms, 500));
		var rate = 1000 / value;
		if (Math.abs(rate - Math.round(rate)) < 0.05) return String(Math.round(rate));
		return String(Math.round(rate * 10) / 10).replace(/\.0$/, '');
	}

	function currentEffectiveTheme() {
		var forced = document.documentElement.getAttribute('data-theme');
		if (forced === 'light' || forced === 'dark') return forced;
		try {
			return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
		} catch (e) {
			return 'light';
		}
	}

	function syncThemeButton() {
		var btn = $('#btnTheme');
		if (!btn) return;
		var dark = currentEffectiveTheme() === 'dark';
		var use = btn.querySelector('use');
		if (use) use.setAttribute('href', dark ? '#i-sun' : '#i-moon');
		btn.setAttribute('aria-label', dark ? '切换到浅色主题' : '切换到深色主题');
		btn.title = dark ? '切换到浅色主题' : '切换到深色主题';
	}

	function toggleTheme() {
		var next = currentEffectiveTheme() === 'dark' ? 'light' : 'dark';
		document.documentElement.setAttribute('data-theme', next);
		try { window.localStorage.setItem(THEME_KEY, next); } catch (e) {}
		syncThemeButton();
		toast(next === 'dark' ? '已切换到深色模式' : '已切换到浅色模式');
	}

	function pad2(n) { return (n < 10 ? '0' : '') + n; }

	function stamp(epochSeconds) {
		var d = new Date(epochSeconds * 1000);
		return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
			pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
	}

	function todayStr() {
		var d = new Date();
		return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
	}

	function fmtKB(kb) {
		var n = Math.max(0, toInt(kb, 0));
		if (n < 1024) return n + ' KB';
		return (n / 1024).toFixed(n >= 10240 ? 0 : 1) + ' MB';
	}

	function fmtRuntime(seconds) {
		var s = Math.max(0, toInt(seconds, 0));
		if (s >= 86400) return Math.floor(s / 86400) + '天 ' + Math.floor((s % 86400) / 3600) + '时';
		var h = Math.floor(s / 3600);
		var m = Math.floor((s % 3600) / 60);
		var sec = s % 60;
		return pad2(h) + ':' + pad2(m) + ':' + pad2(sec);
	}

	function fmtClock(epochSeconds) {
		if (!epochSeconds) return '—';
		var d = new Date(epochSeconds * 1000);
		return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
	}

	function fmtDateShort(epochSeconds) {
		if (!epochSeconds) return '';
		var d = new Date(epochSeconds * 1000);
		return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
	}

	function fmtStampTime(value) {
		var m = /^\d{4}-\d{2}-\d{2} (\d{2}:\d{2}:\d{2})$/.exec(String(value || ''));
		return m ? m[1] : String(value || '');
	}

	function fmtDateLabel(value) {
		var m = /^(\d{4})-(\d{2})-(\d{2}) /.exec(String(value || ''));
		return m ? (m[2] + '-' + m[3]) : '';
	}

	function clampText(s, n) {
		s = String(s || '');
		return s.length > n ? s.slice(0, n - 1) + '…' : s;
	}

	var SOURCE_LABEL = {
		auto: '自动', pulse: '息屏脉冲', manual: '手动', 'manual-apps': '手动 · 应用',
		'manual-app': '手动 · 应用', pid: 'PID', watcher: '看门狗', config: '配置', guard: '预算保护'
	};

	var MODE_LABEL = { saver: '深度省电', balanced: '均衡高效', custom: '自定义' };
	var PHASE_LABEL = { active: '亮屏轮询', sleep: '息屏休眠', pulse: '脉冲清理', idle: '已停止' };

	var ERROR_TEXT = {
		'protected': '该进程或应用受系统保护，不能清理',
		'protected-app': '该应用受系统保护，不能加入清理',
		'protected-name': '这个名称对应系统保护进程，规则不会生效',
		'duplicate': '规则已存在，请直接修改原规则',
		'not-found': '目标已不存在，请刷新后重试',
		'busy': '看门狗正忙，请稍后再试',
		'min-one': '主进程和子进程至少保留一种范围',
		'fuzzy-too-short': '模糊匹配名称至少需要 4 个字符',
		'invalid-name': '进程名不能为空，也不能包含换行、制表符等控制字符',
		'invalid-package': '包名格式不正确',
		'invalid-pid': 'PID 必须是数字',
		'invalid-uid': 'UID 必须是数字',
		'start-failed': '看门狗启动失败，请检查 root 管理器是否授予了权限',
		'reload-start-failed': '热重载启动失败，请重试',
		'pid-not-changed': '热重载后 PID 没有变化，已取消',
		'disabled': '模块总开关已关闭',
		'gone': '该进程已经退出',
		'uid-mismatch': 'PID 对应进程已经变化，已取消清理',
		'backup-failed': '备份写入失败，请检查存储空间',
		'export-failed': '日志导出失败，请检查存储空间',
		'clear-failed': '清空规则失败，请检查数据目录权限',
		'invalid-main': '主进程范围参数不正确',
		'invalid-child': '子进程范围参数不正确',
		'invalid-custom-ms': '自定义轮询时长必须为 0.1–0.9 秒（100 毫秒步进），或 1 秒–23:59:59 的整秒间隔',
		'reset-failed': '还原默认规则失败',
		'data-init-failed': '无法创建模块数据目录',
		'bridge-timeout': 'root 服务响应超时，请稍后重试',
		'bridge-unavailable': '没有检测到可用的 root WebUI 接口',
		'spawn-failed': '测试进程创建失败，请检查 root 权限或系统 shell 是否支持',
		'shell-unavailable': '找不到可用的系统 shell',
		'fifo-failed': '创建测试进程通信文件失败',
		'write-failed': '写入模块数据失败，请检查数据目录权限',
		'invalid-action': '不支持的操作',
		'invalid-config': '配置文件不是有效的进程哨兵导出文件，或字段不完整',
		'invalid-target': '没有有效的目标进程',
		'helper-missing': '完全模式执行助手缺失，请重新安装模块',
		'invalid-enabled': '启用参数不正确',
		'invalid-key': '不支持的配置项',
		'command-failed': '操作失败，请确认模块已正确安装并授予 root 权限',
		'unknown-command': '未知操作'
	};

	function errorCode(err) {
		if (!err) return 'command-failed';
		return err.code || err.message || 'command-failed';
	}

	function errorText(err) {
		var code = errorCode(err);
		return ERROR_TEXT[code] || code;
	}

	/* ------------------------------------------------------------------ */
	/* Demo backend (only when the WebUI is opened outside a root host)   */
	/* ------------------------------------------------------------------ */

	var Mock = (function () {
		var LOCKED = [
			'android', 'com.android.systemui', 'com.android.phone', 'com.android.settings',
			'com.android.providers.settings', 'com.android.networkstack', 'com.android.bluetooth',
			'com.android.nfc', 'com.android.se', 'com.android.shell', 'com.android.permissioncontroller',
			'com.android.externalstorage', 'com.android.providers.media.module', 'com.miui.home',
			'com.miui.securitycenter', 'com.miui.securitycore', 'com.miui.powerkeeper', 'com.miui.rom',
			'com.google.android.gms', 'com.google.android.gsf', 'com.android.vending',
			'com.topjohnwu.magisk', 'io.github.a13e300.ksuwebui', 'com.dergoogler.mmrl',
			'me.weishu.kernelsu', 'com.rifsxd.ksunext', 'me.bmax.apatch'
		];

		var APPS = [
			{ pkg: 'com.tencent.mm', label: '微信', type: 'user' },
			{ pkg: 'com.ss.android.ugc.aweme', label: '抖音', type: 'user' },
			{ pkg: 'com.taobao.taobao', label: '淘宝', type: 'user' },
			{ pkg: 'com.eg.android.AlipayGphone', label: '支付宝', type: 'user' },
			{ pkg: 'com.autonavi.minimap', label: '高德地图', type: 'user' },
			{ pkg: 'com.tencent.mobileqq', label: 'QQ', type: 'user' },
			{ pkg: 'tv.danmaku.bili', label: '哔哩哔哩', type: 'user' },
			{ pkg: 'com.xingin.xhs', label: '小红书', type: 'user' },
			{ pkg: 'com.xiaomi.market', label: '应用商店', type: 'system' },
			{ pkg: 'com.miui.analytics', label: '小米分析服务', type: 'system' },
			{ pkg: 'com.miui.msa.global', label: 'MSA 广告服务', type: 'system' },
			{ pkg: 'com.miui.home', label: '系统桌面', type: 'system' },
			{ pkg: 'com.android.systemui', label: '系统界面', type: 'system' },
			{ pkg: 'com.google.android.gms', label: 'Google Play 服务', type: 'system' },
			{ pkg: 'com.android.settings', label: '设置', type: 'system' },
			{ pkg: 'com.miui.securitycenter', label: '手机管家', type: 'system' },
			{ pkg: 'com.android.vending', label: 'Google Play 商店', type: 'system' }
		];

		var LABELS = {};
		APPS.forEach(function (a) { LABELS[a.pkg] = a.label; });

		function defaultRules() {
			return [
				{ id: 'r001', enabled: true, mode: 'exact', name: 'com.miui.analytics' },
				{ id: 'r002', enabled: true, mode: 'exact', name: 'com.miui.analytics:remote' },
				{ id: 'r003', enabled: true, mode: 'exact', name: 'com.miui.systemAdSolution' },
				{ id: 'r004', enabled: true, mode: 'exact', name: 'com.miui.msa.global' },
				{ id: 'r005', enabled: true, mode: 'exact', name: 'com.xiaomi.mipicks' },
				{ id: 'r006', enabled: false, mode: 'exact', name: 'com.google.android.gms:persistent' },
				{ id: 'r007', enabled: false, mode: 'exact', name: 'com.google.android.gms:unstable' },
				{ id: 'r008', enabled: false, mode: 'exact', name: 'com.tencent.mobileqq:MSF' },
				{ id: 'r009', enabled: false, mode: 'exact', name: 'com.ss.android.ugc.aweme:push' },
				{ id: 'r010', enabled: false, mode: 'exact', name: 'com.tencent.mm:push' }
			].map(function (r) { r.main = true; r.child = true; return r; });
		}

		function proc(pid, uid, name, protectedFlag) {
			return { pid: pid, uid: uid, name: name, isMain: name.indexOf(':') < 0, protected: !!protectedFlag, start: 7000 + pid };
		}

		function seed() {
			var now = Math.floor(Date.now() / 1000);
			var processes = [
				proc(1, 0, 'init', true),
				proc(663, 1000, 'system_server', true),
				proc(985, 1000, 'com.miui.home', true),
				proc(1240, 1000, 'com.android.systemui', true),
				proc(4211, 10241, 'com.tencent.mm'),
				proc(4256, 10241, 'com.tencent.mm:push'),
				proc(5120, 10252, 'com.ss.android.ugc.aweme'),
				proc(5188, 10252, 'com.ss.android.ugc.aweme:push'),
				proc(6021, 10263, 'com.taobao.taobao'),
				proc(6044, 10263, 'com.taobao.taobao:widget'),
				proc(6200, 10274, 'com.eg.android.AlipayGphone'),
				proc(6340, 10285, 'com.autonavi.minimap'),
				proc(6410, 10296, 'com.tencent.mobileqq'),
				proc(6422, 10296, 'com.tencent.mobileqq:MSF'),
				proc(7001, 1000, 'com.miui.analytics'),
				proc(7012, 1000, 'com.miui.msa.global'),
				proc(7030, 1000, 'com.miui.systemAdSolution')
			];
			var prior = now - 420;
			var priorStamp = stamp(prior);
			return {
				v: 9,
				guideSeen: true,
				enabled: true,
				mode: 'saver',
				cleanPreset: 'rules',
				cleanTarget: 'child',
				running: true,
				pid: 4127,
				started_at: now - 7512,
				phase: 'active',
				screen: 'on',
				testProcs: 0,
				customMs: 500,
				today: todayStr(),
				todayKills: 23,
				todayFreed: 496128,
				todayPasses: 41,
				totalKills: 128,
				lastPoll: now - 28,
				lastClean: now - 65,
				lastSource: 'auto',
				processes: processes,
				keep: [],
				apps: {
					'com.ss.android.ugc.aweme': { main: false, child: true, enabled: true },
					'com.taobao.taobao': { main: true, child: true, enabled: false }
				},
				rules: defaultRules(),
				installed: APPS,
				logs: {
					detail: [
						priorStamp + '\t[auto]\tPASS mode=all scanned=17 killed=0 freed_kb=0 duration=0s truncated=0',
						priorStamp + '\t[auto]\tKILL pid=6180 uid=10263 name=com.taobao.taobao:widget match=app:com.taobao.taobao freed_kb=38912',
						priorStamp + '\t[auto]\tKILL pid=7021 uid=1000 name=com.miui.analytics:remote match=rule:com.miui.analytics:remote freed_kb=24576',
						priorStamp + '\t[watcher]\tSCREEN on pid=4127'
					],
					simple: [
						priorStamp + '\t[auto]\t清理 2 个进程 · 释放 62.0 MB'
					],
					cleaned: [
						priorStamp + '\t6180\t10263\tcom.taobao.taobao:widget\t38912\tapp:com.taobao.taobao\tauto',
						priorStamp + '\t7021\t1000\tcom.miui.analytics:remote\t24576\trule:com.miui.analytics:remote\tauto'
					]
				},
				lastReload: { old: '3871', new: '4127', at: now - 1800, residue: 1 }
			};
		}

		var data;
		function load() {
			try {
				var raw = window.localStorage.getItem(MOCK_KEY);
				if (raw) {
					var parsed = JSON.parse(raw);
					if (parsed && parsed.v === 9) return parsed;
				}
			} catch (e) { /* file:// storage may be blocked by host */ }
			var fresh = seed();
			try { window.localStorage.setItem(MOCK_KEY, JSON.stringify(fresh)); } catch (e2) {}
			return fresh;
		}
		data = load();
		function save() {
			try { window.localStorage.setItem(MOCK_KEY, JSON.stringify(data)); } catch (e) {}
		}

		function ok(text) { return { errno: 0, stdout: Array.isArray(text) ? text.join('\n') + '\n' : String(text == null ? '' : text), stderr: '' }; }
		function err(code) { return { errno: 2, stdout: '', stderr: 'error=' + code + '\n' }; }
		function split(cmd) {
			var out = [], cur = '', quoted = false, has = false;
			for (var i = 0; i < cmd.length; i++) {
				var ch = cmd.charAt(i);
				if (quoted) {
					if (ch === "'") quoted = false;
					else cur += ch;
					has = true;
				} else if (ch === "'") {
					quoted = true;
					has = true;
				} else if (ch === '\\' && i + 1 < cmd.length) {
					cur += cmd.charAt(++i);
					has = true;
				} else if (/\s/.test(ch)) {
					if (has) { out.push(cur); cur = ''; has = false; }
				} else {
					cur += ch;
					has = true;
				}
			}
			if (has) out.push(cur);
			return out;
		}
		function nowSec() { return Math.floor(Date.now() / 1000); }
		function isLocked(pkg) { return LOCKED.indexOf(pkg) >= 0; }
		function newPid() { return 4000 + Math.floor(Math.random() * 5000); }
		function addDetail(ts, source, msg) { data.logs.detail.push(ts + '\t[' + source + ']\t' + msg); trim(); }
		function addSimple(ts, source, msg) { data.logs.simple.push(ts + '\t[' + source + ']\t' + msg); trim(); }
		function addCleaned(ts, p, freed, match, source) {
			data.logs.cleaned.push([ts, p.pid, p.uid, p.name, freed, match, source].join('\t'));
			trim();
		}
		function trim() {
			['detail', 'simple', 'cleaned'].forEach(function (k) {
				if (data.logs[k].length > 500) data.logs[k] = data.logs[k].slice(-500);
			});
		}
		function activeRules() { return data.rules.filter(function (r) { return r.enabled; }); }
		function ruleMatch(p) {
			if (p.protected) return null;
			var list = activeRules();
			for (var i = 0; i < list.length; i++) {
				var r = list[i];
				if (p.isMain && r.main === false) continue;
				if (!p.isMain && r.child === false) continue;
				if (r.mode === 'exact' && p.name === r.name) return 'rule:' + r.name;
			}
			for (var j = 0; j < list.length; j++) {
				var f = list[j];
				if (p.isMain && f.main === false) continue;
				if (!p.isMain && f.child === false) continue;
				if (f.mode === 'fuzzy' && p.name.indexOf(f.name) >= 0) return 'rule:' + f.name + ' (模糊)';
			}
			return null;
		}
		function baseOf(name) { var i = name.indexOf(':'); return i < 0 ? name : name.slice(0, i); }
		function appMatch(p) {
			if (p.protected) return null;
			var pkg = baseOf(p.name);
			var f = data.apps[pkg];
			if (!f) return null;
			if (p.isMain && !f.main) return null;
			if (!p.isMain && !f.child) return null;
			return 'app:' + pkg;
		}
		function presetMatch(p) {
			if (p.protected) return null;
			var preset = data.cleanPreset === 'normal' || data.cleanPreset === 'deep' ? data.cleanPreset : '';
			if (!preset) return null;
			if (p.isMain && data.cleanTarget !== 'both') return null;
			var base = baseOf(p.name), app = null;
			for (var i = 0; i < data.installed.length; i++) {
				if (data.installed[i].pkg === base) { app = data.installed[i]; break; }
			}
			if (!app) return null;
			if (preset === 'normal' && app.type !== 'user') return null;
			return 'preset:' + preset;
		}

		function resolveMatch(p, mode, target, mainFlag, childFlag) {
			if (mode === 'all') {
				if (data.cleanPreset === 'normal' || data.cleanPreset === 'deep') return presetMatch(p);
				return ruleMatch(p) || appMatch(p);
			}
			if (mode === 'apps') return appMatch(p);
			if (mode === 'app') {
				if (baseOf(p.name) !== target) return null;
				if (p.isMain && !mainFlag) return null;
				if (!p.isMain && !childFlag) return null;
				return 'app:' + target;
			}
			return null;
		}
		function runClean(source, mode, target, mainFlag, childFlag) {
			var ts = stamp(nowSec());
			var survivors = [], killed = 0, freed = 0;
			var before = data.processes.length;
			data.processes.forEach(function (p) {
				var match = resolveMatch(p, mode, target, mainFlag, childFlag);
				if (!match) { survivors.push(p); return; }
				var fk = 20480 + ((p.pid * 137) % 9) * 4096;
				killed++;
				freed += fk;
				addDetail(ts, source, 'KILL pid=' + p.pid + ' uid=' + p.uid + ' name=' + p.name + ' match=' + match + ' freed_kb=' + fk);
				addCleaned(ts, p, fk, match, source);
			});
			data.processes = survivors;
			var now = nowSec();
			data.lastPoll = now;
			if (killed || source !== 'auto') {
				data.lastClean = now;
				data.lastSource = source;
			}
			if (data.today !== todayStr()) {
				data.today = todayStr(); data.todayKills = 0; data.todayFreed = 0; data.todayPasses = 0;
			}
			data.todayKills += killed; data.todayFreed += freed; data.todayPasses++; data.totalKills += killed;
			addDetail(ts, source, 'PASS mode=' + mode + ' scanned=' + before + ' killed=' + killed + ' freed_kb=' + freed + ' duration=0s truncated=0');
			if (killed || source !== 'auto') addSimple(ts, source, '清理 ' + killed + ' 个进程 · 释放 ' + (freed / 1024).toFixed(1) + ' MB');
			save();
			return { ok: 1, killed: killed, freed_kb: freed, scanned: before, duration: 0 };
		}
		function mockCpuTicks(sec) {
			if (!data.running) return 0;
			var elapsed = Math.max(0, sec - data.started_at);
			return Math.max(0, Math.floor(elapsed * 2 + 12 * Math.sin(elapsed / 37)));
		}

		function mockRssKb(sec) {
			if (!data.running) return 0;
			var elapsed = Math.max(0, sec - data.started_at);
			return 2180 + Math.round(55 * Math.sin(elapsed / 53));
		}

		function statusLines() {
			var now = nowSec();
			if (data.today !== todayStr()) {
				data.today = todayStr(); data.todayKills = 0; data.todayFreed = 0; data.todayPasses = 0;
			}
			var customMs = toInt(data.customMs, 500);
			var interval = data.mode === 'balanced' ? POLL_BALANCED : (data.mode === 'custom' ? fmtPollSeconds(customMs / 1000) : POLL_SAVER);
			var appTotal = Object.keys(data.apps).length;
			var appEnabled = Object.keys(data.apps).filter(function (pkg) { return data.apps[pkg].enabled !== false; }).length;
			return [
				'version=' + MODULE_VERSION, 'enabled=' + (data.enabled ? 1 : 0), 'mode=' + data.mode, 'poll_interval=' + interval, 'custom_ms=' + customMs,
				'clean_preset=' + (data.cleanPreset === 'normal' || data.cleanPreset === 'deep' ? data.cleanPreset : 'rules'),
				'clean_target=' + (data.cleanTarget === 'both' ? 'both' : 'child'),
				'off_interval=1800', 'pulse_seconds=5', 'running=' + (data.running ? 1 : 0), 'pid=' + (data.running ? data.pid : ''),
				'watcher=' + (data.running && data.enabled && data.screen === 'off' ? 1 : 0), 'screen=' + (data.screen || 'on'), 'phase=' + (data.phase || 'idle'),
				'runtime_sec=' + (data.running ? Math.max(0, now - data.started_at) : 0), 'started_at=' + data.started_at,
				'today=' + data.today, 'today_kills=' + data.todayKills, 'today_freed_kb=' + data.todayFreed,
				'today_passes=' + data.todayPasses, 'total_kills=' + data.totalKills,
				'rules_total=' + data.rules.length, 'rules_active=' + activeRules().length,
				'apps_selected=' + appTotal, 'apps_enabled=' + appEnabled, 'keep_total=' + (data.keep || []).length,
				'last_poll=' + data.lastPoll, 'last_clean=' + data.lastClean, 'last_source=' + (data.lastSource || ''),
				'daemon_rss_kb=' + mockRssKb(now), 'daemon_cpu_ticks=' + mockCpuTicks(now), 'guide_seen=' + (data.guideSeen === false ? '0' : '1'),
				'last_reload_at=' + (data.lastReload ? data.lastReload.at : 0),
				'last_reload_old=' + (data.lastReload ? data.lastReload.old : ''),
				'last_reload_new=' + (data.lastReload ? data.lastReload.new : ''),
				'last_reload_residue=' + (data.lastReload ? data.lastReload.residue : 0),
				'test_procs=' + toInt(data.testProcs, 0),
				'now=' + now
			];
		}
		function ruleById(id) { for (var i = 0; i < data.rules.length; i++) if (data.rules[i].id === id) return i; return -1; }
		function validPkg(pkg) { return /^[A-Za-z][A-Za-z0-9_.]*\.[A-Za-z0-9_.]+$/.test(pkg) && pkg.indexOf('..') < 0; }
		function validRule(name, mode) {
			return typeof name === 'string' && name.length > 0 && !/[\x00-\x1f\x7f]/.test(name);
		}
		function doctorLines() {
			return [
				'version=' + MODULE_VERSION, 'module_dir=/data/adb/modules/process_sentinel', 'data_dir=/data/adb/process_sentinel',
				'android=15', 'sdk=35', 'abi=arm64-v8a', 'kernel=6.6-demo', 'manager=KernelSU',
				'inotifyd=1', 'backlight=/sys/class/leds/lcd-backlight/brightness', 'backlight_ok=1',
				'screen_source=property', 'data_writable=1', 'watchdog=' + (data.running ? 1 : 0),
				'watcher=' + (data.running && data.enabled && data.screen === 'off' ? 1 : 0), 'last_daemon_error='
			];
		}
		function exec(cmd) {
			var tk = split(cmd);
			if (tk[0] !== PCTL) return err('unknown-command');
			var c = tk[1] || 'status', a = tk.slice(2);
			var now = nowSec(), ts = stamp(now);
			if (c === 'status') return ok(statusLines());
			if (c === 'yield') return ok('');
			if (c === 'guide-seen') { data.guideSeen = true; save(); return ok(['ok=1']); }
			if (c === 'processes') {
				var appsOnly = a[0] === 'apps';
				var full = a[0] === 'full';
				var page = a[0] === 'page';
				return ok(data.processes.filter(function (p) {
					if (full && p.kind === 'k') return false;
					if (!appsOnly) return true;
					if (!p.name || p.name.charAt(0) === '/') return false;
					return p.name.split(':')[0].indexOf('.') >= 0;
				}).map(function (p) {
					if (page) return [p.pid, p.uid, p.isMain ? 1 : 0, p.name, p.protected ? 1 : 0, p.kind || 'u'].join('\t');
					var row = [p.pid, p.uid, p.isMain ? 1 : 0, p.name, p.protected ? 1 : 0];
					if (full) row.push(p.start || 0);
					return row.join('\t');
				}));
			}
			if (c === 'full-clean') {
				var removed = 0;
				a.forEach(function (token) {
					var q = String(token || '').split(':');
					if (q.length !== 3) return;
					var pid = q[0], start = q[1], uid = q[2];
					var f = data.processes.findIndex(function (p) { return String(p.pid) === pid && String(p.start || 0) === start && String(p.uid) === uid; });
					if (f >= 0) { data.processes.splice(f, 1); removed++; }
				});
				if (!removed) return err('invalid-target');
				addDetail(ts, 'manual', 'FULL scheduled=' + removed + ' (manual only)'); save();
				return ok(['ok=1', 'scheduled=' + removed]);
			}
			if (c === 'apps') {
				var lines = data.installed.map(function (app) { return ['installed', app.pkg, app.type, isLocked(app.pkg) ? 1 : 0].join('\t'); });
				Object.keys(data.apps).forEach(function (pkg) {
					var f = data.apps[pkg];
					lines.push(['selected', pkg, f.main ? 1 : 0, f.child ? 1 : 0, f.enabled === false ? 0 : 1].join('\t'));
				});
				return ok(lines);
			}
			if (c === 'rules') return ok(data.rules.map(function (r) { return [r.id, r.enabled ? 1 : 0, r.mode, r.name, r.main === false ? 0 : 1, r.child === false ? 0 : 1].join('\t'); }));
			if (c === 'keep') return ok((data.keep || []).slice());
			if (c === 'keep-add') {
				var kname = a[0] || '';
				if (!kname || /[\x00-\x1f\x7f]/.test(kname) || kname.charAt(0) === '#') return err('invalid-name');
				data.keep = data.keep || [];
				if (data.keep.indexOf(kname) >= 0) return err('duplicate');
				data.keep.push(kname);
				addDetail(ts, 'config', 'KEEP ADD name=' + kname); save();
				return ok(['ok=1', 'name=' + kname]);
			}
			if (c === 'keep-remove') {
				var kr = a[0] || '';
				data.keep = data.keep || [];
				var ki = data.keep.indexOf(kr);
				if (ki < 0) return err('not-found');
				data.keep.splice(ki, 1);
				addDetail(ts, 'config', 'KEEP REMOVE name=' + kr); save();
				return ok(['ok=1', 'name=' + kr]);
			}
			if (c === 'keep-clear') {
				data.keep = [];
				addDetail(ts, 'config', 'KEEP CLEAR'); save();
				return ok('ok=1');
			}
			if (c === 'rule-bulk' || c === 'app-rule-bulk') {
				var bulkAction = a[0] || '';
				var bulkKeys = a.slice(1);
				if (['enable', 'disable', 'main', 'child', 'both'].indexOf(bulkAction) < 0) return err('invalid-action');
				var updated = 0;
				if (c === 'rule-bulk') {
					data.rules.forEach(function (r) {
						if (bulkKeys.indexOf(r.id) < 0) return;
						updated++;
						if (bulkAction === 'enable') r.enabled = true;
						else if (bulkAction === 'disable') r.enabled = false;
						else { r.main = bulkAction === 'main' || bulkAction === 'both'; r.child = bulkAction === 'child' || bulkAction === 'both'; }
					});
				} else {
					Object.keys(data.apps).forEach(function (pkg) {
						if (bulkKeys.indexOf(pkg) < 0) return;
						var f = data.apps[pkg];
						updated++;
						if (bulkAction === 'enable') f.enabled = true;
						else if (bulkAction === 'disable') f.enabled = false;
						else { f.main = bulkAction === 'main' || bulkAction === 'both'; f.child = bulkAction === 'child' || bulkAction === 'both'; }
					});
				}
				if (!updated) return err('not-found');
				addDetail(ts, 'config', 'RULE BULK action=' + bulkAction + ' updated=' + updated); save();
				return ok(['ok=1', 'updated=' + updated]);
			}
			if (c === 'rule-add') {
				var mode = a[0], name = a[1] || '', rMain = a[2] === '0' ? 0 : 1, rChild = a[3] === '0' ? 0 : 1;
				if (mode !== 'exact' && mode !== 'fuzzy') return err('invalid-mode');
				if (!validRule(name, mode)) return err('invalid-name');
				if (!rMain && !rChild) return err('min-one');
				if (data.rules.some(function (r) { return r.name === name; })) return err('duplicate');
				var id = 'r' + now + data.rules.length;
				data.rules.push({ id: id, enabled: true, mode: mode, name: name, main: !!rMain, child: !!rChild });
				addDetail(ts, 'config', 'RULE ADD id=' + id + ' mode=' + mode + ' main=' + rMain + ' child=' + rChild + ' name=' + name); save();
				return ok(['ok=1', 'id=' + id]);
			}
			if (c === 'rule-toggle' || c === 'rule-delete') {
				var idx = ruleById(a[0] || '');
				if (idx < 0) return err('not-found');
				if (c === 'rule-toggle') {
					data.rules[idx].enabled = a[1] === '1';
					addDetail(ts, 'config', 'RULE TOGGLE id=' + a[0] + ' enabled=' + a[1]);
				} else {
					data.rules.splice(idx, 1);
					addDetail(ts, 'config', 'RULE DELETE id=' + a[0]);
				}
				save(); return ok('ok=1');
			}
			if (c === 'rule-scope') {
				var sidx = ruleById(a[0] || '');
				if (sidx < 0) return err('not-found');
				var sm = a[1] === '1', sc = a[2] === '1';
				if (!sm && !sc) return err('min-one');
				data.rules[sidx].main = sm;
				data.rules[sidx].child = sc;
				addDetail(ts, 'config', 'RULE SCOPE id=' + a[0] + ' main=' + (sm ? 1 : 0) + ' child=' + (sc ? 1 : 0));
				save(); return ok('ok=1');
			}
			if (c === 'rules-reset') {
				data.rules = defaultRules();
				addDetail(ts, 'config', 'RULES RESET total=' + data.rules.length + ' active=5'); save();
				return ok(['ok=1', 'total=' + data.rules.length, 'active=5', 'backup=/data/adb/process_sentinel/backups/powerclean-reset-demo.json']);
			}
			if (c === 'rules-clear') {
				data.rules = [];
				addDetail(ts, 'config', 'RULES CLEAR total=0 active=0'); save();
				return ok(['ok=1', 'total=0', 'active=0', 'backup=/data/adb/process_sentinel/backups/powerclean-clear-demo.json', 'sdcard=/sdcard/Download/ProcessSentinel/powerclean-clear-demo.json']);
			}
			if (c === 'app-set') {
				var pkg = a[0], en = a[1], m = a[2], ch = a[3], enabledArg = a[4];
				if (!validPkg(pkg)) return err('invalid-package');
				if (enabledArg !== undefined && enabledArg !== '0' && enabledArg !== '1') return err('invalid-enabled');
				if (en === '1' && isLocked(pkg)) return err('protected-app');
				if (en === '1' && m !== '1' && ch !== '1') return err('min-one');
				if (en === '1') {
					var existing = data.apps[pkg];
					var enabled = enabledArg === undefined ? (existing ? existing.enabled !== false : true) : enabledArg === '1';
					data.apps[pkg] = { main: m === '1', child: ch === '1', enabled: enabled };
				} else delete data.apps[pkg];
				addDetail(ts, 'config', 'APP SET package=' + pkg + ' selected=' + en + ' enabled=' + (enabledArg === undefined ? '1' : enabledArg) + ' main=' + m + ' child=' + ch); save();
				return ok('ok=1');
			}
			if (c === 'app-enable') {
				var apkg = a[0], aen = a[1];
				if (!validPkg(apkg)) return err('invalid-package');
				if (aen !== '0' && aen !== '1') return err('invalid-enabled');
				if (!data.apps[apkg]) return err('not-found');
				data.apps[apkg].enabled = aen === '1';
				addDetail(ts, 'config', 'APP ENABLE package=' + apkg + ' enabled=' + aen); save();
				return ok('ok=1');
			}
			if (c === 'test-proc') {
				var tAct = a[0];
				if (tAct === 'add') {
					var tBase = a[1], tMain = a[2], tChild = a[3];
					if (!tBase || validateTestProcBase(tBase)) return err('invalid-name');
					if (tMain !== '1' && tChild !== '1') return err('min-one');
					data.testProcs = (tMain === '1' ? 1 : 0) + (tChild === '1' ? 1 : 0);
					addDetail(ts, 'config', 'TEST PROC add base=' + tBase + ' main=' + tMain + ' child=' + tChild + ' ttl=900s test_procs=' + data.testProcs);
					save();
					return ok(['ok=1', 'base=' + tBase, 'ttl=900', 'test_procs=' + data.testProcs, 'main_pid=' + (tMain === '1' ? '5001' : ''), 'child_pid=' + (tChild === '1' ? '5002' : '')]);
				}
				if (tAct === 'stop') {
					var tStopped = toInt(data.testProcs, 0);
					data.testProcs = 0;
					addDetail(ts, 'config', 'TEST PROC stop stopped=' + tStopped);
					save();
					return ok(['ok=1', 'stopped=' + tStopped, 'test_procs=0']);
				}
				return err('invalid-action');
			}
			if (c === 'set') {
				var key = a[0], val = a[1];
				if (key === 'enabled') {
					data.enabled = val === '1';
					if (!data.enabled) { data.running = false; data.phase = 'idle'; data.screen = 'unknown'; }
					else if (!data.running) { data.running = true; data.pid = newPid(); data.started_at = now; data.phase = 'active'; data.screen = 'on'; }
					addDetail(ts, 'config', 'MASTER enabled=' + val);
				} else if (key === 'mode') {
					if (val !== 'saver' && val !== 'balanced' && val !== 'custom') return err('invalid-mode');
					data.mode = val;
					var modeMs = toInt(data.customMs, 500);
					addDetail(ts, 'config', 'MODE mode=' + val + ' interval=' + (val === 'custom' ? fmtPollSeconds(modeMs / 1000) : (val === 'balanced' ? POLL_BALANCED : POLL_SAVER)));
				} else if (key === 'custom-ms') {
					var cms = toInt(val, 0);
					if (!validCustomMs(cms)) return err('invalid-custom-ms');
					data.customMs = cms; data.mode = 'custom';
					addDetail(ts, 'config', 'CUSTOM poll_ms=' + cms + ' mode=custom');
				} else if (key === 'clean-preset') {
					if (val !== 'rules' && val !== 'normal' && val !== 'deep') return err('invalid-clean-preset');
					data.cleanPreset = val;
					addDetail(ts, 'config', 'CLEAN preset=' + val + ' target=' + (data.cleanTarget === 'both' ? 'both' : 'child'));
				} else if (key === 'clean-target') {
					if (val !== 'child' && val !== 'both') return err('invalid-clean-target');
					data.cleanTarget = val;
					addDetail(ts, 'config', 'CLEAN preset=' + (data.cleanPreset || 'rules') + ' target=' + val);
				} else return err('invalid-key');
				save(); return ok(['ok=1', key + '=' + val, 'running=' + (data.running ? 1 : 0), 'pid=' + (data.running ? data.pid : '')]);
			}
			if (c === 'start') { if (!data.enabled) return err('disabled'); data.running = true; data.pid = newPid(); data.started_at = now; data.phase = 'active'; save(); return ok(['ok=1', 'pid=' + data.pid]); }
			if (c === 'stop') { var old = data.pid; data.running = false; data.phase = 'idle'; save(); return ok(['ok=1', 'old_pid=' + old, 'residue=1']); }
			if (c === 'reload') {
				var oldPid = data.pid || '';
				var nextPid = '';
				if (data.enabled) { data.running = true; nextPid = newPid(); if (nextPid === oldPid) nextPid++; data.pid = nextPid; data.started_at = now; data.phase = 'active'; data.screen = 'on'; }
				else { data.running = false; nextPid = ''; }
				data.lastReload = { old: String(oldPid), new: String(nextPid), at: now, residue: 1 };
				addDetail(ts, 'watcher', 'HOT RELOAD old=' + oldPid + ' new=' + nextPid + ' residue=1 enabled=' + (data.enabled ? 1 : 0));
				addSimple(ts, 'watcher', '热重载：' + oldPid + ' → ' + (nextPid || '已停用') + ' · 清理残留 1');
				save(); return ok(['ok=1', 'old_pid=' + oldPid, 'new_pid=' + nextPid, 'residue=1', 'enabled=' + (data.enabled ? 1 : 0)]);
			}
			if (c === 'clean-now') {
				var r1 = runClean('manual', 'all');
				return ok(['ok=1', 'killed=' + r1.killed, 'freed_kb=' + r1.freed_kb, 'scanned=' + r1.scanned, 'duration=0']);
			}
			if (c === 'clean-apps') {
				var r2 = runClean('manual-apps', 'apps');
				return ok(['ok=1', 'killed=' + r2.killed, 'freed_kb=' + r2.freed_kb, 'scanned=' + r2.scanned, 'duration=0']);
			}
			if (c === 'clean-app') {
				var r3 = runClean('manual-app', 'app', a[0], a[1] === '1', a[2] === '1');
				return ok(['ok=1', 'killed=' + r3.killed, 'freed_kb=' + r3.freed_kb, 'scanned=' + r3.scanned, 'duration=0']);
			}
			if (c === 'clean-pid') {
				var pid = toInt(a[0], -1), wantUid = a[1], pos = -1;
				for (var k = 0; k < data.processes.length; k++) if (data.processes[k].pid === pid) { pos = k; break; }
				if (pos < 0) return err('gone');
				var p = data.processes[pos];
				if (p.protected) return err('protected');
				if (wantUid && String(p.uid) !== String(wantUid)) return err('uid-mismatch');
				var fk = 20480 + ((p.pid * 137) % 9) * 4096;
				data.processes.splice(pos, 1);
				if (data.today !== todayStr()) { data.today = todayStr(); data.todayKills = 0; data.todayFreed = 0; data.todayPasses = 0; }
				data.todayKills++; data.todayFreed += fk; data.todayPasses++; data.totalKills++;
				data.lastClean = now; data.lastSource = 'pid'; data.lastPoll = now;
				addDetail(ts, 'pid', 'KILL pid=' + p.pid + ' uid=' + p.uid + ' name=' + p.name + ' match=pid:' + p.pid + ' freed_kb=' + fk);
				addCleaned(ts, p, fk, 'pid:' + p.pid, 'pid');
				addSimple(ts, 'pid', '清理 PID ' + p.pid + '（' + p.name + '）· 释放 ' + (fk / 1024).toFixed(1) + ' MB');
				save(); return ok(['ok=1', 'killed=1', 'freed_kb=' + fk]);
			}
			if (c === 'backup') {
				var name = 'powerclean-manual-demo.json';
				addDetail(ts, 'config', 'BACKUP path=/data/adb/process_sentinel/backups/' + name + ' sdcard=/sdcard/Download/ProcessSentinel/' + name);
				save();
				return ok(['ok=1', 'path=/data/adb/process_sentinel/backups/' + name, 'sdcard=/sdcard/Download/ProcessSentinel/' + name]);
			}
			if (c === 'export-logs') {
				var ename = 'process_sentinel-logs-demo.txt';
				addDetail(ts, 'config', 'LOG EXPORT path=/data/adb/process_sentinel/backups/' + ename + ' sdcard=/sdcard/Download/ProcessSentinel/' + ename);
				save();
				return ok(['ok=1', 'path=/data/adb/process_sentinel/backups/' + ename, 'sdcard=/sdcard/Download/ProcessSentinel/' + ename,
					'detail_bytes=' + (data.logs.detail.join('\n').length), 'simple_bytes=' + (data.logs.simple.join('\n').length),
					'cleaned_bytes=' + (data.logs.cleaned.join('\n').length)]);
			}
			if (c === 'doctor') return ok(doctorLines());
			if (c === 'resources') {
				var resourceCount = toInt(a[0], 180);
				resourceCount = Math.max(1, Math.min(1000, resourceCount));
				var resourceRows = [];
				if (data.running) {
					var firstAt = Math.max(Math.floor(data.started_at), now - resourceCount + 1);
					for (var resourceAt = firstAt; resourceAt <= now; resourceAt++) {
						resourceRows.push([resourceAt, data.pid, mockRssKb(resourceAt), mockCpuTicks(resourceAt)].join('\t'));
					}
				}
				return ok(resourceRows);
			}
			if (c === 'logs') {
				var type = a[0] || 'detail', n = toInt(a[1], 300);
				var arr = data.logs[type] || [];
				return ok(arr.slice(-n));
			}
			return err('unknown-command');
		}

		return {
			exec: exec,
			labels: function () { return LABELS; },
			reset: function () { data = seed(); save(); }
		};
	})();

	/* ------------------------------------------------------------------ */
	/* Root bridge                                                         */
	/* ------------------------------------------------------------------ */

	var Native = {
		available: !!(window.ksu && typeof window.ksu.exec === 'function'),
		pm: null
	};

	function bridgeExec(command) {
		return new Promise(function (resolve, reject) {
			var name = '_ps_cb_' + Date.now() + '_' + Math.floor(Math.random() * 1000000);
			var settled = false;
			var guard = null;
			function cleanup() {
				try { delete window[name]; } catch (e) { window[name] = undefined; }
				if (guard) clearTimeout(guard);
			}
			function finish(errno, stdout, stderr) {
				if (settled) return;
				settled = true;
				cleanup();
				if (errno && typeof errno === 'object') {
					resolve({ errno: toInt(errno.errno, 0), stdout: String(errno.stdout || ''), stderr: String(errno.stderr || '') });
				} else if (typeof errno === 'string' && stdout === undefined) {
					resolve({ errno: 0, stdout: errno, stderr: '' });
				} else {
					resolve({ errno: toInt(errno, 0), stdout: stdout == null ? '' : String(stdout), stderr: stderr == null ? '' : String(stderr) });
				}
			}
			function absorb(ret) {
				if (!ret) return;
				if (typeof ret === 'string') { finish(0, ret, ''); return; }
				if (typeof ret.then === 'function') {
					ret.then(function (res) {
						if (typeof res === 'string') finish(0, res, '');
						else if (res && typeof res === 'object') finish(res.errno, res.stdout, res.stderr);
					}).catch(function (e) { if (!settled) { settled = true; cleanup(); reject(e); } });
					return;
				}
				if (typeof ret === 'object' && ('stdout' in ret || 'errno' in ret)) finish(ret.errno, ret.stdout, ret.stderr);
			}
			window[name] = finish;
			guard = setTimeout(function () {
				if (settled) return;
				settled = true;
				cleanup();
				var e = new Error('bridge-timeout');
				e.code = 'bridge-timeout';
				reject(e);
			}, 30000);
			var launched = false;
			var lastErr = null;
			try {
				absorb(window.ksu.exec(command, '{}', name));
				launched = true;
			} catch (e1) { lastErr = e1; }
			if (!launched) {
				try {
					absorb(window.ksu.exec(command, name));
					launched = true;
				} catch (e2) { lastErr = e2; }
			}
			if (!launched) {
				settled = true;
				cleanup();
				var ee = new Error('bridge-unavailable');
				ee.code = 'bridge-unavailable';
				reject(ee);
			}
		});
	}

	function rawExec(command) {
		if (Native.available) return bridgeExec(command);
		try {
			return Promise.resolve(Mock.exec(command));
		} catch (e) {
			return Promise.reject(e);
		}
	}

	function api() {
		var command = pct.apply(null, arguments);
		return rawExec(command).then(function (res) {
			if (res.errno !== 0) {
				var m = /error=([^\s]+)/.exec((res.stderr || '') + '\n' + (res.stdout || ''));
				var code = m ? m[1] : 'command-failed';
				var e = new Error(code);
				e.code = code;
				throw e;
			}
			return res.stdout || '';
		});
	}

	/* ------------------------------------------------------------------ */
	/* Page state                                                          */
	/* ------------------------------------------------------------------ */

	var S = {
		native: false,
		ready: false,
		page: 'clean',
		status: null,
		statusAt: 0,
		connected: false,
		installed: [],
		selected: new Map(),
		processes: [],
		procSig: '',
		pageProcesses: [],
		pageProcSig: '',
		procCategory: 'all',
		labels: new Map(),
		labelsLoaded: false,
		labelsAsked: {},
		labelsUnavailable: false,
		labelTimer: null,
		canIcons: false,
		appsLoaded: false,
		rules: [],
		rulesLoaded: false,
		keep: new Set(),
		keepLoaded: false,
		ruleMode: 'exact',
		ruleSelectActive: false,
		ruleSelectType: '',
		ruleSelected: new Set(),
		ruleSelectBusy: false,
		ruleIgnoreClick: false,
		appFilter: 'all',
		appQuery: '',
		appLimit: PAGE_SIZE,
		pickAppQuery: '',
		logTab: 'detail',
		logs: { detail: [], simple: [], cleaned: [] },
		logsLoaded: { detail: false, simple: false, cleaned: false },
		logSig: { detail: '', simple: '', cleaned: '' },
		logShown: '',
		logAt: 0,
		doctor: null,
		sheet: null,
		selfcheck: { loading: false, error: '', at: 0 },
		resourceHistory: [],
		resourcePrev: null,
		resourceNow: null,
		resourceAt: 0,
		resourceFetch: false,
		pickQuery: '',
		keepQuery: '',
		importText: '',
		fullProcesses: [],
		fullQuery: '',
		fullSelected: new Map(),
		fullLoaded: false,
		fullLimit: 20,
		guidePrompted: false,
		pendingApps: {},
		pendingRule: {},
		pendingMode: false,
		pendingCleanPreset: false,
		pendingCleanTarget: false,
		customDragging: false,
		customFieldFocused: false,
		customDeferred: null,
		fetch: { status: false, apps: false, processes: false, full: false, rules: false, keep: false, logs: false, labels: false },
		toastTimer: null,
		searchTimer: null,
		dialogConfirm: null,
		reloading: false
	};

	try {
		var savedPage = window.localStorage.getItem('process_sentinel_page');
		if (savedPage === 'test') savedPage = 'tools';
		if (savedPage === 'clean' || savedPage === 'apps' || savedPage === 'rules' || savedPage === 'tools' || savedPage === 'logs') S.page = savedPage;
	} catch (e) { /* ignore storage restrictions */ }
	try {
		var cachedLabels = JSON.parse(window.localStorage.getItem(LABEL_CACHE_KEY) || '{}');
		if (cachedLabels && typeof cachedLabels === 'object') {
			Object.keys(cachedLabels).forEach(function (pkg) {
				if (cachedLabels[pkg]) S.labels.set(pkg, String(cachedLabels[pkg]));
			});
		}
	} catch (e2) { /* labels are optional */ }

	function setText(id, text) {
		var el = document.getElementById(id);
		if (el && el.textContent !== String(text)) el.textContent = String(text);
	}

	function setLiveChip(text, tone) {
		var chip = $('#liveChip');
		var label = $('#liveText');
		if (!chip || !label) return;
		label.textContent = text;
		chip.classList.remove('on', 'off', 'warn', 'neutral');
		if (tone) chip.classList.add(tone);
	}

	function resourcePeakLabel(points, key) {
		var values = [];
		(points || []).forEach(function (p) {
			if (key === 'cpu') {
				if (typeof p.cpu === 'number' && isFinite(p.cpu)) values.push(p.cpu);
			} else if (typeof p.rss === 'number' && isFinite(p.rss)) {
				values.push(p.rss / 1024);
			}
		});
		if (!values.length) return '—';
		var max = Math.max.apply(null, values);
		return '峰值 ' + (key === 'cpu' ? (Math.round(max * 10) / 10) + '%' : (Math.round(max * 10) / 10) + ' MB');
	}

	function sparklineSvg(points, key, cls) {
		var vals = [];
		(points || []).forEach(function (p) {
			if (key === 'cpu') {
				if (typeof p.cpu === 'number' && isFinite(p.cpu)) vals.push(p.cpu);
			} else if (typeof p.rss === 'number' && isFinite(p.rss)) {
				vals.push(p.rss / 1024);
			}
		});
		if (vals.length < 2) return '<div class="resource-empty">等待采样…</div>';
		var min = Math.min.apply(null, vals);
		var max = Math.max.apply(null, vals);
		var lo;
		var hi;
		if (key === 'cpu') {
			lo = 0;
			hi = Math.max(5, max * 1.2);
		} else {
			var span = max - min;
			lo = Math.max(0, min - Math.max(0.15, span * 0.2));
			hi = max + Math.max(0.15, span * 0.2);
		}
		if (!(hi > lo)) hi = lo + 1;
		var coords = [];
		vals.forEach(function (value, i) {
			var x = (i / (vals.length - 1)) * 320;
			var y = 60 - ((value - lo) / (hi - lo)) * 56;
			coords.push({ x: x, y: Math.max(4, Math.min(60, y)) });
		});
		var line = coords.map(function (p) { return p.x.toFixed(1) + ',' + p.y.toFixed(1); }).join(' ');
		var area = '0,64 ' + line + ' 320,64';
		var last = coords[coords.length - 1];
		return '<svg class="sparkline ' + cls + '" viewBox="0 0 320 64" preserveAspectRatio="none" aria-hidden="true">' +
			'<polygon points="' + area + '"></polygon>' +
			'<polyline points="' + line + '"></polyline>' +
			'<circle cx="' + last.x.toFixed(1) + '" cy="' + last.y.toFixed(1) + '" r="2.2"></circle>' +
			'</svg>';
	}

	function updateResourceCard() {
		var card = $('#resourceCard');
		if (!card) return;
		var running = !!(S.status && S.status.running === '1');
		var now = S.resourceNow && S.resourceNow.running ? S.resourceNow : null;
		var currentCpu = now && typeof now.cpuPct === 'number' ? now.cpuPct : null;
		if (currentCpu === null) {
			for (var i = S.resourceHistory.length - 1; i >= 0; i--) {
				if (typeof S.resourceHistory[i].cpu === 'number') {
					currentCpu = S.resourceHistory[i].cpu;
					break;
				}
			}
		}
		setText('resourceSummary', running ? '看门狗进程 · 每 1 秒刷新' : (S.connected ? '看门狗未运行 · 保留历史记录' : '等待看门狗数据…'));
		setText('resourceCpu', currentCpu !== null ? currentCpu.toFixed(1) : '—');
		setText('resourceMem', now && now.rssKb > 0 ? (now.rssKb / 1024).toFixed(1) : '—');
		var history = S.resourceHistory.slice(-120);
		setText('resourceCpuPeak', running || history.length ? resourcePeakLabel(history, 'cpu') : '—');
		setText('resourceMemPeak', running || history.length ? resourcePeakLabel(history, 'rss') : '—');
		var cpuBox = $('#resourceCpuChart');
		if (cpuBox) cpuBox.innerHTML = sparklineSvg(history, 'cpu', 'spark-cpu');
		var memBox = $('#resourceMemChart');
		if (memBox) memBox.innerHTML = sparklineSvg(history, 'rss', 'spark-mem');
	}

	function applyResourceText(text) {
		var fetched = [];
		var prev = null;
		String(text || '').split(/\r?\n/).forEach(function (line) {
			if (!line) return;
			var fields = line.split('\t');
			if (fields.length < 4) return;
			var t = toInt(fields[0], 0);
			var pid = toInt(fields[1], 0);
			var rss = toInt(fields[2], 0);
			var ticks = toInt(fields[3], 0);
			if (!t || !pid) return;
			var cpu = null;
			if (prev && prev.pid === pid && t > prev.t && ticks >= prev.ticks) {
				var value = (ticks - prev.ticks) / (t - prev.t);
				if (isFinite(value) && value >= 0) cpu = Math.min(100, value);
			}
			var point = { t: t, pid: pid, rss: rss, ticks: ticks, cpu: cpu };
			fetched.push(point);
			prev = point;
		});
		if (!fetched.length) return;
		var merged = {};
		S.resourceHistory.concat(fetched).forEach(function (p) {
			if (p && p.t && p.pid) merged[p.pid + ':' + p.t] = p;
		});
		S.resourceHistory = Object.keys(merged).map(function (key) { return merged[key]; }).sort(function (a, b) {
			return a.t - b.t || a.pid - b.pid;
		}).slice(-240);
		var last = fetched[fetched.length - 1];
		if (last && (!S.resourcePrev || last.t >= S.resourcePrev.t)) {
			S.resourcePrev = { pid: last.pid, ticks: last.ticks, t: last.t };
		}
	}

	function loadResourceHistory() {
		if (S.resourceFetch) return Promise.resolve();
		S.resourceFetch = true;
		return api('resources', '180').then(function (text) {
			applyResourceText(text);
			S.resourceAt = Date.now();
			updateResourceCard();
		}).catch(function () {
			S.resourceAt = Date.now();
		}).then(function () {
			S.resourceFetch = false;
		});
	}

	function noteResourceStatus(st) {
		var running = st.running === '1';
		var now = toInt(st.now, Math.floor(Date.now() / 1000));
		if (!running) {
			S.resourceNow = { running: false, t: now };
			S.resourcePrev = null;
			return;
		}
		var pid = toInt(st.pid, 0);
		var ticks = toInt(st.daemon_cpu_ticks, 0);
		var rss = toInt(st.daemon_rss_kb, 0);
		var cpu = null;
		var prev = S.resourcePrev;
		if (prev && prev.pid === pid) {
			if (now > prev.t) {
				if (ticks >= prev.ticks) {
					var value = (ticks - prev.ticks) / (now - prev.t);
					if (isFinite(value) && value >= 0) cpu = Math.min(100, value);
				}
				S.resourcePrev = { pid: pid, ticks: ticks, t: now };
			} else {
				// Multiple status reads can land in the same second; keep the
				// previous tick baseline so the next interval still has a delta.
				cpu = S.resourceNow && S.resourceNow.running && typeof S.resourceNow.cpuPct === 'number'
					? S.resourceNow.cpuPct : null;
			}
		} else {
			S.resourcePrev = { pid: pid, ticks: ticks, t: now };
		}
		S.resourceNow = { running: true, pid: pid, rssKb: rss, cpuPct: cpu, t: now };
		if (cpu !== null || rss > 0) {
			var last = S.resourceHistory[S.resourceHistory.length - 1];
			if (!last || last.t < now || last.pid !== pid) {
				S.resourceHistory.push({ t: now, pid: pid, rss: rss, ticks: ticks, cpu: cpu });
				if (S.resourceHistory.length > 240) S.resourceHistory.splice(0, S.resourceHistory.length - 240);
			}
		}
	}

	function applyStatus(st) {
		S.status = st;
		var enabled = st.enabled === '1';
		var running = st.running === '1';
		var mode = (st.mode === 'balanced' || st.mode === 'custom') ? st.mode : 'saver';
		var customMs = toInt(st.custom_ms, 500);
		if (!validCustomMs(customMs)) customMs = 500;
		var interval = toNum(st.poll_interval, mode === 'balanced' ? POLL_BALANCED : (mode === 'custom' ? customMs / 1000 : POLL_SAVER));
		if (!(interval > 0)) interval = mode === 'balanced' ? POLL_BALANCED : (mode === 'custom' ? customMs / 1000 : POLL_SAVER);
		var offInterval = toInt(st.off_interval, 1800);
		var pulse = toInt(st.pulse_seconds, 5);
		var screen = st.screen || 'unknown';
		var phase = st.phase || 'idle';

		var master = $('#masterSwitch');
		if (master) master.checked = enabled;

		var liveText = '已暂停';
		var liveTone = 'off';
		if (enabled && running) {
			liveTone = 'on';
			if (phase === 'pulse') liveText = '脉冲清理';
			else if (screen === 'off' && phase === 'sleep') liveText = '息屏休眠';
			else liveText = '运行中';
		} else if (enabled) {
			liveText = '待启动';
			liveTone = 'warn';
		}
		setLiveChip(liveText, liveTone);

		var masterSub = '自动清理已暂停，手动清理仍可用';
		if (enabled && running) {
			masterSub = 'PID ' + (st.pid || '—') + ' · ' + (MODE_LABEL[mode] || mode) + ' · ' +
				(mode === 'custom' ? '每 ' + fmtPollClock(interval) : fmtPollSeconds(interval) + ' 秒') + '轮询';
		} else if (enabled) {
			masterSub = '总开关已开启，等待看门狗启动';
		}
		setText('masterSub', masterSub);

		$$('#modeSegment .mode-btn').forEach(function (btn) {
			btn.setAttribute('aria-pressed', btn.getAttribute('data-mode') === mode ? 'true' : 'false');
		});
		setText('saverHint', '亮屏每 ' + POLL_SAVER + ' 秒');
		setText('balancedHint', '亮屏每 ' + POLL_BALANCED + ' 秒');
		var cleanPreset = cleanPresetOf(st);
		var cleanTarget = cleanTargetOf(st);
		$$('#cleanPresetSegment .mode-btn').forEach(function (btn) {
			btn.setAttribute('aria-pressed', btn.getAttribute('data-clean-preset') === cleanPreset ? 'true' : 'false');
			btn.disabled = S.pendingCleanPreset;
		});
		$$('#cleanTargetSegment .seg-btn').forEach(function (btn) {
			btn.setAttribute('aria-pressed', btn.getAttribute('data-clean-target') === cleanTarget ? 'true' : 'false');
			btn.disabled = cleanPreset === 'rules' || S.pendingCleanTarget;
		});
		var cleanTargetRow = $('#cleanTargetRow');
		if (cleanTargetRow) cleanTargetRow.classList.toggle('is-disabled', cleanPreset === 'rules');
		setText('cleanStrategySummary', cleanStrategySummary(st));
		setText('cleanTargetHint', cleanPreset === 'rules' ? '由各条规则决定' : CLEAN_TARGET_LABELS[cleanTarget]);
		var cleanPolicyTag = $('#cleanPolicyTag');
		if (cleanPolicyTag) {
			cleanPolicyTag.textContent = cleanPreset === 'rules' ? '规则模式' : (cleanPreset === 'normal' ? '普通' : '深度');
			cleanPolicyTag.className = 'tag' + (cleanPreset === 'normal' ? ' primary' : (cleanPreset === 'deep' ? ' fuzzy' : ''));
		}
		var cleanDeepWarning = $('#cleanDeepWarning');
		if (cleanDeepWarning) cleanDeepWarning.hidden = cleanPreset !== 'deep';
		setText('btnCleanNowLabel', cleanActionLabel(st));
		var customPanel = $('#customPollPanel');
		if (customPanel) customPanel.hidden = mode !== 'custom';
		var customWhole = customMs >= 1000;
		var customSlider = $('#customPollRange');
		if (!S.customDragging) {
			setText('customHint', '亮屏每 ' + fmtPollClock(customMs / 1000));
			if (!customWhole && customSlider) customSlider.value = String(Math.round(customMs / 100));
			if (!S.customFieldFocused) {
				var ch = customWhole ? Math.floor(customMs / 3600000) : 0;
				var cm = customWhole ? Math.floor((customMs % 3600000) / 60000) : 0;
				var cs = customWhole ? Math.floor((customMs % 60000) / 1000) : 0;
				if ($('#customHours')) $('#customHours').value = String(ch);
				if ($('#customMinutes')) $('#customMinutes').value = String(cm);
				if ($('#customSeconds')) $('#customSeconds').value = String(cs);
			}
			var subWrap = $('#customSubsecondWrap');
			if (subWrap) subWrap.hidden = customWhole || (S.customFieldFocused && customFieldTotalMs() > 0);
			setText('customPollValue', '每 ' + fmtPollDuration(customMs / 1000) +
				(customWhole ? '' : ' · 约每秒 ' + pollRateFromMs(customMs) + ' 次'));
			setText('customSubsecondValue', '每 ' + fmtPollSeconds(customMs / 1000) + ' 秒 · 约每秒 ' + pollRateFromMs(customMs) + ' 次');
		}
		var offMinutes = offInterval >= 60 ? Math.round(offInterval / 60) : offInterval;
		var offUnit = offInterval >= 60 ? ' 分钟' : ' 秒';
		setText('scheduleText', (screen === 'off' && running ? '当前息屏休眠 · ' : '息屏休眠 · ') +
			'每 ' + offMinutes + offUnit + '最多唤醒 ' + pulse + ' 秒');
		var testProcCount = toInt(st.test_procs, 0);
		setText('testProcStatus', testProcCount > 0
			? '已登记 ' + testProcCount + ' 个测试进程 · 15 分钟内有效'
			: '用于验证规则、应用规则和父子范围是否按预期命中');
		var tpStopBtn = $('#btnTestProcStop');
		if (tpStopBtn && tpStopBtn.dataset.busy !== '1') tpStopBtn.disabled = testProcCount === 0;

		var kills = toInt(st.today_kills, 0);
		var freed = toInt(st.today_freed_kb, 0);
		var rulesActive = toInt(st.rules_active, 0);
		var rulesTotal = toInt(st.rules_total, 0);
		setText('metricKills', kills);
		setText('metricKillsSub', '已释放 ' + fmtKB(freed));
		setText('metricRules', rulesActive);
		setText('metricRulesTotal', '/ ' + rulesTotal);
		setText('metricRulesSub', '已启用 / 全部');
		setText('metricRuntimeSub', running ? 'PID ' + (st.pid || '—') : (enabled ? '看门狗待启动' : '总开关已关闭'));
		setText('selfcheckUpdated', '最近同步 ' + fmtClock(S.statusAt / 1000) + ' · 每 1 秒自动刷新');

		noteResourceStatus(st);
		var res = '看门狗未运行 · 等待启动';
		if (running) {
			var cpuNow = S.resourceNow && typeof S.resourceNow.cpuPct === 'number' ? S.resourceNow.cpuPct.toFixed(1) + '%' : '—';
			res = '看门狗 ' + (toInt(st.daemon_rss_kb, 0) ? fmtKB(st.daemon_rss_kb) : '—') +
				' 内存 · CPU ' + cpuNow;
		}
		setText('resourceLine', res);
		updateResourceCard();
		tickRuntime();
	}

	function tickRuntime() {
		var st = S.status;
		if (!st) return;
		var sec = toInt(st.runtime_sec, 0);
		if (st.running === '1' && S.statusAt) {
			sec += Math.max(0, Math.floor((Date.now() - S.statusAt) / 1000));
		}
		setText('metricRuntime', fmtRuntime(sec));
	}

	function refreshStatus(quiet) {
		if (S.fetch.status) return Promise.resolve();
		S.fetch.status = true;
		return api('status').then(function (text) {
			S.statusAt = Date.now();
			S.connected = true;
			applyStatus(parseKV(text));
			if (S.sheet && S.sheet.type === 'selfcheck' && S.ready && !S.selfcheck.loading && S.doctor) {
				renderSheet(true);
			}
		}).catch(function (e) {
			S.connected = false;
			if (S.native) setLiveChip('连接异常', 'warn');
			if (!quiet) toastError(e);
		}).then(function () { S.fetch.status = false; });
	}

	/* ------------------------------------------------------------------ */
	/* Data parsing                                                        */
	/* ------------------------------------------------------------------ */

	function applyAppsText(text) {
		var installed = [];
		var selected = new Map();
		String(text || '').split(/\r?\n/).forEach(function (line) {
			if (!line) return;
			var p = line.split('\t');
			if (p[0] === 'installed' && p[1]) {
				installed.push({ pkg: p[1], type: p[2] === 'user' ? 'user' : 'system', locked: p[3] === '1' });
			} else if (p[0] === 'selected' && p[1]) {
				selected.set(p[1], { main: p[2] === '1', child: p[3] === '1', enabled: p[4] !== '0' });
			}
		});
		S.installed = installed;
		S.selected = selected;
		S.appsLoaded = true;
	}

	function applyProcessesText(text) {
		var out = [];
		var sig = String(text || '');
		String(text || '').split(/\r?\n/).forEach(function (line) {
			if (!line) return;
			var p = line.split('\t');
			if (p.length < 5) return;
			var name = p[3] || '';
			var base = name.indexOf(':') >= 0 ? name.slice(0, name.indexOf(':')) : name;
			out.push({
				pid: toInt(p[0], 0), uid: toInt(p[1], 0), isMain: p[2] === '1',
				name: name, base: base, protectedFlag: p[4] === '1'
			});
		});
		S.processes = out;
		var changed = sig !== S.procSig;
		S.procSig = sig;
		return changed;
	}

	function applyPageProcessesText(text) {
		var out = [];
		String(text || '').split(/\r?\n/).forEach(function (line) {
			if (!line) return;
			var p = line.split('\t');
			if (p.length < 6) return;
			var name = p[3] || '';
			out.push({
				pid: toInt(p[0], 0), uid: toInt(p[1], 0), isMain: p[2] === '1',
				name: name, base: name.indexOf(':') >= 0 ? name.slice(0, name.indexOf(':')) : name,
				protectedFlag: p[4] === '1', kind: p[5] === 'k' ? 'kernel' : 'user'
			});
		});
		var sig = String(text || '');
		var changed = sig !== S.pageProcSig;
		S.pageProcSig = sig;
		S.pageProcesses = out;
		return changed;
	}

	function applyRulesText(text) {
		var out = [];
		String(text || '').split(/\r?\n/).forEach(function (line) {
			if (!line) return;
			var p = line.split('\t');
			if (p.length < 4) return;
			out.push({
				id: p[0], enabled: p[1] === '1', mode: p[2] === 'fuzzy' ? 'fuzzy' : 'exact', name: p[3],
				main: p[4] === undefined || p[4] === '' ? true : p[4] === '1',
				child: p[5] === undefined || p[5] === '' ? true : p[5] === '1'
			});
		});
		S.rules = out;
		S.rulesLoaded = true;
	}

	function saveLabelCache() {
		var obj = {};
		S.labels.forEach(function (label, pkg) { obj[pkg] = label; });
		try { window.localStorage.setItem(LABEL_CACHE_KEY, JSON.stringify(obj)); } catch (e) {}
	}

	function nativeLabelGetter() {
		var ksu = window.ksu;
		if (!ksu) return null;
		try {
			var pm = typeof ksu.pm === 'function' ? ksu.pm() : ksu.pm;
			if (pm && typeof pm.getPackagesInfo === 'function') {
				return { modern: true, get: function (chunk) { return pm.getPackagesInfo(JSON.stringify(chunk)); } };
			}
		} catch (e1) { /* older manager */ }
		if (typeof ksu.getPackagesInfo === 'function') {
			return { modern: false, get: function (chunk) { return ksu.getPackagesInfo(JSON.stringify(chunk)); } };
		}
		return null;
	}

	// Labels are optional cosmetics. They used to be loaded synchronously for
	// every installed package before the first paint, which could block the
	// WebView's JS thread for seconds. Now only the visible (plus selected)
	// packages are requested, in small delayed batches, with a local cache.
	function loadLabels() {
		if (!S.native) {
			if (!S.labelsLoaded) {
				S.labels = new Map(Object.keys(Mock.labels()).map(function (k) { return [k, Mock.labels()[k]]; }));
				S.labelsLoaded = true;
			}
			return Promise.resolve();
		}
		if (S.fetch.labels) return S.fetch.labels;
		if (S.labelsUnavailable) return Promise.resolve();
		var api = nativeLabelGetter();
		if (!api) {
			S.labelsUnavailable = true;
			S.labelsLoaded = true;
			return Promise.resolve();
		}
		S.canIcons = api.modern;
		var wanted = [];
		function want(pkg) {
			if (!pkg || S.labels.has(pkg) || S.labelsAsked[pkg]) return;
			S.labelsAsked[pkg] = true;
			wanted.push(pkg);
		}
		if (S.appsLoaded) {
			getVisibleApps().slice(0, Math.max(S.appLimit, 40)).forEach(function (a) { want(a.pkg); });
		}
		S.selected.forEach(function (_flags, pkg) { want(pkg); });
		if (S.page === 'apps' && S.pageProcesses.length) {
			var installedPkgs = {};
			S.installed.forEach(function (a) { installedPkgs[a.pkg] = true; });
			S.pageProcesses.forEach(function (p) {
				if (p.kind === 'user' && installedPkgs[p.base]) want(p.base);
			});
		}
		wanted = wanted.slice(0, 64);
		if (!wanted.length) {
			S.labelsLoaded = true;
			return Promise.resolve();
		}
		S.fetch.labels = new Promise(function (resolve) {
			setTimeout(function () {
				var res;
				try { res = api.get(wanted); } catch (e1) { res = null; }
				Promise.resolve(res).then(function (value) {
					if (typeof value === 'string') value = JSON.parse(value);
					if (!Array.isArray(value)) throw new Error('labels');
					value.forEach(function (info) {
						if (info && info.packageName && info.appLabel && !info.error) {
							S.labels.set(info.packageName, String(info.appLabel));
						}
					});
					saveLabelCache();
					S.labelsLoaded = true;
				}).catch(function () {
					S.labelsUnavailable = true;
					wanted.forEach(function (pkg) { delete S.labelsAsked[pkg]; });
				}).then(function () {
					S.fetch.labels = null;
					if (S.page === 'apps') renderAppList(true);
					renderRuleApps();
					resolve();
					if (!S.labelsUnavailable) ensureLabelsForVisible(200);
				});
			}, 40);
		});
		return S.fetch.labels;
	}

	function ensureLabelsForVisible(delay) {
		if (S.labelsUnavailable) return;
		if (!S.native) {
			if (!S.labelsLoaded) {
				loadLabels().then(function () {
					if (S.page === 'apps') renderAppList(true);
					renderRuleApps();
				});
			}
			return;
		}
		if (S.labelTimer) clearTimeout(S.labelTimer);
		S.labelTimer = setTimeout(function () {
			S.labelTimer = null;
			loadLabels();
		}, delay == null ? 120 : delay);
	}

	function loadAppsAndProcesses(showErrors) {
		if (S.fetch.apps) return Promise.resolve();
		S.fetch.apps = true;
		return Promise.all([api('apps'), api('processes', 'apps'), api('processes', 'page')]).then(function (res) {
			applyAppsText(res[0]);
			applyProcessesText(res[1]);
			applyPageProcessesText(res[2]);
			renderAppList();
			renderRuleApps();
			if (S.sheet && S.sheet.type === 'appPicker') renderSheet(true);
			ensureLabelsForVisible(160);
		}).catch(function (e) {
			if (showErrors) toastError(e);
		}).then(function () { S.fetch.apps = false; });
	}

	function refreshProcesses(quiet, allProcesses) {
		if (S.fetch.processes) return Promise.resolve();
		S.fetch.processes = true;
		var p;
		if (allProcesses) {
			p = api('processes', 'all').then(function (text) {
				applyProcessesText(text);
			});
		} else {
			p = Promise.all([api('processes', 'apps'), api('processes', 'page')]).then(function (res) {
				var appChanged = applyProcessesText(res[0]);
				var pageChanged = applyPageProcessesText(res[1]);
				return appChanged || pageChanged;
			});
		}
		return p.then(function (changed) {
			if (allProcesses || changed) {
				if (S.page === 'apps') renderAppList(true);
				if (S.sheet && S.sheet.type === 'app') renderSheet(true);
				if (allProcesses || changed) renderRuleApps();
			}
		}).catch(function (e) {
			if (!quiet) toastError(e);
		}).then(function () { S.fetch.processes = false; });
	}

	function loadRules(quiet) {
		if (S.fetch.rules) return Promise.resolve();
		S.fetch.rules = true;
		return api('rules').then(function (text) {
			applyRulesText(text);
			renderRules();
			renderRuleApps();
		}).catch(function (e) {
			if (!quiet) toastError(e);
		}).then(function () { S.fetch.rules = false; });
	}

	function applyKeepText(text) {
		S.keep = new Set();
		String(text || '').split(/\r?\n/).forEach(function (line) {
			if (line) S.keep.add(line);
		});
		S.keepLoaded = true;
		renderKeepList();
	}

	function loadKeep(quiet) {
		if (S.fetch.keep) return Promise.resolve();
		S.fetch.keep = true;
		return api('keep').then(function (text) {
			applyKeepText(text);
		}).catch(function (e) {
			if (!quiet) toastError(e);
		}).then(function () { S.fetch.keep = false; });
	}

	function renderKeepList() {
		var box = $('#keepList');
		if (!box) return;
		setText('keepSummary', S.keepLoaded
			? (S.keep.size + ' 个进程 · 普通/深度清理会跳过')
			: '正在读取名单…');
		if (!S.keepLoaded) {
			box.innerHTML = skeletonRows(2);
			return;
		}
		if (!S.keep.size) {
			box.innerHTML = emptyHtml('shield', '名单为空', '普通/深度清理会处理符合条件的应用进程；把不想清理的完整进程名加到这里。');
			return;
		}
		var names = Array.from(S.keep).sort(collator.compare);
		var html = '';
		names.forEach(function (name) {
			html += '<div class="keep-row">' +
				'<span class="keep-name">' + esc(name) + '</span>' +
				'<button type="button" class="icon-btn tiny danger" data-keep-remove="' + esc(name) + '" aria-label="移除不清理进程 ' + esc(name) + '">' + ic('trash') + '</button>' +
				'</div>';
		});
		box.innerHTML = html;
	}

	function keepAdd(name, quiet) {
		name = String(name || '');
		if (!name) return Promise.resolve(false);
		if (S.keep.has(name)) {
			if (!quiet) toast('这个进程已经在不清理名单里', 'error');
			return Promise.resolve(false);
		}
		S.keep.add(name);
		S.keepLoaded = true;
		renderKeepList();
		return api('keep-add', name).then(function () {
			if (!quiet) toast('已加入不清理名单：' + name, 'good');
			return true;
		}).catch(function (e) {
			S.keep.delete(name);
			renderKeepList();
			toastError(e);
			return false;
		});
	}

	function keepRemove(name, quiet) {
		name = String(name || '');
		if (!S.keep.has(name)) return Promise.resolve(false);
		S.keep.delete(name);
		renderKeepList();
		return api('keep-remove', name).then(function () {
			if (!quiet) toast('已从不清理名单移除：' + name, 'good');
			return true;
		}).catch(function (e) {
			S.keep.add(name);
			renderKeepList();
			toastError(e);
			return false;
		});
	}

	function askKeepRemove(name) {
		confirmDialog({
			title: '移出不清理名单？',
			text: '移除后，“' + name + '”会在普通/深度清理中重新成为可清理目标。',
			confirmLabel: '移出',
			danger: true,
			onConfirm: function () { return keepRemove(name); }
		});
	}

	/* ------------------------------------------------------------------ */
	/* App list rendering                                                  */
	/* ------------------------------------------------------------------ */

	var collator = (function () {
		try { return new Intl.Collator('zh-Hans-CN', { sensitivity: 'base', numeric: true }); }
		catch (e) { return { compare: function (a, b) { return a < b ? -1 : (a > b ? 1 : 0); } }; }
	})();

	function processGroups() {
		var map = new Map();
		S.processes.forEach(function (p) {
			if (!map.has(p.base)) map.set(p.base, []);
			map.get(p.base).push(p);
		});
		return map;
	}

	function hashHue(text) {
		var h = 0;
		for (var i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
		return h;
	}

	function appIconHtml(app, extraClass) {
		var label = app.label || app.pkg || '';
		var first = (label.replace(/\s+/g, '').charAt(0) || app.pkg.charAt(0) || '?').toUpperCase();
		var hue = hashHue(app.pkg || label);
		var style = '--icon-bg:hsl(' + hue + ' 72% 93%);--icon-fg:hsl(' + hue + ' 42% 34%)';
		var img = '';
		if (S.native && S.canIcons && app.pkg) {
			img = '<img src="ksu://icon/' + encodeURIComponent(app.pkg) + '" alt="" loading="lazy">';
		}
		return '<span class="app-icon ' + (extraClass || '') + '" style="' + style + '" aria-hidden="true">' +
			'<span>' + esc(first) + '</span>' + img + '</span>';
	}

	function appModeText(flags) {
		if (!flags) return '';
		if (flags.main && flags.child) return '主进程 + 子进程';
		if (flags.main) return '仅主进程';
		if (flags.child) return '仅子进程';
		return '范围为空';
	}

	function effectiveMode(pkg) {
		var f = S.selected.get(pkg);
		if (!f) return null;
		return { main: !!f.main, child: !!f.child };
	}

	function enabledAppRules() {
		var n = 0;
		S.selected.forEach(function (f) { if (f.enabled !== false) n++; });
		return n;
	}

	function allKnownApps() {
		var map = new Map();
		S.installed.forEach(function (a) { map.set(a.pkg, a); });
		S.selected.forEach(function (_flags, pkg) {
			if (!map.has(pkg)) map.set(pkg, { pkg: pkg, type: 'missing', locked: false });
		});
		return Array.from(map.values());
	}

	function getVisibleApps() {
		var groups = processGroups();
		var q = S.appQuery.trim().toLowerCase();
		var filter = S.appFilter;
		var list = allKnownApps().map(function (a) {
			var flags = S.selected.get(a.pkg) || null;
			var label = S.labels.get(a.pkg) || a.pkg;
			var running = groups.get(a.pkg) || [];
			return {
				pkg: a.pkg, type: a.type, locked: a.locked, label: label,
				selected: !!flags, flags: flags, runningCount: running.length,
				runningProtected: running.length > 0 && running.every(function (p) { return p.protectedFlag; })
			};
		}).filter(function (a) {
			if (filter === 'selected' && !a.selected) return false;
			if (filter === 'running' && a.runningCount === 0) return false;
			if (filter === 'user' && a.type !== 'user') return false;
			if (filter === 'system' && a.type !== 'system') return false;
			if (q && a.label.toLowerCase().indexOf(q) < 0 && a.pkg.toLowerCase().indexOf(q) < 0) return false;
			return true;
		});
		list.sort(function (a, b) {
			if (filter === 'running' && a.runningCount !== b.runningCount) return b.runningCount - a.runningCount;
			// Package order is stable while labels arrive asynchronously from
			// the manager; label-based order would visibly reshuffle the list.
			return a.pkg.localeCompare(b.pkg);
		});
		return list;
	}

	function emptyHtml(icon, title, desc) {
		return '<div class="empty"><span class="empty-icon">' + ic(icon) + '</span><b>' + esc(title) + '</b><span>' + esc(desc) + '</span></div>';
	}

	function skeletonRows(count) {
		var html = '';
		for (var i = 0; i < count; i++) {
			html += '<div class="skeleton-row"><span class="sk circle"></span><span class="sk icon"></span><span class="sk lines"><span class="sk line"></span><span class="sk line short"></span></span></div>';
		}
		return html;
	}

	function knownProcessApps() {
		var map = new Map();
		S.installed.forEach(function (a) { map.set(a.pkg, a); });
		S.selected.forEach(function (_flags, pkg) {
			if (!map.has(pkg)) map.set(pkg, { pkg: pkg, type: 'missing', locked: false });
		});
		return map;
	}

	function pageProcessKind(p, appMap) {
		if (p.kind === 'kernel') return 'kernel';
		return appMap.has(p.base) ? 'app' : 'native';
	}

	function procLetterIcon(label, kind) {
		var safe = String(label || '').replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '');
		var letter = (safe.charAt(0) || '?').toUpperCase();
		var hue = hashHue((kind === 'kernel' ? 'kernel:' : 'native:') + String(label || ''));
		var style = '--icon-bg:hsl(' + hue + ' 72% 93%);--icon-fg:hsl(' + hue + ' 42% 34%)';
		return '<span class="app-icon" style="' + style + '" aria-hidden="true"><span>' + esc(letter) + '</span></span>';
	}

	function buildPageProcessRows() {
		var appMap = knownProcessApps();
		var q = S.appQuery.trim().toLowerCase();
		var groups = { app: [], native: [], kernel: [] };
		var counts = { app: 0, native: 0, kernel: 0 };
		S.pageProcesses.forEach(function (p) {
			var kind = pageProcessKind(p, appMap);
			var app = kind === 'app' ? appMap.get(p.base) : null;
			counts[kind]++;
			var hay = [p.name, p.base, String(p.pid), String(p.uid), fullProcessLabel(p.name)];
			if (app) hay.push(app.pkg, appLabel(app.pkg));
			if (q && hay.join(' ').toLowerCase().indexOf(q) < 0) return;
			groups[kind].push({ p: p, kind: kind, app: app });
		});
		Object.keys(groups).forEach(function (kind) {
			groups[kind].sort(function (a, b) {
				var ka = a.kind === 'app' && a.app ? appLabel(a.app.pkg) : fullProcessLabel(a.p.name);
				var kb = b.kind === 'app' && b.app ? appLabel(b.app.pkg) : fullProcessLabel(b.p.name);
				var c = collator.compare(ka, kb);
				return c || collator.compare(a.p.name, b.p.name) || (parseInt(a.p.pid, 10) - parseInt(b.p.pid, 10));
			});
		});
		return { groups: groups, counts: counts };
	}

	function procRowHtml(item) {
		var p = item.p, kind = item.kind, app = item.app;
		var flags = kind === 'app' ? S.selected.get(p.base) : null;
		var title, sub = '', icon, tags = '', right = '';
		if (kind === 'app') {
			title = appLabel(app.pkg);
			sub = title !== p.name ? p.name : '';
			icon = appIconHtml({ pkg: app.pkg, label: title }, '');
			tags += '<span class="tag">' + esc(app.type === 'system' ? '系统应用' : (app.type === 'missing' ? '未安装' : '用户应用')) + '</span>';
			if (app.locked) tags += '<span class="tag lock">' + ic('lock') + '系统保护</span>';
			if (flags) {
				tags += '<span class="tag ' + (flags.enabled ? 'primary' : '') + '">' + esc(appModeText(flags)) + '</span>';
				if (!flags.enabled) tags += '<span class="tag">已暂停</span>';
			}
			if (p.protectedFlag && !app.locked) tags += '<span class="tag lock">受保护</span>';
			right = '<span class="app-right"><button type="button" class="icon-btn" data-proc-app="' + esc(app.pkg) + '" aria-label="查看 ' + esc(title) + ' 详情">' + ic('chevron') + '</button></span>';
		} else if (kind === 'native') {
			title = fullProcessLabel(p.name);
			sub = title !== p.name ? p.name : '';
			icon = procLetterIcon(title, 'native');
			tags += '<span class="tag proc-native">原生</span>';
			if (p.name.charAt(0) === '/') tags += '<span class="tag">路径</span>';
			if (p.protectedFlag) tags += '<span class="tag lock">受保护</span>';
			if (String(p.uid) === '0') tags += '<span class="tag error">root</span>';
		} else {
			title = p.name;
			icon = procLetterIcon(title, 'kernel');
			tags += '<span class="tag proc-kernel">内核线程</span>';
		}
		var mainTag = kind === 'app' ? 'button' : 'div';
		var mainAttrs = kind === 'app'
			? ' type="button" class="app-main" data-proc-app="' + esc(app.pkg) + '"'
			: ' class="app-main"';
		var meta = 'PID ' + esc(p.pid) + ' · UID ' + esc(p.uid) + (kind === 'app' ? (p.isMain ? ' · 主进程' : ' · 子进程') : '');
		return '<div class="app-row proc-row' + (kind === 'app' ? '' : ' proc-' + kind) + '">' +
			icon +
			'<' + mainTag + mainAttrs + '>' +
			'<span class="app-title">' + esc(title) + '</span>' +
			(sub ? '<span class="app-sub">' + esc(sub) + '</span>' : '') +
			(tags ? '<span class="app-tags">' + tags + '</span>' : '') +
			'<span class="app-meta">' + meta + '</span>' +
			'</' + mainTag + '>' + right + '</div>';
	}

	function renderProcPage(preserveScroll) {
		var box = $('#procList');
		if (!box) return;
		var y = window.scrollY;
		var built = buildPageProcessRows();
		var labels = { app: '应用进程', native: '原生服务', kernel: '内核线程' };
		var order = S.procCategory === 'all' ? ['app', 'native', 'kernel'] : [S.procCategory];
		var html = '', shown = 0;
		order.forEach(function (kind) {
			var items = built.groups[kind];
			if (!items.length) return;
			shown += items.length;
			if (S.procCategory === 'all') {
				html += '<div class="proc-group-head"><span>' + labels[kind] + '</span><span class="proc-group-count">' + items.length + '</span></div>';
			}
			items.forEach(function (item) { html += procRowHtml(item); });
		});
		if (!html) {
			var noMatch = S.appQuery.trim() !== '';
			box.innerHTML = noMatch
				? emptyHtml('search', '没有匹配的进程', '换一个进程名、路径、PID 或 UID 搜索。')
				: emptyHtml('apps', '没有进程', '当前没有可读取的进程。');
		} else {
			box.innerHTML = html;
		}
		var note = '共 ' + S.pageProcesses.length + ' 个进程 · 应用 ' + built.counts.app + ' · 原生 ' + built.counts.native + ' · 内核 ' + built.counts.kernel;
		if (S.appQuery.trim()) note += ' · 当前匹配 ' + shown + ' 个';
		setText('appSummary', note);
		if (preserveScroll) window.scrollTo(0, y);
	}

	function setProcChrome() {
		var isApp = S.procCategory === 'app';
		$$('#procCategories .chip').forEach(function (chip) {
			chip.classList.toggle('active', chip.getAttribute('data-category') === S.procCategory);
		});
		var filters = $('#appFilters'); if (filters) filters.hidden = !isApp;
		var cleanBtn = $('#btnCleanApps'); if (cleanBtn) cleanBtn.hidden = !isApp;
		var appBox = $('#appList'); if (appBox) appBox.hidden = !isApp;
		var procBox = $('#procList'); if (procBox) procBox.hidden = isApp;
		var more = $('#btnMoreApps'); if (!isApp && more) more.hidden = true;
		var search = $('#appSearch'); if (search) search.placeholder = isApp ? '搜索应用名或包名' : '搜索进程名 / 路径 / PID / UID';
		var title = $('#procCardTitle'); if (title) title.textContent = S.procCategory === 'app' ? '应用进程' : (S.procCategory === 'native' ? '原生服务' : (S.procCategory === 'kernel' ? '内核线程' : '全部进程'));
	}

	function renderAppList(preserveScroll) {
		var list = $('#appList');
		if (!list) return;
		var y = window.scrollY;
		var html = '';
		setProcChrome();
		if (!S.appsLoaded) {
			html = skeletonRows(6);
			setText('appSummary', S.procCategory === 'app' ? '正在加载应用…' : '正在读取进程…');
			var btn = $('#btnCleanApps');
			if (btn) btn.disabled = true;
			var more0 = $('#btnMoreApps');
			if (more0) more0.hidden = true;
			if (S.procCategory === 'app') {
				list.innerHTML = html;
			} else {
				var procBox = $('#procList');
				if (procBox) procBox.innerHTML = html;
			}
			return;
		}
		if (S.procCategory !== 'app') {
			renderProcPage(preserveScroll);
			return;
		}

		var visible = getVisibleApps();
		var shown = visible.slice(0, S.appLimit);
		var groups = processGroups();
		var runningApps = 0;
		var knownPkgs = {};
		S.installed.forEach(function (a) { knownPkgs[a.pkg] = true; });
		S.selected.forEach(function (_f, pkg) { knownPkgs[pkg] = true; });
		groups.forEach(function (pids, pkg) { if (knownPkgs[pkg]) runningApps++; });
		setText('appSummary', S.installed.length + ' 个应用 · 规则 ' + S.selected.size + '（启用 ' + enabledAppRules() + '） · 运行中 ' + runningApps);

		var cleanBtn = $('#btnCleanApps');
		if (cleanBtn) cleanBtn.disabled = enabledAppRules() === 0;

		if (!visible.length) {
			if (!S.installed.length && !S.selected.size) {
				html = emptyHtml('apps', '没有读取到应用', '请确认 root 管理器允许 WebUI 执行 pm 命令，然后点右侧刷新。');
			} else {
				html = emptyHtml('search', '没有符合条件的应用', '换个关键词，或切换上方筛选条件。');
			}
		} else {
			shown.forEach(function (app) {
				var lockedReal = app.locked;
				var hasLabel = app.label !== app.pkg;
				var tags = '';
				if (app.selected) {
					tags += '<span class="tag ' + (app.flags.enabled ? 'primary' : '') + '">' + esc(appModeText(app.flags)) + '</span>';
					if (!app.flags.enabled) tags += '<span class="tag">已暂停</span>';
				}
				if (app.type === 'missing') tags += '<span class="tag">未安装</span>';
				if (lockedReal) tags += '<span class="tag lock">' + ic('lock') + '系统保护</span>';
				var img = S.native && S.canIcons ? '<img src="ksu://icon/' + encodeURIComponent(app.pkg) + '" alt="" loading="lazy">' : '';
				var hue = hashHue(app.pkg);
				var letter = (app.label.replace(/\s+/g, '').charAt(0) || app.pkg.charAt(0) || '?').toUpperCase();
				html += '<div class="app-row' + (app.selected ? ' selected' : '') + (app.selected && !app.flags.enabled ? ' paused' : '') + (lockedReal ? ' locked' : '') + '" data-pkg="' + esc(app.pkg) + '">' +
					'<span class="app-icon" style="--icon-bg:hsl(' + hue + ' 72% 93%);--icon-fg:hsl(' + hue + ' 42% 34%)" aria-hidden="true"><span>' + esc(letter) + '</span>' + img + '</span>' +
					'<button type="button" class="app-main" data-action="open-app">' +
					'<span class="app-title">' + esc(app.label) + '</span>' +
					(hasLabel ? '<span class="app-sub">' + esc(app.pkg) + '</span>' : '') +
					(tags ? '<span class="app-tags">' + tags + '</span>' : '') +
					'</button>' +
					'<span class="app-right">' +
					(app.runningCount ? '<span class="run-count"><i></i>' + app.runningCount + '</span>' : '') +
					(!app.selected && !lockedReal ? '<button type="button" class="quick-rule-btn" data-action="quick-rule" data-pkg="' + esc(app.pkg) + '" aria-label="快速添加 ' + esc(app.label) + ' 的应用规则">' + ic('plus') + '<span>规则</span></button>' : '') +
					'<button type="button" class="icon-btn" data-action="open-app" aria-label="查看 ' + esc(app.label) + ' 详情">' + ic('chevron') + '</button>' +
					'</span></div>';
			});
		}
		list.innerHTML = html;
		var more = $('#btnMoreApps');
		if (more) {
			var rest = Math.max(0, visible.length - shown.length);
			more.hidden = rest === 0;
			more.textContent = '显示更多应用（还有 ' + rest + ' 个）';
		}
		if (preserveScroll) window.scrollTo(0, y);
	}

	function findApp(pkg) {
		for (var i = 0; i < S.installed.length; i++) if (S.installed[i].pkg === pkg) return S.installed[i];
		return { pkg: pkg, type: 'missing', locked: false };
	}

	function appLabel(pkg) {
		return S.labels.get(pkg) || pkg;
	}

	function renderRuleApps() {
		var box = $('#ruleApps');
		if (!box) return;
		var pkgs = Array.from(S.selected.keys());
		var enabled = enabledAppRules();
		setText('appRulesSummary', '启用 ' + enabled + ' / 共 ' + pkgs.length + ' 条应用规则');
		if (!pkgs.length) {
			box.innerHTML = emptyHtml('apps', '还没有应用规则', '点右上角“添加应用规则”选择应用；开关和范围都会立即保存。');
			return;
		}
		pkgs.sort(function (a, b) { return collator.compare(appLabel(a), appLabel(b)) || a.localeCompare(b); });
		var html = '';
		pkgs.forEach(function (pkg) {
			var app = findApp(pkg);
			var flags = S.selected.get(pkg);
			var eff = effectiveMode(pkg);
			var meta = appLabel(pkg);
			var pending = !!S.pendingApps[pkg];
			var selected = S.ruleSelectActive && S.ruleSelectType === 'app' && S.ruleSelected.has(pkg);
			html += '<div class="rule-app' + (selected ? ' selected' : '') + '" data-pkg="' + esc(pkg) + '">' +
				appIconHtml({ pkg: pkg, label: meta }, 'small') +
				'<button type="button" class="rule-app-main" data-rule-app-open="' + esc(pkg) + '" aria-label="查看 ' + esc(meta) + ' 的应用规则">' +
				'<span class="rule-app-name">' + esc(meta) + '</span>' +
				'<span class="rule-app-pkg">' + esc(pkg) + '</span>' +
				'<span class="rule-app-meta"><span class="tag ' + (eff && (eff.main || eff.child) ? 'primary' : 'error') + '">' +
				esc(eff && (eff.main || eff.child) ? appModeText(eff) : '范围为空') + '</span>' +
				(!flags.enabled ? '<span class="tag">已暂停</span>' : '') + '</span>' +
				'</button>' +
				'<label class="switch" aria-label="' + esc('启用应用规则 ' + meta) + '">' +
				'<input type="checkbox" data-rule-app-enabled="' + esc(pkg) + '"' + (flags.enabled ? ' checked' : '') + (pending ? ' disabled' : '') + '>' +
				'<span class="switch-track"><span class="switch-thumb"></span></span></label>' +
				'</div>';
		});
		box.innerHTML = html;
	}

	/* ------------------------------------------------------------------ */
	/* Rules page                                                          */
	/* ------------------------------------------------------------------ */

	function updateRuleModeUI() {
		$$('#ruleMode .seg-btn').forEach(function (btn) {
			var on = btn.getAttribute('data-mode') === S.ruleMode;
			btn.classList.toggle('active', on);
			btn.setAttribute('aria-pressed', on ? 'true' : 'false');
		});
	}

	function ruleScopeShort(r) {
		if (r.main && r.child) return '主 + 子';
		if (r.main) return '仅主进程';
		if (r.child) return '仅子进程';
		return '已排除';
	}

	function renderRules() {
		var box = $('#ruleList');
		if (!box) return;
		if (!S.rulesLoaded) {
			box.innerHTML = skeletonRows(4);
			setText('rulesSummary', '正在读取规则…');
			return;
		}
		var active = S.rules.filter(function (r) { return r.enabled; }).length;
		var fuzzy = S.rules.filter(function (r) { return r.mode === 'fuzzy'; }).length;
		setText('rulesSummary', '启用 ' + active + ' / 共 ' + S.rules.length + ' 条 · 模糊匹配 ' + fuzzy + ' 条');
		setText('rulesLive', '已同步');
		if (!S.rules.length) {
			box.innerHTML = emptyHtml('rule-list', '还没有进程规则', '添加一个进程名，或点“还原默认”载入安全的内置规则。');
			return;
		}
		var html = '';
		S.rules.forEach(function (r) {
			var pending = !!S.pendingRule[r.id];
			var selected = S.ruleSelectActive && S.ruleSelectType === 'process' && S.ruleSelected.has(r.id);
			html += '<div class="rule-row' + (r.enabled ? '' : ' disabled') + (selected ? ' selected' : '') + '" data-id="' + esc(r.id) + '">' +
				'<div class="rule-main">' +
				'<div class="rule-name">' + esc(r.name) + '</div>' +
				'<div class="rule-meta">' +
				'<span class="tag ' + (r.mode === 'fuzzy' ? 'fuzzy' : 'primary') + '">' + (r.mode === 'fuzzy' ? '模糊匹配' : '完全匹配') + '</span>' +
				'<button type="button" class="tag tag-btn" data-rule-scope="' + esc(r.id) + '" aria-label="修改规则 ' + esc(r.name) + ' 的主子进程范围"' + (pending ? ' disabled' : '') + '>' + esc(ruleScopeShort(r)) + ic('chevron', 'tag-chevron') + '</button>' +
				'<span class="rule-id">#' + esc(r.id) + '</span>' +
				'<span class="tag">' + (r.enabled ? '已启用' : '已停用') + '</span>' +
				'</div></div>' +
				'<label class="switch" aria-label="开启或关闭规则 ' + esc(r.name) + '">' +
				'<input type="checkbox" data-rule-toggle="' + esc(r.id) + '"' + (r.enabled ? ' checked' : '') + (pending ? ' disabled' : '') + '>' +
				'<span class="switch-track"><span class="switch-thumb"></span></span></label>' +
				'<button type="button" class="icon-btn" data-rule-delete="' + esc(r.id) + '" aria-label="删除规则 ' + esc(r.name) + '"' + (pending ? ' disabled' : '') + '>' + ic('trash') + '</button>' +
				'</div>';
		});
		box.innerHTML = html;
	}

	function updateRuleSelectionUI() {
		var bar = $('#ruleSelectionBar');
		var active = S.ruleSelectActive && S.ruleSelected.size > 0;
		if (bar) bar.hidden = !active;
		var count = S.ruleSelected.size;
		var typeText = S.ruleSelectType === 'app' ? '应用规则' : '进程规则';
		setText('ruleSelectionCount', '已选 ' + count + ' 条');
		setText('ruleSelectionType', active ? typeText : '');
		document.body.classList.toggle('rule-selecting', !!active);
		document.body.classList.toggle('rule-select-process', !!active && S.ruleSelectType === 'process');
		document.body.classList.toggle('rule-select-app', !!active && S.ruleSelectType === 'app');
		$$('#ruleSelectionBar [data-rule-bulk]').forEach(function (btn) {
			btn.disabled = !!S.ruleSelectBusy;
		});
		var cancel = $('#btnRuleSelectionCancel');
		if (cancel) cancel.disabled = !!S.ruleSelectBusy;
	}

	function startRuleSelection(type, key) {
		if (S.ruleSelectBusy) return;
		S.ruleSelectActive = true;
		S.ruleSelectType = type;
		S.ruleSelected = new Set([key]);
		updateRuleSelectionUI();
		renderRules();
		renderRuleApps();
		if (navigator.vibrate) { try { navigator.vibrate(15); } catch (e) {} }
	}

	function toggleRuleSelection(type, key) {
		if (!S.ruleSelectActive || S.ruleSelectType !== type || S.ruleSelectBusy) return;
		if (S.ruleSelected.has(key)) S.ruleSelected.delete(key); else S.ruleSelected.add(key);
		if (!S.ruleSelected.size) {
			clearRuleSelection();
			return;
		}
		updateRuleSelectionUI();
		renderRules();
		renderRuleApps();
	}

	function clearRuleSelection() {
		S.ruleSelectActive = false;
		S.ruleSelectType = '';
		S.ruleSelected = new Set();
		S.ruleSelectBusy = false;
		updateRuleSelectionUI();
		renderRules();
		renderRuleApps();
	}

	function applyRuleSelection(action) {
		if (!S.ruleSelectActive || !S.ruleSelected.size || S.ruleSelectBusy) return;
		if (['enable', 'disable', 'main', 'child', 'both'].indexOf(action) < 0) return;
		var type = S.ruleSelectType;
		var cmd = type === 'app' ? 'app-rule-bulk' : 'rule-bulk';
		var args = [cmd, action].concat(Array.from(S.ruleSelected));
		S.ruleSelectBusy = true;
		updateRuleSelectionUI();
		api.apply(null, args).then(function (text) {
			var r = parseKV(text);
			S.ruleSelectBusy = false;
			clearRuleSelection();
			toast('已批量更新 ' + toInt(r.updated, 0) + ' 条' + (type === 'app' ? '应用规则' : '进程规则'), 'good');
			return refreshStatus(true).then(function () {
				return Promise.all([
					loadRules(true),
					type === 'app' ? loadAppsAndProcesses(true) : Promise.resolve(),
					loadKeep(true)
				]);
			});
		}).catch(function (e) {
			S.ruleSelectBusy = false;
			updateRuleSelectionUI();
			toastError(e);
		});
	}

	function bindRuleLongPress(box, type, selector, keyAttr) {
		if (!box) return;
		var timer = null;
		var row = null;
		var startX = 0;
		var startY = 0;
		function clearTimer() {
			if (timer) clearTimeout(timer);
			timer = null;
		}
		box.addEventListener('pointerdown', function (e) {
			if (S.ruleSelectActive || S.ruleSelectBusy) return;
			if (e.button !== undefined && e.button !== 0) return;
			var target = e.target;
			if (!target || !target.closest) return;
			if (target.closest('.switch, input, [data-rule-scope], [data-rule-delete]')) return;
			if (target.closest('button') && !target.closest('.rule-app-main')) return;
			var candidate = target.closest(selector);
			if (!candidate) return;
			var key = candidate.getAttribute(keyAttr);
			if (!key) return;
			clearTimer();
			row = candidate;
			startX = e.clientX || 0;
			startY = e.clientY || 0;
			timer = setTimeout(function () {
				timer = null;
				if (!row) return;
				S.ruleIgnoreClick = true;
				startRuleSelection(type, key);
			}, 520);
		});
		box.addEventListener('pointermove', function (e) {
			if (!timer) return;
			if (Math.abs((e.clientX || 0) - startX) + Math.abs((e.clientY || 0) - startY) > 12) clearTimer();
		});
		box.addEventListener('pointerup', function () {
			if (timer) {
				clearTimer();
				return;
			}
			if (S.ruleSelectActive && S.ruleIgnoreClick) {
				setTimeout(function () { S.ruleIgnoreClick = false; }, 60);
			}
			row = null;
		});
		box.addEventListener('pointercancel', function () {
			clearTimer();
			row = null;
			if (S.ruleSelectActive) setTimeout(function () { S.ruleIgnoreClick = false; }, 60);
		});
		box.addEventListener('contextmenu', function (e) {
			if (e.target && e.target.closest && e.target.closest(selector)) e.preventDefault();
		});
	}

	function validateRuleInput(name, mode) {
		if (!name || /[\x00-\x1f\x7f]/.test(name)) return 'invalid-name';
		return '';
	}

	function validateTestProcBase(name) {
		if (!name || /[\x00-\x1f\x7f]/.test(name) || name.indexOf('/') >= 0 || name.indexOf(':') >= 0) return 'invalid-name';
		return '';
	}

	/* ------------------------------------------------------------------ */
	/* Logs page                                                           */
	/* ------------------------------------------------------------------ */

	function parseLogLines(type, text) {
		var out = [];
		String(text || '').split(/\r?\n/).forEach(function (line) {
			if (!line) return;
			var p = line.split('\t');
			if (type === 'cleaned') {
				if (p.length < 7) return;
				out.push({ stamp: p[0], pid: p[1], uid: p[2], name: p[3], freed: toInt(p[4], 0), match: p[5], source: p[6] });
			} else {
				if (p.length < 3) return;
				var source = p[1];
				var m = /^\[(.*)\]$/.exec(source);
				out.push({ stamp: p[0], source: m ? m[1] : source, msg: p.slice(2).join('\t') });
			}
		});
		return out;
	}

	function logSourceLabel(source) {
		return SOURCE_LABEL[source] || source;
	}

	function logSourceClass(source) {
		var safe = String(source || '').replace(/[^A-Za-z0-9_-]/g, '');
		return safe || 'auto';
	}

	function matchLabel(match) {
		var m = String(match || '');
		if (m.indexOf('rule:') === 0) return '规则 ' + m.slice(5);
		if (m.indexOf('app:') === 0) return '应用 ' + m.slice(4);
		if (m.indexOf('pid:') === 0) return 'PID ' + m.slice(4);
		return m || '规则';
	}

	function highlightTokens(message) {
		return esc(message).replace(/\b(pid|uid|freed_kb|scanned|killed|duration|interval|old|new|residue|total|active|mode|truncated|enabled|value|name|match|id|count)=([A-Za-z0-9_.:-]+)/g,
			function (_m, key, value) { return '<span class="log-k">' + key + '=' + value + '</span>'; });
	}

	function detailMessageHtml(msg) {
		var m = /^KILL pid=(\d+) uid=(\d+) name=(\S+) match=(.+?) freed_kb=(\d+)$/.exec(msg);
		if (m) {
			return '<strong>结束进程</strong> <span class="log-k">' + esc(m[3]) + '</span> · PID ' + esc(m[1]) + ' · ' + esc(matchLabel(m[4])) +
				' · 释放 ' + fmtKB(m[5]);
		}
		m = /^GONE pid=(\d+) name=(\S+) match=(.*?) \(already exited\)$/.exec(msg);
		if (m) {
			return '<strong>进程已提前退出</strong> <span class="log-k">' + esc(m[2]) + '</span> · PID ' + esc(m[1]) + ' · ' + esc(matchLabel(m[3]));
		}
		m = /^PASS mode=(\S+) scanned=(\d+) killed=(\d+) freed_kb=(\d+) duration=(\d+)s truncated=(\d+)$/.exec(msg);
		if (m) {
			return '<strong>完成一轮清理</strong> · 模式 <span class="log-k">' + esc(m[1]) + '</span> · 扫描 ' + esc(m[2]) + ' · 清理 <strong>' + esc(m[3]) +
				'</strong> · 用时 ' + esc(m[5]) + ' 秒' + (m[6] === '1' ? ' · 已达时间预算，剩余跳过' : '');
		}
		return highlightTokens(msg);
	}

	function renderLogs() {
		var box = $('#logList');
		if (!box) return;
		$$('#logTabs .seg-btn').forEach(function (btn) {
			var on = btn.getAttribute('data-log') === S.logTab;
			btn.classList.toggle('active', on);
			btn.setAttribute('aria-selected', on ? 'true' : 'false');
		});
		var rows = S.logs[S.logTab] || [];
		var loaded = S.logsLoaded[S.logTab];
		var tabName = S.logTab === 'detail' ? '详细' : (S.logTab === 'simple' ? '简洁' : '已清除进程');
		var meta = loaded ? (tabName + ' · ' + rows.length + ' 条 · 每 4 秒自动刷新') : '正在读取' + tabName + '日志…';
		setText('logMeta', meta);
		var sig = loaded
			? (S.logTab + '|' + rows.length + '|' + (rows.length ? (rows[rows.length - 1].stamp + '|' + (rows[rows.length - 1].name || rows[rows.length - 1].msg || '')) : ''))
			: 'loading';
		if (S.logShown === S.logTab && S.logSig[S.logTab] === sig && box.innerHTML) return;
		S.logSig[S.logTab] = sig;
		S.logShown = S.logTab;
		if (!loaded) {
			box.innerHTML = '<div class="empty"><span class="spinner"></span><b>读取日志</b><span>正在从模块读取最近记录</span></div>';
			return;
		}
		if (!rows.length) {
			var title = S.logTab === 'cleaned' ? '还没有已清除进程' : (S.logTab === 'simple' ? '还没有简洁摘要' : '还没有详细日志');
			var desc = S.logTab === 'cleaned' ? '手动或自动清理成功后，这里会留下进程名称、PID、释放内存和命中的规则。' :
				'看门狗启动后，每一轮轮询与清理都会记录在这里。';
			box.innerHTML = emptyHtml('logs', title, desc);
			return;
		}
		var html = '';
		rows.slice().reverse().forEach(function (row) {
			if (S.logTab === 'cleaned') {
				html += '<div class="clean-item">' +
					'<span class="clean-icon">' + ic('check') + '</span>' +
					'<div class="clean-main"><div class="clean-name">' + esc(row.name) + '</div>' +
					'<div class="clean-meta">PID ' + esc(row.pid) + ' · ' + esc(matchLabel(row.match)) + ' · 释放 ' + fmtKB(row.freed) + '</div></div>' +
					'<div class="clean-time"><b>' + esc(fmtStampTime(row.stamp)) + '</b><span>' + esc(fmtDateLabel(row.stamp)) + '</span></div>' +
					'</div>';
			} else {
				html += '<div class="log-item">' +
					'<div class="log-head"><span class="log-time">' + esc(fmtStampTime(row.stamp)) + '</span>' +
					'<span class="log-badge ' + logSourceClass(row.source) + '">' + esc(logSourceLabel(row.source)) + '</span>' +
					'<span class="log-date">' + esc(fmtDateLabel(row.stamp)) + '</span></div>' +
					'<div class="log-msg">' + (S.logTab === 'detail' ? detailMessageHtml(row.msg) : esc(row.msg)) + '</div>' +
					'</div>';
			}
		});
		box.innerHTML = html;
	}

	function refreshLogs(quiet) {
		if (S.fetch.logs) return Promise.resolve();
		S.fetch.logs = true;
		var tab = S.logTab;
		return api('logs', tab, '160').then(function (text) {
			S.logs[tab] = parseLogLines(tab, text);
			S.logsLoaded[tab] = true;
			S.logAt = Date.now();
			if (S.page === 'logs' && S.logTab === tab) renderLogs();
		}).catch(function (e) {
			if (!quiet) toastError(e);
			if (S.page === 'logs' && S.logTab === tab) {
				S.logsLoaded[tab] = true;
				if (!S.logs[tab].length) S.logs[tab] = [];
				renderLogs();
			}
		}).then(function () {
			S.fetch.logs = false;
			// A tab switch may have happened while the previous tab was being
			// fetched. Immediately fetch the newly visible tab instead of
			// waiting for the 4 second timer.
			if (S.ready && S.page === 'logs' && S.logTab !== tab) {
				setTimeout(function () { refreshLogs(true); }, 0);
			}
		});
	}

	/* ------------------------------------------------------------------ */
	/* Feedback: toast, dialog, sheets                                     */
	/* ------------------------------------------------------------------ */

	function toast(message, tone, duration) {
		var el = $('#toast');
		if (!el) return;
		if (S.toastTimer) clearTimeout(S.toastTimer);
		var sheetEl = $('#sheet');
		var dialogEl = $('#dialog');
		var overlay = (sheetEl && !sheetEl.hidden) || (dialogEl && !dialogEl.hidden);
		el.className = 'toast' + (overlay ? ' top' : '') + (tone ? ' ' + tone : '');
		el.innerHTML = ic(tone === 'error' ? 'alert' : (tone === 'good' ? 'check' : 'info')) + '<span>' + esc(message) + '</span>';
		el.classList.add('show');
		S.toastTimer = setTimeout(function () { el.classList.remove('show'); }, duration || 2800);
	}

	function toastError(e) {
		toast(errorText(e), 'error', 3600);
	}

	function openSheetEl() {
		var sheet = $('#sheet');
		var scrim = $('#scrim');
		if (!sheet || !scrim) return;
		sheet.hidden = false;
		scrim.hidden = false;
		document.body.classList.add('sheet-open');
		window.requestAnimationFrame(function () {
			scrim.classList.add('open');
			sheet.classList.add('open');
		});
	}

	function closeSheet(clear) {
		var sheet = $('#sheet');
		var scrim = $('#scrim');
		if (!sheet || !scrim) return;
		sheet.classList.remove('open');
		scrim.classList.remove('open');
		document.body.classList.remove('sheet-open');
		setTimeout(function () {
			if (!sheet.classList.contains('open')) {
				sheet.hidden = true;
				scrim.hidden = true;
				if (clear !== false) {
					S.sheet = null;
					$('#sheetBody').innerHTML = '';
				}
			}
		}, 340);
		if (clear !== false) S.sheet = null;
	}

	function showSheet(type, props) {
		S.sheet = Object.assign({ type: type }, props || {});
		renderSheet();
		openSheetEl();
	}

	function confirmDialog(opts) {
		var wrap = $('#dialog');
		var card = $('#dialogCard');
		if (!wrap || !card) return;
		S.dialogConfirm = opts.onConfirm || null;
		card.innerHTML =
			'<h2 class="dialog-title" id="dialogTitle">' + esc(opts.title || '确认操作') + '</h2>' +
			'<p class="dialog-text">' + esc(opts.text || '') + '</p>' +
			'<div class="dialog-actions">' +
			'<button type="button" class="btn secondary" data-dialog="cancel">' + esc(opts.cancelLabel || '取消') + '</button>' +
			'<button type="button" class="btn ' + (opts.danger ? 'danger-fill' : 'primary') + '" data-dialog="confirm">' + esc(opts.confirmLabel || '确定') + '</button>' +
			'</div>';
		document.body.classList.add('dialog-open');
		wrap.hidden = false;
	}

	function hideDialog() {
		var wrap = $('#dialog');
		if (wrap) wrap.hidden = true;
		document.body.classList.remove('dialog-open');
		S.dialogConfirm = null;
	}

	function withBusy(btn, fn) {
		if (!btn) return Promise.resolve(fn());
		if (btn.dataset.busy === '1') return Promise.resolve();
		var oldHtml = btn.innerHTML;
		var wasDisabled = btn.disabled;
		btn.dataset.busy = '1';
		btn.disabled = true;
		btn.innerHTML = '<span class="spinner"></span><span>处理中…</span>';
		return Promise.resolve().then(fn).catch(function (e) {
			toastError(e);
		}).then(function () {
			if (btn.isConnected) {
				btn.innerHTML = oldHtml;
				if (btn.id === 'btnCleanApps') btn.disabled = enabledAppRules() === 0;
				else if (btn.id === 'btnTestProcStop') btn.disabled = toInt((S.status || {}).test_procs, 0) === 0;
				else btn.disabled = wasDisabled;
			}
			delete btn.dataset.busy;
		});
	}

	/* ------------------------------------------------------------------ */
	/* Mutations                                                           */
	/* ------------------------------------------------------------------ */

	function afterMutation() {
		var tasks = [refreshStatus(true)];
		if (S.page === 'logs') tasks.push(refreshLogs(true));
		if (S.page === 'apps') tasks.push(refreshProcesses(true));
		return Promise.all(tasks);
	}

	function rerenderAppViews() {
		renderAppList(true);
		renderRuleApps();
		if (S.sheet && S.sheet.type === 'app') renderSheet(true);
	}

	function onAppRuleSwitch(pkg, input) {
		var want = !!input.checked;
		if (S.pendingApps[pkg]) {
			input.checked = !want;
			return Promise.resolve();
		}
		var app = findApp(pkg);
		if (want && app.locked) {
			input.checked = false;
			toast('该应用受系统保护，不能加入清理', 'error');
			return Promise.resolve();
		}
		var existing = S.selected.get(pkg) || null;
		if (!want && !existing) {
			input.checked = false;
			return Promise.resolve();
		}
		S.pendingApps[pkg] = true;
		var previous = existing ? { main: !!existing.main, child: !!existing.child, enabled: existing.enabled !== false } : null;
		var request;
		if (want) {
			if (existing) {
				S.selected.set(pkg, { main: previous.main, child: previous.child, enabled: true });
				request = api('app-enable', pkg, '1');
			} else {
				S.selected.set(pkg, { main: true, child: true, enabled: true });
				request = api('app-set', pkg, '1', '1', '1', '1');
			}
		} else {
			S.selected.set(pkg, { main: previous.main, child: previous.child, enabled: false });
			request = api('app-enable', pkg, '0');
		}
		rerenderAppViews();
		return request.then(function () {
			return afterMutation();
		}).catch(function (e) {
			if (previous) S.selected.set(pkg, previous); else S.selected.delete(pkg);
			toastError(e);
		}).then(function () {
			delete S.pendingApps[pkg];
			rerenderAppViews();
		});
	}

	function removeAppRule(pkg) {
		if (!S.selected.has(pkg) || S.pendingApps[pkg]) return Promise.resolve();
		var previous = S.selected.get(pkg);
		S.pendingApps[pkg] = true;
		S.selected.delete(pkg);
		rerenderAppViews();
		return api('app-set', pkg, '0', '0', '0', '0').then(function () {
			return afterMutation();
		}).catch(function (e) {
			S.selected.set(pkg, previous);
			toastError(e);
		}).then(function () {
			delete S.pendingApps[pkg];
			rerenderAppViews();
		});
	}

	function addAppRule(pkg) {
		var app = findApp(pkg);
		if (!app || app.locked) {
			toast('该应用受系统保护，不能加入自动清理', 'error');
			return Promise.resolve();
		}
		if (S.selected.has(pkg) || S.pendingApps[pkg]) return Promise.resolve();
		S.pendingApps[pkg] = true;
		S.selected.set(pkg, { main: true, child: true, enabled: true });
		rerenderAppViews();
		return api('app-set', pkg, '1', '1', '1', '1').then(function () {
			return afterMutation();
		}).then(function () {
			delete S.pendingApps[pkg];
			rerenderAppViews();
			closeSheet();
			toast('已添加应用规则：' + appLabel(pkg), 'good');
		}).catch(function (e) {
			S.selected.delete(pkg);
			delete S.pendingApps[pkg];
			rerenderAppViews();
			toastError(e);
		});
	}

	function askRemoveAppRule(pkg) {
		if (!S.selected.has(pkg) || S.pendingApps[pkg]) return;
		confirmDialog({
			title: '移除应用规则？',
			text: '会删除该应用保存的主/子进程范围与启用状态，应用本身不会被卸载；再次打开开关时会以“主进程 + 子进程”重新加入。',
			confirmLabel: '移除规则',
			danger: true,
			onConfirm: function () { return removeAppRule(pkg); }
		});
	}

	function setAppFlags(pkg, main, child) {
		var flags = S.selected.get(pkg);
		if (!flags || S.pendingApps[pkg]) return Promise.resolve();
		if (!main && !child) {
			toast('主进程和子进程至少保留一种范围', 'error');
			return Promise.resolve();
		}
		var previous = { main: !!flags.main, child: !!flags.child, enabled: !!flags.enabled };
		if (previous.main === !!main && previous.child === !!child) return Promise.resolve();
		S.pendingApps[pkg] = true;
		S.selected.set(pkg, { main: !!main, child: !!child, enabled: previous.enabled });
		rerenderAppViews();
		return api('app-set', pkg, '1', main ? '1' : '0', child ? '1' : '0', previous.enabled ? '1' : '0').then(function () {
			return afterMutation();
		}).catch(function (e) {
			S.selected.set(pkg, previous);
			toastError(e);
		}).then(function () {
			delete S.pendingApps[pkg];
			rerenderAppViews();
		});
	}

	function cleanPidAction(pid, uid) {
		return api('clean-pid', String(pid), uid == null ? '' : String(uid)).then(function (text) {
			var r = parseKV(text);
			toast('已清理 PID ' + pid + ' · 释放 ' + fmtKB(r.freed_kb), 'good');
			return afterMutation().then(function () { return true; });
		}).catch(function (e) {
			toastError(e);
			return refreshProcesses(true).then(function () { return false; });
		});
	}

	function performCleanNow() {
		return api('clean-now').then(function (text) {
			var res = parseKV(text);
			return afterMutation().then(function () { return res; });
		});
	}

	function askCleanNow(btn, after) {
		var finish = function (res, label) {
			var k = toInt(res.killed, 0);
			var text = k > 0
				? (label ? label + '：' : '已') + '清理 ' + k + ' 个进程 · 释放 ' + fmtKB(res.freed_kb)
				: (label ? label + '：' : '') + '没有匹配的进程';
			toast(text, k > 0 ? 'good' : '');
			if (after) return after();
		};
		if (cleanPresetOf(S.status) !== 'rules') {
			var label = cleanActionLabel(S.status);
			confirmDialog({
				title: label + '？',
				text: '将按当前清理策略（' + cleanStrategySummary(S.status) + '）立即执行一次，可能结束正在运行的应用进程。',
				confirmLabel: '立即清理',
				danger: true,
				onConfirm: function () {
					return withBusy(btn, function () {
						return performCleanNow().then(function (res) {
							return finish(res, label);
						});
					});
				}
			});
			return;
		}
		return withBusy(btn, function () {
			return performCleanNow().then(function (res) {
				return finish(res, '');
			});
		});
	}

	function askCleanApps() {
		var count = enabledAppRules();
		if (!count) {
			toast('没有启用的应用规则', 'error');
			return;
		}
		confirmDialog({
			title: '清理所选应用？',
			text: '将按已启用的 ' + count + ' 条应用规则各自的清理范围（全部 / 仅主进程 / 仅子进程），结束匹配的进程；已暂停的规则会被跳过。',
			confirmLabel: '立即清理',
			danger: true,
			onConfirm: function () {
				return withBusy($('#btnCleanApps'), function () {
					return api('clean-apps').then(function (text) {
						var r = parseKV(text);
						var k = toInt(r.killed, 0);
						toast(k > 0 ? ('已清理 ' + k + ' 个进程 · 释放 ' + fmtKB(r.freed_kb)) : '没有匹配的进程', k > 0 ? 'good' : '');
						return afterMutation().then(function () {
							renderAppList(true);
							if (S.sheet && S.sheet.type === 'app') renderSheet(true);
						});
					});
				});
			}
		});
	}

	function askReload() {
		confirmDialog({
			title: '热重载看门狗？',
			text: '会结束旧的看门狗进程及其唤醒子进程，再启动一个新的看门狗。\n重载后 PID 会变化，今日统计、规则和应用选择会保留。',
			confirmLabel: '热重载',
			onConfirm: function () { return doReload(); }
		});
	}

	function doReload() {
		if (S.reloading) {
			toast('热重载正在进行中，请稍候');
			return Promise.resolve();
		}
		S.reloading = true;
		S.sheet = { type: 'reloadProgress' };
		renderSheet();
		openSheetEl();
		// Give immediate visual feedback before the root call. If the bridge is
		// slow, switch to a calm "still working" state instead of leaving the
		// page looking frozen.
		var slowTimer = setTimeout(function () {
			if (S.sheet && S.sheet.type === 'reloadProgress') {
				S.sheet.slow = true;
				renderSheet(true);
			}
		}, 9000);
		return api('reload').then(function (text) {
			clearTimeout(slowTimer);
			S.reloading = false;
			var r = parseKV(text);
			return refreshStatus(true).then(function () {
				if (S.sheet && S.sheet.type === 'reloadProgress') {
					S.sheet = { type: 'reloadResult', result: r };
					renderSheet();
					openSheetEl();
				} else {
					toast('热重载完成：' + (r.old_pid || '无') + ' → ' + (r.new_pid || '已停用'), 'good');
				}
			});
		}).catch(function (e) {
			clearTimeout(slowTimer);
			S.reloading = false;
			if (S.sheet && S.sheet.type === 'reloadProgress') {
				S.sheet = { type: 'reloadError', error: errorText(e) };
				renderSheet(true);
			}
			toastError(e);
		});
	}

	function askCleanApp(pkg) {
		var eff = effectiveMode(pkg);
		if (!S.selected.has(pkg)) {
			eff = { main: true, child: true };
		}
		if (!eff || (!eff.main && !eff.child)) {
			toast('该应用的清理范围为空，请先在详情中选择主进程或子进程', 'error');
			return Promise.resolve();
		}
		return withBusy($('#sheetBody [data-action="sheet-clean-app"]'), function () {
			return api('clean-app', pkg, eff.main ? '1' : '0', eff.child ? '1' : '0').then(function (text) {
				var r = parseKV(text);
				var k = toInt(r.killed, 0);
				toast(k > 0 ? ('已清理 ' + appLabel(pkg) + ' 的 ' + k + ' 个进程') : '该应用当前没有匹配的运行进程', k > 0 ? 'good' : '');
				return afterMutation().then(function () {
					if (S.sheet && S.sheet.type === 'app') renderSheet(true);
				});
			});
		});
	}

	/* ------------------------------------------------------------------ */
	/* Sheet contents                                                      */
	/* ------------------------------------------------------------------ */

	function sheetHead(iconName, title, desc, iconClass) {
		return '<div class="sheet-head">' +
			'<span class="sheet-icon ' + (iconClass || '') + '">' + ic(iconName) + '</span>' +
			'<div class="sheet-head-copy"><h2 class="sheet-title">' + esc(title) + '</h2>' +
			'<p class="sheet-desc">' + (desc || '') + '</p></div>' +
			'<button type="button" class="icon-btn sheet-close" data-action="close-sheet" aria-label="关闭">' + ic('x') + '</button>' +
			'</div>';
	}

	function buildRuleScopeSheet(id) {
		var rule = findRule(id);
		var desc = rule
			? esc(rule.mode === 'fuzzy' ? '模糊匹配' : '完全匹配') + ' · ' + esc(rule.name)
			: '规则不存在';
		var html = sheetHead('rules', '规则清理范围', desc, '');
		if (!rule) {
			html += '<p class="sheet-note">规则可能已被删除或重新载入，请返回“规则名单”页重试。</p>' +
				'<div class="sheet-actions"><button type="button" class="btn primary" data-action="close-sheet">完成</button></div>';
			return html;
		}
		var pending = !!S.pendingRule[id];
		html += '<div class="sheet-section">' +
			'<h3 class="sheet-section-title">清理对象</h3>' +
			'<div class="segmented mode-picker" role="group" aria-label="清理对象">' +
			'<button type="button" class="seg-btn' + (rule.main && rule.child ? ' active' : '') + '" data-rule-scope-mode="all" aria-pressed="' + (rule.main && rule.child ? 'true' : 'false') + '"' + (pending ? ' disabled' : '') + '>全部</button>' +
			'<button type="button" class="seg-btn' + (rule.main && !rule.child ? ' active' : '') + '" data-rule-scope-mode="main" aria-pressed="' + (rule.main && !rule.child ? 'true' : 'false') + '"' + (pending ? ' disabled' : '') + '>仅主进程</button>' +
			'<button type="button" class="seg-btn' + (!rule.main && rule.child ? ' active' : '') + '" data-rule-scope-mode="child" aria-pressed="' + (!rule.main && rule.child ? 'true' : 'false') + '"' + (pending ? ' disabled' : '') + '>仅子进程</button>' +
			'</div>' +
			'<p class="sheet-note">选择后立即保存；运行中的规则下一次轮询即按新范围匹配。名称中带 “:” 的进程按子进程计，其余按主进程计。</p>' +
			(rule.enabled ? '' : '<p class="sheet-note">当前规则已停用，新范围会在启用后生效。</p>') +
			'</div>' +
			'<div class="sheet-actions"><button type="button" class="btn primary" data-action="close-sheet">完成</button></div>';
		return html;
	}

	function buildAppSheet(pkg) {
		var app = findApp(pkg);
		var label = appLabel(pkg);
		var flags = S.selected.get(pkg) || null;
		var selected = !!flags;
		var ruleEnabled = selected && flags.enabled !== false;
		var running = processGroups().get(pkg) || [];
		var locked = !!app.locked;
		var effective = selected ? { main: !!flags.main, child: !!flags.child } : { main: true, child: true };
		var pending = !!S.pendingApps[pkg];
		var html = sheetHead('apps', label, esc(pkg) + ' · ' + running.length + ' 个运行进程', '');
		if (locked) {
			html += '<div class="callout warn">' + ic('lock') + '<p><b>系统保护应用</b><br>这个应用属于核心系统组件，不能加入自动清理，也不能在这里结束进程。</p></div>';
		}
		html += '<div class="sheet-section">' +
			'<h3 class="sheet-section-title">自动清理</h3>';
		if (selected) {
			html += '<div class="sheet-choice-row">' +
				'<div class="sheet-choice-copy"><b>应用规则</b><span>' +
				(ruleEnabled ? '已启用；看门狗会按下方范围清理它。' : '已暂停；规则与父子范围保留，自动清理会跳过它。') +
				'</span></div>' +
				'<span class="tag ' + (ruleEnabled ? 'primary' : '') + '">' + (ruleEnabled ? '已启用' : '已暂停') + '</span>' +
				'</div>';
			html += '<div class="segmented mode-picker" id="appModePicker" role="group" aria-label="清理范围">' +
				'<button type="button" class="seg-btn' + (flags.main && flags.child ? ' active' : '') + '" data-app-mode="all" aria-pressed="' + (flags.main && flags.child ? 'true' : 'false') + '"' + (pending ? ' disabled' : '') + '>全部</button>' +
				'<button type="button" class="seg-btn' + (flags.main && !flags.child ? ' active' : '') + '" data-app-mode="main" aria-pressed="' + (flags.main && !flags.child ? 'true' : 'false') + '"' + (pending ? ' disabled' : '') + '>仅主进程</button>' +
				'<button type="button" class="seg-btn' + (!flags.main && flags.child ? ' active' : '') + '" data-app-mode="child" aria-pressed="' + (!flags.main && flags.child ? 'true' : 'false') + '"' + (pending ? ' disabled' : '') + '>仅子进程</button>' +
				'</div>' +
				'<p class="sheet-note">范围为该应用单独保存；主进程和子进程至少保留一种。</p>';
			html += '<button type="button" class="btn ghost full" data-action="app-rule-remove" data-pkg="' + esc(pkg) + '"' + (pending ? ' disabled' : '') + '>' + ic('trash') + '<span>移除应用规则</span></button>';
		} else {
			html += '<p class="sheet-note">' +
				(locked ? '系统保护应用不能添加应用规则。' : '尚未添加应用规则。可以在这里直接添加，或到“规则名单”统一管理。') +
				'</p>';
			if (!locked) {
				html += '<button type="button" class="btn primary full" data-action="app-rule-add" data-pkg="' + esc(pkg) + '">' + ic('plus') + '<span>添加应用规则</span></button>';
			}
		}
		html += '</div>';
		html += '<div class="sheet-section">' +
			'<button type="button" class="btn primary full" data-action="sheet-clean-app" data-pkg="' + esc(pkg) + '"' +
			(locked || (!effective.main && !effective.child) ? ' disabled' : '') + '>' + ic('bolt') + '<span>立即清理此应用</span></button>' +
			'<p class="sheet-note">' + (selected ? '使用该应用的清理范围：' + esc(appModeText(effective)) : '未配置应用规则；本次会手动清理该应用的主进程和子进程。') + '</p>' +
			'</div>';
		html += '<div class="sheet-section">' +
			'<h3 class="sheet-section-title">运行中的进程 · ' + running.length + '</h3>';
		if (!running.length) {
			html += '<p class="sheet-section-title muted">当前没有运行中的进程</p>';
		} else {
			html += '<div class="process-list">';
			running.forEach(function (p) {
				var isProtected = locked || p.protectedFlag;
				var procRule = S.rules.some(function (r) { return r.name === p.name; });
				var procKept = S.keep.has(p.name);
				var procActions = '';
				if (isProtected) {
					procActions = '<span class="tag lock">' + ic('lock') + '保护</span>';
				} else {
					procActions = '<span class="process-actions">' +
						(procRule
							? '<span class="tag">已有规则</span>'
							: '<button type="button" class="text-btn process-act" data-action="sheet-add-proc-rule" data-name="' + esc(p.name) + '">规则</button>') +
						'<button type="button" class="text-btn process-act' + (procKept ? ' keep-on' : '') + '" data-action="sheet-keep-toggle" data-name="' + esc(p.name) + '">' + (procKept ? '已保留' : '不清理') + '</button>' +
						'<button type="button" class="text-btn" data-action="sheet-kill-pid" data-pid="' + esc(p.pid) + '" data-uid="' + esc(p.uid) + '">结束</button>' +
						'</span>';
				}
				html += '<div class="process-row">' +
					'<span class="process-dot' + (isProtected ? ' locked' : (p.isMain ? '' : ' child')) + '"></span>' +
					'<div class="process-main"><div class="process-name">' + esc(p.name) + '</div>' +
					'<div class="process-meta">PID ' + esc(p.pid) + ' · UID ' + esc(p.uid) + ' · ' + (p.isMain ? '主进程' : '子进程') + '</div></div>' +
					procActions +
					'</div>';
			});
			html += '</div>';
		}
		html += '</div>';
		html += '<div class="sheet-actions"><button type="button" class="btn secondary" data-action="close-sheet">完成</button></div>';
		return html;
	}

	function selfcheckChecks(st, d) {
		var checks = [];
		var enabled = st.enabled === '1';
		var running = st.running === '1';
		var mode = MODE_LABEL[st.mode] || '深度省电';
		var interval = st.mode === 'custom' ? fmtPollClock(toNum(st.poll_interval, POLL_SAVER)) : fmtPollSeconds(toNum(st.poll_interval, POLL_SAVER)) + ' 秒';
		var active = toInt(st.rules_active, 0);
		var total = toInt(st.rules_total, 0);
		var appTotal = toInt(st.apps_selected, 0);
		var appEnabled = st.apps_enabled === undefined ? appTotal : toInt(st.apps_enabled, 0);
		if (running) {
			checks.push({
				tone: 'ok', title: '看门狗运行正常',
				desc: 'PID ' + st.pid + ' · 常驻 ' + fmtKB(toInt(st.daemon_rss_kb, 0)) + ' 内存 · CPU 累计 ' +
					(toInt(st.daemon_cpu_ticks, 0) / 100).toFixed(2) + ' 秒 · 单看门狗 · 无 worker'
			});
		} else {
			checks.push({
				tone: enabled ? 'bad' : 'warn', title: '看门狗未运行',
				desc: enabled ? '总开关已开启，但看门狗进程没有响应。可以尝试热重载。' : '总开关已关闭，自动清理已暂停；手动清理仍然可用。'
			});
		}
		checks.push(enabled ? {
			tone: 'ok', title: '自动清理已开启',
			desc: mode + '模式 · 亮屏每 ' + interval + '轮询 · 当前阶段：' + (PHASE_LABEL[st.phase] || st.phase || '未知')
		} : {
			tone: 'warn', title: '自动清理已暂停',
			desc: '在“清理中心”打开“自动清理”总开关后，看门狗才会轮询。'
		});
		var preset = cleanPresetOf(st);
		if (preset === 'rules') {
			checks.push(active > 0 ? {
				tone: 'ok', title: '进程规则已启用',
				desc: '启用 ' + active + ' 条 / 共 ' + total + ' 条进程规则'
			} : {
				tone: 'warn', title: '没有启用的进程规则',
				desc: '已启用的应用规则仍会清理；也可以在“规则名单”添加或启用进程规则。'
			});
			checks.push(appEnabled > 0 ? {
				tone: 'ok', title: '应用规则已启用',
				desc: '启用 ' + appEnabled + ' 条 / 共 ' + appTotal + ' 条应用规则'
			} : {
				tone: 'warn', title: '没有启用的应用规则',
				desc: '在“应用进程”或“规则名单”添加应用规则，并按需要实时调整主进程 / 子进程范围。'
			});
		} else {
			checks.push({
				tone: preset === 'deep' ? 'warn' : 'ok',
				title: preset === 'normal' ? '普通清理已启用' : '深度清理已启用',
				desc: '清理对象：' + CLEAN_TARGET_LABELS[cleanTargetOf(st)] +
					'；按安装来源自动选择' + (preset === 'deep' ? '用户应用与未被保护的系统应用' : '用户安装应用') + '。'
			});
		}
		if (running && enabled) {
			if (st.screen === 'off') {
				checks.push({
					tone: 'ok', title: '息屏深度休眠中',
					desc: '轮询和清理脚本已停止；每 ' + Math.round(toInt(st.off_interval, 1800) / 60) + ' 分钟最多唤醒 ' +
						toInt(st.pulse_seconds, 5) + ' 秒，随后继续休眠。'
				});
			} else {
				checks.push({
					tone: 'ok', title: '亮屏轮询中',
					desc: '每 ' + interval + ' 秒检查一次规则；屏幕关闭后很快停止轮询，息屏期间由事件监听负责亮屏唤醒。'
				});
			}
		}
		if (d.inotifyd === '1' && d.backlight_ok === '1') {
			checks.push({
				tone: 'ok', title: '亮屏事件唤醒可用',
				desc: 'inotifyd 监听背光节点；息屏期间亮屏会立刻唤醒看门狗，不需要等待定时脉冲。'
			});
		} else {
			checks.push({
				tone: 'warn', title: '使用 30 分钟定时回退',
				desc: '未检测到 inotifyd 或背光节点；息屏后亮屏时最多等待下一次 30 分钟脉冲再恢复轮询。'
			});
		}
		checks.push(d.data_writable === '1' ? {
			tone: 'ok', title: '数据目录可写',
			desc: '配置、规则、日志和轮询计数都保存在模块自己的数据目录。'
		} : {
			tone: 'bad', title: '数据目录不可写', desc: '请检查模块目录权限或剩余存储空间。'
		});
		if (d.last_daemon_error) {
			checks.push({
				tone: 'warn', title: '看门狗日志有提示',
				desc: String(d.last_daemon_error)
			});
		}
		if (toInt(st.last_reload_at, 0) > 0) {
			checks.push({
				tone: 'ok', title: '上次热重载成功',
				desc: (st.last_reload_old || '无') + ' → ' + (st.last_reload_new || '已停用') + ' · 清理残留 ' +
					toInt(st.last_reload_residue, 0) + ' 个 · ' + fmtClock(st.last_reload_at)
			});
		}
		return checks;
	}

	function selfcheckMetricsHtml(st) {
		var running = st.running === '1';
		var kills = toInt(st.today_kills, 0);
		var total = toInt(st.rules_total, 0);
		var active = toInt(st.rules_active, 0);
		return '<div class="metrics sheet-metrics">' +
			'<div class="metric"><span class="metric-label">今日清除</span><strong class="metric-value"><span>' + kills + '</span><small>个</small></strong>' +
			'<span class="metric-sub">已释放 ' + fmtKB(st.today_freed_kb) + '</span></div>' +
			'<div class="metric"><span class="metric-label">规则数</span><strong class="metric-value"><span>' + active + '</span><small>/ ' + total + '</small></strong>' +
			'<span class="metric-sub">已启用 / 全部</span></div>' +
			'<div class="metric"><span class="metric-label">运行时间</span><strong class="metric-value metric-time">' + fmtRuntime(st.runtime_sec) + '</strong>' +
			'<span class="metric-sub">' + (running ? 'PID ' + esc(st.pid) : '看门狗未运行') + '</span></div>' +
			'</div>';
	}

	function buildSelfcheckSheet() {
		var st = S.status;
		var d = S.doctor;
		var html = sheetHead('shield', '运行自检', '看门狗 · 清理策略 · 屏幕保护 · 资源占用', '');
		if (S.selfcheck.loading) {
			html += '<div class="empty" style="margin-top:16px"><span class="spinner"></span><b>正在运行自检</b><span>读取看门狗、规则和屏幕保护状态…</span></div>';
			return html;
		}
		if (S.selfcheck.error) {
			html += '<div class="callout error" style="margin-top:16px">' + ic('alert') + '<p><b>自检失败</b><br>' + esc(S.selfcheck.error) + '</p></div>' +
				'<div class="sheet-actions"><button type="button" class="btn primary" data-action="selfcheck-refresh">' + ic('refresh') + '<span>重新检测</span></button></div>';
			return html;
		}
		if (!st || !d) {
			html += '<div class="sheet-actions"><button type="button" class="btn primary" data-action="selfcheck-refresh">' + ic('shield') + '<span>开始自检</span></button></div>';
			return html;
		}
		html += selfcheckMetricsHtml(st);
		html += '<div class="check-list">';
		var checks = selfcheckChecks(st, d);
		checks.forEach(function (c) {
			var iconName = c.tone === 'ok' ? 'check' : 'alert';
			html += '<div class="check-item"><span class="check-icon ' + (c.tone === 'ok' ? '' : (c.tone === 'bad' ? 'bad' : 'warn')) + '">' +
				ic(iconName) + '</span><div class="check-copy"><b>' + esc(c.title) + '</b><span>' + esc(c.desc) + '</span></div></div>';
		});
		html += '</div>';
		var actionLabel = cleanActionLabel(st);
		html += '<div class="callout info" style="margin-top:14px">' + ic('info') + '<p><b>主动清理</b><br>' +
			esc(cleanStrategySummary(st)) + '；立即执行一次，不等待下一次轮询，也不会改变轮询节奏。</p></div>';
		html += '<div class="sheet-actions">' +
			'<button type="button" class="btn secondary" data-action="sheet-reload">' + ic('refresh') + '<span>热重载</span></button>' +
			'<button type="button" class="btn primary" data-action="sheet-clean-now">' + ic('bolt') + '<span>' + esc(actionLabel) + '</span></button>' +
			'</div>' +
			'<button type="button" class="btn ghost full" data-action="selfcheck-refresh">' + ic('shield') + '<span>重新检测</span></button>' +
			'<p class="sheet-note" style="text-align:center">上次检测 ' + fmtClock(S.selfcheck.at / 1000) + ' · 模块 v' + esc(d.version || MODULE_VERSION) +
			' · Android ' + esc(d.android || '—') + ' · ' + esc(d.manager || 'root') + '</p>';
		return html;
	}

	function importFailure(code) {
		var e = new Error(code);
		e.code = code;
		return e;
	}

	function importFlag(value, fallback) {
		if (value === undefined || value === null) return fallback;
		return value === true || value === 1 || value === '1';
	}

	function parseImportConfig(text) {
		var data;
		try { data = JSON.parse(String(text || '')); } catch (e) { throw importFailure('invalid-config'); }
		if (!data || data.schema !== 1 || data.id !== 'process_sentinel' || !data.config || typeof data.config !== 'object') {
			throw importFailure('invalid-config');
		}
		var cfg = data.config;
		if (['saver', 'balanced', 'custom'].indexOf(cfg.mode) < 0) throw importFailure('invalid-config');
		var customMs = toInt(cfg.custom_ms, 500);
		if (!validCustomMs(customMs)) throw importFailure('invalid-config');
		if (['normal', 'deep', 'rules'].indexOf(cfg.clean_preset) < 0) throw importFailure('invalid-config');
		if (['child', 'both'].indexOf(cfg.clean_target) < 0) throw importFailure('invalid-config');
		var rulesIn = data.rules === undefined ? [] : data.rules;
		var appsIn = data.apps === undefined ? [] : data.apps;
		var keepIn = data.keep === undefined ? [] : data.keep;
		if (!Array.isArray(rulesIn) || !Array.isArray(appsIn) || !Array.isArray(keepIn)) throw importFailure('invalid-config');
		var ruleNames = {};
		var rules = rulesIn.map(function (r) {
			if (!r || (r.mode !== 'exact' && r.mode !== 'fuzzy') || typeof r.name !== 'string' || !r.name || /[\x00-\x1f\x7f]/.test(r.name)) {
				throw importFailure('invalid-config');
			}
			var main = importFlag(r.main, true), child = importFlag(r.child, true);
			if (!main && !child) throw importFailure('invalid-config');
			if (ruleNames[r.name]) throw importFailure('invalid-config');
			ruleNames[r.name] = true;
			return { name: r.name, mode: r.mode, main: main, child: child, enabled: importFlag(r.enabled, true) };
		});
		var packages = {};
		var apps = appsIn.map(function (a) {
			if (!a || typeof a.package !== 'string' || !/^[A-Za-z][A-Za-z0-9_.]*\.[A-Za-z0-9_.]+$/.test(a.package) || a.package.indexOf('..') >= 0) {
				throw importFailure('invalid-config');
			}
			if (packages[a.package]) throw importFailure('invalid-config');
			packages[a.package] = true;
			var main = importFlag(a.main, true), child = importFlag(a.child, true);
			if (!main && !child) throw importFailure('invalid-config');
			return { package: a.package, main: main, child: child, enabled: importFlag(a.enabled, true) };
		});
		var keepSeen = {};
		var keep = [];
		keepIn.forEach(function (name) {
			if (typeof name !== 'string' || !name || /[\x00-\x1f\x7f]/.test(name) || name.charAt(0) === '#') {
				throw importFailure('invalid-config');
			}
			if (keepSeen[name]) throw importFailure('invalid-config');
			keepSeen[name] = true;
			keep.push(name);
		});
		return {
			config: {
				enabled: importFlag(cfg.enabled, true), mode: cfg.mode, custom_ms: customMs,
				clean_preset: cfg.clean_preset, clean_target: cfg.clean_target
			},
			rules: rules, apps: apps, keep: keep
		};
	}

	function runSequential(tasks) {
		var i = 0;
		function next() {
			if (i >= tasks.length) return Promise.resolve();
			var task = tasks[i++];
			return Promise.resolve().then(task).then(next);
		}
		return next();
	}

	function runConfigImport(text) {
		var imp = parseImportConfig(text);
		var wasEnabled = !!(S.status && S.status.enabled === '1');
		var backupPath = '';
		var tasks = [];
		tasks.push(function () {
			return api('backup').then(function (t) { backupPath = parseKV(t).path || ''; });
		});
		if (wasEnabled) {
			tasks.push(function () { return api('set', 'enabled', '0'); });
		}
		tasks.push(function () { return api('rules-clear'); });
		Array.from(S.selected.keys()).forEach(function (pkg) {
			tasks.push(function () { return api('app-set', pkg, '0'); });
		});
		tasks.push(function () { return api('keep-clear'); });
		if (imp.config.mode === 'custom') {
			tasks.push(function () { return api('set', 'custom-ms', String(imp.config.custom_ms)); });
		} else {
			tasks.push(function () { return api('set', 'mode', imp.config.mode); });
		}
		tasks.push(function () { return api('set', 'clean-preset', imp.config.clean_preset); });
		tasks.push(function () { return api('set', 'clean-target', imp.config.clean_target); });
		imp.rules.forEach(function (r) {
			tasks.push(function () {
				return api('rule-add', r.mode, r.name, r.main ? '1' : '0', r.child ? '1' : '0').then(function (t) {
					if (!r.enabled) return api('rule-toggle', parseKV(t).id, '0');
				});
			});
		});
		imp.apps.forEach(function (a) {
			tasks.push(function () {
				return api('app-set', a.package, '1', a.main ? '1' : '0', a.child ? '1' : '0', a.enabled ? '1' : '0');
			});
		});
		imp.keep.forEach(function (name) {
			tasks.push(function () { return api('keep-add', name); });
		});
		tasks.push(function () { return api('set', 'enabled', imp.config.enabled ? '1' : '0'); });
		return runSequential(tasks).then(function () {
			// Force the next scan to re-evaluate everything after the package
			// cache invalidations performed by the config sets above.
			return Promise.all([
				refreshStatus(true), loadRules(true), loadAppsAndProcesses(true), loadKeep(true)
			]);
		}).then(function () {
			return { backupPath: backupPath, rules: imp.rules.length, apps: imp.apps.length, keep: imp.keep.length };
		}).catch(function (e) {
			if (wasEnabled) {
				return api('set', 'enabled', '1').catch(function () {}).then(function () { throw e; });
			}
			throw e;
		});
	}

	function buildImportSheet() {
		var html = sheetHead('upload', '导入配置', '导入导出的 JSON 备份；会替换当前规则、应用规则、不清理名单和清理方式', '');
		html += '<div class="callout warn" style="margin-top:12px">' + ic('alert') +
			'<p><b>导入前</b>会自动备份当前配置，并暂停自动清理；全部写入完成后按备份中的总开关状态恢复。导入失败时会尽量恢复原来的总开关状态。</p></div>';
		html += '<label class="import-file-box"><span>从文件选择 JSON</span><input id="importFile" type="file" accept=".json,application/json"></label>';
		html += '<textarea id="importText" class="import-text" placeholder="也可以直接粘贴导出的 JSON 内容" spellcheck="false">' + esc(S.importText || '') + '</textarea>';
		html += '<p class="full-selection-note" id="importSource">尚未选择文件或粘贴内容</p>';
		html += '<div class="sheet-actions"><button type="button" class="btn secondary" data-action="close-sheet">取消</button>' +
			'<button type="button" class="btn primary" id="btnImportStart">' + ic('upload') + '<span>导入并替换</span></button></div>';
		return html;
	}

	function openImportSheet() {
		S.importText = '';
		showSheet('importConfig');
	}

	function buildBackupSheet(r) {
		var html = sheetHead('download', '配置已导出', '包含总开关、模式、清理方式、逐条规则范围、应用规则与不清理名单', '');
		html += '<div class="sheet-section"><h3 class="sheet-section-title">文件位置</h3>';
		if (r.sdcard) {
			html += '<div class="path-box">' + esc(r.sdcard) + '</div>';
		} else {
			html += '<div class="callout warn" style="margin-top:0">' + ic('alert') + '<p><b>共享存储不可写</b><br>请使用下面的内部备份路径（需要 root 文件管理器读取）。</p></div>';
		}
		html += '<div class="path-box">' + esc(r.path || '（未返回路径）') + '</div>' +
			'<p class="sheet-note">还原默认规则前会自动生成同样的备份。备份是纯文本 JSON，不会上传到任何地方。</p></div>' +
			'<div class="sheet-actions"><button type="button" class="btn primary" data-action="close-sheet">完成</button></div>';
		return html;
	}

	function fmtBytes(bytes) {
		var n = Math.max(0, toInt(bytes, 0));
		if (n < 1024) return n + ' B';
		if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
		return (n / 1048576).toFixed(2) + ' MB';
	}

	function buildLogsExportSheet(r) {
		var html = sheetHead('download', '日志已导出', '详细 / 简洁 / 已清除进程三种视图，附看门狗诊断日志', '');
		html += '<div class="sheet-section"><h3 class="sheet-section-title">文件位置</h3>';
		if (r.sdcard) {
			html += '<div class="path-box">' + esc(r.sdcard) + '</div>';
		} else {
			html += '<div class="callout warn" style="margin-top:0">' + ic('alert') + '<p><b>共享存储不可写</b><br>请使用下面的内部路径（需要 root 文件管理器读取）。</p></div>';
		}
		html += '<div class="path-box">' + esc(r.path || '（未返回路径）') + '</div>' +
			'<p class="sheet-note">包含：详细日志 ' + fmtBytes(r.detail_bytes) + ' · 简洁日志 ' + fmtBytes(r.simple_bytes) +
			' · 已清除进程 ' + fmtBytes(r.cleaned_bytes) + '。文件为 UTF-8 纯文本，不含账号、密码或网络请求。</p></div>' +
			'<div class="sheet-actions"><button type="button" class="btn primary" data-action="close-sheet">完成</button></div>';
		return html;
	}

	function guideSection(title, items) {
		var html = '<div class="sheet-section"><h3 class="sheet-section-title">' + esc(title) + '</h3><ul class="guide-list">';
		items.forEach(function (item) { html += '<li>' + item + '</li>'; });
		return html + '</ul></div>';
	}

	function buildGuideSheet() {
		var html = sheetHead('info', '使用说明', '按需查看，随时可从这里回来', '');
		html += '<div class="callout info">' + ic('info') +
			'<p><b>建议顺序</b><br>先确认清理中心的总开关和轮询方式，再在规则名单或进程页指定目标，最后查看监控日志确认结果。</p></div>';
		html += guideSection('五个页面', [
			'<b>清理中心</b>：总开关、深度省电 / 均衡 / 自定义轮询、保守模式与立即清理。',
			'<b>进程</b>：按“全部 / 应用 / 原生 / 内核”分类；点应用进程打开详情；原生和内核只读。',
			'<b>规则名单</b>：进程规则支持完全 / 模糊匹配和主 / 子范围；应用规则有独立开关；另有不清理名单。',
			'<b>工具测试</b>：测试进程、按 PID 清理、导入 / 导出、热重载与完全模式。',
			'<b>监控日志</b>：CPU / 内存曲线、详细 / 简洁 / 已清除日志和导出。'
		]);
		html += guideSection('自动清理', [
			'自动清理按“普通清理 / 深度清理 / 按规则”工作；系统保护名单优先于普通 / 深度清理。',
			'普通只处理用户安装的应用，深度清理扩大到未被保护的系统应用；按规则模式由启用的规则决定。',
			'不清理名单只影响普通 / 深度；按规则模式仍按规则处理。',
			'同一进程名在短时间内反复出现会自动降温：30 秒起逐次翻倍，最高 10 分钟；手动清理不受这个限制。',
			'总开关关闭后自动清理停止，但手动清理仍可使用。'
		]);
		html += guideSection('进程页与完全模式', [
			'进程页的“全部”包含应用、原生服务和内核线程；“应用”分类保留应用规则、详情和手动清理。',
			'原生 / 内核进程在进程页只读；需要手动结束请进入“工具测试 → 完全模式”。',
			'完全模式必须连续确认，可处理受保护、原生和 root 进程；它忽略保护名单和不清理名单，可能导致系统异常或无法开机。',
			'完全模式列表打开时显示 20 条，“查看更多”每次增加 50 条，直到全部显示；搜索时也从 20 条匹配结果开始。',
			'没有命令行的内核线程不会出现在完全模式列表中（进程页可以查看它们）。'
		]);
		html += guideSection('轮询与功耗', [
			'深度省电每 10 秒、均衡高效每 5 秒；自定义可按时 / 分 / 秒设置，或在全 0 时用 0.1–0.9 秒亚秒滑条。',
			'轮询越短，CPU 和耗电越高；建议先用默认模式观察监控页。',
			'自动轮询主要检查新增 PID，并保留定期全量扫描；息屏后停止亮屏轮询，每 30 分钟最多唤醒 5 秒做一次有预算的检查。'
		]);
		html += guideSection('遇到问题', [
			'先运行自检、查看日志，再尝试热重载；仍异常时导出日志。',
			'规则未命中、系统保护、不清理名单或冷却都会让自动清理跳过；可在日志中确认原因。',
			'进程页的原生和内核项只读，不能在此结束；完全模式才是手动处理任意进程的入口。'
		]);
		html += '<p class="sheet-note">之后可随时从清理中心标题旁“使用说明”或右上角 ⓘ 打开本说明。</p>';
		html += '<div class="sheet-actions"><button type="button" class="btn primary" data-action="close-sheet">' + ic('check') + '<span>开始使用</span></button></div>';
		return html;
	}

	function openGuideSheet() {
		showSheet('guide');
	}

	function markGuideSeen() {
		if (S.status) S.status.guide_seen = '1';
		return api('guide-seen').catch(function () {});
	}

	function showFirstRunDialog() {
		confirmDialog({
			title: '首次使用提示',
			text: '自动清理会按你选择的保守模式工作。\n\n建议先了解清理设置与完全模式；不确定时可用“按规则”或关闭总开关。\n\n之后可随时在清理中心或右上角 ⓘ 打开使用说明。',
			cancelLabel: '跳过',
			confirmLabel: '查看使用说明',
			onConfirm: openGuideSheet
		});
	}

	function maybeShowFirstRunGuide() {
		if (!S.ready || S.guidePrompted) return;
		var st = S.status || {};
		if (st.guide_seen !== '0' || S.sheet) return;
		if (!$('#dialog').hidden) return;
		S.guidePrompted = true;
		markGuideSeen().then(function () { showFirstRunDialog(); });
	}

	function buildModuleInfoSheet() {
		var st = S.status || {};
		var html = sheetHead('shield', '进程哨兵', 'v' + esc(MODULE_VERSION) + ' · 作者 ' + esc(MODULE_AUTHOR), '');
		html += '<div class="callout info" style="margin-top:14px">' + ic('info') +
			'<p><b>简介</b><br>进程哨兵把功耗放在第一位：只在规则明确命中时清理，不为“杀空后台”反复唤醒系统。' +
			'它用单看门狗管理秒级轮询、息屏休眠与短脉冲，让清理结果可见、可控、可回溯。</p></div>';
		html += '<div class="sheet-section"><h3 class="sheet-section-title">核心特性</h3><div class="check-list">' +
			'<div class="check-item"><span class="check-icon">' + ic('check') + '</span><div class="check-copy"><b>精细范围</b><span>进程规则逐条标定主进程 / 子进程，运行中也可改范围；应用规则有独立开关与各自范围，暂停时保留配置。</span></div></div>' +
			'<div class="check-item"><span class="check-icon">' + ic('check') + '</span><div class="check-copy"><b>功耗优先</b><span>单看门狗、无 worker；息屏停止轮询，每 30 分钟最多唤醒 5 秒执行一次有硬预算的清理。</span></div></div>' +
			'<div class="check-item"><span class="check-icon">' + ic('check') + '</span><div class="check-copy"><b>可靠重载</b><span>热重载直接结束旧进程组并启动新看门狗，更换 PID 的同时回收旧 inotifyd 与回调残留。</span></div></div>' +
			'<div class="check-item"><span class="check-icon">' + ic('check') + '</span><div class="check-copy"><b>可观测</b><span>自检展示今日清除数、规则数、运行时间与内存/CPU；支持规则清空、JSON 备份和三种日志导出。</span></div></div>' +
			'</div></div>';
		html += '<div class="sheet-section"><h3 class="sheet-section-title">当前运行</h3>' +
			'<div class="app-tags">' +
			'<span class="tag ' + (st.enabled === '1' ? 'primary' : '') + '">总开关' + (st.enabled === '1' ? '开启' : '关闭') + '</span>' +
			'<span class="tag ' + (st.running === '1' ? 'primary' : '') + '">' + (st.running === '1' ? '看门狗运行中' : '看门狗未运行') + '</span>' +
			'<span class="tag">' + esc(MODE_LABEL[st.mode] || '深度省电') + '</span>' +
			'<span class="tag">规则 ' + toInt(st.rules_active, 0) + ' / ' + toInt(st.rules_total, 0) + '</span>' +
			'<span class="tag">应用规则 ' + (st.apps_enabled === undefined ? toInt(st.apps_selected, 0) : toInt(st.apps_enabled, 0)) + ' / ' + toInt(st.apps_selected, 0) + '</span>' +
			'</div>' +
			'<p class="sheet-note">模块 ID：process_sentinel · 不挂载系统文件、不使用元模块。作者：' + esc(MODULE_AUTHOR) + ' · Miuix 风格 WebUI。</p></div>';
		html += '<div class="sheet-actions"><button type="button" class="btn secondary" data-action="guide-open">' + ic('info') + '<span>使用说明</span></button>' +
			'<button type="button" class="btn primary" data-action="close-sheet">' + ic('check') + '<span>完成</span></button></div>';
		return html;
	}

	function buildReloadProgressSheet() {
		var slow = !!(S.sheet && S.sheet.slow);
		var html = sheetHead('refresh', '正在热重载看门狗', slow ? '耗时比预期长，仍在等待看门狗响应' : '正在结束旧进程树并启动新看门狗', '');
		html += '<div class="empty" style="margin-top:16px">' +
			(slow ? ic('info') : '<span class="spinner"></span>') +
			'<b>' + (slow ? '仍在重载' : '请稍候') + '</b>' +
			'<span>' + (slow ? '如果长时间没有结果，可以关闭面板后用自检页面检查看门狗状态。' :
				'旧看门狗和 inotifyd 会被整体结束，新看门狗使用新的 PID；规则、应用和今日统计会保留。') + '</span></div>' +
			'<div class="sheet-actions"><button type="button" class="btn secondary" data-action="close-sheet">关闭面板</button></div>';
		return html;
	}

	function buildReloadErrorSheet() {
		var err = (S.sheet && S.sheet.error) || '热重载失败';
		var html = sheetHead('alert', '热重载未完成', '看门狗状态未确认', '');
		html += '<div class="callout error" style="margin-top:14px">' + ic('alert') + '<p><b>错误信息</b><br>' + esc(err) + '</p></div>' +
			'<p class="sheet-note">可以重新尝试热重载，或先运行自检查看当前看门狗状态。今日统计与规则不会因失败被清除。</p>' +
			'<div class="sheet-actions">' +
			'<button type="button" class="btn secondary" data-action="selfcheck-open">' + ic('shield') + '<span>运行自检</span></button>' +
			'<button type="button" class="btn primary" data-action="sheet-reload">' + ic('refresh') + '<span>重试</span></button>' +
			'</div>';
		return html;
	}

	function buildReloadSheet(r) {
		var enabled = r.enabled === '1';
		var oldPid = r.old_pid || '';
		var newPid = r.new_pid || '';
		var html = sheetHead('refresh', enabled ? '热重载完成' : '看门狗已停止', enabled ?
			'看门狗 PID 已变化，旧进程树已清理' : '总开关已关闭，没有启动新的看门狗', '');
		html += '<div class="check-list">' +
			'<div class="check-item"><span class="check-icon">' + ic('check') + '</span><div class="check-copy"><b>旧看门狗已退出</b><span>' +
			(oldPid ? '旧 PID ' + esc(oldPid) + ' 已结束' : '此前没有运行中的看门狗') + '</span></div></div>' +
			'<div class="check-item"><span class="check-icon ' + (enabled ? '' : 'warn') + '">' + ic(enabled ? 'check' : 'alert') + '</span><div class="check-copy"><b>' +
			(enabled ? '新看门狗已启动' : '未启动新看门狗') + '</b><span>' +
			(enabled ? '新 PID ' + esc(newPid) + '，与旧 PID 不同' : '打开总开关后会自动启动') + '</span></div></div>' +
			'<div class="check-item"><span class="check-icon">' + ic('check') + '</span><div class="check-copy"><b>旧进程残留已清理</b><span>发现并清理 ' +
			toInt(r.residue, 0) + ' 个残留子进程；信号正常退出的旧看门狗不计入残留数</span></div></div>' +
			'<div class="check-item"><span class="check-icon">' + ic('check') + '</span><div class="check-copy"><b>配置与今日统计已保留</b><span>规则、应用选择、模式、今日清除数量不受重载影响</span></div></div>' +
			'</div>' +
			'<div class="sheet-actions">' +
			'<button type="button" class="btn secondary" data-action="selfcheck-open">' + ic('shield') + '<span>运行自检</span></button>' +
			'<button type="button" class="btn primary" data-action="close-sheet">' + ic('check') + '<span>完成</span></button>' +
			'</div>';
		return html;
	}

	function fillPickList() {
		var box = $('#pickList');
		if (!box) return;
		var qtext = S.pickQuery.trim().toLowerCase();
		var used = {};
		S.rules.forEach(function (r) { used[r.name] = true; });
		var counts = {};
		S.processes.forEach(function (p) {
			if (p.protectedFlag) return;
			if (used[p.name]) return;
			counts[p.name] = (counts[p.name] || 0) + 1;
		});
		var names = Object.keys(counts).filter(function (n) {
			return !qtext || n.toLowerCase().indexOf(qtext) >= 0;
		}).sort(collator.compare);
		if (!names.length) {
			box.innerHTML = emptyHtml('search', '没有可添加的进程', '当前运行进程都已经有规则，或没有匹配搜索的名称。');
			return;
		}
		var html = '';
		names.forEach(function (name) {
			html += '<button type="button" class="pick-item" data-pick-name="' + esc(name) + '">' +
				'<span class="pick-name">' + esc(name) + '</span><span class="pick-meta">' + counts[name] + ' 个进程</span></button>';
		});
		box.innerHTML = html;
	}

	function fillAppPicker() {
		var box = $('#pickAppList');
		if (!box) return;
		if (!S.appsLoaded) {
			box.innerHTML = skeletonRows(5);
			return;
		}
		var q = S.pickAppQuery.trim().toLowerCase();
		var apps = S.installed.filter(function (a) {
			return !a.locked && !S.selected.has(a.pkg);
		}).map(function (a) {
			return { pkg: a.pkg, label: appLabel(a.pkg), type: a.type };
		}).filter(function (a) {
			return !q || a.label.toLowerCase().indexOf(q) >= 0 || a.pkg.toLowerCase().indexOf(q) >= 0;
		});
		apps.sort(function (a, b) { return collator.compare(a.label, b.label) || a.pkg.localeCompare(b.pkg); });
		if (!apps.length) {
			box.innerHTML = emptyHtml('apps', '没有可添加的应用', S.installed.length ? '所有可加入的应用都已经有应用规则。' : '还没有读取到应用列表。');
			return;
		}
		var html = '';
		apps.forEach(function (a) {
			html += '<button type="button" class="pick-item" data-pick-app="' + esc(a.pkg) + '">' +
				'<span class="pick-app-name">' + esc(a.label) + '</span>' +
				'<span class="pick-meta">' + esc(a.pkg) + '</span></button>';
		});
		box.innerHTML = html;
	}

	function requestFullMode() {
		confirmDialog({
			title: '完全模式 · 第一次确认',
			text: '完全模式只允许手动执行，不会加入自动清理。它可以结束任意进程，包括系统、原生、root、桌面、管理器和模块相关进程，可能导致设备立即重启、数据丢失、系统功能异常或无法操作。',
			confirmLabel: '我已了解，继续',
			danger: true,
			onConfirm: function () {
				confirmDialog({
					title: '完全模式 · 第二次确认',
					text: '下一步只加载进程列表，不会自动清理；你需要自己勾选目标并再次确认。免责声明：任何进程（含系统保护、原生、root 进程）都可能被结束，风险与后果由使用者自行承担。',
					confirmLabel: '进入完全模式',
					danger: true,
					onConfirm: openFullPicker
				});
			}
		});
	}

	function fullProcessLabel(name) {
		name = String(name || '');
		if (name.charAt(0) !== '/') return name;
		var slash = name.lastIndexOf('/');
		if (slash < 0 || slash === name.length - 1) return name;
		return name.slice(slash + 1);
	}

	function loadFullProcesses() {
		if (S.fetch.full) return Promise.resolve();
		S.fetch.full = true;
		return api('processes', 'full').then(function (text) {
			var list = [];
			String(text || '').split(/\r?\n/).forEach(function (line) {
				if (!line) return;
				var p = line.split('\t');
				if (p.length < 6) return;
				list.push({
					pid: p[0], uid: p[1], isMain: p[2] === '1', name: p[3],
					protectedFlag: p[4] === '1', start: p[5]
				});
			});
			list.sort(function (a, b) {
				var c = collator.compare(fullProcessLabel(a.name), fullProcessLabel(b.name));
				return c || collator.compare(a.name, b.name) || (parseInt(a.pid, 10) - parseInt(b.pid, 10));
			});
			S.fullProcesses = list;
			S.fullLoaded = true;
		}).then(function () { S.fetch.full = false; }, function (e) {
			S.fetch.full = false;
			throw e;
		});
	}

	function openFullPicker() {
		var btn = $('#btnFullMode');
		var oldHtml = btn ? btn.innerHTML : '';
		var wasDisabled = btn ? btn.disabled : false;
		if (btn) { btn.dataset.busy = '1'; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span><span>读取进程…</span>'; }
		return loadFullProcesses().then(function () {
			S.fullSelected = new Map();
			S.fullQuery = '';
			S.fullLimit = 20;
			showSheet('fullPicker');
		}).catch(toastError).then(function () {
			if (btn && btn.isConnected) {
				btn.innerHTML = oldHtml;
				btn.disabled = wasDisabled;
				delete btn.dataset.busy;
			}
		});
	}

	function fullSelectedCount() { return S.fullSelected.size; }

	function updateFullCleanButton() {
		var btn = $('#btnFullClean');
		var count = fullSelectedCount();
		if (btn) {
			btn.disabled = count === 0;
			btn.innerHTML = ic('alert') + '<span>清理所选（' + count + '）</span>';
		}
		var summary = $('#fullSelectedSummary');
		if (summary) summary.textContent = '已选择 ' + count + ' 个进程；提交后会再次确认';
	}

	function filterFullProcesses() {
		var q = S.fullQuery.trim().toLowerCase();
		return S.fullProcesses.filter(function (p) {
			var label = fullProcessLabel(p.name).toLowerCase();
			return !q || p.name.toLowerCase().indexOf(q) >= 0 || label.indexOf(q) >= 0 || p.pid.indexOf(q) >= 0 || p.uid.indexOf(q) >= 0;
		});
	}

	function fillFullProcessList() {
		var box = $('#fullProcList');
		if (!box) return;
		var rows = filterFullProcesses();
		var limit = Math.min(rows.length, Math.max(20, S.fullLimit || 20));
		var shown = rows.slice(0, limit);
		var html = '';
		shown.forEach(function (p) {
			var checked = S.fullSelected.has(p.pid) ? ' checked' : '';
			var tags = '';
			if (p.protectedFlag) tags += '<span class="tag warn">受保护</span>';
			if (p.uid === '0') tags += '<span class="tag error">root</span>';
			if (p.name.charAt(0) === '/') tags += '<span class="tag">路径</span>';
			var label = fullProcessLabel(p.name);
			html += '<label class="full-proc-row">' +
				'<input type="checkbox" data-full-pid="' + esc(p.pid) + '"' + checked + '>' +
				'<span class="full-proc-main"><span class="full-proc-name">' + esc(label) + '</span>' +
				'<span class="full-proc-meta">PID ' + esc(p.pid) + ' · UID ' + esc(p.uid) + ' · 启动 ' + esc(p.start) +
				(label !== p.name ? ' · ' + esc(p.name) : '') + '</span></span>' +
				tags + '</label>';
		});
		if (!rows.length) {
			box.innerHTML = emptyHtml('search', '没有匹配的进程', '换一个名称、PID 或 UID 搜索。');
		} else {
			box.innerHTML = html;
		}
		var note = $('#fullProcNote');
		if (note) note.textContent = '共 ' + S.fullProcesses.length + ' 个可读进程' +
			(rows.length !== S.fullProcesses.length ? (' · 匹配 ' + rows.length + ' 个') : '') +
			' · 已显示 ' + shown.length + ' 个。';
		var more = $('#btnFullMore');
		if (more) {
			more.hidden = rows.length <= limit;
			more.setAttribute('aria-label', more.hidden ? '没有更多进程' : '查看更多进程，还有 ' + (rows.length - limit) + ' 个');
		}
		updateFullCleanButton();
	}

	function buildFullPickerSheet() {
		var html = sheetHead('alert', '完全模式（手动）', '只处理你亲手勾选的进程；不会自动运行', 'danger');
		html += '<div class="callout error full-disclaimer">' + ic('alert') +
			'<p><b>免责声明：</b>可结束任意进程，包括系统、原生、root、桌面、管理器以及模块自身相关进程。可能导致设备立即重启、数据丢失、系统功能异常或无法操作。风险与后果由使用者承担。</p></div>';
		html += '<label class="search-box pick-search" style="margin-top:8px">' + ic('search') +
			'<input id="fullSearch" type="search" inputmode="search" autocomplete="off" placeholder="搜索进程名 / 路径 / PID / UID" value="' + esc(S.fullQuery) + '">' +
			'</label><p class="full-selection-note" id="fullProcNote"></p><div id="fullProcList" class="full-proc-list"></div>' +
			'<button type="button" class="btn ghost full" id="btnFullMore" data-action="full-more" hidden>查看更多</button>' +
			'<p class="full-selection-note" id="fullSelectedSummary">已选择 0 个进程；提交后会再次确认</p>';
		html += '<div class="sheet-actions"><button type="button" class="btn secondary" data-action="close-sheet">取消</button>' +
			'<button type="button" class="btn danger-fill" id="btnFullClean" data-action="full-clean-selected" disabled>' + ic('alert') + '<span>清理所选（0）</span></button></div>';
		return html;
	}

	function runFullClean() {
		var items = Array.from(S.fullSelected.values());
		if (!items.length) return Promise.resolve();
		var args = ['full-clean'];
		items.forEach(function (p) { args.push(p.pid + ':' + p.start + ':' + p.uid); });
		return withBusy($('#btnFullClean'), function () {
			return api.apply(null, args).then(function (text) {
				var r = parseKV(text);
				toast('已提交 ' + (r.scheduled || items.length) + ' 个目标；独立助手会再次校验 PID 启动时间与 UID', 'good', 4200);
				closeSheet();
			});
		});
	}

	function askFullClean() {
		if (!S.fullSelected.size) return;
		confirmDialog({
			title: '执行完全模式清理？',
			text: '即将结束你选中的 ' + S.fullSelected.size + ' 个进程。此操作包含系统/原生/root 进程时可能导致设备重启或无法操作；没有撤销，风险由使用者承担。',
			confirmLabel: '确认执行',
			danger: true,
			onConfirm: runFullClean
		});
	}

	function buildKeepPickerSheet() {
		var html = sheetHead('shield', '选择不清理进程', '点一个当前运行的进程名加入名单；名单只对普通/深度清理生效', '');
		html += '<label class="search-box pick-search" style="margin-top:8px">' + ic('search') +
			'<input id="pickKeepSearch" type="search" inputmode="search" autocomplete="off" placeholder="搜索进程名" value="' + esc(S.keepQuery) + '">' +
			'</label><div id="pickKeepList" class="pick-list"></div>';
		html += '<div class="sheet-actions"><button type="button" class="btn secondary" data-action="close-sheet">' + ic('check') + '<span>完成</span></button></div>';
		return html;
	}

	function fillKeepPicker() {
		var box = $('#pickKeepList');
		if (!box) return;
		var qtext = S.keepQuery.trim().toLowerCase();
		var counts = {};
		S.processes.forEach(function (p) {
			if (p.protectedFlag || S.keep.has(p.name)) return;
			counts[p.name] = (counts[p.name] || 0) + 1;
		});
		var names = Object.keys(counts).filter(function (n) {
			return !qtext || n.toLowerCase().indexOf(qtext) >= 0;
		}).sort(collator.compare);
		if (!names.length) {
			box.innerHTML = emptyHtml('search', '没有可添加的进程', '当前运行的应用进程都已在名单中，或没有匹配搜索的名称。');
			return;
		}
		var html = '';
		names.forEach(function (name) {
			html += '<button type="button" class="pick-item" data-pick-keep="' + esc(name) + '">' +
				'<span class="pick-name">' + esc(name) + '</span><span class="pick-meta">' + counts[name] + ' 个进程</span></button>';
		});
		box.innerHTML = html;
	}

	function openKeepPicker(btn) {
		return withBusy(btn, function () {
			var ready = S.appsLoaded ? refreshProcesses(true, false) : loadAppsAndProcesses(true);
			return ready.then(function () {
				S.keepQuery = '';
				showSheet('keepPicker');
			});
		});
	}

	function buildAppPickerSheet() {
		var html = sheetHead('apps', '添加应用规则', '选择应用后会创建一条新的应用规则', '');
		html += '<label class="search-box pick-search">' + ic('search') +
			'<input id="pickAppSearch" type="search" inputmode="search" autocomplete="off" placeholder="搜索应用名或包名" value="' + esc(S.pickAppQuery) + '">' +
			'</label><div id="pickAppList" class="pick-list"></div>';
		return html;
	}

	function openAppPicker() {
		S.pickAppQuery = '';
		showSheet('appPicker');
		if (!S.appsLoaded) {
			loadAppsAndProcesses(true).then(function () {
				if (S.sheet && S.sheet.type === 'appPicker') renderSheet(true);
			});
		}
	}

	function buildPickSheet() {
		var html = sheetHead('rule-list', '从运行中的进程选择', '点一个进程名填入规则输入框，不会直接添加', '');
		html += '<label class="search-box pick-search" style="margin-top:8px">' + ic('search') +
			'<input id="pickSearch" type="search" inputmode="search" autocomplete="off" placeholder="搜索进程名" value="' + esc(S.pickQuery) + '">' +
			'</label><div id="pickList" class="pick-list"></div>';
		return html;
	}

	function renderSheet(keepScroll) {
		var body = $('#sheetBody');
		if (!body) return;
		if (!S.sheet) {
			body.innerHTML = '';
			return;
		}
		var top = body.scrollTop;
		var html = '';
		switch (S.sheet.type) {
			case 'app': html = buildAppSheet(S.sheet.pkg); break;
			case 'ruleScope': html = buildRuleScopeSheet(S.sheet.id); break;
			case 'selfcheck': html = buildSelfcheckSheet(); break;
			case 'backup': html = buildBackupSheet(S.sheet.result || {}); break;
			case 'logsExport': html = buildLogsExportSheet(S.sheet.result || {}); break;
			case 'moduleInfo': html = buildModuleInfoSheet(); break;
			case 'guide': html = buildGuideSheet(); break;
			case 'reloadResult': html = buildReloadSheet(S.sheet.result || {}); break;
			case 'reloadProgress': html = buildReloadProgressSheet(); break;
			case 'reloadError': html = buildReloadErrorSheet(); break;
			case 'pickProcess': html = buildPickSheet(); break;
			case 'appPicker': html = buildAppPickerSheet(); break;
			case 'keepPicker': html = buildKeepPickerSheet(); break;
			case 'fullPicker': html = buildFullPickerSheet(); break;
			case 'importConfig': html = buildImportSheet(); break;
			default: html = '';
		}
		body.innerHTML = html;
		if (S.sheet.type === 'appPicker') {
			fillAppPicker();
			var appPickInput = $('#pickAppSearch');
			if (appPickInput) {
				appPickInput.addEventListener('input', function () {
					S.pickAppQuery = appPickInput.value || '';
					fillAppPicker();
				});
			}
		}
		if (S.sheet.type === 'pickProcess') {
			fillPickList();
			var input = $('#pickSearch');
			if (input) {
				input.addEventListener('input', function () {
					S.pickQuery = input.value || '';
					fillPickList();
				});
			}
		}
		if (S.sheet.type === 'keepPicker') {
			fillKeepPicker();
			var keepPickInput = $('#pickKeepSearch');
			if (keepPickInput) {
				keepPickInput.addEventListener('input', function () {
					S.keepQuery = keepPickInput.value || '';
					fillKeepPicker();
				});
			}
		}
		if (S.sheet.type === 'fullPicker') {
			fillFullProcessList();
			var fullSearch = $('#fullSearch');
			if (fullSearch) {
				fullSearch.addEventListener('input', function () {
					S.fullQuery = fullSearch.value || '';
					S.fullLimit = 20;
					fillFullProcessList();
				});
			}
			var fullList = $('#fullProcList');
			if (fullList) {
				fullList.addEventListener('change', function (e) {
					var cb = e.target.closest && e.target.closest('[data-full-pid]');
					if (!cb) return;
					var pid = cb.getAttribute('data-full-pid');
					var proc = null;
					for (var i = 0; i < S.fullProcesses.length; i++) {
						if (S.fullProcesses[i].pid === pid) { proc = S.fullProcesses[i]; break; }
					}
					if (!proc) return;
					if (cb.checked) S.fullSelected.set(pid, proc); else S.fullSelected.delete(pid);
					updateFullCleanButton();
				});
			}
			var fullMore = $('#btnFullMore');
			if (fullMore) {
				fullMore.addEventListener('click', function () {
					S.fullLimit = Math.max(20, S.fullLimit || 20) + 50;
					fillFullProcessList();
				});
			}
		}
		if (S.sheet.type === 'importConfig') {
			var importFile = $('#importFile');
			var importText = $('#importText');
			var importSource = $('#importSource');
			if (importFile) {
				importFile.addEventListener('change', function () {
					var file = importFile.files && importFile.files[0];
					if (!file) return;
					var reader = new FileReader();
					reader.onload = function () {
						S.importText = String(reader.result || '');
						if (importText) importText.value = S.importText;
						if (importSource) importSource.textContent = '已读取文件：' + file.name;
					};
					reader.onerror = function () {
						if (importSource) importSource.textContent = '读取文件失败，可以改用粘贴 JSON';
					};
					reader.readAsText(file);
				});
			}
			if (importText) {
				importText.addEventListener('input', function () {
					S.importText = importText.value || '';
					if (importSource) importSource.textContent = S.importText ? '已输入 JSON（尚未验证）' : '尚未选择文件或粘贴内容';
				});
			}
			var importStart = $('#btnImportStart');
			if (importStart) {
				importStart.addEventListener('click', function () {
					var text = S.importText || '';
					if (!text.trim()) {
						if (importSource) importSource.textContent = '请先选择 JSON 文件或粘贴内容';
						return;
					}
					withBusy(importStart, function () {
						return loadAppsAndProcesses(true).then(function () {
							return runConfigImport(text);
						}).then(function (r) {
							closeSheet();
							toast('配置已导入：' + r.rules + ' 条进程规则、' + r.apps + ' 条应用规则、' + r.keep + ' 个不清理进程', 'good', 4200);
						});
					});
				});
			}
		}
		body.scrollTop = keepScroll ? top : 0;
	}

	var selfcheckBusy = false;

	function createTestProcesses(btn) {
		var input = $('#testProcName');
		var base = input ? input.value.trim() : '';
		if (validateTestProcBase(base)) {
			toast('基础名不能为空，也不能包含 /、: 或控制字符', 'error');
			return;
		}
		var main = !!($('#testProcMain') && $('#testProcMain').checked);
		var child = !!($('#testProcChild') && $('#testProcChild').checked);
		if (!main && !child) {
			toast('主进程和子进程至少选择一种', 'error');
			return;
		}
		withBusy(btn, function () {
			return api('test-proc', 'add', base, main ? '1' : '0', child ? '1' : '0').then(function (text) {
				var r = parseKV(text);
				toast('已创建 ' + toInt(r.test_procs, 0) + ' 个测试进程（15 分钟内有效）', 'good', 3200);
				return refreshStatus(true);
			});
		});
	}

	function stopTestProcesses(btn) {
		withBusy(btn, function () {
			return api('test-proc', 'stop').then(function (text) {
				var r = parseKV(text);
				toast('已结束 ' + toInt(r.stopped, 0) + ' 个测试进程', 'good');
				return refreshStatus(true);
			});
		});
	}

	function openModuleInfo() {
		showSheet('moduleInfo');
	}

	function exportLogs(btn) {
		return withBusy(btn, function () {
			return api('export-logs').then(function (text) {
				showSheet('logsExport', { result: parseKV(text) });
			});
		});
	}

	function openSelfcheck() {
		S.selfcheck.loading = true;
		S.selfcheck.error = '';
		showSheet('selfcheck');
		refreshSelfcheck();
	}

	function refreshSelfcheck() {
		if (selfcheckBusy) return;
		selfcheckBusy = true;
		S.selfcheck.loading = true;
		S.selfcheck.error = '';
		if (S.sheet && S.sheet.type === 'selfcheck') renderSheet(true);
		Promise.all([api('status'), api('doctor')]).then(function (res) {
			S.statusAt = Date.now();
			applyStatus(parseKV(res[0]));
			S.doctor = parseKV(res[1]);
			S.selfcheck.error = '';
			S.selfcheck.at = Date.now();
		}).catch(function (e) {
			S.selfcheck.error = errorText(e);
		}).then(function () {
			selfcheckBusy = false;
			S.selfcheck.loading = false;
			if (S.sheet && S.sheet.type === 'selfcheck') renderSheet(true);
		});
	}

	/* ------------------------------------------------------------------ */
	/* Page and control handlers                                           */
	/* ------------------------------------------------------------------ */

	// Visual tab switch only: DOM nodes already exist for all three pages, so
	// this is synchronous and does not trigger any root command or large
	// re-render. Data loading is kicked off separately, after the paint.
	function paintPage(page, initial) {
		if (page !== 'clean' && page !== 'apps' && page !== 'rules' && page !== 'tools' && page !== 'logs') return;
		S.page = page;
		$$('.page').forEach(function (el) {
			el.hidden = el.getAttribute('data-page') !== page;
		});
		$$('#navbar .nav-item').forEach(function (btn) {
			var on = btn.getAttribute('data-page') === page;
			btn.classList.toggle('active', on);
			if (on) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
		});
		try { window.localStorage.setItem('process_sentinel_page', page); } catch (e) {}
		if (!initial) window.scrollTo(0, 0);
	}

	function loadPageData(page) {
		if (!S.ready) return;
		if (page === 'apps') {
			if (!S.appsLoaded) {
				renderAppList();
				loadAppsAndProcesses(true);
			} else {
				// Keep the cached list on screen; refresh in the background.
				refreshProcesses(true);
				ensureLabelsForVisible(80);
			}
		} else if (page === 'rules') {
			if (!S.rulesLoaded) loadRules(true);
			if (!S.appsLoaded) {
				renderRuleApps();
				loadAppsAndProcesses(true);
			}
			ensureLabelsForVisible(80);
			if (!S.keepLoaded) loadKeep(true);
		} else if (page === 'tools') {
			refreshStatus(true);
		} else if (page === 'logs') {
			// renderLogs skips rebuilding when the visible data is unchanged.
			renderLogs();
			refreshLogs(true);
			loadResourceHistory();
		}
	}

	function setPage(page, initial) {
		if (page !== 'clean' && page !== 'apps' && page !== 'rules' && page !== 'tools' && page !== 'logs') return;
		if (!initial && page === S.page) return;
		if (page !== 'rules' && S.ruleSelectActive) clearRuleSelection();
		paintPage(page, initial);
		loadPageData(page);
	}

	function changeMode(mode) {
		if (S.pendingMode) return;
		if (!S.status || S.status.mode === mode) return;
		S.pendingMode = true;
		api('set', 'mode', mode).then(function () {
			return refreshStatus(true);
		}).then(function () {
			if (S.sheet && S.sheet.type === 'app') renderSheet(true);
		}).catch(function (e) {
			toastError(e);
		}).then(function () {
			S.pendingMode = false;
		});
	}

	function changeCleanPreset(preset) {
		if (S.pendingCleanPreset || !S.status) return;
		if (preset !== 'normal' && preset !== 'deep' && preset !== 'rules') return;
		if (cleanPresetOf(S.status) === preset) return;
		var apply = function () {
			S.pendingCleanPreset = true;
			S.status.clean_preset = preset;
			applyStatus(S.status);
			return api('set', 'clean-preset', preset).then(function () {
				toast(preset === 'normal' ? '已启用普通清理' : (preset === 'deep' ? '已启用深度清理' : '已切换到按规则清理'),
					preset === 'deep' ? 'warn' : 'good');
				return refreshStatus(true);
			}).catch(function (e) {
				toastError(e);
				return refreshStatus(true);
			}).then(function () {
				S.pendingCleanPreset = false;
				if (S.status) applyStatus(S.status);
				if (S.sheet && S.sheet.type === 'selfcheck') renderSheet(true);
			});
		};
		if (preset === 'rules') {
			apply();
			return;
		}
		confirmDialog({
			title: preset === 'normal' ? '启用普通清理？' : '启用深度清理？',
			text: preset === 'normal'
				? '普通清理会自动清理所有用户安装的应用进程（保护名单除外），包括正在使用的应用。之后可随时切回按规则。'
				: '深度清理会自动清理用户应用以及未被保护名单保护的系统应用，可能导致系统组件重启或短暂异常；系统关键组件仍会跳过。',
			confirmLabel: preset === 'normal' ? '启用普通清理' : '启用深度清理',
			danger: preset === 'deep',
			onConfirm: apply
		});
	}

	function changeCleanTarget(target) {
		if (S.pendingCleanTarget || !S.status) return;
		if (target !== 'child' && target !== 'both') return;
		if (cleanPresetOf(S.status) === 'rules' || cleanTargetOf(S.status) === target) return;
		S.pendingCleanTarget = true;
		S.status.clean_target = target;
		applyStatus(S.status);
		api('set', 'clean-target', target).then(function () {
			return refreshStatus(true);
		}).catch(function (e) {
			toastError(e);
			return refreshStatus(true);
		}).then(function () {
			S.pendingCleanTarget = false;
			if (S.status) applyStatus(S.status);
		});
	}

	function updateCustomPollPreview(tenths) {
		var value = Math.max(1, Math.min(9, toInt(tenths, 5)));
		var ms = value * 100;
		setText('customPollValue', '每 ' + fmtPollSeconds(ms / 1000) + ' 秒 · 约每秒 ' + pollRateFromMs(ms) + ' 次');
		setText('customSubsecondValue', '每 ' + fmtPollSeconds(ms / 1000) + ' 秒 · 约每秒 ' + pollRateFromMs(ms) + ' 次');
		setText('customHint', '亮屏每 ' + fmtPollClock(ms / 1000));
	}

	function customFieldValues() {
		var hEl = $('#customHours'), mEl = $('#customMinutes'), sEl = $('#customSeconds');
		var h = Math.max(0, Math.min(23, toInt(hEl ? hEl.value : 0, 0)));
		var m = Math.max(0, Math.min(59, toInt(mEl ? mEl.value : 0, 0)));
		var s = Math.max(0, Math.min(59, toInt(sEl ? sEl.value : 0, 0)));
		if (hEl) hEl.value = String(h);
		if (mEl) mEl.value = String(m);
		if (sEl) sEl.value = String(s);
		return { h: h, m: m, s: s, totalMs: (h * 3600 + m * 60 + s) * 1000 };
	}

	function customFieldTotalMs() {
		var hEl = $('#customHours'), mEl = $('#customMinutes'), sEl = $('#customSeconds');
		return (Math.max(0, Math.min(23, toInt(hEl ? hEl.value : 0, 0))) * 3600 +
			Math.max(0, Math.min(59, toInt(mEl ? mEl.value : 0, 0))) * 60 +
			Math.max(0, Math.min(59, toInt(sEl ? sEl.value : 0, 0)))) * 1000;
	}

	function applyCustomDurationFields() {
		var totalMs = customFieldValues().totalMs;
		if (totalMs > 0) {
			setCustomPoll(totalMs);
		} else {
			var r = $('#customPollRange');
			setCustomPoll((r ? toInt(r.value, 5) : 5) * 100);
		}
	}

	function setCustomPoll(ms) {
		if (!validCustomMs(ms)) return;
		if (S.pendingMode) { S.customDeferred = ms; return; }
		if (S.status && S.status.mode === 'custom' && toInt(S.status.custom_ms, 0) === ms) return;
		S.pendingMode = true;
		S.customDragging = false;
		if (S.status) {
			S.status.mode = 'custom';
			S.status.custom_ms = String(ms);
			S.status.poll_interval = fmtPollSeconds(ms / 1000);
			applyStatus(S.status);
		}
		api('set', 'custom-ms', String(ms)).then(function () {
			return refreshStatus(true);
		}).catch(function (e) {
			toastError(e);
			return refreshStatus(true);
		}).then(function () {
			S.pendingMode = false;
			var next = S.customDeferred;
			S.customDeferred = null;
			if (next != null && next !== ms) setCustomPoll(next);
		});
	}

	function onMasterChange(input) {
		var want = input.checked;
		input.disabled = true;
		api('set', 'enabled', want ? '1' : '0').then(function () {
			return refreshStatus(true);
		}).then(function () {
			toast(want ? '自动清理已开启' : '自动清理已暂停，手动清理仍可用', want ? 'good' : '');
			if (S.page === 'apps') return refreshProcesses(true);
		}).catch(function (e) {
			toastError(e);
			return refreshStatus(true);
		}).then(function () {
			input.disabled = false;
		});
	}

	function onRuleToggle(input) {
		var id = input.getAttribute('data-rule-toggle');
		var enabled = input.checked;
		if (!id || S.pendingRule[id]) return;
		S.pendingRule[id] = true;
		input.disabled = true;
		api('rule-toggle', id, enabled ? '1' : '0').then(function () {
			delete S.pendingRule[id];
			return Promise.all([loadRules(true), refreshStatus(true)]);
		}).catch(function (e) {
			delete S.pendingRule[id];
			input.checked = !enabled;
			input.disabled = false;
			toastError(e);
			renderRules();
		});
	}

	function onRuleDelete(id) {
		var rule = null;
		S.rules.forEach(function (r) { if (r.id === id) rule = r; });
		if (!rule) return;
		confirmDialog({
			title: '删除这条规则？',
			text: (rule.mode === 'fuzzy' ? '模糊匹配' : '完全匹配') + ' · ' + rule.name +
				'\n删除后看门狗不再按这条规则清理进程，已清除的历史日志不受影响。',
			confirmLabel: '删除规则',
			danger: true,
			onConfirm: function () {
				S.pendingRule[id] = true;
				renderRules();
				return api('rule-delete', id).then(function () {
					delete S.pendingRule[id];
					toast('规则已删除', 'good');
					return Promise.all([loadRules(true), refreshStatus(true)]);
				}).catch(function (e) {
					delete S.pendingRule[id];
					toastError(e);
					return loadRules(true);
				});
			}
		});
	}

	function findRule(id) {
		for (var i = 0; i < S.rules.length; i++) if (S.rules[i].id === id) return S.rules[i];
		return null;
	}

	function openRuleScope(id) {
		if (!findRule(id)) return;
		S.sheet = { type: 'ruleScope', id: id };
		renderSheet();
		openSheetEl();
	}

	function setRuleScope(id, main, child) {
		var rule = findRule(id);
		if (!rule || S.pendingRule[id]) return Promise.resolve();
		main = !!main;
		child = !!child;
		if (!main && !child) {
			toast('主进程和子进程至少保留一种范围', 'error');
			return Promise.resolve();
		}
		if (!!rule.main === main && !!rule.child === child) return Promise.resolve();
		var previous = { main: !!rule.main, child: !!rule.child };
		S.pendingRule[id] = true;
		rule.main = main;
		rule.child = child;
		renderRules();
		if (S.sheet && S.sheet.type === 'ruleScope') renderSheet(true);
		return api('rule-scope', id, main ? '1' : '0', child ? '1' : '0').then(function () {
			/* No status fields change for a scope-only edit. */
		}).catch(function (e) {
			rule.main = previous.main;
			rule.child = previous.child;
			toastError(e);
		}).then(function () {
			delete S.pendingRule[id];
			renderRules();
			if (S.sheet && S.sheet.type === 'ruleScope') renderSheet(true);
		});
	}

	function onRuleAdd(btn) {
		var input = $('#ruleName');
		var name = input ? input.value.trim() : '';
		var err = validateRuleInput(name, S.ruleMode);
		if (err) {
			toast(ERROR_TEXT[err] || '规则名称不正确', 'error');
			return;
		}
		var main = !!($('#ruleMain') && $('#ruleMain').checked);
		var child = !!($('#ruleChild') && $('#ruleChild').checked);
		if (!main && !child) {
			toast('主进程和子进程至少选择一种清理对象', 'error');
			return;
		}
		withBusy(btn, function () {
			return api('rule-add', S.ruleMode, name, main ? '1' : '0', child ? '1' : '0').then(function () {
				if (input) input.value = '';
				if ($('#ruleMain')) $('#ruleMain').checked = true;
				if ($('#ruleChild')) $('#ruleChild').checked = true;
				toast('已添加规则', 'good');
				return Promise.all([loadRules(true), refreshStatus(true)]);
			});
		});
	}

	function askResetRules() {
		confirmDialog({
			title: '还原默认规则？',
			text: '当前全部进程规则会先自动备份，再替换为 10 条内置规则（5 条启用、5 条默认停用）。\n已选应用和总开关不会改变。',
			confirmLabel: '还原默认',
			danger: true,
			onConfirm: function () {
				return withBusy($('#btnResetRules'), function () {
					return api('rules-reset').then(function (text) {
						var r = parseKV(text);
						toast('已还原默认规则：启用 ' + (r.active || '0') + ' 条，原规则已备份', 'good');
						return Promise.all([loadRules(true), refreshStatus(true)]);
					});
				});
			}
		});
	}

	function askClearRules() {
		confirmDialog({
			title: '清空全部进程规则？',
			text: '将删除所有进程规则（包括默认规则），已选应用和总开关不受影响。\n清空前会自动生成 JSON 备份，可从备份文件恢复内容。',
			confirmLabel: '清空规则',
			danger: true,
			onConfirm: function () {
				return withBusy($('#btnClearRules'), function () {
					return api('rules-clear').then(function (text) {
						var r = parseKV(text);
						toast('进程规则已清空，原规则已备份', 'good', 3400);
						S.pickQuery = '';
						return Promise.all([loadRules(true), refreshStatus(true)]);
					});
				});
			}
		});
	}

	function exportBackup(btn) {
		return withBusy(btn, function () {
			return api('backup').then(function (text) {
				showSheet('backup', { result: parseKV(text) });
			});
		});
	}

	function openPickProcess(btn) {
		return withBusy(btn, function () {
			return refreshProcesses(true, true).then(function () {
				S.pickQuery = '';
				showSheet('pickProcess');
			});
		});
	}

	function onRuleModeClick(btn) {
		var mode = btn.getAttribute('data-mode');
		if (mode !== 'exact' && mode !== 'fuzzy') return;
		S.ruleMode = mode;
		updateRuleModeUI();
	}

	function setLogTab(tab) {
		if (tab !== 'detail' && tab !== 'simple' && tab !== 'cleaned') return;
		if (S.logTab === tab) return;
		S.logTab = tab;
		renderLogs();
		refreshLogs(false);
	}

	function withIconBusy(btn, fn) {
		if (!btn) return Promise.resolve(fn());
		if (btn.dataset.busy === '1') return Promise.resolve();
		var old = btn.innerHTML;
		btn.dataset.busy = '1';
		btn.disabled = true;
		btn.innerHTML = '<span class="spinner"></span>';
		return Promise.resolve().then(fn).catch(function (e) {
			toastError(e);
		}).then(function () {
			if (btn.isConnected) {
				btn.innerHTML = old;
				btn.disabled = false;
			}
			delete btn.dataset.busy;
		});
	}

	function handleSheetClick(e) {
		var target = e.target.closest && e.target.closest('[data-action],[data-app-mode],[data-rule-scope-mode],[data-pick-name],[data-pick-app],[data-pick-keep]');
		if (!target) return;
		if (target.hasAttribute('data-pick-app')) {
			addAppRule(target.getAttribute('data-pick-app'));
			return;
		}
		if (target.hasAttribute('data-pick-keep')) {
			var keepPicked = target.getAttribute('data-pick-keep');
			keepAdd(keepPicked).then(function (ok) {
				if (ok && S.sheet && S.sheet.type === 'keepPicker') {
					fillKeepPicker();
					renderKeepList();
				}
			});
			return;
		}
		if (target.hasAttribute('data-pick-name')) {
			var picked = target.getAttribute('data-pick-name');
			var ruleInput = $('#ruleName');
			if (ruleInput) {
				ruleInput.value = picked;
				var mainBox = $('#ruleMain');
				var childBox = $('#ruleChild');
				if (mainBox && childBox) {
					if (picked.indexOf(':') >= 0) { mainBox.checked = false; childBox.checked = true; }
					else { mainBox.checked = true; childBox.checked = true; }
				}
				S.pickQuery = '';
				closeSheet();
				setTimeout(function () {
					ruleInput.focus();
					ruleInput.scrollIntoView({ block: 'center', behavior: 'smooth' });
				}, 120);
				toast('已填入进程名与清理对象，确认后点“添加规则”');
			}
			return;
		}
		var appMode = target.getAttribute('data-app-mode');
		if (appMode && S.sheet && S.sheet.type === 'app') {
			setAppFlags(S.sheet.pkg, appMode !== 'child', appMode !== 'main');
			return;
		}
		var ruleScopeMode = target.getAttribute('data-rule-scope-mode');
		if (ruleScopeMode && S.sheet && S.sheet.type === 'ruleScope') {
			setRuleScope(S.sheet.id, ruleScopeMode !== 'child', ruleScopeMode !== 'main');
			return;
		}
		var action = target.getAttribute('data-action');
		if (!action) return;
		if (action === 'close-sheet') { closeSheet(); return; }
		if (action === 'guide-open') { showSheet('guide'); return; }
		if (action === 'sheet-clean-app') {
			if (S.sheet && S.sheet.type === 'app') askCleanApp(S.sheet.pkg);
			return;
		}
		if (action === 'app-rule-remove') {
			if (S.sheet && S.sheet.type === 'app') askRemoveAppRule(S.sheet.pkg);
			return;
		}
		if (action === 'app-rule-add') {
			addAppRule(target.getAttribute('data-pkg'));
			return;
		}
		if (action === 'sheet-add-proc-rule') {
			var procName = target.getAttribute('data-name') || '';
			if (S.rules.some(function (r) { return r.name === procName; })) {
				toast('已有同名进程规则', '');
				return;
			}
			var procMain = procName.indexOf(':') < 0 ? '1' : '0';
			var procChild = procMain === '1' ? '0' : '1';
			withBusy(target, function () {
				return api('rule-add', 'exact', procName, procMain, procChild).then(function () {
					toast('已添加进程规则：' + procName, 'good');
					return loadRules(true).then(function () { return refreshStatus(true); });
				}).then(function () {
					if (S.sheet && S.sheet.type === 'app') renderSheet(true);
				}).catch(function (e) { toastError(e); });
			});
			return;
		}
		if (action === 'sheet-keep-toggle') {
			var keepProc = target.getAttribute('data-name') || '';
			var wasKept = S.keep.has(keepProc);
			withBusy(target, function () {
				return (wasKept ? keepRemove(keepProc) : keepAdd(keepProc)).then(function (ok) {
					if (ok && S.sheet && S.sheet.type === 'app') renderSheet(true);
				});
			});
			return;
		}
		if (action === 'full-clean-selected') {
			askFullClean();
			return;
		}
		if (action === 'sheet-kill-pid') {
			if (target.dataset.busy === '1') return;
			target.dataset.busy = '1';
			target.disabled = true;
			target.innerHTML = '<span class="spinner"></span>';
			cleanPidAction(target.getAttribute('data-pid'), target.getAttribute('data-uid'));
			return;
		}
		if (action === 'selfcheck-refresh') { refreshSelfcheck(); return; }
		if (action === 'selfcheck-open') { openSelfcheck(); return; }
		if (action === 'sheet-reload') { askReload(); return; }
		if (action === 'sheet-clean-now') {
			askCleanNow(target, function () { return refreshSelfcheck(); });
		}
	}

	function handleDialogClick(e) {
		var btn = e.target.closest && e.target.closest('[data-dialog]');
		if (!btn) return;
		var action = btn.getAttribute('data-dialog');
		var cb = S.dialogConfirm;
		if (action === 'cancel') {
			hideDialog();
			return;
		}
		if (action === 'confirm') {
			hideDialog();
			if (cb) {
				Promise.resolve().then(cb).catch(function (err) { toastError(err); });
			}
		}
	}

	function bindEvents() {
		$('#navbar').addEventListener('click', function (e) {
			var btn = e.target.closest('[data-page]');
			if (btn) setPage(btn.getAttribute('data-page'));
		});

		$('#modeSegment').addEventListener('click', function (e) {
			var btn = e.target.closest('.mode-btn');
			if (btn) changeMode(btn.getAttribute('data-mode'));
		});
		$('#cleanPresetSegment').addEventListener('click', function (e) {
			var btn = e.target.closest('.mode-btn');
			if (btn && !btn.disabled) changeCleanPreset(btn.getAttribute('data-clean-preset'));
		});
		$('#cleanTargetSegment').addEventListener('click', function (e) {
			var btn = e.target.closest('.seg-btn');
			if (btn && !btn.disabled) changeCleanTarget(btn.getAttribute('data-clean-target'));
		});
		$('#btnTheme').addEventListener('click', toggleTheme);
		var customRange = $('#customPollRange');
		if (customRange) {
			customRange.addEventListener('input', function () {
				S.customDragging = true;
				updateCustomPollPreview(this.value);
			});
			customRange.addEventListener('change', function () {
				S.customDragging = false;
				setCustomPoll(toInt(this.value, 5) * 100);
			});
		}
		['customHours', 'customMinutes', 'customSeconds'].forEach(function (id) {
			var el = document.getElementById(id);
			if (!el) return;
			el.addEventListener('focus', function () { S.customFieldFocused = true; });
			el.addEventListener('input', function () {
				var total = customFieldTotalMs();
				var wrap = $('#customSubsecondWrap');
				if (wrap) wrap.hidden = total > 0;
				setText('customPollValue', '每 ' + fmtPollDuration(total / 1000));
			});
			el.addEventListener('change', applyCustomDurationFields);
			el.addEventListener('blur', function () {
				S.customFieldFocused = false;
				applyCustomDurationFields();
			});
		});
		$('#masterSwitch').addEventListener('change', function (e) { onMasterChange(e.target); });

		$('#btnSelfcheck').addEventListener('click', openSelfcheck);
		$('#btnSelfcheckTop').addEventListener('click', openSelfcheck);
		$('#btnModuleInfo').addEventListener('click', openModuleInfo);
		$('#btnGuide').addEventListener('click', openGuideSheet);
		$('#btnCleanNow').addEventListener('click', function () { askCleanNow(this); });
		$('#btnReload').addEventListener('click', askReload);
		$('#btnCleanApps').addEventListener('click', askCleanApps);
		$('#btnTestProcCreate').addEventListener('click', function () { createTestProcesses(this); });
		$('#btnTestProcStop').addEventListener('click', function () { stopTestProcesses(this); });
		$('#testProcName').addEventListener('keydown', function (e) {
			if (e.key === 'Enter') {
				e.preventDefault();
				createTestProcesses($('#btnTestProcCreate'));
			}
		});

		$('#btnMoreApps').addEventListener('click', function () {
			S.appLimit += PAGE_SIZE;
			renderAppList(true);
			ensureLabelsForVisible(100);
		});
		$('#appSearch').addEventListener('input', function (e) {
			var value = e.target.value;
			if (S.searchTimer) clearTimeout(S.searchTimer);
			S.searchTimer = setTimeout(function () {
				S.appQuery = value;
				S.appLimit = PAGE_SIZE;
				renderAppList(true);
				ensureLabelsForVisible(100);
			}, 140);
		});
		$('#procCategories').addEventListener('click', function (e) {
			var chip = e.target.closest('.chip');
			if (!chip) return;
			var category = chip.getAttribute('data-category');
			if (!category || category === S.procCategory) return;
			S.procCategory = category;
			S.appLimit = PAGE_SIZE;
			renderAppList(true);
			ensureLabelsForVisible(100);
		});
		$('#appFilters').addEventListener('click', function (e) {
			var chip = e.target.closest('.chip');
			if (!chip) return;
			var filter = chip.getAttribute('data-filter');
			S.appFilter = filter;
			S.appLimit = PAGE_SIZE;
			$$('#appFilters .chip').forEach(function (c) { c.classList.toggle('active', c === chip); });
			renderAppList(true);
			ensureLabelsForVisible(100);
		});
		$('#procList').addEventListener('click', function (e) {
			var target = e.target.closest && e.target.closest('[data-proc-app]');
			if (!target) return;
			S.sheet = { type: 'app', pkg: target.getAttribute('data-proc-app') };
			renderSheet();
			openSheetEl();
		});
		$('#btnRefreshApps').addEventListener('click', function () {
			var btn = this;
			withIconBusy(btn, function () {
				S.labelsAsked = {};
				S.labelsUnavailable = false;
				return loadAppsAndProcesses(true).then(function () { return refreshStatus(true); });
			});
		});
		$('#appList').addEventListener('click', function (e) {
			var actionEl = e.target.closest('[data-action]');
			var row = e.target.closest('.app-row');
			if (!actionEl || !row) return;
			var pkg = row.getAttribute('data-pkg');
			if (actionEl.getAttribute('data-action') === 'quick-rule') {
				addAppRule(pkg);
				return;
			}
			if (actionEl.getAttribute('data-action') === 'open-app') {
				S.sheet = { type: 'app', pkg: pkg };
				renderSheet();
				openSheetEl();
			}
		});
		$('#btnCleanPid').addEventListener('click', function () {
			var input = $('#pidInput');
			var value = input.value.trim();
			if (!/^[1-9][0-9]{0,6}$/.test(value)) {
				toast('请输入有效的 PID（纯数字）', 'error');
				return;
			}
			withBusy(this, function () {
				return cleanPidAction(value, null).then(function (ok) {
					if (ok && input) input.value = '';
				});
			});
		});
		$('#pidInput').addEventListener('keydown', function (e) {
			if (e.key === 'Enter') {
				e.preventDefault();
				$('#btnCleanPid').click();
			}
		});

		$('#ruleMode').addEventListener('click', function (e) {
			var btn = e.target.closest('.seg-btn');
			if (btn) onRuleModeClick(btn);
		});
		$('#btnRuleAdd').addEventListener('click', function () { onRuleAdd(this); });
		$('#ruleName').addEventListener('keydown', function (e) {
			if (e.key === 'Enter') {
				e.preventDefault();
				onRuleAdd($('#btnRuleAdd'));
			}
		});
		$('#btnPickProcess').addEventListener('click', function () { openPickProcess(this); });
		$('#btnExport').addEventListener('click', function () { exportBackup(this); });
		$('#btnImport').addEventListener('click', openImportSheet);
		$('#btnFullMode').addEventListener('click', requestFullMode);
		$('#btnResetRules').addEventListener('click', askResetRules);
		$('#btnClearRules').addEventListener('click', askClearRules);
		$('#btnAddAppRule').addEventListener('click', openAppPicker);
		$('#btnKeepAdd').addEventListener('click', function () {
			var input = $('#keepName');
			var name = input ? input.value.trim() : '';
			if (!name) {
				toast('请输入完整进程名', 'error');
				return;
			}
			withBusy(this, function () {
				return keepAdd(name).then(function (ok) {
					if (ok && input) input.value = '';
				});
			});
		});
		var keepInput = $('#keepName');
		if (keepInput) {
			keepInput.addEventListener('keydown', function (e) {
				if (e.key === 'Enter') {
					e.preventDefault();
					$('#btnKeepAdd').click();
				}
			});
		}
		$('#btnPickKeep').addEventListener('click', function () { openKeepPicker(this); });
		$('#keepList').addEventListener('click', function (e) {
			var remove = e.target.closest && e.target.closest('[data-keep-remove]');
			if (remove) askKeepRemove(remove.getAttribute('data-keep-remove'));
		});
		$('#ruleList').addEventListener('change', function (e) {
			if (S.ruleSelectActive) return;
			var input = e.target.closest('[data-rule-toggle]');
			if (input) onRuleToggle(input);
		});
		$('#ruleList').addEventListener('click', function (e) {
			if (S.ruleSelectActive) {
				if (S.ruleIgnoreClick) { S.ruleIgnoreClick = false; return; }
				if (S.ruleSelectType === 'process') {
					var row = e.target.closest('[data-id]');
					if (row) toggleRuleSelection('process', row.getAttribute('data-id'));
				}
				return;
			}
			var scopeBtn = e.target.closest('[data-rule-scope]');
			if (scopeBtn) { openRuleScope(scopeBtn.getAttribute('data-rule-scope')); return; }
			var del = e.target.closest('[data-rule-delete]');
			if (del) onRuleDelete(del.getAttribute('data-rule-delete'));
		});
		$('#ruleApps').addEventListener('change', function (e) {
			if (S.ruleSelectActive) return;
			var input = e.target.closest && e.target.closest('[data-rule-app-enabled]');
			if (input) onAppRuleSwitch(input.getAttribute('data-rule-app-enabled'), input);
		});
		$('#ruleApps').addEventListener('click', function (e) {
			if (S.ruleSelectActive) {
				if (S.ruleIgnoreClick) { S.ruleIgnoreClick = false; return; }
				if (S.ruleSelectType === 'app') {
					var appRow = e.target.closest('[data-pkg]');
					if (appRow) toggleRuleSelection('app', appRow.getAttribute('data-pkg'));
				}
				return;
			}
			var open = e.target.closest && e.target.closest('[data-rule-app-open]');
			if (!open) return;
			showSheet('app', { pkg: open.getAttribute('data-rule-app-open') });
		});
		$('#btnRuleSelectionCancel').addEventListener('click', clearRuleSelection);
		$('#ruleSelectionBar').addEventListener('click', function (e) {
			var btn = e.target.closest('[data-rule-bulk]');
			if (btn) applyRuleSelection(btn.getAttribute('data-rule-bulk'));
		});
		bindRuleLongPress($('#ruleList'), 'process', '.rule-row', 'data-id');
		bindRuleLongPress($('#ruleApps'), 'app', '.rule-app', 'data-pkg');

		$('#logTabs').addEventListener('click', function (e) {
			var btn = e.target.closest('.seg-btn');
			if (btn) setLogTab(btn.getAttribute('data-log'));
		});
		$('#btnRefreshLogs').addEventListener('click', function () {
			withIconBusy(this, function () { return refreshLogs(false); });
		});
		$('#btnExportLogs').addEventListener('click', function () { exportLogs(this); });

		$('#scrim').addEventListener('click', function () { closeSheet(); });
		$('#sheetBody').addEventListener('click', handleSheetClick);
		$('#dialog').addEventListener('click', handleDialogClick);
		// App icons come from the manager's ksu://icon/ bridge. If a host does
		// not implement it, remove the failed image and keep the letter tile.
		document.addEventListener('error', function (e) {
			if (e.target && e.target.tagName === 'IMG' && e.target.closest && e.target.closest('.app-icon')) {
				e.target.remove();
			}
		}, true);

		document.addEventListener('keydown', function (e) {
			if (e.key !== 'Escape') return;
			if (!$('#dialog').hidden) { hideDialog(); return; }
			if (!$('#sheet').hidden) closeSheet();
		});
		document.addEventListener('visibilitychange', function () {
			if (document.hidden || !S.ready) return;
			refreshStatus(true);
			if (S.page === 'logs') {
				loadResourceHistory();
				refreshLogs(true);
			}
			if (S.page === 'apps') refreshProcesses(true);
			if (S.page === 'rules') loadKeep(true);
			if (S.page === 'rules' && !S.rulesLoaded) loadRules(true);
		});
	}

	var timersStarted = false;
	function startTimers() {
		if (timersStarted) return;
		timersStarted = true;
		setInterval(function () { if (!document.hidden) refreshStatus(true); }, STATUS_REFRESH_MS);
		setInterval(tickRuntime, 1000);
		setInterval(function () {
			if (!document.hidden && S.page === 'apps') refreshProcesses(true);
		}, 8000);
		setInterval(function () {
			if (!document.hidden && S.page === 'logs') refreshLogs(true);
		}, 4000);
	}

	function bootError(e) {
		var boot = $('#boot');
		if (!boot) return;
		boot.innerHTML = '<div class="boot-mark">' + ic('alert') + '</div>' +
			'<div class="boot-name">无法连接进程哨兵</div>' +
			'<div class="boot-copy">' + esc(errorText(e)) + '</div>' +
			'<p class="boot-error">请确认模块已正确安装并在 KernelSU / APatch 内置 WebUI，或通过 KSUWebUIStandalone / WebUI X 打开。</p>' +
			'<button type="button" class="btn primary" id="bootRetry">重新连接</button>';
		var btn = $('#bootRetry');
		if (btn) btn.addEventListener('click', function () { window.location.reload(); });
	}

	function init() {
		S.native = Native.available;
		$('#mockBadge').hidden = Native.available;
		syncThemeButton();
		bindEvents();
		// First paint must never wait for pm/label scans. Show the shell and
		// skeletons immediately; only the small status call gates controls.
		$('#boot').hidden = true;
		$('#app').hidden = false;
		$('#app').classList.add('is-connecting');
		if (!S.native) loadLabels();
		paintPage(S.page, true);
		renderAppList();
		renderRules();
		renderRuleApps();
		renderLogs();
		api('status').then(function (text) {
			S.statusAt = Date.now();
			S.connected = true;
			applyStatus(parseKV(text));
			S.ready = true;
			$('#app').classList.remove('is-connecting');
			startTimers();
			loadPageData(S.page);
			loadResourceHistory();
			loadKeep(true);
			setTimeout(maybeShowFirstRunGuide, 700);
			// Warm the other two pages after the interactive frame. This keeps
			// the first paint fast while making later bottom-bar switches hit
			// already-rendered data.
			setTimeout(function () {
				if (!S.ready) return;
				if (!S.rulesLoaded && !S.fetch.rules) loadRules(true);
				if (!S.logsLoaded[S.logTab] && !S.fetch.logs) refreshLogs(true);
				if (!S.appsLoaded && !S.fetch.apps) loadAppsAndProcesses(true);
			}, 650);
		}).catch(function (e) {
			S.ready = false;
			$('#app').hidden = true;
			$('#boot').hidden = false;
			bootError(e);
		});
	}

	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
	else init();
})();

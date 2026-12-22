/* Apply a saved appearance before the first paint; otherwise follow system. */
(function () {
	'use strict';
	try {
		var theme = window.localStorage.getItem('process_sentinel_theme');
		if (theme === 'light' || theme === 'dark') {
			document.documentElement.setAttribute('data-theme', theme);
		}
	} catch (e) { /* storage may be unavailable in the manager WebView */ }
})();

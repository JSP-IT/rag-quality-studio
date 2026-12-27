// Sets the colour theme before the first paint, so that the page does not flash in the wrong colours. It is a file of its
// own because the Content-Security-Policy allows no inline scripts. src/preferences.ts reads the same choices the same way.
(function () {
  var themes = ['system', 'light', 'dark'];
  var theme = null;
  try {
    var cookie = document.cookie.split('; ').find(function (c) {
      return c.indexOf('workbench_preferences=') === 0;
    });
    var shared = new URLSearchParams(cookie ? cookie.slice('workbench_preferences='.length) : '');
    var domain = shared.get('domain');
    if (domain && ('.' + location.hostname).endsWith('.' + domain)) theme = shared.get('theme');
    if (themes.indexOf(theme) < 0) theme = window.localStorage.getItem('rag-quality-studio.theme');
  } catch {
    // Cookies or storage can be off; follow the device.
  }
  var dark = theme === 'dark' || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();

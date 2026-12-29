(function () {
  function applyTheme(mode) {
    var dark = mode === 'dark';
    document.documentElement.classList.toggle('dark-mode', dark);
    document.body.classList.toggle('dark-mode', dark);
    try {
      localStorage.setItem('pending_ui_theme', dark ? 'dark' : 'light');
    } catch (e) {}
    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.textContent = dark ? '☀️ Light' : '🌙 Dark';
    }
  }

  function init() {
    var saved = 'light';
    try {
      saved = localStorage.getItem('pending_ui_theme') || 'light';
    } catch (e) {}
    applyTheme(saved);

    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.addEventListener('click', function () {
        var isDark = document.body.classList.contains('dark-mode');
        applyTheme(isDark ? 'light' : 'dark');
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

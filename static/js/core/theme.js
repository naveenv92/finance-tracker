// Apply saved theme immediately to prevent flash of unstyled content.
// This is a plain (non-module) script that must run before the page renders.
(function () {
  try {
    var media = matchMedia('(prefers-color-scheme: dark)');
    window.applyFinanceTheme = function (theme) {
      var resolved = theme === 'system' ? (media.matches ? 'dark' : 'default') : theme;
      if (resolved === 'default') document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', resolved);
    };
    function applyPreference() {
      window.applyFinanceTheme(localStorage.getItem('financeTracker:theme') || 'default');
    }
    applyPreference();
    media.addEventListener('change', applyPreference);
    if (localStorage.getItem('financeTracker:sidebarCollapsed') === 'true') {
      document.documentElement.classList.add('sidebar-collapsed');
    }
  } catch (e) {
    // localStorage may be unavailable in some contexts; silently ignore
  }
}());

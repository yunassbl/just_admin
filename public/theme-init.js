(function () {
  var preference = 'system';
  try {
    var saved = window.localStorage.getItem('just-admin:theme:v1');
    if (saved === 'light' || saved === 'dark' || saved === 'system')
      preference = saved;
  } catch (error) {
    // Optional preference: blocked storage must not prevent the page from starting.
  }
  var resolved = preference;
  if (preference === 'system') {
    var dark = false;
    try {
      dark = !!(
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches
      );
    } catch (error) {
      // A missing media-query implementation falls back to light.
    }
    resolved = dark ? 'dark' : 'light';
  }
  document.documentElement.setAttribute('data-theme', resolved);
  document.documentElement.style.colorScheme = resolved;
})();

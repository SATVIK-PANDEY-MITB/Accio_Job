// Runs before the first paint, so a dark-mode visitor never sees a white flash. A file of its own because the
// Content-Security-Policy forbids inline scripts.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('theme'); } catch (e) { /* storage is blocked: follow the system */ }
  var dark = saved === 'dark' || (saved !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();

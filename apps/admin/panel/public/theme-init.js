// Sets <html data-theme> before the panel paints, so dark mode never flashes white.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('remembrew-theme'); } catch (e) {}
  var dark = saved === 'dark' || (saved !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();

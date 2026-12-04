// Runs before first paint to avoid a theme flash. Stored value: 'light' | 'dark' | absent (= system).
(function () {
  var t = null;
  try {
    t = localStorage.getItem('si-theme');
  } catch (e) {}
  if (t !== 'light' && t !== 'dark') t = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
})();

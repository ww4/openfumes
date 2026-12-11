// Runs before the page is drawn, so a dark screen does not flash white. src/theme.ts does the rest.
(function () {
  var chosen = null;
  try { chosen = localStorage.getItem('openfumes-theme'); } catch (e) { /* storage is blocked */ }
  if (chosen !== 'light' && chosen !== 'dark') chosen = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = chosen;
})();

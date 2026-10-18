// Applies the stored theme before first paint, so a dark-theme visitor never sees a light flash.
// An external file because the CSP allows no inline script (spec §9). localStorage holds theme
// and language only, every access wrapped in try/catch (spec §6.4).
(function () {
  try {
    var t = localStorage.getItem('taks.theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (e) { /* storage unavailable: follow the system */ }
})();

/* Tetapkan tema & bahasa sebelum halaman dilukis (elak kelipan). */
(function () {
  var root = document.documentElement;
  try {
    var t = localStorage.getItem('spystore_theme');
    if (t !== 'light' && t !== 'dark') t = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    root.setAttribute('data-theme', t);
    var l = localStorage.getItem('spystore_lang');
    root.lang = l === 'ms' || l === 'my' ? 'ms' : 'en';
  } catch (e) { /* storan disekat */ }
})();

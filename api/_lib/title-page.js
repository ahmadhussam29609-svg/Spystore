// HTML halaman tajuk (/title/movie-123, /title/tv-456) untuk pautan yang boleh dikongsi dan carian Google.
// Kedua-dua bahasa ada dalam HTML; CSS memaparkan bahasa mengikut <html lang> (ditetapkan oleh theme.js).
const { SITE_URL } = require('./site');

const KEY_RE = /^(movie|tv)-[1-9]\d{0,8}$/;
const V = '20261225b';
const LOCAL_LOGO = ['netflix', 'disney', 'hbomax', 'primevideo'];

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Teks luar (TMDB): tiada em dash semasa dipaparkan, sama seperti cleanText dalam app.js.
const clean = v => String(v ?? '').replace(/\s*\u2014\s*/g, ', ').trim();
const both = (en, ms, tag = 'span') => `<${tag} lang="en" data-lang="en">${en}</${tag}><${tag} lang="ms" data-lang="ms">${ms}</${tag}>`;
const https = u => (/^https:\/\//.test(u || '') ? u : '');
const short = (s, n) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')}…`);

function head({ title, description, canonical, image, noindex, jsonLd }) {
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  ${noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(canonical)}">`}
  <meta name="color-scheme" content="light dark">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="SW2W">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:image" content="${esc(image || `${SITE_URL}/assets/img/og.jpg`)}">
  ${canonical ? `<meta property="og:url" content="${esc(canonical)}">` : ''}
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="/assets/img/favicon.svg?v=20261224a" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/assets/img/apple-touch-icon.png?v=20261224a">
  <script src="/assets/js/theme.js?v=20261224a"></script>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&amp;display=swap">
  <link rel="stylesheet" href="/assets/css/style.css?v=${V}">
  ${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body>
  <a class="skip-link" href="#main">${both('Skip to content', 'Langkau ke kandungan')}</a>
  <header class="site-header"><div class="container header-inner">
    <a href="/" class="brand" aria-label="SW2W | Where to Watch"><img class="logo-light brand-logo" src="/assets/img/sw2w-wordmark-light.webp?v=20261224a" alt="SW2W" width="198" height="32"><img class="logo-dark brand-logo" src="/assets/img/sw2w-wordmark-dark.webp?v=20261224a" alt="SW2W" width="198" height="32"></a>
    <div class="header-actions"><a class="btn btn-ghost btn-sm" href="/">${both('Search titles', 'Cari tajuk')}</a></div>
  </div></header>
  <main id="main" class="container title-page">
`;
}
const FOOT = `  </main>
  <footer class="site-footer"><div class="container footer-inner">
    <p class="fine-print">${both('Film and series data provided by', 'Data filem dan siri disediakan oleh')} <a href="https://www.themoviedb.org/" target="_blank" rel="noopener">TMDB</a>. ${both('Streaming availability data by', 'Data ketersediaan penstriman oleh')} <a href="https://www.justwatch.com/" target="_blank" rel="noopener">JustWatch</a>; ${both('Disney+ Malaysia availability by', 'ketersediaan Disney+ Malaysia oleh')} <a href="https://www.movieofthenight.com/about/api" target="_blank" rel="noopener">Movie of the Night</a>. ${both('This product uses the TMDB API but is not endorsed or certified by TMDB.', 'Produk ini menggunakan API TMDB tetapi tidak disokong atau diperakui oleh TMDB.')}</p>
  </div></footer>
</body>
</html>
`;

function platform(app) {
  const url = https(app.url);
  const link = url || https(app.homepage);
  const logo = LOCAL_LOGO.includes(app.id) ? `/assets/img/apps/${app.id}.webp` : https(app.logo);
  const likely = app.estimated || app.maybe;
  return `<li class="provider">${logo ? `<img src="${esc(logo)}" alt="" width="26" height="26">` : ''}<span class="provider-text"><span class="provider-name">${esc(app.label || app.id)}</span>${
    likely ? `<span class="provider-sub">${both('Likely', 'Mungkin')}</span>` : ''}${
    link ? `<a class="provider-link" href="${esc(link)}" target="_blank" rel="noopener">${url ? both('Open title', 'Buka tajuk') : both('Official site', 'Laman rasmi')} ↗</a>` : ''}</span></li>`;
}

function status(it) {
  const apps = it.availableApps || [];
  if (apps.length) {
    return `<h2>${both('Watch on', 'Tonton di')}</h2><ul class="provider-list">${apps.map(platform).join('')}</ul>${
      apps.some(a => a.estimated || a.maybe) ? `<p class="estimate-note">${both('Platforms marked "Likely" are not fully confirmed for Malaysia yet.', 'Platform bertanda "Mungkin" belum disahkan sepenuhnya untuk Malaysia.')}</p>` : ''}`;
  }
  if (it.upcoming) return `<p class="notice">${both('Not available to watch yet.', 'Belum tersedia untuk ditonton.')}</p>`;
  if (it.inCinemas) return `<p class="notice">${both('Showing in Malaysian cinemas.', 'Sedang ditayangkan di pawagam Malaysia.')}</p>`;
  if (it.justReleased) return `<p class="notice">${both('Just released, so platform data may not be updated yet. Please check again tomorrow.', 'Baru keluar, jadi data platform mungkin belum dikemas kini. Sila semak semula esok.')}</p>`;
  return `<p class="notice">${both('Not on the platforms we track in Malaysia yet.', 'Belum tersedia di platform yang kami jejak di Malaysia.')}</p>`;
}

function renderTitle(key, it) {
  const canonical = `${SITE_URL}/title/${key}`;
  const name = clean(it.title);
  const year = /^\d{4}$/.test(it.year || '') ? it.year : '';
  const full = year ? `${name} (${year})` : name;
  const labels = (it.availableApps || []).map(a => a.label || a.id);
  const en = clean(it.overview);
  const ms = clean(it.overview_ms);
  const description = short(`${labels.length ? `Watch ${full} in Malaysia on ${labels.join(', ')}.` : `Where to watch ${full} in Malaysia.`} ${en}`.trim(), 160);
  const series = it.mediaType === 'SERIES';
  const rated = Number(it.rating) > 0;
  return head({
    title: `Where to watch ${full} in Malaysia | SW2W`, description, canonical, image: it.backdrop || it.poster,
    jsonLd: { '@context': 'https://schema.org', '@type': series ? 'TVSeries' : 'Movie', name, url: canonical,
      ...(it.poster ? { image: it.poster } : {}), ...(en ? { description: en } : {}), ...(it.releaseDate ? { [series ? 'startDate' : 'datePublished']: it.releaseDate } : {}) }
  }) + `    <article class="title-card">
      ${it.poster ? `<img class="title-poster" src="${esc(it.poster)}" alt="" width="342" height="513">` : ''}
      <div>
        <h1>${both(`Where to watch ${esc(name)} in Malaysia`, `Di mana nak tonton ${esc(name)} di Malaysia`)}</h1>
        <p class="meta">${year ? `<span>${year}</span>` : ''}<span>${series ? both('Series', 'Siri') : both('Film', 'Filem')}</span>${rated ? `<span>★ ${esc(it.rating)}</span>` : ''}</p>
        ${status(it)}
        <p class="title-overview" lang="en"${ms ? ' data-lang="en"' : ''}>${en ? esc(en) : both('No synopsis available.', 'Tiada sinopsis.')}</p>
        ${ms ? `<p class="title-overview" lang="ms" data-lang="ms">${esc(ms)}</p>` : en ? '<p class="estimate-note" lang="ms" data-lang="ms">Sinopsis hanya ada dalam Bahasa Inggeris.</p>' : ''}
        <p><a class="btn btn-primary" href="/">${both('Find another title', 'Cari tajuk lain')}</a></p>
      </div>
    </article>
` + FOOT;
}

function renderMessage(en, ms) {
  return head({ title: 'SW2W | Where to Watch in Malaysia', description: en, noindex: true }) +
    `    <div class="state"><h1>${both(esc(en), esc(ms))}</h1><p><a class="btn btn-primary" href="/">${both('Go to SW2W', 'Pergi ke SW2W')}</a></p></div>\n` + FOOT;
}

module.exports = { KEY_RE, renderTitle, renderMessage };

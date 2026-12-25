/* SW2W (Where to Watch): carian & trending "di mana nak tonton" di Malaysia. Tiada jualan.
   Nama kunci localStorage spystore_* dikekalkan dengan sengaja. Data troli dan pelanggan kedai lama
   dipadam oleh cleanupOldStorage. */
(() => {
  'use strict';

  const KEYS = { cart: 'spystore_cart_v2', customer: 'spystore_customer_v2', lang: 'spystore_lang', theme: 'spystore_theme', trendScope: 'spystore_trend_scope' };
  const TREND_CATS = [
    { id: 'series', all: 'tv_my', app: 'series' },
    { id: 'movies', all: 'movie_my', app: 'movies' },
    { id: 'new', all: 'new_in', app: 'newReleases' },
    { id: 'kdrama', all: 'kdrama', app: 'kdrama' },
    { id: 'top', all: 'popcorn', app: 'popcorn' },
    { id: 'exclusive', all: 'only_on', app: 'onlyOn' }
  ];
  // Mod Sedunia: hanya penapis yang masuk akal untuk senarai trending mingguan TMDB.
  const WORLD_CATS = ['all', 'series', 'movies', 'top'];
  const state = {
    lang: 'en',
    home: null,
    trendScope: 'my',
    trendApp: 'all',
    upType: 'movie',
    trendCat: 'series',
    results: null,
    lastQuery: '',
    searchSeq: 0
  };

  /* ---------- Utiliti ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Teks dari luar (sinopsis TMDB): tiada "—" semasa dipaparkan; julat nombor guna "-".
  const cleanText = v => String(v ?? '').replace(/\s*\u2014\s*/g, ', ').replace(/(\d)\s*\u2013\s*(\d)/g, '$1-$2');

  function t(key, vars) {
    const dict = window.SPY_I18N || {};
    let s = (dict[state.lang] && dict[state.lang][key]) ?? (dict.en && dict.en[key]) ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v);
    return s;
  }

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  async function getJSON(url) {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
    return r.json();
  }

  const openDialog = id => { const d = document.getElementById(id); if (!d.open) d.showModal(); };
  const closeDialog = id => { const d = document.getElementById(id); if (d.open) d.close(); };

  /* ---------- Bahasa & tema ---------- */
  function applyStatic() {
    document.documentElement.lang = state.lang;
    document.title = t('meta.title');
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = t(el.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    document.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
    const lt = $('#langToggle');
    lt.textContent = state.lang === 'en' ? 'BM' : 'EN';
    lt.setAttribute('aria-label', t('lang.switch'));
    lt.title = t('lang.switch');
    updateThemeButton();
  }

  function setLang(lang) {
    state.lang = lang === 'ms' ? 'ms' : 'en';
    try { localStorage.setItem(KEYS.lang, state.lang); } catch { /* abaikan */ }
    applyStatic();
    renderTrendTabs();
    renderTrending();
    renderExtraRows();
    renderSuggestions();
    renderPlaceholder();
    if (state.results) renderResults();
    if ($('#titleModal').open) renderTitle();
  }

  function currentTheme() { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }
  function updateThemeButton() {
    const b = $('#themeToggle');
    const label = t(currentTheme() === 'dark' ? 'theme.light' : 'theme.dark');
    b.setAttribute('aria-label', label);
    b.title = label;
  }
  function toggleTheme() {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem(KEYS.theme, next); } catch { /* abaikan */ }
    updateThemeButton();
  }

  /* ---------- Platform ---------- */
  // Logo tempatan untuk empat platform utama (TMDB tidak dihantar untuk platform ini dalam data pelayan).
  const APP_LOGOS = {
    netflix: '/assets/img/apps/netflix.webp', disney: '/assets/img/apps/disney.webp',
    hbomax: '/assets/img/apps/hbomax.webp', primevideo: '/assets/img/apps/primevideo.webp'
  };
  // Laman rasmi platform (laman utama sahaja), jika tiada pautan terus ke tajuk.
  const APP_HOME = {
    netflix: 'https://www.netflix.com/my/', disney: 'https://www.disneyplus.com/en-my', hbomax: 'https://www.hbomax.com/my/en',
    primevideo: 'https://www.primevideo.com/', viu: 'https://www.viu.com/ott/my/'
  };
  const appHome = app => APP_HOME[app.id] || APP_HOME[String(app.label || '').toLowerCase().replace(/[^a-z]/g, '')] || (/^https:\/\//.test(app.homepage || '') ? app.homepage : '');
  // Platform tempatan yang TIDAK dijejak automatik: pautan carian rasmi (disahkan dengan curl), atau laman
  // utama jika corak carian tidak dapat disahkan. Lencana teks berwarna, bukan logo rasmi.
  const CHECK_SITES = [
    { id: 'tonton', label: 'Tonton', color: '#E4002B', home: 'https://www.tonton.com.my/' },
    { id: 'sooka', label: 'sooka', color: '#6A1B9A', home: 'https://www.sooka.my/' },
    { id: 'astrogo', label: 'Astro GO', color: '#E6007E', home: 'https://astrogo.astro.com.my/' },
    { id: 'iqiyi', label: 'iQIYI', color: '#00A651', home: 'https://www.iq.com/', search: 'https://www.iq.com/search?query={q}' },
    { id: 'wetv', label: 'WeTV', color: '#FF6A00', home: 'https://wetv.vip/', search: 'https://wetv.vip/en/search/{q}' },
    { id: 'rtmklik', label: 'RTMKlik', color: '#0B3D91', home: 'https://rtmklik.rtm.gov.my/' }
  ];
  const checkUrl = (site, title) => (site.search ? site.search.replace('{q}', encodeURIComponent(title)) : site.home);
  const initials = label => String(label || '?').replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
  const textBadge = (label, color) => `<span class="provider-badge" style="background:${/^#[0-9a-f]{6}$/i.test(color || '') ? color : '#556'}" aria-hidden="true">${esc(initials(label))}</span>`;
  const keyOf = it => (it && (it.key || it.id)) || '';
  /* ---------- Carian ---------- */
  function appChip(app) {
    const logo = APP_LOGOS[app.id] || app.logo || '';
    const label = app.label || app.id;
    // Label kecil: "Mungkin" (anggaran Disney+ atau padanan Viu 'medium'), "Disahkan admin" (entri manual).
    const likely = app.estimated ? `<span class="provider-sub" title="${esc(t('watch.likelyHint'))}">${esc(t('watch.likely'))}</span>`
      : app.maybe ? `<span class="provider-sub" title="${esc(t(maybeHint(app)))}">${esc(t('watch.likely'))}</span>`
      : app.source === 'manual' ? `<span class="provider-sub verified">${esc(t('watch.adminVerified'))}</span>` : '';
    // Pautan terus ke tajuk (sitemap Viu, entri manual, Movie of the Night), jika tidak laman rasmi.
    const direct = /^https:\/\//.test(app.url || '') ? app.url : '';
    const link = direct
      ? `<a class="provider-link" href="${esc(direct)}" target="_blank" rel="noopener">${esc(t('watch.openIn', { app: label }))} ↗</a>`
      : appHome(app) ? `<a class="provider-link" href="${esc(appHome(app))}" target="_blank" rel="noopener">${esc(t('watch.official'))} ↗</a>` : '';
    return `<span class="provider" data-source="${esc(app.source || '')}">
      ${logo ? `<img src="${esc(logo)}" alt="" width="26" height="26">` : textBadge(label, app.color)}
      <span class="provider-text"><span class="provider-name">${esc(label)}</span>${likely}${link}</span>
    </span>`;
  }

  function providersBlock(item) {
    // Sumber yang sama untuk hasil carian dan trending: availableApps dari pelayan.
    const apps = Array.isArray(item.availableApps) ? item.availableApps : [];
    const others = item.otherProviders || [];
    if (!apps.length && item.upcoming) return `<p class="notice">${esc(t('title.notYet'))}</p>`;
    let html = `<div class="watch-label">${esc(t('watch.on'))}</div>`;
    html += apps.length
      ? `<div class="provider-list">${apps.map(appChip).join('')}</div>`
      : `<div class="not-available">${esc(t(item.unverified ? 'watch.unverified' : item.justReleased ? 'watch.justReleased' : 'watch.notAvailable'))}</div>`;
    if (apps.some(a => a.estimated)) html += `<p class="estimate-note">${esc(t('watch.likelyHint'))}</p>`;
    else if (apps.some(a => a.maybe)) html += `<p class="estimate-note">${esc(t(maybeHint(apps.find(a => a.maybe))))}</p>`;
    if (others.length) {
      html += `<div class="watch-label" style="margin-top:12px">${esc(t('watch.also'))}</div><div class="provider-list">${others.map(o =>
        `<span class="provider other">${o.logo ? `<img src="${esc(o.logo)}" alt="" width="26" height="26" loading="lazy">` : ''}<span class="provider-name">${esc(o.name)}</span></span>`).join('')}</div>`;
    }
    return html;
  }

  // Sinopsis & genre ikut bahasa: kedua-dua bahasa sudah ada dalam data API (tiada fetch semasa togol).
  const overviewFor = it => cleanText((state.lang === 'ms' && it.overview_ms) || it.overview || '');
  const maybeHint = app => (app.source === 'official' ? 'watch.officialHint' : 'watch.viuMaybeHint');
  const enOnlyNote = it => (state.lang === 'ms' && !it.overview_ms && it.overview ? `<p class="estimate-note en-only">${esc(t('title.enOnly'))}</p>` : '');
  function genresFor(it, max = 3) {
    const ids = Array.isArray(it.genreIds) ? it.genreIds : [];
    const names = ids.length
      ? ids.map((id, i) => { const k = `genre.${id}`, v = t(k); return v !== k ? v : (it.genres || [])[i]; })
      : (it.genres || []);
    return names.filter(Boolean).slice(0, max);
  }

  function metaLine(it) {
    const parts = [
      it.year && it.year !== '-' ? it.year : '',
      t(it.mediaType === 'SERIES' ? 'type.series' : 'type.movie'),
      it.seasons ? t('title.seasons', { n: it.seasons }) : '',
      it.mediaType !== 'SERIES' && it.runtime ? t('title.minutes', { n: it.runtime }) : '',
      it.rating && it.rating !== 'N/A' ? `★ ${it.rating}` : ''
    ].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('');
    return parts + (it.upcoming ? `<span class="badge-soon">${esc(t('watch.upcoming'))}</span>` : '')
      + (it.inCinemas ? `<span class="badge-soon">${esc(t('badge.cinema'))}</span>` : '');
  }

  // URL carian (?q=) supaya hasil boleh dikongsi dan butang Kembali berfungsi.
  const searchUrl = q => (q ? `/?q=${encodeURIComponent(q)}` : '/');
  const urlQuery = () => (new URLSearchParams(location.search).get('q') || '').trim().slice(0, 100);

  function hideSearch() {
    state.lastQuery = '';
    state.results = null;
    $('#searchResults').hidden = true;
    $('#searchInput').value = '';
  }

  const RECHECK_MS = 3500;
  async function runSearch(q, { push = true } = {}) {
    q = q.trim();
    if (!q) return;
    if (push && urlQuery() !== q) history.pushState(null, '', searchUrl(q));
    state.lastQuery = q;
    const seq = ++state.searchSeq;
    const url = `/api/search-title?q=${encodeURIComponent(q)}&region=MY`;
    const sec = $('#searchResults');
    sec.hidden = false;
    $('#searchTitle').textContent = t('search.resultsFor', { q });
    $('#resultsList').innerHTML = Array.from({ length: 3 }, () =>
      '<div class="result result-skeleton"><div class="poster skeleton"></div><div><div class="skeleton" style="height:18px;width:60%;border-radius:6px"></div></div></div>').join('');
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const d = await getJSON(url);
      if (seq !== state.searchSeq || q !== state.lastQuery) return;
      state.results = d.items || [];
      // Semakan platform masih berjalan di pelayan: ambil jawapan lengkap sekali lagi.
      if (d.pending) setTimeout(() => recheck(url, seq, q), RECHECK_MS);
    } catch (e) {
      if (seq !== state.searchSeq || q !== state.lastQuery) return; // carian baharu sudah bermula
      state.results = e.status === 429 ? 'tooMany' : 'error';
    }
    renderResults();
  }

  async function recheck(url, seq, q) {
    const current = () => seq === state.searchSeq && q === state.lastQuery;
    if (!current()) return;
    try {
      const d = await getJSON(url);
      const box = $('#resultsList');
      // Jangan lukis semula jika pengguna sedang menulis laporan atau fokus berada dalam senarai.
      if (!current() || box.querySelector('details[open]') || box.contains(document.activeElement) || $('#titleModal').open) return;
      state.results = d.items || [];
      renderResults();
    } catch { /* hasil pertama kekal */ }
  }

  function renderResults() {
    const box = $('#resultsList');
    $('#searchTitle').textContent = t('search.resultsFor', { q: state.lastQuery });
    if (!Array.isArray(state.results)) { box.innerHTML = `<div class="state">${esc(t(state.results === 'tooMany' ? 'search.tooMany' : 'search.failed'))}</div>`; return; }
    if (!state.results.length) { box.innerHTML = `<div class="state">${esc(t('search.none'))}</div>`; return; }
    box.innerHTML = state.results.map((it, i) => `
      <article class="result">
        ${it.poster ? `<img class="poster" src="${esc(it.poster)}" alt="" loading="lazy" data-result="${i}">` : `<div class="poster" data-result="${i}"></div>`}
        <div>
          <h3 class="result-title"><button type="button" class="title-btn" data-result="${i}" aria-haspopup="dialog">${esc(it.title)}</button></h3>
          <div class="meta">${metaLine(it)}${genresFor(it).map(g => `<span class="genre">${esc(g)}</span>`).join('')}</div>
          ${overviewFor(it) ? `<p class="result-overview">${esc(overviewFor(it))}</p>${enOnlyNote(it)}` : ''}
          ${providersBlock(it)}
          ${reportBlock(it, 'r')}
        </div>
      </article>`).join('');
  }

  /* ---------- Butiran tajuk ---------- */
  function openTitle(it) {
    if (!it) return;
    state.titleItem = it;
    renderTitle();
    openDialog('titleModal');
  }

  function renderTitle() {
    const it = state.titleItem;
    if (!it) return;
    const bg = it.backdrop || it.poster;
    $('#titleModalBody').innerHTML = `
      <button type="button" class="icon-btn modal-close" data-close aria-label="${esc(t('close'))}">✕</button>
      <div class="title-hero" style="${bg ? `background-image:url('${esc(bg)}')` : ''}"></div>
      <div class="title-head">
        ${it.poster ? `<img src="${esc(it.poster)}" alt="" width="84">` : ''}
        <div><h2 id="titleModalName" class="modal-title">${esc(it.title)}</h2><div class="meta" style="margin:4px 0 0">${metaLine(it)}${genresFor(it).map(g => `<span class="genre">${esc(g)}</span>`).join('')}</div></div>
      </div>
      <p class="overview">${esc(overviewFor(it) || t('title.noOverview'))}</p>
      ${enOnlyNote(it)}
      ${it.trailer ? `<p><a class="btn btn-ghost btn-sm trailer-link" href="https://www.youtube.com/watch?v=${encodeURIComponent(it.trailer)}" target="_blank" rel="noopener">▶ ${esc(t('title.trailer'))}</a></p>` : ''}
      ${it.releaseMY ? `<p class="muted">${esc(t(it.upcoming ? 'upcoming.date' : 'cinema.date', { date: fmtDate(it.releaseMY) }))}</p>` : ''}
      ${it.upcoming ? `<p class="notice">${esc(t('title.notYet'))}</p>`
        : it.inCinemas && !(it.availableApps || []).length ? `<p class="notice">${esc(t('title.inCinemas'))}</p>`
        : providersBlock(it) + checkBlock(it)}
      ${/^(movie|tv)-\d+$/.test(keyOf(it)) ? `<p><a class="title-page-link" href="/title/${esc(keyOf(it))}">${esc(t('title.page'))}</a></p>` : ''}
      ${reportBlock(it, 'm')}`;
  }

  // "Semak di": platform tempatan yang tidak dijejak automatik (yang sudah dalam "Tonton di" disembunyikan).
  function checkBlock(it) {
    const have = new Set((it.availableApps || []).map(a => a.id));
    const sites = CHECK_SITES.filter(s => !have.has(s.id));
    if (!sites.length) return '';
    return `<div class="check-sites"><span class="check-label">${esc(t('check.label'))}</span>${sites.map(s =>
      `<a class="check-link" href="${esc(checkUrl(s, it.title || ''))}" target="_blank" rel="noopener">${textBadge(s.label, s.color)}${esc(s.label)}</a>`).join('')}</div>`;
  }

  // "Platform salah atau tiada?": laporan ringkas ke admin (tiada data peribadi).
  // place: 'r' (hasil carian) atau 'm' (butiran), supaya id medan unik apabila kedua-duanya dipaparkan.
  function reportBlock(it, place) {
    if (!it || !it.title) return '';
    return `<details class="report-box">
      <summary>${esc(t('report.toggle'))}</summary>
      <form class="report-form" data-report-key="${esc(keyOf(it))}" data-report-title="${esc(it.title)}">
        <label class="sr-only" for="rn-${place}-${esc(keyOf(it))}">${esc(t('report.noteLabel'))}</label>
        <textarea id="rn-${place}-${esc(keyOf(it))}" name="note" rows="2" maxlength="500" placeholder="${esc(t('report.note'))}"></textarea>
        <button type="submit" class="btn btn-ghost btn-sm">${esc(t('report.send'))}</button>
        <p class="report-status" role="status" aria-live="polite"></p>
      </form>
    </details>`;
  }

  async function sendReport(form) {
    const btn = form.querySelector('button[type=submit]');
    const status = form.querySelector('.report-status');
    btn.disabled = true;
    try {
      const r = await fetch('/api/report', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: form.dataset.reportTitle, tmdbKey: form.dataset.reportKey, note: form.note.value })
      });
      if (r.status === 429) throw new Error('tooMany');
      if (!r.ok) throw new Error('failed');
      status.textContent = t('report.sent');
      form.note.value = '';
      form.note.hidden = true;
      btn.hidden = true;
    } catch (e) {
      status.textContent = t(e.message === 'tooMany' ? 'report.tooMany' : 'report.failed');
      btn.disabled = false;
    }
  }

  /* ---------- Snapshot muka depan (/api/home) ---------- */
  const itemOf = k => (state.home && state.home.items && state.home.items[k]) || null;
  const itemsOf = keys => (keys || []).map(itemOf).filter(Boolean);
  const platformOf = id => ((state.home && state.home.platforms) || []).find(p => p.id === id);
  function fmtDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return '';
    return new Intl.DateTimeFormat(state.lang === 'ms' ? 'ms-MY' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(`${iso}T00:00:00Z`));
  }
  // Logo platform: logo tempatan (empat platform utama), jika tidak logo TMDB dari snapshot.
  function appLogo(id) {
    const pl = platformOf(id);
    if (APP_LOGOS[id]) return { src: APP_LOGOS[id], label: pl ? pl.label : id };
    return pl ? { src: pl.logo || '/assets/img/favicon-48.png', label: pl.label } : null;
  }

  async function loadHome() {
    $('#trendingRow').innerHTML = Array.from({ length: 5 }, () => '<div class="poster-card"><div class="img-wrap skeleton"></div><div class="t"></div><div class="s"></div></div>').join('');
    try { state.home = await getJSON('/api/home'); } catch { state.home = null; }
    renderHero();
    renderTrendTabs();
    renderTrending();
    renderExtraRows();
    renderSuggestions();
    renderPlaceholder();
  }

  /* ---------- Latar hero: poster trending Malaysia (hiasan sahaja) ---------- */
  // Dimuat SELEPAS tajuk dan kotak carian (LCP kekal teks). Lapisan mutlak: tiada anjakan susun atur.
  function renderHero() {
    const box = $('#heroBg');
    const posters = (state.home && state.home.hero) || [];
    const conn = navigator.connection;
    if (!box || posters.length < 6 || (conn && conn.saveData)) return; // Save-Data: tiada poster langsung
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const rows = 3;
    const per = Math.ceil(posters.length / rows);
    box.classList.toggle('static', reduce);
    box.innerHTML = `<div class="hero-tilt">${Array.from({ length: rows }, (_, r) => {
      const list = posters.slice(r * per, r * per + per);
      // Senarai diulang dua kali supaya gelungan animasi bersambung tanpa jurang.
      const imgs = (reduce ? list : [...list, ...list]).map(src =>
        `<img src="${esc(src)}" alt="" width="185" height="278" decoding="async" fetchpriority="low" draggable="false">`).join('');
      return `<div class="hero-strip${r % 2 ? ' rev' : ''}">${imgs}</div>`;
    }).join('')}</div>`;
    let pending = box.querySelectorAll('img').length;
    const done = () => { if (--pending <= 0) box.classList.add('ready'); };
    box.querySelectorAll('img').forEach(img => { if (img.complete) done(); else { img.onload = done; img.onerror = done; } });
    setTimeout(() => box.classList.add('ready'), 2500);
  }

  /* ---------- Trending ---------- */
  function worldList(catId, app) {
    let list = itemsOf(state.home && state.home.world);
    if (app !== 'all') list = list.filter(it => (it.availableApps || []).some(a => a.id === app));
    if (catId === 'series') list = list.filter(it => it.mediaType === 'SERIES');
    if (catId === 'movies') list = list.filter(it => it.mediaType === 'MOVIE');
    if (catId === 'top') list = list.slice().sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
    return list;
  }

  function trendList(catId, app = state.trendApp, scope = state.trendScope) {
    const h = state.home;
    if (!h || !h.my) return [];
    if (scope === 'world') return worldList(catId, app);
    const c = TREND_CATS.find(x => x.id === catId);
    if (!c) return [];
    if (app === 'all') return itemsOf(h.my.categories && h.my.categories[c.all]);
    return itemsOf(h.my.byApp && h.my.byApp[app] && h.my.byApp[app][c.app]);
  }

  // Tab: platform dengan >= 10 tajuk disahkan (dari pelayan). Mod Sedunia: hanya yang ada tajuk.
  function trendApps() {
    const tabs = (state.home && state.home.tabs) || [];
    return ['all', ...(state.trendScope === 'world' ? tabs.filter(a => worldList('all', a).length) : tabs)];
  }

  // Sub-tajuk trending: semua senarai Malaysia disusun tetingkap 12 bulan dahulu (terkini), kemudian populariti.
  function trendSubText(world) {
    return t(world ? 'trending.subWorld' : 'trending.sub');
  }

  function renderTrendTabs() {
    const world = state.trendScope === 'world';
    $('#trendTitle').textContent = t(world ? 'trending.titleWorld' : 'trending.title');
    $('#trendSub').textContent = trendSubText(world);
    document.querySelectorAll('#trendScope [data-scope]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scope === state.trendScope)));
    if (!state.home || !state.home.my) { $('#platformTabs').innerHTML = ''; $('#categoryChips').innerHTML = ''; return; }
    const apps = trendApps();
    if (!apps.includes(state.trendApp)) state.trendApp = 'all';
    $('#platformTabs').innerHTML = apps.map(a => {
      const logo = a === 'all' ? null : appLogo(a);
      const label = a === 'all' ? t('trending.all') : (logo ? logo.label : a);
      return `<button type="button" class="tab" role="tab" data-app="${esc(a)}" aria-selected="${a === state.trendApp}">${logo ? `<img src="${esc(logo.src)}" alt="" width="20" height="20">` : ''}${esc(label)}</button>`;
    }).join('');
    const ids = world ? WORLD_CATS : TREND_CATS.map(c => c.id);
    const cats = ids.filter(id => trendList(id).length);
    if (!cats.includes(state.trendCat) && cats.length) state.trendCat = cats[0];
    $('#categoryChips').innerHTML = cats.map(id =>
      `<button type="button" class="chip" data-trend-cat="${id}" aria-pressed="${id === state.trendCat}">${esc(t('cat.' + id))}</button>`).join('');
    const note = $('#trendNote');
    note.hidden = state.trendApp !== 'disney';
    note.textContent = t('trending.disneyNote');
  }

  // Lencana kad: platform tab semasa (jika tajuk ada di situ), atau aplikasi pertama dalam
  // availableApps (susunan tetap dari pelayan) untuk "All platforms".
  function trendBadgeApp(it) {
    const apps = it.availableApps || [];
    if (state.trendApp !== 'all' && apps.some(a => a.id === state.trendApp)) return state.trendApp;
    return apps.length ? apps[0].id : null;
  }

  function badgeImg(it) {
    const id = trendBadgeApp(it);
    if (!id) return '';
    const app = (it.availableApps || []).find(a => a.id === id) || {};
    const logo = appLogo(id) || (app.logo ? { src: app.logo, label: app.label } : null);
    return logo ? `<img class="badge-app" src="${esc(logo.src)}" alt="${esc(logo.label)}">` : '';
  }

  const currentTrend = () => trendList(state.trendCat).slice(0, state.trendScope === 'world' ? 30 : 10);

  function renderTrending() {
    const list = currentTrend();
    const row = $('#trendingRow');
    if (!list.length) {
      row.innerHTML = `<div class="state" style="grid-column:1/-1">${esc(t('trending.empty'))}</div>`;
      return;
    }
    // Sedunia dan Malaysia: semua tajuk sudah boleh ditonton di Malaysia (ada lencana platform).
    row.innerHTML = list.map((it, i) => {
      return `<button type="button" class="poster-card" data-trend="${i}">
        <div class="img-wrap">
          ${it.poster ? `<img src="${esc(it.poster)}" alt="" loading="lazy">` : ''}
          <span class="rank">#${i + 1}</span>
          ${badgeImg(it)}
        </div>
        <div class="t">${esc(it.title)}</div>
        <div class="s">${esc([it.year, t(it.mediaType === 'SERIES' ? 'type.series' : 'type.movie'), genresFor(it, 1)[0]].filter(Boolean).join(' · '))}</div>
      </button>`;
    }).join('');
    row.scrollLeft = 0;
  }

  /* ---------- Di pawagam & akan datang ---------- */
  // Akan Datang: tarikh keluar terdekat dahulu (tajuk tanpa tarikh di hujung; susunan asal jika sama).
  const byRelease = list => list.map((it, i) => [it, i]).sort((a, b) => {
    const da = a[0].releaseMY || '9999', db = b[0].releaseMY || '9999';
    return da < db ? -1 : da > db ? 1 : a[1] - b[1];
  }).map(x => x[0]);
  const upcomingList = () => byRelease(itemsOf(state.home && state.home.upcoming && state.home.upcoming[state.upType === 'tv' ? 'tv' : 'movies']));
  function rowCards(list, kind) {
    return list.map((it, i) => `<button type="button" class="poster-card" data-row="${kind}" data-i="${i}">
        <div class="img-wrap">
          ${it.poster ? `<img src="${esc(it.poster)}" alt="" loading="lazy">` : ''}
          ${kind === 'cinema' ? `<span class="badge-flag cinema">${esc(t('badge.cinema'))}</span>` : ''}
        </div>
        <div class="t">${esc(it.title)}</div>
        <div class="s">${esc(it.releaseMY ? t(kind === 'cinema' ? 'cinema.date' : 'upcoming.date', { date: fmtDate(it.releaseMY) }) : '')}</div>
      </button>`).join('');
  }
  function renderExtraRows() {
    const h = state.home;
    const cinemas = itemsOf(h && h.cinemas);
    $('#cinemas').hidden = !cinemas.length;
    $('#cinemaRow').innerHTML = rowCards(cinemas, 'cinema');
    const hasUp = h && h.upcoming && ((h.upcoming.movies || []).length || (h.upcoming.tv || []).length);
    $('#upcoming').hidden = !hasUp;
    document.querySelectorAll('#upcomingType [data-up]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.up === state.upType)));
    const up = upcomingList();
    $('#upcomingRow').innerHTML = up.length ? rowCards(up, 'upcoming') : `<div class="state" style="grid-column:1/-1">${esc(t('upcoming.empty'))}</div>`;
    $('#upcomingRow').scrollLeft = 0;
  }

  // Contoh dalam kotak carian: 3 tajuk teratas Trending Malaysia (lalai), sandaran statik jika tiada data.
  function renderPlaceholder() {
    const top = state.home ? trendList('series', 'all', 'my').slice(0, 3).map(it => it.title).filter(Boolean) : [];
    $('#searchInput').placeholder = top.length === 3 ? t('search.placeholderDyn', { titles: top.join(', ') }) : t('search.placeholder');
  }

  function renderSuggestions() {
    const picks = [...trendList('series', 'all', 'my').slice(0, 2), ...trendList('movies', 'all', 'my').slice(0, 2)];
    $('#suggestions').innerHTML = picks.length
      ? `<span class="muted suggest-label">${esc(t('search.popular'))}</span>` + picks.map(it => `<button type="button" data-suggest="${esc(it.title)}">${esc(it.title)}</button>`).join('')
      : '';
  }

  /* ---------- Acara ---------- */
  function bindEvents() {
    $('#searchForm').addEventListener('submit', e => { e.preventDefault(); runSearch($('#searchInput').value); });
    $('#clearSearch').addEventListener('click', () => {
      hideSearch();
      if (urlQuery()) history.pushState(null, '', searchUrl(''));
      $('#searchInput').focus();
    });
    window.addEventListener('popstate', () => {
      const q = urlQuery();
      if (q === state.lastQuery) return; // hanya #seksyen berubah
      if (!q) { hideSearch(); return; }
      $('#searchInput').value = q;
      runSearch(q, { push: false });
    });
    $('#langToggle').addEventListener('click', () => setLang(state.lang === 'en' ? 'ms' : 'en'));
    $('#themeToggle').addEventListener('click', toggleTheme);

    document.addEventListener('submit', e => {
      const f = e.target.closest('form.report-form');
      if (f) { e.preventDefault(); sendReport(f); }
    });
    document.addEventListener('click', e => {
      const el = e.target;
      const sug = el.closest('[data-suggest]');
      if (sug) { $('#searchInput').value = sug.dataset.suggest; runSearch(sug.dataset.suggest); return; }
      const res = el.closest('[data-result]');
      if (res && Array.isArray(state.results)) { openTitle(state.results[Number(res.dataset.result)]); return; }
      const tr = el.closest('[data-trend]');
      if (tr) { openTitle(currentTrend()[Number(tr.dataset.trend)]); return; }
      const rc = el.closest('[data-row]');
      if (rc) { openTitle((rc.dataset.row === 'cinema' ? itemsOf(state.home && state.home.cinemas) : upcomingList())[Number(rc.dataset.i)]); return; }
      const sc = el.closest('[data-scope]');
      if (sc) {
        state.trendScope = sc.dataset.scope === 'world' ? 'world' : 'my';
        state.trendCat = state.trendScope === 'world' ? 'all' : 'series'; // penapis pertama mod itu
        try { localStorage.setItem(KEYS.trendScope, state.trendScope); } catch { /* abaikan */ }
        renderTrendTabs(); renderTrending(); return;
      }
      const ut = el.closest('[data-up]');
      if (ut) { state.upType = ut.dataset.up === 'tv' ? 'tv' : 'movie'; renderExtraRows(); return; }
      const tab = el.closest('[data-app]');
      if (tab) {
        state.trendApp = tab.dataset.app;
        // Pilih cip pertama yang ada tajuk untuk platform ini (cip kosong disembunyikan).
        const ids = state.trendScope === 'world' ? WORLD_CATS : TREND_CATS.map(c => c.id);
        state.trendCat = ids.find(id => trendList(id).length) || ids[0];
        renderTrendTabs(); renderTrending(); return;
      }
      const tc = el.closest('[data-trend-cat]');
      if (tc) { state.trendCat = tc.dataset.trendCat; renderTrendTabs(); renderTrending(); return; }
      const close = el.closest('[data-close]');
      if (close) { close.closest('dialog').close(); return; }
      if (el.tagName === 'DIALOG') el.close();
    });
  }

  // Laman lama menyimpan akaun, kata laluan, pesanan, troli dan data pelanggan dalam pelayar: padam semuanya.
  function cleanupOldStorage() {
    try {
      const keep = new Set([KEYS.lang, KEYS.theme, KEYS.trendScope]);
      Object.keys(localStorage).forEach(k => { if (/^spystore_/i.test(k) && !keep.has(k)) localStorage.removeItem(k); });
    } catch { /* abaikan */ }
  }

  /* ---------- Tatal automatik baris poster (desktop sahaja) ---------- */
  // Trending: tatal ikut tetikus sahaja. Di Pawagam & Akan Datang: juga bergerak sendiri.
  // Telefon dan peranti sentuh tidak disentuh (swipe + scroll-snap kekal).
  const ROWS = [['trendingRow', false, 'row.trending'], ['cinemaRow', true, 'row.cinema'], ['upcomingRow', true, 'row.upcoming']];
  function setupRowScroll() {
    const RA = window.RowAutoscroll;
    if (!RA || !window.matchMedia) return;
    const mq = matchMedia('(hover: hover) and (pointer: fine)');
    const apply = () => ROWS.forEach(([id, autoplay, labelKey]) => {
      const row = document.getElementById(id);
      if (!row) return;
      if (mq.matches) RA.attach(row, { edgeHover: true, autoplay, labelKey, t });
      else RA.detach(row);
    });
    apply();
    if (mq.addEventListener) mq.addEventListener('change', apply);
  }

  function init() {
    cleanupOldStorage();
    let saved = null;
    try { saved = localStorage.getItem(KEYS.lang); } catch { /* abaikan */ }
    // Pilihan tersimpan diutamakan; jika tiada, ikut bahasa pelayar (ms, ms-MY → BM).
    if (saved === 'ms' || saved === 'my') state.lang = 'ms';
    else if (saved === 'en') state.lang = 'en';
    else state.lang = /^ms\b/i.test(navigator.language || '') ? 'ms' : 'en';
    try { state.trendScope = localStorage.getItem(KEYS.trendScope) === 'world' ? 'world' : 'my'; } catch { /* abaikan */ }
    if (state.trendScope === 'world') state.trendCat = 'all';
    $('#year').textContent = new Date().getFullYear();
    applyStatic();
    renderTrendTabs();
    bindEvents();
    setupRowScroll();
    const q = urlQuery();
    if (q) { $('#searchInput').value = q; runSearch(q, { push: false }); }
    loadHome();
  }

  init();
})();

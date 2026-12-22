#!/usr/bin/env node
// Audit ketersediaan (BACA SAHAJA): bandingkan apa yang benar-benar ada di platform streaming Malaysia
// dengan apa yang carian SPYSTORE paparkan (providersFor() dalam api/_lib/providers.js).
// Tidak menulis ke Firestore, tidak memanggil API awam website, tidak mengubah kod website.
//
// Guna:
//   node scripts/audit-availability.js [--budget 70] [--top 1000] [--services netflix,prime]
//        [--trending fail.json] [--no-viu] [--report-only]
// Persekitaran:
//   STREAMING_AVAILABILITY_KEY  kunci Movie of the Night (dihantar sebagai X-API-Key)
//   TMDB_READ_TOKEN (Bearer) atau TMDB_API_KEY (api_key)
//   Node 22+: guna fetch global. Di belakang proksi: NODE_USE_ENV_PROXY=1.
//
// Sumber kebenaran:
//   - Movie of the Night /v4/shows/search/filters (country=my, catalogs=<servis>, ikut populariti menurun),
//     hanya tawaran 'subscription' dan 'free' dikira.
//   - Sitemap rasmi Viu Malaysia (tajuk dipadankan ke TMDB dengan padanan TEPAT sahaja).
// Kuota Movie of the Night: maksimum --budget permintaan sehari (lalai 70), kursor disimpan dalam
// scripts/.audit-state.json supaya audit boleh disambung esok. Berhenti serta-merta pada 401/403/429.
'use strict';
const fs = require('fs');
const path = require('path');
const { providersFor, mapLimit } = require('../api/_lib/providers');

const ROOT = path.join(__dirname, '..');
const STATE_FILE = path.join(__dirname, '.audit-state.json');
const CACHE_FILE = path.join(ROOT, 'reports', '.tmdb-cache.json');
const REPORT_DIR = path.join(ROOT, 'reports');
const MOTN = 'https://api.movieofthenight.com/v4';
const TMDB = 'https://api.themoviedb.org/3';
const COUNTED_TYPES = ['subscription', 'free'];
const KHUNSA = 'tv/249110';
const REGIONS_KEPT = ['MY', 'SG', 'ID', 'TH', 'PH', 'US']; // rantau yang dibaca providersFor()

// Servis yang diaudit: id Movie of the Night → label, jenis tawaran yang wujud di MY,
// dan cara website memaparkannya (aplikasi SPYSTORE atau nama dalam otherProviders).
const SERVICES = {
  netflix: { label: 'Netflix', types: ['subscription'], app: 'netflix' },
  prime: { label: 'Prime Video', types: ['subscription', 'free'], app: 'primevideo' },
  hbo: { label: 'HBO Max', types: ['subscription'], app: 'hbomax' },
  disney: { label: 'Disney+', types: ['subscription'], app: 'disney' },
  apple: { label: 'Apple TV+', types: ['subscription'], other: /^apple tv(\+| plus)?$/i },
  rakutenviki: { label: 'Rakuten Viki', types: ['subscription', 'free'], other: /viki/i },
  viu: { label: 'Viu', app: 'viu', other: /^viu\b/i } // sumber: sitemap; app 'viu' jika providersFor() memaparkannya di "Tonton di"
};
const APP_TO_SERVICE = { netflix: 'netflix', primevideo: 'prime', hbomax: 'hbo', disney: 'disney' };
const VIU_SITEMAPS = [
  'https://www.viu.com/ott/my/v1/sitemap/my-en-vod-01.xml',
  'https://www.viu.com/ott/my/v1/sitemap/my-ms-vod-01.xml'
];

// ---------- argumen ----------
function parseArgs(argv) {
  const a = { budget: 70, top: 1000, services: Object.keys(SERVICES).filter(s => s !== 'viu'), viu: true,
    trending: null, reportOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--budget') a.budget = Number(argv[++i]);
    else if (k === '--top') a.top = Number(argv[++i]);
    else if (k === '--services') a.services = argv[++i].split(',').filter(s => SERVICES[s] && s !== 'viu');
    else if (k === '--trending') a.trending = argv[++i];
    else if (k === '--no-viu') a.viu = false;
    else if (k === '--report-only') a.reportOnly = true;
  }
  return a;
}

const klDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(d);
const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return dflt; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };

class StopError extends Error {}

// ---------- Movie of the Night (berkuota) ----------
function makeMotn(state, budget) {
  const key = process.env.STREAMING_AVAILABILITY_KEY || '';
  return async function motn(pathAndQuery) {
    if (state.usage.used >= budget) throw new StopError(`bajet harian ${budget} permintaan Movie of the Night habis`);
    state.usage.used++;
    const r = await fetch(MOTN + pathAndQuery, {
      headers: key ? { 'X-API-Key': key } : {},
      signal: AbortSignal.timeout(20000)
    });
    const q = {
      granted: r.headers.get('x-quota-granted'), used: r.headers.get('x-quota-used'), reset: r.headers.get('x-quota-reset')
    };
    if (q.granted) state.quota = { ...q, seenAt: new Date().toISOString() };
    if ([401, 403, 429].includes(r.status)) throw new StopError(`Movie of the Night HTTP ${r.status} — berhenti`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Movie of the Night HTTP ${r.status} untuk ${pathAndQuery}`);
    return r.json();
  };
}

// Simpan maklumat tajuk dari respons Movie of the Night (semua servis MY yang dikira, bukan sahaja katalog semasa).
function recordShow(state, show) {
  if (!show || !show.tmdbId) return null;
  const opts = (show.streamingOptions && show.streamingOptions.my) || [];
  const services = [...new Set(opts.filter(o => o && o.service && COUNTED_TYPES.includes(o.type)).map(o => o.service.id))];
  const prev = state.titles[show.tmdbId] || {};
  state.titles[show.tmdbId] = {
    title: show.title || prev.title || '', originalTitle: show.originalTitle || prev.originalTitle || '',
    year: show.releaseYear || show.firstAirYear || prev.year || '', services, ranks: prev.ranks || {}
  };
  return state.titles[show.tmdbId];
}

async function fetchCatalogPage(state, motn, svc, top) {
  const s = state.services[svc] || (state.services[svc] = { cursor: null, fetched: 0, pages: 0, done: false });
  if (s.done) return false;
  const catalogs = SERVICES[svc].types.map(t => `${svc}.${t}`).join(',');
  const q = new URLSearchParams({ country: 'my', catalogs, order_by: 'popularity_1year', order_direction: 'desc', output_language: 'en' });
  if (s.cursor) q.set('cursor', s.cursor);
  const j = await motn(`/shows/search/filters?${q}`);
  const shows = (j && j.shows) || [];
  for (const show of shows) {
    const t = recordShow(state, show);
    if (t && t.ranks[svc] == null) t.ranks[svc] = ++s.fetched;
  }
  s.pages++;
  s.cursor = j && j.nextCursor;
  if (!j || !j.hasMore || !s.cursor || s.fetched >= top) { s.done = true; s.exhausted = !(j && j.hasMore); }
  return true;
}

async function lookupShow(state, motn, tmdbKey) {
  if (state.lookups[tmdbKey]) return;
  const [type, id] = tmdbKey.split('/');
  const j = await motn(`/shows/${type}/${id}?country=my&output_language=en`);
  if (!j) { state.lookups[tmdbKey] = 'notfound'; return; }
  recordShow(state, j);
  state.lookups[tmdbKey] = 'ok';
}

// ---------- TMDB (tanpa kuota harian; had 30 permintaan sesaat; dicache dalam fail) ----------
function makeTmdb() {
  const bearer = process.env.TMDB_READ_TOKEN || '';
  const apiKey = process.env.TMDB_API_KEY || '';
  let nextSlot = 0;
  const gap = Math.ceil(1000 / 28); // < 30 sesaat
  return async function tmdb(p, params = {}) {
    const now = Date.now();
    const wait = Math.max(0, nextSlot - now);
    nextSlot = Math.max(now, nextSlot) + gap;
    if (wait) await new Promise(r => setTimeout(r, wait));
    const u = new URL(TMDB + p);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    if (!bearer && apiKey) u.searchParams.set('api_key', apiKey);
    const r = await fetch(u, { headers: bearer ? { Authorization: `Bearer ${bearer}` } : {}, signal: AbortSignal.timeout(15000) });
    if ([401, 403, 429].includes(r.status)) throw new StopError(`TMDB HTTP ${r.status} — berhenti`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`TMDB HTTP ${r.status} untuk ${p}`);
    return r.json();
  };
}

async function tmdbDetails(cache, tmdb, tmdbKey) {
  if (cache[tmdbKey] !== undefined) return cache[tmdbKey];
  const [type, id] = tmdbKey.split('/');
  const j = await tmdb(`/${type}/${id}`, { append_to_response: 'watch/providers', language: 'en-US' });
  if (!j) return (cache[tmdbKey] = null);
  const all = (j['watch/providers'] && j['watch/providers'].results) || {};
  const results = {};
  for (const r of REGIONS_KEPT) if (all[r]) results[r] = all[r];
  return (cache[tmdbKey] = {
    title: j.title || j.name || '', originalTitle: j.original_title || j.original_name || '',
    year: String(j.release_date || j.first_air_date || '').slice(0, 4), lang: j.original_language || '',
    popularity: j.popularity || 0, wp: { results }
  });
}

// ---------- Viu ----------
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

// URL sitemap → tajuk. Buang id, nombor episod/musim dan akhiran bahasa daripada slug.
function viuTitleFromUrl(loc) {
  let seg;
  try { seg = decodeURIComponent(new URL(loc).pathname.split('/').filter(Boolean).pop() || ''); } catch (e) { return ''; }
  return seg.replace(/[-_]+/g, ' ')
    .replace(/\b(ep|episode|eps)\s*\d+.*$/i, '')
    .replace(/\b(season|musim|s)\s*\d+\b.*$/i, '')
    .replace(/^\d+\s+|\s+\d+$/g, '')
    .replace(/\s+/g, ' ').trim();
}

async function viuTitles() {
  const titles = new Map();
  for (const url of VIU_SITEMAPS) {
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if ([401, 403, 429].includes(r.status)) throw new StopError(`Viu sitemap HTTP ${r.status} — berhenti`);
    if (!r.ok) throw new Error(`Viu sitemap HTTP ${r.status}: ${url}`);
    const xml = await r.text();
    for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
      const t = viuTitleFromUrl(m[1].replace(/&amp;/g, '&'));
      if (t && !titles.has(norm(t))) titles.set(norm(t), t);
    }
  }
  return [...titles.values()];
}

// Padanan TEPAT: tajuk atau tajuk asal TMDB sama dengan tajuk Viu selepas dinormalkan, dan hanya satu calon.
async function matchViu(cache, tmdb, title) {
  const ck = `viu:${norm(title)}`;
  if (cache[ck] !== undefined) return cache[ck];
  const j = await tmdb('/search/multi', { query: title, include_adult: 'false', language: 'en-US' });
  const exact = ((j && j.results) || []).filter(r => (r.media_type === 'movie' || r.media_type === 'tv') &&
    [r.title, r.name, r.original_title, r.original_name].some(x => x && norm(x) === norm(title)));
  const res = exact.length === 1 ? { key: `${exact[0].media_type}/${exact[0].id}` }
    : { key: null, reason: exact.length ? `samar (${exact.length} padanan tepat)` : 'tiada padanan tepat' };
  return (cache[ck] = res);
}

// ---------- pengelasan ----------
function websiteView(det) {
  const { apps, others } = providersFor(det ? det.wp : null);
  return { apps, others, label: [...apps.map(a => (a.label || a.id) + (a.estimated ? '~' : '')), ...others.map(o => o.name)].join('; ') };
}
function shownOn(svc, view) {
  const s = SERVICES[svc];
  if (s.app && view.apps.some(a => a.id === s.app)) return true;
  return Boolean(s.other) && [...view.apps.map(a => a.label), ...view.others.map(o => o.name)].some(n => s.other.test(n || ''));
}
function classify(svc, view) {
  if (shownOn(svc, view)) return 'OK';
  return view.apps.length || view.others.length ? 'PLATFORM_TERTINGGAL' : 'TIADA_LANGSUNG';
}

// ---------- laporan ----------
const csvCell = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '—');

function writeReports({ rows, salah, trendingInfo, viuInfo, state, args, khunsa }) {
  const day = klDate();
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const cols = ['tmdb_id', 'jenis', 'tajuk', 'tajuk_asal', 'tahun', 'bahasa_asal', 'populariti',
    'platform_sebenar', 'platform_website', 'status', 'sumber'];
  const all = [...rows, ...salah].sort((a, b) => a.status.localeCompare(b.status) || b.populariti - a.populariti);
  fs.writeFileSync(path.join(REPORT_DIR, `audit-${day}.csv`),
    [cols.join(','), ...all.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\n') + '\n');

  const L = [];
  const line = (...x) => L.push(x.join(''));
  const tbl = (head, body) => { line('| ', head.join(' | '), ' |'); line('|', head.map(() => '---').join('|'), '|'); body.forEach(b => line('| ', b.join(' | '), ' |')); line(''); };
  const fmt = r => `${r.tajuk}${r.tajuk_asal && r.tajuk_asal !== r.tajuk ? ` (${r.tajuk_asal})` : ''} — ${r.jenis}-${r.tmdb_id}, ${r.tahun || '?'}`;

  line(`# Audit ketersediaan platform — ${day}`); line('');
  line('Baca sahaja. Platform website dikira dengan `providersFor()` sedia ada (data TMDB/JustWatch MY). ',
    'Sumber kebenaran: Movie of the Night (tawaran subscription/free, country=my) dan sitemap Viu Malaysia.'); line('');
  line(`Kuota Movie of the Night: ${state.quota ? `${state.quota.used}/${state.quota.granted} digunakan, reset ${state.quota.reset}` : 'tidak diketahui'}; `,
    `audit hari ini: ${state.usage.used}/${args.budget} permintaan.`); line('');
  line(`Semakan kewarasan Khunsa (${KHUNSA}): **${khunsa}**`); line('');

  line('## Kemajuan setiap servis');
  tbl(['Servis', 'Tajuk diaudit', 'Sasaran', 'Siap', 'Halaman API'], args.services.map(s => {
    const st = state.services[s] || { fetched: 0, pages: 0 };
    const target = st.exhausted ? st.fetched : args.top;
    return [SERVICES[s].label, rows.filter(r => r._svc === s).length, target, pct(Math.min(st.fetched, target), target), st.pages];
  }).concat(viuInfo ? [['Viu', rows.filter(r => r._svc === 'viu').length, viuInfo.total, pct(viuInfo.matched, viuInfo.total) + ' dipadankan', 'sitemap']] : []));

  line('## Status mengikut platform');
  const statuses = ['OK', 'TIADA_LANGSUNG', 'PLATFORM_TERTINGGAL'];
  const svcs = [...args.services, ...(viuInfo ? ['viu'] : [])];
  tbl(['Servis', 'Jumlah', ...statuses], svcs.map(s => {
    const rs = rows.filter(r => r._svc === s);
    return [SERVICES[s].label, rs.length, ...statuses.map(st => { const n = rs.filter(r => r.status === st).length; return `${n} (${pct(n, rs.length)})`; })];
  }).concat([['**Semua**', rows.length, ...statuses.map(st => { const n = rows.filter(r => r.status === st).length; return `${n} (${pct(n, rows.length)})`; })]]));

  line('## 30 tajuk TIADA_LANGSUNG paling popular');
  const tiada = rows.filter(r => r.status === 'TIADA_LANGSUNG').sort((a, b) => b.populariti - a.populariti);
  const seen = new Set();
  tiada.filter(r => !seen.has(r._key) && seen.add(r._key)).slice(0, 30)
    .forEach((r, i) => line(`${i + 1}. ${fmt(r)} — sebenar: ${rows.filter(x => x._key === r._key).map(x => x.platform_sebenar).join(', ')} (populariti ${r.populariti.toFixed(1)})`));
  line('');

  line('## Tajuk berbahasa Melayu (ms) yang bermasalah');
  const ms = rows.filter(r => r.bahasa_asal === 'ms' && r.status !== 'OK').sort((a, b) => b.populariti - a.populariti);
  if (!ms.length) line('Tiada.');
  ms.forEach(r => line(`- ${fmt(r)} — ${r.status}: sebenar ${r.platform_sebenar}, website "${r.platform_website || 'tiada'}"`));
  line('');

  line('## PLATFORM_SALAH (positif palsu dalam /api/trending)');
  if (!trendingInfo) line('Tidak disemak: jalankan dengan `--trending <fail JSON /api/trending>`.');
  else {
    line(`Tajuk trending unik: ${trendingInfo.total}; disahkan dengan Movie of the Night: ${trendingInfo.checked}; `,
      `belum disemak (kuota): ${trendingInfo.pending}; tiada dalam Movie of the Night: ${trendingInfo.notFound}.`); line('');
    if (!salah.length) line('Tiada positif palsu dalam tajuk yang telah disemak.');
    salah.forEach(r => line(`- ${fmt(r)} — website: ${r.platform_website}; sebenar: ${r.platform_sebenar || 'tiada platform yang dikira'}`));
  }
  line('');

  if (viuInfo) {
    line('## Viu: tajuk yang tidak dapat dipadankan');
    line(`Jumlah tajuk unik dalam sitemap: ${viuInfo.total}; dipadankan: ${viuInfo.matched}; tidak dapat dipadankan: ${viuInfo.unmatched.length}.`); line('');
    viuInfo.unmatched.slice(0, 10).forEach(u => line(`- ${u.title} — ${u.reason}`));
    line('');
  }

  line('## Anggaran kuota untuk semakan semula mingguan');
  const pages = n => Math.ceil(n / 20);
  line(`- ${args.top} tajuk teratas setiap servis (${args.services.length} servis): ${pages(args.top) * args.services.length} permintaan seminggu (~${Math.round(pages(args.top) * args.services.length * 4.35)} sebulan).`);
  line(`- 200 tajuk teratas setiap servis: ${pages(200) * args.services.length} permintaan seminggu (~${Math.round(pages(200) * args.services.length * 4.35)} sebulan).`);
  line(`- Ditambah semakan terus tajuk trending yang tiada dalam senarai katalog: ~${trendingInfo ? trendingInfo.lookupsUsed : '?'} permintaan.`);
  line('- Pelan percuma: 1000 permintaan sebulan, dikongsi dengan website.'); line('');

  line('## Tidak dapat diaudit');
  line('iQIYI, WeTV, Tonton, sooka dan Astro GO tidak diaudit: tiada sumber kebenaran automatik untuk katalog Malaysia platform ini.');
  line('');
  line('Nota: Disney+ dalam carian juga disahkan terus dengan Movie of the Night bagi 6 hasil teratas setiap carian, jadi sebahagian baris Disney+ di sini mungkin betul semasa carian sebenar. Lajur platform_website mencerminkan providersFor() sahaja; `~` = anggaran.');
  fs.writeFileSync(path.join(REPORT_DIR, `audit-${day}.md`), L.join('\n') + '\n');
  return day;
}

// ---------- utama ----------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const state = readJson(STATE_FILE, {});
  state.services = state.services || {};
  state.titles = state.titles || {};
  state.lookups = state.lookups || {};
  const today = klDate();
  if (!state.usage || state.usage.day !== today) state.usage = { day: today, used: 0 };
  const cache = readJson(CACHE_FILE, {});
  const motn = makeMotn(state, args.budget);
  const tmdb = makeTmdb();
  let stopped = null;
  const save = () => { writeJson(STATE_FILE, state); writeJson(CACHE_FILE, cache); };

  const trending = args.trending ? readJson(args.trending, null) : null;
  const trendKeys = [];
  if (trending) {
    const seen = new Set();
    const lists = [...Object.values(trending.categories || {}), ...Object.values(trending.byApp || {}).flatMap(v => Object.values(v))];
    for (const list of lists) for (const it of Array.isArray(list) ? list : []) {
      const k = `${it.mediaType === 'SERIES' ? 'tv' : 'movie'}/${it.id}`;
      if (!seen.has(k)) { seen.add(k); trendKeys.push({ key: k, item: it }); }
    }
  }

  // 1) Movie of the Night: semakan Khunsa dahulu, kemudian katalog (giliran halaman demi halaman,
  //    supaya setiap servis maju seiring), kemudian tajuk trending yang belum ada datanya.
  if (!args.reportOnly) {
    try {
      if (!state.titles[KHUNSA]) await lookupShow(state, motn, KHUNSA);
      let progressed = true;
      while (progressed) {
        progressed = false;
        for (const svc of args.services) if (await fetchCatalogPage(state, motn, svc, args.top)) progressed = true;
      }
      if (trending) {
        state.trendingLookups = state.trendingLookups || 0;
        for (const { key } of trendKeys) {
          if (state.titles[key] || state.lookups[key]) continue;
          await lookupShow(state, motn, key);
          state.trendingLookups++;
        }
      }
    } catch (e) {
      if (!(e instanceof StopError)) throw e;
      stopped = e.message;
    } finally { save(); }
  }

  // 2) TMDB untuk setiap tajuk sumber kebenaran (dicache).
  const truthKeys = Object.keys(state.titles).filter(k => {
    const t = state.titles[k];
    return Object.keys(t.ranks).length || k === KHUNSA || trendKeys.some(x => x.key === k);
  });
  try {
    await mapLimit(truthKeys, 8, k => tmdbDetails(cache, tmdb, k));
  } catch (e) { if (!(e instanceof StopError)) throw e; stopped = stopped || e.message; }
  save();

  const makeRow = (k, svc, det, view, status, sumber) => {
    const t = state.titles[k] || {};
    const [type, id] = k.split('/');
    return {
      _key: k, _svc: svc, tmdb_id: id, jenis: type, tajuk: (det && det.title) || t.title || '',
      tajuk_asal: (det && det.originalTitle) || t.originalTitle || '', tahun: (det && det.year) || t.year || '',
      bahasa_asal: (det && det.lang) || '', populariti: (det && det.popularity) || 0,
      platform_sebenar: svc ? SERVICES[svc].label : '', platform_website: view.label, status, sumber
    };
  };

  // 3) Pengelasan untuk servis yang diaudit (satu baris bagi setiap tajuk × platform sebenar).
  const rows = [];
  for (const k of truthKeys) {
    const t = state.titles[k];
    if (!Object.keys(t.ranks).length && k !== KHUNSA) continue;
    const det = cache[k];
    const view = websiteView(det);
    for (const svc of t.services.filter(s => args.services.includes(s))) {
      const src = t.ranks[svc] != null ? `motn:${svc}#${t.ranks[svc]}` : `motn:carian-terus`;
      rows.push(makeRow(k, svc, det, view, classify(svc, view), src));
    }
  }

  // Semakan kewarasan Khunsa.
  const kt = state.titles[KHUNSA];
  const kr = rows.find(r => r._key === KHUNSA && r._svc === 'netflix');
  let khunsa;
  if (!kt && state.lookups[KHUNSA] === 'notfound') khunsa = 'GAGAL — Movie of the Night tiada rekod untuk tajuk ini (HTTP 404), jadi ia tidak dapat menjadi sumber kebenaran untuk Khunsa';
  else if (!kt) khunsa = 'BELUM DISEMAK (kuota)';
  else if (!kt.services.includes('netflix')) khunsa = `GAGAL — Movie of the Night tidak menyenaraikan Netflix MY (servis: ${kt.services.join(', ') || 'tiada'})`;
  else if (!kr || kr.status !== 'TIADA_LANGSUNG') khunsa = `GAGAL — status ${kr ? kr.status : 'tiada baris'}, website: "${kr ? kr.platform_website : ''}"`;
  else khunsa = 'LULUS — Netflix (Movie of the Night) → TIADA_LANGSUNG di website';

  // 4) Viu.
  let viuInfo = null;
  if (args.viu) {
    try {
      const titles = await viuTitles();
      const unmatched = [];
      const seenKeys = new Set();
      let matched = 0;
      await mapLimit(titles, 8, async title => {
        const m = await matchViu(cache, tmdb, title);
        if (!m.key) { unmatched.push({ title, reason: m.reason }); return; }
        matched++;
        if (seenKeys.has(m.key)) return;
        seenKeys.add(m.key);
        const det = await tmdbDetails(cache, tmdb, m.key);
        const view = websiteView(det);
        if (!state.titles[m.key]) state.titles[m.key] = { title, originalTitle: '', year: '', services: [], ranks: {} };
        rows.push(makeRow(m.key, 'viu', det, view, classify('viu', view), 'viu:sitemap'));
      });
      viuInfo = { total: titles.length, matched, unmatched: unmatched.sort((a, b) => a.title.localeCompare(b.title)) };
    } catch (e) {
      if (e instanceof StopError) stopped = stopped || e.message;
      else console.error('[audit] Viu dilangkau:', e.message);
    }
    save();
  }

  // 5) PLATFORM_SALAH untuk tajuk /api/trending.
  const salah = [];
  let trendingInfo = null;
  if (trending) {
    let checked = 0, pending = 0, notFound = 0;
    for (const { key, item } of trendKeys) {
      const t = state.titles[key];
      if (!t) { if (state.lookups[key] === 'notfound') notFound++; else pending++; continue; }
      checked++;
      for (const a of item.availableApps || []) {
        const svc = APP_TO_SERVICE[a.id];
        if (svc && !t.services.includes(svc)) {
          const det = cache[key];
          const view = { label: (item.availableApps || []).map(x => x.id + (x.estimated ? '~' : '')).join('; ') };
          const r = makeRow(key, null, det, view, 'PLATFORM_SALAH', `trending:${a.id}`);
          r.platform_sebenar = t.services.map(s => (SERVICES[s] ? SERVICES[s].label : s)).join('; ');
          r.tajuk = r.tajuk || item.title;
          salah.push(r);
        }
      }
    }
    trendingInfo = { total: trendKeys.length, checked, pending, notFound, lookupsUsed: state.trendingLookups || 0 };
  }

  const day = writeReports({ rows, salah, trendingInfo, viuInfo, state, args, khunsa });
  console.log(`[audit] laporan: reports/audit-${day}.csv dan .md`);
  console.log(`[audit] Movie of the Night hari ini: ${state.usage.used}/${args.budget}; kuota: ${JSON.stringify(state.quota || {})}`);
  console.log(`[audit] Khunsa: ${khunsa}`);
  if (stopped) console.log(`[audit] BERHENTI: ${stopped} (kursor disimpan; jalankan semula esok untuk menyambung)`);
  if (khunsa.startsWith('GAGAL')) process.exitCode = 2;
}

if (require.main === module) main().catch(e => { console.error('[audit] ralat:', e.message); process.exitCode = 1; });
module.exports = { viuTitleFromUrl, norm, classify, websiteView, shownOn, recordShow };

// Snapshot muka depan SW2W: SEMUA senarai dibina sekali dan disimpan dalam Firestore
// (spystore_snapshot/home). /api/home memulangkan snapshot ini; /api/trending memulangkan bahagian
// trending Malaysia dalam bentuk lama.
//
// Senarai: trending Malaysia (setiap platform), trending sedunia, di pawagam Malaysia,
// akan datang (filem dan siri), poster latar hero dan metadata platform (tab).
// Semua panggilan TMDB melalui satu klien dengan had serentak 8 dan pembilang panggilan.
const zlib = require('zlib');
const {
  APPS, APP_ORDER, MAIN_APPS, PROVIDER_IDS_BY_APP, DISNEY_DISCOVER_REGIONS,
  providersFor, applyDisneyCache
} = require('./providers');
const { overviewMs, genreIdsOf } = require('./tmdb-i18n');

const TMDB = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p';

const CONCURRENCY = 8;            // had panggilan TMDB serentak bagi satu binaan
const BUILD_DEADLINE_MS = 60000;  // selepas ini calon yang belum disahkan diabaikan
const PER_LIST = 14;              // calon dari setiap senarai discover
const MAX_VALIDATIONS = 260;      // had panggilan butiran untuk trending Malaysia
const MIN_TAB_TITLES = 6;         // tab platform hanya muncul dengan >= 6 tajuk yang disahkan
const WORLD_MAX = 30;             // trending sedunia: 20-30 tajuk
const CINEMA_MAX = 20;
const UPCOMING_MAX = 20;
const UPCOMING_TV_DAYS = 90;
const UPCOMING_TV_MIN_POPULARITY = 5;           // buang tajuk yang terlalu kurang popular
const UPCOMING_TV_EXCLUDED_GENRES = [10763, 10764, 10766, 10767]; // News, Reality, Soap, Talk
const HERO_MAX = 18;
const HORROR = 27;

const REGION_BY_APP = { disney: DISNEY_DISCOVER_REGIONS };
// Platform tambahan: cukup 2 senarai discover (siri popular, filem popular).
const MAIN_LISTS = ['series', 'movies', 'kdrama', 'newSeries', 'newMovies'];
const EXTRA_LISTS = ['series', 'movies'];

/* ---------- Tarikh (waktu Malaysia) ---------- */
function todayMY(now = Date.now()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(now));
  } catch (e) {
    return new Date(now).toISOString().slice(0, 10);
  }
}
function addDays(dayKey, days) {
  const d = new Date(`${dayKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

/* ---------- Klien TMDB: had serentak + pembilang ---------- */
function createTmdb({ key = process.env.TMDB_API_KEY || '', concurrency = CONCURRENCY } = {}) {
  const stats = { calls: 0, failed: 0, maxActive: 0 };
  let active = 0;
  const queue = [];
  const acquire = () => new Promise(resolve => {
    if (active < concurrency) { active++; stats.maxActive = Math.max(stats.maxActive, active); resolve(); } else queue.push(resolve);
  });
  const release = () => {
    const next = queue.shift();
    if (next) { stats.maxActive = Math.max(stats.maxActive, active); next(); } else active--;
  };
  async function get(path, params = {}, timeoutMs = 5000) {
    const u = new URL(TMDB + path);
    u.searchParams.set('api_key', key);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    await acquire();
    stats.calls++;
    try {
      const r = await fetch(u.toString(), { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) { stats.failed++; return null; }
      return await r.json();
    } catch (e) {
      stats.failed++;
      return null;
    } finally {
      release();
    }
  }
  return { get, stats };
}

/* ---------- Item ---------- */
// Item asas. Medan bermula "_" untuk kegunaan dalaman sahaja (dibuang sebelum disimpan).
function baseItem(raw, mType, dayKey) {
  const title = raw.title || raw.name || 'Untitled';
  const rel = raw.release_date || raw.first_air_date || '';
  const year = rel ? rel.slice(0, 4) : '-';
  const popScore = Math.round(raw.popularity || 50);
  return {
    key: `${mType}-${raw.id}`,
    _type: mType,
    _tmdbId: raw.id,
    _posterPath: raw.poster_path || '',
    id: raw.id,
    title,
    year,
    releaseDate: rel,
    mediaType: mType === 'tv' ? 'SERIES' : 'MOVIE',
    rating: typeof raw.vote_average === 'number' && raw.vote_average > 0 ? raw.vote_average.toFixed(1) : 'N/A',
    popularity: popScore,
    dailySearchScore: popScore,
    day: dayKey,
    isNew: true,
    isKdrama: mType === 'tv' && String(raw.original_language || '').toLowerCase() === 'ko',
    isRewatched: popScore >= 80,
    adult: Boolean(raw.adult),
    overview: String(raw.overview || `${title} (${year}).`).trim(),
    overview_ms: null,
    genreIds: genreIdsOf(raw.genre_ids, 6), // semua genre (frontend papar 3) supaya penapis Horror tepat
    poster: raw.poster_path ? `${IMG}/w342${raw.poster_path}` : '',
    backdrop: raw.backdrop_path ? `${IMG}/w780${raw.backdrop_path}` : '',
    availableApps: null,
    otherProviders: []
  };
}

const publicItem = it => {
  const out = {};
  for (const [k, v] of Object.entries(it)) if (!k.startsWith('_')) out[k] = v;
  return out;
};

// Paparan bentuk lama /api/trending. displayApp = platform lencana kad.
function view(c, displayApp) {
  const app = c.availableApps.find(a => a.id === displayApp) || c.availableApps[0];
  const { key, ...pub } = publicItem(c);
  return {
    ...pub,
    platformId: app.id,
    platformLabel: (APPS[app.id] || app).label,
    estimated: Boolean(app.estimated),
    isOnlyOn: c.availableApps.length === 1,
    availableApps: c.availableApps,
    otherProviders: c.otherProviders
  };
}

const byPopularity = (a, b) => (b.popularity - a.popularity) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
const uniqByKey = list => { const seen = new Set(); return list.filter(c => c && !seen.has(c.key) && seen.add(c.key)); };

// Treler YouTube rasmi (type Trailer), Inggeris diutamakan.
function trailerOf(videos) {
  const list = (videos && Array.isArray(videos.results) ? videos.results : [])
    .filter(v => v && v.site === 'YouTube' && v.type === 'Trailer' && /^[\w-]{6,20}$/.test(String(v.key || '')));
  list.sort((a, b) => (Number(b.official) - Number(a.official)) || (Number(b.iso_639_1 === 'en') - Number(a.iso_639_1 === 'en')));
  return list.length ? list[0].key : null;
}

// Tarikh tayangan pawagam Malaysia (release_dates MY: jenis 3 teater, 2 terhad), atau null.
function releaseDateMY(releaseDates) {
  const my = ((releaseDates && releaseDates.results) || []).find(r => r && r.iso_3166_1 === 'MY');
  const dates = ((my && my.release_dates) || [])
    .filter(d => d && (d.type === 3 || d.type === 2) && d.release_date)
    .map(d => String(d.release_date).slice(0, 10)).filter(isDay).sort();
  return dates[0] || null;
}

/* ---------- 1. Trending Malaysia ---------- */
async function buildTrendingMY({ tmdb, dayKey, deadline, now }) {
  const startKey = addDays(dayKey, -365); // tetingkap "baharu": 12 bulan terakhir
  const inWindow = s => isDay(s) && s >= startKey && s <= dayKey;

  async function pickRegion(regions, provIds) {
    for (const r of regions) {
      const j = await tmdb.get('/discover/tv', {
        watch_region: r, with_watch_providers: provIds, with_watch_monetization_types: 'flatrate',
        'first_air_date.gte': startKey, 'first_air_date.lte': dayKey, page: '1'
      });
      if (j && j.total_results >= 10) return r;
    }
    return regions[regions.length - 1];
  }

  const discovered = {};
  await Promise.all(APP_ORDER.map(async appId => {
    const provIds = PROVIDER_IDS_BY_APP[appId];
    const main = MAIN_APPS.includes(appId);
    const region = REGION_BY_APP[appId] ? await pickRegion(REGION_BY_APP[appId], provIds) : 'MY';
    const common = { watch_region: region, with_watch_providers: provIds, with_watch_monetization_types: 'flatrate|free|ads', language: 'en-US', page: '1' };
    const mov = { ...common, 'primary_release_date.gte': startKey, 'primary_release_date.lte': dayKey };
    const tv = { ...common, 'first_air_date.gte': startKey, 'first_air_date.lte': dayKey };
    const reqs = {
      series: () => tmdb.get('/discover/tv', { ...tv, sort_by: 'popularity.desc', 'vote_count.gte': '5' }),
      movies: () => tmdb.get('/discover/movie', { ...mov, sort_by: 'popularity.desc', 'vote_count.gte': '5' }),
      kdrama: () => tmdb.get('/discover/tv', { ...tv, with_original_language: 'ko', sort_by: 'popularity.desc', 'vote_count.gte': '5' }),
      newSeries: () => tmdb.get('/discover/tv', { ...tv, sort_by: 'first_air_date.desc', 'vote_count.gte': '3' }),
      newMovies: () => tmdb.get('/discover/movie', { ...mov, sort_by: 'primary_release_date.desc', 'vote_count.gte': '5' })
    };
    const names = main ? MAIN_LISTS : EXTRA_LISTS;
    const res = await Promise.all(names.map(n => reqs[n]()));
    const out = { series: [], movies: [], kdrama: [], newSeries: [], newMovies: [] };
    names.forEach((n, i) => {
      const mType = /series|kdrama/i.test(n) ? 'tv' : 'movie';
      const seen = new Set();
      for (const raw of (res[i] && Array.isArray(res[i].results) ? res[i].results : [])) {
        if (!raw || !raw.id || seen.has(raw.id) || !raw.poster_path || raw.adult) continue;
        if (!inWindow(raw.release_date || raw.first_air_date)) continue;
        seen.add(raw.id);
        const it = baseItem(raw, mType, dayKey);
        if (n === 'kdrama' && !it.isKdrama) continue;
        out[n].push(it);
        if (out[n].length >= PER_LIST) break;
      }
    });
    discovered[appId] = out;
  }));

  // Calon unik, mengikut keutamaan (kedudukan dahulu, merentas aplikasi).
  const pool = new Map();
  for (let i = 0; i < PER_LIST; i++) {
    for (const appId of APP_ORDER) {
      for (const l of MAIN_LISTS) {
        const it = discovered[appId][l][i];
        if (it && !pool.has(it.key) && pool.size < MAX_VALIDATIONS) pool.set(it.key, it);
      }
    }
  }

  // Sahkan: SATU panggilan butiran setiap tajuk (watch/providers + translations).
  const candidates = [...pool.values()];
  await Promise.all(candidates.map(async it => {
    if (now() > deadline) return;
    const d = await tmdb.get(`/${it._type}/${it._tmdbId}`, { language: 'en-US', append_to_response: 'watch/providers,translations' }, 4000);
    if (!d || !d['watch/providers']) return; // tidak dapat disahkan: tidak dipaparkan
    const { apps, others } = providersFor(d['watch/providers'], 'MY');
    it.overview_ms = overviewMs(d.translations);
    if (Array.isArray(d.genres) && d.genres.length) it.genreIds = genreIdsOf(d.genres, 6);
    it.availableApps = apps;
    it.otherProviders = others;
  }));
  const verified = candidates.filter(it => it.availableApps && it.availableApps.length);
  await applyDisneyCache(verified);

  const canon = key => {
    const c = pool.get(key);
    return c && c.availableApps && c.availableApps.length ? c : null;
  };

  const byApp = {};
  const counts = {};
  const shown = new Set();
  for (const appId of APP_ORDER) {
    const d = discovered[appId];
    const keep = list => list.map(x => canon(x.key)).filter(c => c && c.availableApps.some(a => a.id === appId));
    const series = keep(d.series), movies = keep(d.movies), kdrama = keep(d.kdrama);
    const newSeries = keep(d.newSeries), newMovies = keep(d.newMovies);
    const all = uniqByKey([...series, ...movies, ...kdrama, ...newSeries, ...newMovies]);
    all.forEach(c => shown.add(c.key));
    counts[appId] = all.length;
    byApp[appId] = {
      label: APPS[appId].label,
      all: all.slice(0, 20),
      movies: movies.slice(0, 10),
      series: series.slice(0, 10),
      newReleases: uniqByKey([...newSeries, ...newMovies, ...series, ...movies]).slice(0, 10),
      popcorn: movies.slice().sort((a, b) => ((Number(b.rating) || 0) * 10 + b.popularity) - ((Number(a.rating) || 0) * 10 + a.popularity)).slice(0, 10),
      kdrama: kdrama.slice(0, 10),
      onlyOn: all.filter(c => c.availableApps.length === 1).slice(0, 10)
    };
  }

  const sortedAll = [...shown].map(canon).filter(Boolean).sort(byPopularity);
  const categories = {
    tv_my: sortedAll.filter(x => x.mediaType === 'SERIES').slice(0, 10),
    movie_my: sortedAll.filter(x => x.mediaType === 'MOVIE').slice(0, 10),
    new_in: sortedAll.slice(0, 10),
    popcorn: sortedAll.filter(x => x.mediaType === 'MOVIE').sort((a, b) => ((Number(b.rating) || 0) - (Number(a.rating) || 0)) || byPopularity(a, b)).slice(0, 10),
    kdrama: sortedAll.filter(x => x.isKdrama).slice(0, 10),
    only_on: sortedAll.filter(x => x.availableApps.length === 1).slice(0, 10)
  };
  return { byApp, categories, counts, sortedAll, pool, stats: { candidates: candidates.length, verified: verified.length } };
}

// Tab platform: >= 6 tajuk disahkan. 4 platform utama dahulu, kemudian Viu, kemudian ikut bilangan.
function platformTabs(counts, min = MIN_TAB_TITLES) {
  const rank = id => (MAIN_APPS.includes(id) ? MAIN_APPS.indexOf(id) : id === 'viu' ? MAIN_APPS.length : MAIN_APPS.length + 1);
  return APP_ORDER
    .filter(id => (counts[id] || 0) >= min)
    .sort((a, b) => (rank(a) - rank(b)) || ((counts[b] || 0) - (counts[a] || 0)) || (APP_ORDER.indexOf(a) - APP_ORDER.indexOf(b)));
}

// Poster latar hero: dari trending Malaysia, tanpa Horror (27) dan tanpa tajuk adult (audiens 13+).
function heroPosters(items, max = HERO_MAX) {
  const out = [];
  const seen = new Set();
  for (const it of items) {
    const p = it._posterPath || '';
    if (!p || it.adult || (it.genreIds || []).includes(HORROR) || seen.has(p)) continue;
    seen.add(p);
    out.push(`${IMG}/w185${p}`);
    if (out.length >= max) break;
  }
  return out;
}

/* ---------- 2. Trending sedunia ---------- */
async function buildWorld({ tmdb, dayKey, known }) {
  const pages = await Promise.all([1, 2].map(page => tmdb.get('/trending/all/week', { language: 'en-US', page: String(page) })));
  const seen = new Set();
  const raws = [];
  for (const raw of pages.flatMap(p => (p && Array.isArray(p.results) ? p.results : []))) {
    if (!raw || !raw.id || (raw.media_type !== 'movie' && raw.media_type !== 'tv') || raw.adult || !raw.poster_path) continue;
    const key = `${raw.media_type}-${raw.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    raws.push(raw);
    if (raws.length >= WORLD_MAX) break;
  }
  const items = await Promise.all(raws.map(async raw => {
    const key = `${raw.media_type}-${raw.id}`;
    const k = known.get(key);
    if (k && k.availableApps && k.availableApps.length) return k; // sudah disahkan dalam trending Malaysia
    const it = baseItem(raw, raw.media_type, dayKey);
    it.isNew = false;
    const d = await tmdb.get(`/${it._type}/${it._tmdbId}`, { language: 'en-US', append_to_response: 'watch/providers,translations' }, 4000);
    if (!d) return null;
    // Logik providers.js yang SAMA seperti carian dan trending Malaysia (termasuk peraturan Disney+).
    const { apps, others } = providersFor(d['watch/providers'], 'MY');
    it.availableApps = apps;
    it.otherProviders = others;
    it.overview_ms = overviewMs(d.translations);
    if (Array.isArray(d.genres) && d.genres.length) it.genreIds = genreIdsOf(d.genres, 6);
    return it;
  }));
  const list = items.filter(Boolean);
  await applyDisneyCache(list.filter(it => !known.has(it.key)));
  return list;
}

/* ---------- 3. Di pawagam & akan datang ---------- */
async function detailFor(tmdb, it, append) {
  const d = await tmdb.get(`/${it._type}/${it._tmdbId}`, { language: 'en-US', append_to_response: append }, 4000);
  if (!d) return null;
  it.overview_ms = overviewMs(d.translations);
  if (d.overview) it.overview = String(d.overview).trim();
  if (Array.isArray(d.genres) && d.genres.length) it.genreIds = genreIdsOf(d.genres, 6);
  it.trailer = trailerOf(d.videos);
  if (d.runtime) it.runtime = d.runtime;
  return d;
}

const uniqRaw = (pages, max) => {
  const seen = new Set();
  return pages.flatMap(p => (p && Array.isArray(p.results) ? p.results : []))
    .filter(r => r && r.id && !r.adult && r.poster_path && !seen.has(r.id) && seen.add(r.id))
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
    .slice(0, max);
};

async function buildCinemas({ tmdb, dayKey }) {
  const pages = await Promise.all([1, 2].map(page => tmdb.get('/movie/now_playing', { region: 'MY', language: 'en-US', page: String(page) })));
  const raws = uniqRaw(pages, CINEMA_MAX);
  const items = await Promise.all(raws.map(async raw => {
    const it = baseItem(raw, 'movie', dayKey);
    it.isNew = false;
    const d = await detailFor(tmdb, it, 'release_dates,videos,translations');
    it.releaseMY = (d && releaseDateMY(d.release_dates)) || raw.release_date || null;
    it.inCinemas = true;
    it.availableApps = [];
    return it;
  }));
  return items.filter(it => !it.releaseMY || it.releaseMY <= dayKey); // sudah ditayangkan
}

async function buildUpcomingMovies({ tmdb, dayKey }) {
  const pages = await Promise.all([1, 2].map(page => tmdb.get('/movie/upcoming', { region: 'MY', language: 'en-US', page: String(page) })));
  const raws = uniqRaw(pages, UPCOMING_MAX + 10);
  const items = await Promise.all(raws.map(async raw => {
    const it = baseItem(raw, 'movie', dayKey);
    it.isNew = false;
    const d = await detailFor(tmdb, it, 'release_dates,videos,translations');
    it.releaseMY = (d && releaseDateMY(d.release_dates)) || raw.release_date || null;
    it.upcoming = true;
    it.availableApps = [];
    return it;
  }));
  // Tarikh tayangan Malaysia mesti selepas hari ini.
  return items.filter(it => isDay(it.releaseMY) && it.releaseMY > dayKey).slice(0, UPCOMING_MAX);
}

async function buildUpcomingTv({ tmdb, dayKey }) {
  const params = {
    language: 'en-US', sort_by: 'popularity.desc', include_adult: 'false',
    'first_air_date.gte': dayKey, 'first_air_date.lte': addDays(dayKey, UPCOMING_TV_DAYS),
    without_genres: UPCOMING_TV_EXCLUDED_GENRES.join('|')
  };
  const pages = await Promise.all([1, 2].map(page => tmdb.get('/discover/tv', { ...params, page: String(page) })));
  const raws = uniqRaw(pages, 60).filter(r =>
    (r.popularity || 0) >= UPCOMING_TV_MIN_POPULARITY &&
    !(r.genre_ids || []).some(g => UPCOMING_TV_EXCLUDED_GENRES.includes(g)) &&
    isDay(r.first_air_date) && r.first_air_date > dayKey).slice(0, UPCOMING_MAX);
  const items = await Promise.all(raws.map(async raw => {
    const it = baseItem(raw, 'tv', dayKey);
    it.isNew = false;
    await detailFor(tmdb, it, 'videos,translations');
    it.releaseMY = raw.first_air_date;
    it.upcoming = true;
    it.availableApps = [];
    return it;
  }));
  return items.filter(it => !(it.genreIds || []).some(g => UPCOMING_TV_EXCLUDED_GENRES.includes(g)));
}

/* ---------- Snapshot ---------- */
async function buildSnapshot({ now = Date.now, tmdb = createTmdb() } = {}) {
  const t0 = now();
  const dayKey = todayMY(t0);
  const deadline = t0 + BUILD_DEADLINE_MS;

  const my = await buildTrendingMY({ tmdb, dayKey, deadline, now });
  const [world, cinemas, upMovies, upTv] = await Promise.all([
    buildWorld({ tmdb, dayKey, known: my.pool }),
    buildCinemas({ tmdb, dayKey }),
    buildUpcomingMovies({ tmdb, dayKey }),
    buildUpcomingTv({ tmdb, dayKey })
  ]);

  const items = {};
  const put = it => {
    const pub = publicItem(it);
    items[it.key] = items[it.key] ? { ...items[it.key], ...pub, availableApps: items[it.key].availableApps.length ? items[it.key].availableApps : pub.availableApps } : pub;
    return it.key;
  };
  const keys = list => list.map(put);

  const cinemaKeys = new Set(cinemas.map(c => c.key));
  const byApp = {};
  for (const [appId, lists] of Object.entries(my.byApp)) {
    byApp[appId] = { label: lists.label };
    for (const [name, list] of Object.entries(lists)) if (Array.isArray(list)) byApp[appId][name] = keys(list);
  }
  const categories = {};
  for (const [name, list] of Object.entries(my.categories)) categories[name] = keys(list);
  const worldKeys = keys(world);
  const snap = {
    v: 1,
    day: dayKey,
    builtAt: now(),
    items,
    platforms: APP_ORDER.map(id => ({ id, label: APPS[id].label, logo: APPS[id].logo || '', count: my.counts[id] || 0 })),
    tabs: platformTabs(my.counts),
    my: { byApp, categories },
    world: worldKeys,
    cinemas: keys(cinemas),
    upcoming: { movies: keys(upMovies), tv: keys(upTv) },
    hero: heroPosters(my.sortedAll)
  };
  // Lencana "Di pawagam" untuk tajuk sedunia yang juga ada dalam senarai di pawagam.
  for (const k of worldKeys) if (cinemaKeys.has(k)) items[k].inCinemas = true;
  snap.stats = {
    calls: tmdb.stats.calls, failed: tmdb.stats.failed, maxConcurrent: tmdb.stats.maxActive, ms: now() - t0,
    myCandidates: my.stats.candidates, myVerified: my.stats.verified, counts: my.counts,
    world: world.length, worldNotInMY: world.filter(w => !w.availableApps.length).length,
    cinemas: snap.cinemas.length, upcomingMovies: snap.upcoming.movies.length, upcomingTv: snap.upcoming.tv.length, hero: snap.hero.length
  };
  return snap;
}

// Bentuk lama /api/trending (trending Malaysia sahaja) dari snapshot.
function expandTrending(snap) {
  const get = k => snap.items[k];
  const byApp = {};
  for (const [appId, lists] of Object.entries(snap.my.byApp)) {
    byApp[appId] = { label: lists.label };
    for (const [name, list] of Object.entries(lists)) if (Array.isArray(list)) byApp[appId][name] = list.map(get).filter(Boolean).map(c => view(c, appId));
  }
  const categories = {};
  for (const [name, list] of Object.entries(snap.my.categories)) categories[name] = list.map(get).filter(Boolean).map(c => view(c, c.availableApps[0].id));
  return { day: snap.day, byApp, categories };
}

/* ---------- Simpanan (Firestore) & binaan semula ---------- */
const COLLECTION = 'spystore_snapshot';
const MAX_AGE_MS = 3 * 3600 * 1000;      // lebih lama dari ini: pulangkan yang lama, bina semula di latar
const LOCK_MS = 5 * 60 * 1000;           // kunci binaan tamat sendiri jika binaan gagal di tengah jalan
const MEMO_MS = 60 * 1000;               // cache dalam ingatan instance

let memo = null;          // { snap, at }
let localBuild = null;    // binaan yang sedang berjalan dalam instance ini

async function loadSnapshot(db, now = Date.now) {
  if (memo && now() - memo.at < MEMO_MS) return memo.snap;
  if (db) {
    try {
      const doc = await db.collection(COLLECTION).doc('home').get();
      if (doc.exists && doc.data().gz) {
        const snap = JSON.parse(zlib.gunzipSync(Buffer.from(doc.data().gz)).toString('utf8'));
        memo = { snap, at: now() };
        return snap;
      }
    } catch (e) {
      console.error('[home] read snapshot:', e.message);
    }
  }
  return memo ? memo.snap : null;
}

async function saveSnapshot(db, snap, now = Date.now) {
  memo = { snap, at: now() };
  if (!db) return;
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(snap)));
  await db.collection(COLLECTION).doc('home').set({ gz, builtAt: snap.builtAt, day: snap.day, stats: snap.stats, bytes: gz.length });
}

// Kunci Firestore: hanya satu binaan pada satu masa (merentas instance). true jika kunci diperoleh.
async function acquireLock(db, owner, now = Date.now) {
  if (!db) return true;
  const ref = db.collection(COLLECTION).doc('lock');
  return db.runTransaction(async tx => {
    const cur = await tx.get(ref);
    if (cur.exists && (cur.data().until || 0) > now()) return false;
    tx.set(ref, { owner, until: now() + LOCK_MS });
    return true;
  });
}
async function releaseLock(db, owner) {
  if (!db) return;
  const ref = db.collection(COLLECTION).doc('lock');
  await db.runTransaction(async tx => {
    const cur = await tx.get(ref);
    if (cur.exists && cur.data().owner === owner) tx.delete(ref);
  });
}

// Bina semula dengan kunci. Pulangkan snapshot baharu, atau null jika binaan lain sedang berjalan.
async function rebuild({ db, build = buildSnapshot, now = Date.now, useLock = true } = {}) {
  if (localBuild) return localBuild;
  const owner = `${process.pid}-${Math.random().toString(36).slice(2)}`;
  localBuild = (async () => {
    let locked = false;
    try {
      if (useLock) {
        locked = await acquireLock(db, owner, now).catch(e => { console.error('[home] lock:', e.message); return false; });
        if (!locked) return null;
      }
      const snap = await build({ now });
      console.log('[home] build', JSON.stringify(snap.stats));
      await saveSnapshot(db, snap, now).catch(e => console.error('[home] save snapshot:', e.message));
      return snap;
    } finally {
      if (locked) await releaseLock(db, owner).catch(() => {});
      localBuild = null;
    }
  })();
  return localBuild;
}

// Snapshot untuk respons: lama dipulangkan serta-merta (bina semula di latar jika > 3 jam);
// tiada snapshot langsung: bina terus.
async function getSnapshot({ db, waitUntil = p => p, now = Date.now, build = buildSnapshot } = {}) {
  const snap = await loadSnapshot(db, now);
  if (!snap) return { snap: await rebuild({ db, build, now, useLock: false }), stale: false, fresh: true };
  const stale = now() - (snap.builtAt || 0) > MAX_AGE_MS;
  if (stale) waitUntil(rebuild({ db, build, now }).catch(e => console.error('[home] rebuild:', e.message)));
  return { snap, stale, fresh: false };
}

const _reset = () => { memo = null; localBuild = null; };

module.exports = {
  buildSnapshot, expandTrending, getSnapshot, rebuild, loadSnapshot, platformTabs, heroPosters,
  createTmdb, todayMY, addDays, trailerOf, releaseDateMY, MAX_AGE_MS, MIN_TAB_TITLES,
  _test: { buildTrendingMY, buildWorld, buildCinemas, buildUpcomingMovies, buildUpcomingTv, baseItem, view, acquireLock, _reset }
};

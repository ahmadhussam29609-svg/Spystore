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
  providersFor, applyDisneyCache, cacheDb, isRecent, officialApp
} = require('./providers');
const { loadSources, mergeAvailability } = require('./availability');
const { overviewMs, genreIdsOf } = require('./tmdb-i18n');

const TMDB = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p';
// Naikkan apabila bentuk/peraturan snapshot berubah: versi lain dikira lapuk (dipulangkan, dibina semula di latar).
const SNAPSHOT_VERSION = 6;

const CONCURRENCY = 8;            // had panggilan TMDB serentak bagi satu binaan
const BUILD_DEADLINE_MS = 60000;  // selepas ini calon yang belum disahkan diabaikan
const PER_LIST = 14;              // calon dari setiap senarai discover
const VIU_INDEX_MAX = 60;         // calon tambahan dari indeks sitemap Viu ('high' sahaja), bajet berasingan
const MAX_VALIDATIONS = 340;      // had panggilan butiran untuk trending Malaysia
// Slot pengesahan dijamin untuk platform tambahan (giliran adil, sebelum platform utama mengisi baki).
const EXTRA_RESERVE = 12;
// Peringkat 2 (isi sehingga 10): setiap senarai platform (siri, filem, K-Drama) yang kurang daripada 10
// tajuk diisi dengan tetingkap yang dilanjutkan 12 bulan demi 12 bulan, kemudian tanpa had masa.
const LIST_MIN = 10;              // minimum tajuk bagi setiap senarai/cip yang dipaparkan
const FILL_STEPS = 4;             // tetingkap 12 bulan tambahan (sehingga 5 tahun), kemudian lebih lama
const FILL_BUDGET = 420;          // bajet pengesahan peringkat 2 untuk semua platform
const MIN_TAB_TITLES = LIST_MIN;  // tab platform hanya muncul dengan >= 10 tajuk yang disahkan
const WORLD_TARGET = 20;          // trending sedunia: 20 tajuk yang sudah boleh ditonton di Malaysia
const WORLD_MAX_PAGES = 5;
const CINEMA_MAX = 20;
const UPCOMING_MAX = 20;
const UPCOMING_MIN = 10;          // Akan Datang (Filem): minimum 10 tajuk, sumber tambahan jika kurang
const UPCOMING_TV_DAYS = 90;
const UPCOMING_TV_MIN_POPULARITY = 5;           // buang tajuk yang terlalu kurang popular
const UPCOMING_TV_EXCLUDED_GENRES = [10763, 10764, 10766, 10767]; // News, Reality, Soap, Talk
const HERO_MAX = 18;
const HORROR = 27;
const MIN_VOTES = 5;              // undian minimum sebelum rating dipaparkan

const REGION_BY_APP = { disney: DISNEY_DISCOVER_REGIONS };
// Platform tambahan: cukup 2 senarai discover (siri popular, filem popular).
const ALL_LISTS = ['series', 'movies', 'kdrama', 'newSeries', 'newMovies'];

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
    // Rating dari segelintir undian mengelirukan (cth. 10.0 dari 1 undian): had yang sama seperti carian.
    rating: typeof raw.vote_average === 'number' && raw.vote_average > 0 && (raw.vote_count || 0) >= MIN_VOTES ? raw.vote_average.toFixed(1) : 'N/A',
    popularity: popScore,
    dailySearchScore: popScore,
    day: dayKey,
    isNew: true,
    isKdrama: mType === 'tv' && String(raw.original_language || '').toLowerCase() === 'ko',
    isRewatched: popScore >= 80,
    adult: Boolean(raw.adult),
    overview: String(raw.overview || '').trim(),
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
async function buildTrendingMY({ tmdb, dayKey, deadline, now, maxValidations = MAX_VALIDATIONS, sources = {}, listMin = LIST_MIN, fillBudget = FILL_BUDGET }) {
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

  const released = s => isDay(s) && s <= dayKey; // tiada tajuk dengan tarikh tayangan selepas hari ini

  // Senarai discover setiap platform.
  // - Platform utama: logik sedia ada (tarikh tayangan pertama dalam 12 bulan).
  // - Platform tambahan: siri dengan episod ditayangkan dalam 12 bulan (air_date), supaya musim baharu
  //   siri lama dikira; filem dalam 12 bulan; vote_count >= 2.
  // (Senarai tanpa had masa untuk Crunchyroll dan platform yang kurang tajuk: peringkat 2, allTimeLists.)
  function listsFor(appId, region) {
    const provIds = PROVIDER_IDS_BY_APP[appId];
    const common = { watch_region: region, with_watch_providers: provIds, with_watch_monetization_types: 'flatrate|free|ads', language: 'en-US' };
    const mov = { ...common, 'primary_release_date.gte': startKey, 'primary_release_date.lte': dayKey };
    const tv = { ...common, 'first_air_date.gte': startKey, 'first_air_date.lte': dayKey };
    const pages = (path, params, n) => Promise.all(Array.from({ length: n }, (_, i) => tmdb.get(path, { ...params, page: String(i + 1) })))
      .then(rs => ({ results: rs.flatMap(r => (r && Array.isArray(r.results) ? r.results : [])) }));
    if (!MAIN_APPS.includes(appId)) {
      return {
        series: { req: () => tmdb.get('/discover/tv', { ...common, 'air_date.gte': startKey, 'air_date.lte': dayKey, sort_by: 'popularity.desc', 'vote_count.gte': '2', page: '1' }), type: 'tv', window: false },
        movies: { req: () => tmdb.get('/discover/movie', { ...mov, sort_by: 'popularity.desc', 'vote_count.gte': '2', page: '1' }), type: 'movie', window: true }
      };
    }
    const p1 = { page: '1' };
    return {
      series: { req: () => tmdb.get('/discover/tv', { ...tv, ...p1, sort_by: 'popularity.desc', 'vote_count.gte': '5' }), type: 'tv', window: true },
      movies: { req: () => tmdb.get('/discover/movie', { ...mov, ...p1, sort_by: 'popularity.desc', 'vote_count.gte': '5' }), type: 'movie', window: true },
      kdrama: { req: () => tmdb.get('/discover/tv', { ...tv, ...p1, with_original_language: 'ko', sort_by: 'popularity.desc', 'vote_count.gte': '5' }), type: 'tv', window: true },
      newSeries: { req: () => tmdb.get('/discover/tv', { ...tv, ...p1, sort_by: 'first_air_date.desc', 'vote_count.gte': '3' }), type: 'tv', window: true },
      newMovies: { req: () => tmdb.get('/discover/movie', { ...mov, ...p1, sort_by: 'primary_release_date.desc', 'vote_count.gte': '5' }), type: 'movie', window: true }
    };
  }

  const discovered = {};
  const regionOf = {};
  await Promise.all(APP_ORDER.map(async appId => {
    const region = REGION_BY_APP[appId] ? await pickRegion(REGION_BY_APP[appId], PROVIDER_IDS_BY_APP[appId]) : 'MY';
    regionOf[appId] = region;
    const defs = listsFor(appId, region);
    const names = Object.keys(defs);
    const res = await Promise.all(names.map(n => defs[n].req()));
    const out = Object.fromEntries(ALL_LISTS.map(n => [n, []]));
    names.forEach((n, i) => {
      const { type: mType, window, max = PER_LIST } = defs[n];
      const seen = new Set();
      for (const raw of (res[i] && Array.isArray(res[i].results) ? res[i].results : [])) {
        if (!raw || !raw.id || seen.has(raw.id) || !raw.poster_path || raw.adult) continue;
        const rel = raw.release_date || raw.first_air_date;
        if (!released(rel)) continue;
        if (window && !inWindow(rel)) continue;
        seen.add(raw.id);
        const it = baseItem(raw, mType, dayKey);
        it.isNew = inWindow(rel);
        if (n === 'kdrama' && !it.isKdrama) continue;
        out[n].push(it);
        if (out[n].length >= max) break;
      }
    });
    discovered[appId] = out;
  }));

  // Calon unik. 1) Slot dijamin untuk setiap platform tambahan (giliran adil: 12 setiap platform).
  // 2) Baki diisi mengikut keutamaan sedia ada (kedudukan dahulu, merentas aplikasi).
  const pool = new Map();
  const add = it => { if (it && !pool.has(it.key) && pool.size < maxValidations) pool.set(it.key, it); };
  for (const appId of APP_ORDER.filter(a => !MAIN_APPS.includes(a))) {
    const quota = EXTRA_RESERVE;
    const lists = ALL_LISTS.map(l => discovered[appId][l]).filter(l => l.length);
    const mine = new Set();
    for (let i = 0; mine.size < quota && lists.some(l => i < l.length); i++) {
      for (const l of lists) {
        const it = l[i];
        if (!it || mine.has(it.key) || mine.size >= quota) continue;
        mine.add(it.key);
        add(it);
      }
    }
  }
  for (let i = 0; i < PER_LIST; i++) {
    for (const appId of APP_ORDER) {
      for (const l of ALL_LISTS) add(discovered[appId][l][i]);
    }
  }

  // Sahkan: SATU panggilan butiran setiap tajuk (watch/providers + translations).
  async function validate(it) {
    if (now() > deadline) return;
    const d = await tmdb.get(`/${it._type}/${it._tmdbId}`, { language: 'en-US', append_to_response: 'watch/providers,translations' }, 4000);
    if (!d || !d['watch/providers']) return; // tidak dapat disahkan: tidak dipaparkan
    const { apps, others } = providersFor(d['watch/providers'], 'MY');
    it.overview_ms = overviewMs(d.translations);
    if (!it.overview && d.overview) it.overview = String(d.overview).trim();
    if (Array.isArray(d.genres) && d.genres.length) it.genreIds = genreIdsOf(d.genres, 6);
    it.availableApps = apps;
    it.otherProviders = others;
    // Sumber lain: sitemap Viu ('high' sahaja untuk trending) dan entri manual admin.
    mergeAvailability(it, it.key, { ...sources, minConfidence: 'high' });
    return d;
  }
  const candidates = [...pool.values()];
  await Promise.all(candidates.map(validate));

  // Calon Viu tambahan dari indeks sitemap ('high'): tajuk dengan tayangan pertama dalam 12 bulan terkini
  // dahulu (d = tarikh tayangan pertama dari padanan TMDB), kemudian ikut populariti.
  const viuStats = { candidates: 0, added: 0 };
  const viuMap = (sources.viu && sources.viu.map) || {};
  const viuKeys = Object.entries(viuMap)
    .filter(([k, v]) => v.confidence === 'high' && !pool.has(k) && /^(movie|tv)-\d+$/.test(k) && (!v.m || v.m >= startKey))
    .sort((a, b) => (Number(inWindow(b[1].d)) - Number(inWindow(a[1].d))) || ((b[1].p || 0) - (a[1].p || 0))).slice(0, VIU_INDEX_MAX).map(([k]) => k);
  viuStats.candidates = viuKeys.length;
  const viuFromIndex = (await Promise.all(viuKeys.map(async key => {
    const [type, id] = key.split('-');
    const stub = { key, _type: type, _tmdbId: Number(id) };
    const d = await validate(stub);
    if (!d || d.adult || !d.poster_path) return null;
    // Tajuk lama di Viu juga disimpan: susunan tetingkap meletakkannya selepas tajuk 12 bulan terkini.
    if (!released(d.release_date || d.first_air_date)) return null;
    const it = Object.assign(baseItem({ ...d, genre_ids: (d.genres || []).map(g => g.id) }, type, dayKey), {
      overview_ms: stub.overview_ms, genreIds: stub.genreIds, availableApps: stub.availableApps, otherProviders: stub.otherProviders
    });
    it.isNew = inWindow(it.releaseDate);
    return it.availableApps.some(a => a.id === 'viu') ? it : null;
  }))).filter(Boolean);
  for (const it of viuFromIndex) pool.set(it.key, it);
  viuStats.added = viuFromIndex.length;
  const verified = candidates.filter(it => it.availableApps && it.availableApps.length);
  await applyDisneyCache(verified);

  // Susunan: tetingkap 12 bulan dahulu (0 = 12 bulan terkini, 1 = 12-24 bulan, ...), kemudian populariti.
  // Tajuk 12 bulan terkini SENTIASA mendahului tajuk lama walaupun tajuk lama lebih popular.
  const tierOf = date => {
    if (!isDay(date) || date > dayKey) return 99;
    const days = Math.round((Date.parse(dayKey) - Date.parse(date)) / 86400000);
    return days <= 0 ? 0 : Math.floor((days - 1) / 365);
  };
  // "Terkini" = tarikh tayangan pertama (siri: episod pertama; filem: tarikh tayangan).
  const recentOf = c => c.releaseDate || '';
  const byRecent = (a, b) => (tierOf(recentOf(a)) - tierOf(recentOf(b))) || byPopularity(a, b);
  const byNewest = (a, b) => (tierOf(a.releaseDate) - tierOf(b.releaseDate)) || byPopularity(a, b);
  const scoreOf = c => (Number(c.rating) || 0) * 10 + c.popularity;
  const byTopRated = (a, b) => (tierOf(recentOf(a)) - tierOf(recentOf(b))) || (scoreOf(b) - scoreOf(a)) || byPopularity(a, b);

  // Semua tajuk disahkan yang ada di platform ini (dari mana-mana senarai discover).
  const onApp = appId => [...pool.values()].filter(c => c.availableApps && c.availableApps.length && c.availableApps.some(a => a.id === appId));
  const TYPES = { series: c => c.mediaType === 'SERIES', movies: c => c.mediaType === 'MOVIE', kdrama: c => c.isKdrama };
  const counts12 = {};
  for (const appId of APP_ORDER) counts12[appId] = onApp(appId).filter(c => tierOf(recentOf(c)) === 0).length;

  // Peringkat 2: isi setiap senarai yang < 10 tajuk. Langkah 0 = 12 bulan terkini (lebih banyak calon),
  // langkah 1..FILL_STEPS = 12-24 bulan, 24-36 bulan, ..., langkah terakhir = lebih lama tanpa had.
  const fill = { rounds: 0, discoverCalls: 0, candidates: 0, validated: 0, budget: fillBudget };
  let budget = fillBudget;
  const windowOf = step => {
    if (step === 0) return { gte: startKey, lte: dayKey };
    const lte = addDays(dayKey, -365 * step - 1);
    return step > FILL_STEPS ? { gte: null, lte } : { gte: addDays(dayKey, -365 * (step + 1)), lte };
  };
  for (let step = 0; step <= FILL_STEPS + 1 && budget > 0 && now() < deadline; step++) {
    const todo = [];
    // Kurang = tajuk dalam tetingkap 0..langkah ini < 10, walaupun senarai sudah penuh dengan tajuk lama:
    // tajuk terkini dicari dahulu sebelum tajuk lama digunakan.
    const upto = step > FILL_STEPS ? Infinity : step;
    for (const appId of APP_ORDER) {
      const items = onApp(appId).filter(c => tierOf(recentOf(c)) <= upto);
      for (const [type, test] of Object.entries(TYPES)) {
        const have = items.filter(test).length;
        if (have < listMin) todo.push({ appId, type, need: listMin - have });
      }
    }
    if (!todo.length) break;
    fill.rounds++;
    const w = windowOf(step);
    const found = await Promise.all(todo.map(async ({ appId, type, need }) => {
      const tv = type !== 'movies';
      const params = {
        watch_region: regionOf[appId] || 'MY', with_watch_providers: PROVIDER_IDS_BY_APP[appId],
        with_watch_monetization_types: 'flatrate|free|ads', sort_by: 'popularity.desc', 'vote_count.gte': '1', language: 'en-US', page: '1'
      };
      if (type === 'kdrama') params.with_original_language = 'ko';
      const field = tv ? 'first_air_date' : 'primary_release_date';
      if (w.gte) params[`${field}.gte`] = w.gte;
      params[`${field}.lte`] = w.lte;
      const pages = step === 0 ? ['1', '2'] : ['1'];
      fill.discoverCalls += pages.length;
      const res = await Promise.all(pages.map(page => tmdb.get(`/discover/${tv ? 'tv' : 'movie'}`, { ...params, page })));
      const out = [];
      const seen = new Set();
      for (const raw of res.flatMap(j => (j && Array.isArray(j.results) ? j.results : []))) {
        if (!raw || !raw.id || !raw.poster_path || raw.adult || seen.has(raw.id)) continue;
        if (!released(raw.release_date || raw.first_air_date)) continue;
        seen.add(raw.id);
        const key = `${tv ? 'tv' : 'movie'}-${raw.id}`;
        if (pool.has(key)) continue;
        const it = baseItem(raw, tv ? 'tv' : 'movie', dayKey);
        it.isNew = inWindow(it.releaseDate);
        if (type === 'kdrama' && !it.isKdrama) continue;
        out.push(it);
      }
      // Calon yang paling popular dalam tetingkap ini, cukup untuk menampung tajuk yang gagal disahkan.
      return out.sort(byPopularity).slice(0, need * 2 + 2);
    }));
    const batch = new Map();
    for (const list of found) for (const it of list) if (!batch.has(it.key) && budget > 0) { batch.set(it.key, it); budget--; }
    fill.candidates += batch.size;
    await Promise.all([...batch.values()].map(validate));
    const ok = [...batch.values()].filter(it => it.availableApps && it.availableApps.length);
    await applyDisneyCache(ok);
    for (const it of batch.values()) pool.set(it.key, it);
    fill.validated += ok.length;
  }

  const byApp = {};
  const counts = {};
  const minimum = list => (list.length >= listMin ? list.slice(0, LIST_MIN) : []); // < 10: cip disembunyikan
  for (const appId of APP_ORDER) {
    const items = onApp(appId).sort(byRecent);
    const movies = items.filter(TYPES.movies);
    counts[appId] = items.length;
    byApp[appId] = {
      label: APPS[appId].label,
      all: items.slice(0, 20),
      series: minimum(items.filter(TYPES.series)),
      movies: minimum(movies),
      newReleases: minimum(items.slice().sort(byNewest)),
      popcorn: minimum(movies.slice().sort(byTopRated)),
      kdrama: minimum(items.filter(TYPES.kdrama)),
      onlyOn: minimum(items.filter(c => c.availableApps.length === 1))
    };
  }

  const sortedAll = [...pool.values()].filter(c => c.availableApps && c.availableApps.length).sort(byRecent);
  const categories = {
    tv_my: minimum(sortedAll.filter(TYPES.series)),
    movie_my: minimum(sortedAll.filter(TYPES.movies)),
    new_in: minimum(sortedAll.slice().sort(byNewest)),
    popcorn: minimum(sortedAll.filter(TYPES.movies).sort(byTopRated)),
    kdrama: minimum(sortedAll.filter(TYPES.kdrama)),
    only_on: minimum(sortedAll.filter(c => c.availableApps.length === 1))
  };
  return { byApp, categories, counts, counts12, sortedAll, pool, stats: {
    candidates: candidates.length, verified: verified.length, fill, viuIndex: viuStats,
    // Bilangan calon yang disahkan bagi setiap platform (bukti giliran adil)
    candidatesByApp: Object.fromEntries(APP_ORDER.map(a => [a, new Set(ALL_LISTS.flatMap(l => discovered[a][l].map(x => x.key)).filter(k => pool.has(k))).size]))
  } };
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
// Hanya tajuk yang SUDAH boleh ditonton di Malaysia: availableApps MY >= 1 (providersFor yang sama,
// anggaran Disney+ dikira tersedia) dan tarikh tayangan <= hari ini. Halaman 1-5 sehingga 20 tajuk.
async function buildWorld({ tmdb, dayKey, known, sources = {} }) {
  const seen = new Set();
  const list = [];
  let pagesRead = 0;
  for (let page = 1; page <= WORLD_MAX_PAGES && list.length < WORLD_TARGET; page++) {
    const j = await tmdb.get('/trending/all/week', { language: 'en-US', page: String(page) });
    pagesRead = page;
    const raws = (j && Array.isArray(j.results) ? j.results : []).filter(raw => {
      if (!raw || !raw.id || (raw.media_type !== 'movie' && raw.media_type !== 'tv') || raw.adult || !raw.poster_path) return false;
      const key = `${raw.media_type}-${raw.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      const rel = raw.release_date || raw.first_air_date;
      return isDay(rel) && rel <= dayKey; // belum ditayangkan: dibuang tanpa panggilan butiran
    });
    const items = await Promise.all(raws.map(async raw => {
      const key = `${raw.media_type}-${raw.id}`;
      const k = known.get(key);
      if (k && k.availableApps && k.availableApps.length) return k; // sudah disahkan dalam trending Malaysia
      const it = baseItem(raw, raw.media_type, dayKey);
      it.isNew = false;
      const d = await tmdb.get(`/${it._type}/${it._tmdbId}`, { language: 'en-US', append_to_response: 'watch/providers,translations' }, 4000);
      if (!d) return null;
      const { apps, others } = providersFor(d['watch/providers'], 'MY');
      it.availableApps = apps;
      it.otherProviders = others;
      mergeAvailability(it, key, { ...sources, minConfidence: 'high' });
      if (!it.availableApps.length) return null; // hanya di pawagam / tiada platform Malaysia
      it.overview_ms = overviewMs(d.translations);
      if (Array.isArray(d.genres) && d.genres.length) it.genreIds = genreIdsOf(d.genres, 6);
      return it;
    }));
    const fresh = items.filter(Boolean);
    await applyDisneyCache(fresh.filter(it => !known.has(it.key)));
    // Semakan Disney+ dari cache boleh membuang anggaran: kekalkan hanya yang masih ada platform.
    for (const it of fresh) if (it.availableApps.length && list.length < WORLD_TARGET) list.push(it);
  }
  list.pagesRead = pagesRead;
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

// Akan Datang (Filem): minimum 10 tajuk dengan tarikh tayangan selepas hari ini. Sumber mengikut keutamaan:
// 1) /movie/upcoming rantau MY, 2) discover tayangan pawagam MY (release_date rantau MY),
// 3) sandaran: discover filem dengan tarikh tayangan utama dalam 120 hari akan datang (popular sahaja).
async function buildUpcomingMovies({ tmdb, dayKey }) {
  const tomorrow = addDays(dayKey, 1);
  const sources = [
    () => Promise.all([1, 2, 3].map(page => tmdb.get('/movie/upcoming', { region: 'MY', language: 'en-US', page: String(page) }))),
    () => Promise.all([1, 2].map(page => tmdb.get('/discover/movie', {
      region: 'MY', with_release_type: '2|3', 'release_date.gte': tomorrow, 'release_date.lte': addDays(dayKey, 180),
      sort_by: 'popularity.desc', include_adult: 'false', language: 'en-US', page: String(page)
    }))),
    () => Promise.all([1, 2].map(page => tmdb.get('/discover/movie', {
      'primary_release_date.gte': tomorrow, 'primary_release_date.lte': addDays(dayKey, 120), 'vote_count.gte': '0',
      sort_by: 'popularity.desc', include_adult: 'false', language: 'en-US', page: String(page)
    })))
  ];
  const out = [];
  const seen = new Set();
  for (const src of sources) {
    if (out.length >= UPCOMING_MAX) break;
    const raws = uniqRaw(await src(), 40).filter(r => !seen.has(r.id) && (!isDay(r.release_date) || r.release_date > dayKey || src === sources[0] || src === sources[1]));
    raws.forEach(r => seen.add(r.id));
    const items = await Promise.all(raws.slice(0, UPCOMING_MAX + 10 - out.length).map(async raw => {
      const it = baseItem(raw, 'movie', dayKey);
      it.isNew = false;
      const d = await detailFor(tmdb, it, 'release_dates,videos,translations');
      it.releaseMY = (d && releaseDateMY(d.release_dates)) || raw.release_date || null;
      it.upcoming = true;
      it.availableApps = [];
      return it;
    }));
    // Tarikh tayangan Malaysia mesti selepas hari ini.
    out.push(...items.filter(it => isDay(it.releaseMY) && it.releaseMY > dayKey && (it.popularity || 0) >= 1));
    if (out.length >= UPCOMING_MIN) break;
  }
  return out.sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, UPCOMING_MAX);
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

// Tajuk baru keluar tanpa platform: cadangkan platform asalnya ("Mungkin"), kemudian gabung semula
// supaya entri manual 'remove' tetap menang. justReleased: UI menerangkan bahawa data mungkin belum dikemas kini.
function addOfficial(it, details, merge, now = Date.now()) {
  if (it.availableApps.length || it.upcoming || !isRecent(it.releaseDate, now)) return;
  const app = officialApp(details);
  if (app) { it.availableApps = [app]; merge(); }
  if (!it.availableApps.length) it.justReleased = true;
}

// Satu tajuk di luar snapshot (halaman /title/:key). Pulangkan { status, item }.
async function titleItem(key, { db, key: apiKey = process.env.TMDB_API_KEY || '', now = Date.now } = {}) {
  const [type, id] = key.split('-');
  const u = new URL(`${TMDB}/${type}/${id}`);
  u.search = new URLSearchParams({ api_key: apiKey, language: 'en-US', append_to_response: 'watch/providers,translations' });
  const r = await fetch(u.toString(), { signal: AbortSignal.timeout(5000) });
  if (!r.ok) return { status: r.status, item: null };
  const d = await r.json();
  if (d.adult) return { status: 404, item: null };
  const dayKey = todayMY(now());
  const it = baseItem({ ...d, genre_ids: (d.genres || []).map(g => g.id) }, type, dayKey);
  it.overview_ms = overviewMs(d.translations);
  it.upcoming = isDay(it.releaseDate) && it.releaseDate > dayKey;
  it.availableApps = providersFor(d['watch/providers'], 'MY').apps;
  const sources = await loadSources(db);
  mergeAvailability(it, key, { ...sources, minConfidence: 'medium' });
  await applyDisneyCache([it]);
  addOfficial(it, d, () => mergeAvailability(it, key, sources), now());
  return { status: 200, item: publicItem(it) };
}

/* ---------- Snapshot ---------- */
async function buildSnapshot({ now = Date.now, tmdb = createTmdb() } = {}) {
  const t0 = now();
  const dayKey = todayMY(t0);
  const deadline = t0 + BUILD_DEADLINE_MS;

  const sources = await loadSources(await cacheDb()).catch(() => ({}));
  const my = await buildTrendingMY({ tmdb, dayKey, deadline, now, sources });
  const [world, cinemas, upMovies, upTv] = await Promise.all([
    buildWorld({ tmdb, dayKey, known: my.pool, sources }),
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

  const byApp = {};
  for (const [appId, lists] of Object.entries(my.byApp)) {
    byApp[appId] = { label: lists.label };
    for (const [name, list] of Object.entries(lists)) if (Array.isArray(list)) byApp[appId][name] = keys(list);
  }
  const categories = {};
  for (const [name, list] of Object.entries(my.categories)) categories[name] = keys(list);
  const worldKeys = keys(world);
  const snap = {
    v: SNAPSHOT_VERSION,
    day: dayKey,
    builtAt: now(),
    items,
    platforms: APP_ORDER.map(id => ({ id, label: APPS[id].label, logo: APPS[id].logo || '', count: my.counts[id] || 0, count12: my.counts12[id] || 0 })),
    tabs: platformTabs(my.counts),
    my: { byApp, categories },
    world: worldKeys,
    cinemas: keys(cinemas),
    upcoming: { movies: keys(upMovies), tv: keys(upTv) },
    hero: heroPosters(my.sortedAll)
  };
  snap.stats = {
    calls: tmdb.stats.calls, failed: tmdb.stats.failed, maxConcurrent: tmdb.stats.maxActive, ms: now() - t0,
    myCandidates: my.stats.candidates, myVerified: my.stats.verified, viuIndex: my.stats.viuIndex, counts: my.counts, counts12: my.counts12,
    fill: my.stats.fill,
    world: world.length, worldPages: world.pagesRead,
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
// Preview Vercel berkongsi Firestore dengan production: guna dokumen sendiri supaya kod preview dan
// production tidak saling menulis ganti snapshot (dan kunci binaan) masing-masing.
const docId = name => (process.env.VERCEL_ENV === 'preview' ? `${name}-preview` : name);
const MAX_AGE_MS = 3 * 3600 * 1000;      // lebih lama dari ini: pulangkan yang lama, bina semula di latar
const LOCK_MS = 5 * 60 * 1000;           // kunci binaan tamat sendiri jika binaan gagal di tengah jalan
const MEMO_MS = 60 * 1000;               // cache dalam ingatan instance

let memo = null;          // { snap, at }
let localBuild = null;    // binaan yang sedang berjalan dalam instance ini

async function loadSnapshot(db, now = Date.now) {
  if (memo && now() - memo.at < MEMO_MS) return memo.snap;
  if (db) {
    try {
      const doc = await db.collection(COLLECTION).doc(docId('home')).get();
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
  await db.collection(COLLECTION).doc(docId('home')).set({ gz, builtAt: snap.builtAt, day: snap.day, stats: snap.stats, bytes: gz.length });
}

// Kunci Firestore: hanya satu binaan pada satu masa (merentas instance). true jika kunci diperoleh.
async function acquireLock(db, owner, now = Date.now) {
  if (!db) return true;
  const ref = db.collection(COLLECTION).doc(docId('lock'));
  return db.runTransaction(async tx => {
    const cur = await tx.get(ref);
    if (cur.exists && (cur.data().until || 0) > now()) return false;
    tx.set(ref, { owner, until: now() + LOCK_MS });
    return true;
  });
}
async function releaseLock(db, owner) {
  if (!db) return;
  const ref = db.collection(COLLECTION).doc(docId('lock'));
  await db.runTransaction(async tx => {
    const cur = await tx.get(ref);
    if (cur.exists && cur.data().owner === owner) tx.delete(ref);
  });
}

// Semasa TMDB terganggu, binaan masih selesai tetapi kosong atau berlubang. Binaan begitu tidak boleh
// menggantikan snapshot yang baik. Pulangkan sebab penolakan, atau null jika binaan boleh digunakan.
const MAX_FAILED_RATIO = 0.3;
function rejectReason(snap) {
  const c = snap && snap.my && snap.my.categories;
  if (!c || !((c.tv_my || []).length || (c.movie_my || []).length)) return 'tiada tajuk trending';
  const { calls = 0, failed = 0 } = snap.stats || {};
  if (calls && failed / calls > MAX_FAILED_RATIO) return `${failed}/${calls} panggilan TMDB gagal`;
  return null;
}

// Bina semula dengan kunci. Pulangkan snapshot baharu, atau null jika binaan lain sedang berjalan
// atau binaan ditolak (snapshot lama kekal).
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
      const bad = rejectReason(snap);
      if (bad) {
        console.error('[home] binaan ditolak:', bad);
        // Kunci dibiarkan tamat sendiri (LOCK_MS) supaya TMDB tidak dihujani binaan semula.
        locked = false;
        return null;
      }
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
  const stale = isStale(snap, now, MAX_AGE_MS);
  if (stale) waitUntil(rebuild({ db, build, now }).catch(e => console.error('[home] rebuild:', e.message)));
  return { snap, stale, fresh: false };
}

// Lapuk jika lebih tua dari maxAge, atau dibina oleh versi kod yang lain.
function isStale(snap, now = Date.now, maxAge = MAX_AGE_MS) {
  return !snap || snap.v !== SNAPSHOT_VERSION || now() - (snap.builtAt || 0) > maxAge;
}

const _reset = () => { memo = null; localBuild = null; };

module.exports = {
  buildSnapshot, expandTrending, getSnapshot, rebuild, isStale, SNAPSHOT_VERSION, loadSnapshot, titleItem, addOfficial, platformTabs, heroPosters,
  rejectReason, createTmdb, todayMY, addDays, trailerOf, releaseDateMY, MAX_AGE_MS, MIN_TAB_TITLES,
  _test: { UPCOMING_MIN, MAX_VALIDATIONS, LIST_MIN, FILL_STEPS, FILL_BUDGET, createTmdb, buildTrendingMY, buildWorld, buildCinemas, buildUpcomingMovies, buildUpcomingTv, baseItem, view, acquireLock, _reset }
};

// /api/trending — tajuk popular 12 bulan terakhir di platform yang kami jual (Malaysia).
// 1) /discover setiap aplikasi mencari calon.
// 2) Setiap calon DISAHKAN melalui /{movie|tv}/{id}/watch/providers dengan providersFor() yang sama
//    seperti /api/search-title (MY, langganan sahaja). Discover TMDB tidak mengikat jenis
//    monetisasi kepada provider, jadi tanpa langkah ini tajuk yang hanya disewa di sesuatu kedai
//    boleh tersenarai sebagai "ada di platform".
// 3) Setiap item membawa availableApps penuh; platform paparan dalam "All" deterministik.
const TMDB_KEY = process.env.TMDB_API_KEY || '';
const TMDB = 'https://api.themoviedb.org/3';
const {
  APPS, APP_ORDER, PROVIDER_IDS_BY_APP, DISNEY_DISCOVER_REGIONS,
  providersFor, applyDisneyCache, mapLimit
} = require('./_lib/providers');
const { overviewMs, genreIdsOf } = require('./_lib/tmdb-i18n');

const PER_LIST = 14;            // calon dari setiap senarai discover (lebihan untuk yang dibuang)
const MAX_VALIDATIONS = 140;    // had panggilan watch/providers bagi setiap permintaan
const CONCURRENCY = 8;          // panggilan watch/providers serentak
const DEADLINE_MS = 7000;       // selepas ini calon yang belum disahkan diabaikan (elak tamat masa)

// Disney+: data Malaysia hampir kosong — discover guna katalog Asia Tenggara (AS sandaran terakhir).
const REGION_BY_APP = { disney: DISNEY_DISCOVER_REGIONS };

function getTodayKeyMY() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date());
  } catch (e) {
    return new Date().toISOString().slice(0, 10);
  }
}

// Tetingkap "baharu": 12 bulan terakhir
function getWindowStartKey(todayKey, days = 365) {
  const d = new Date(`${todayKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function isReleasedInWindow(relDateStr, todayKey, startKey) {
  const s = String(relDateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return s >= startKey && s <= todayKey;
}

async function fetchJsonSafe(url, timeoutMs = 5000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) {
    return null;
  }
}

const tmdbUrl = (path, params) => {
  const u = new URL(TMDB + path);
  u.searchParams.set('api_key', TMDB_KEY);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v);
  return u.toString();
};

async function pickRegion(regions, provIds, startKey, dayKey) {
  for (const r of regions) {
    const j = await fetchJsonSafe(tmdbUrl('/discover/tv', {
      watch_region: r, with_watch_providers: provIds, with_watch_monetization_types: 'flatrate',
      'first_air_date.gte': startKey, 'first_air_date.lte': dayKey, page: '1'
    }));
    if (j && j.total_results >= 10) return r;
  }
  return regions[regions.length - 1];
}

// Item asas (tanpa platform). _type/_tmdbId untuk kegunaan dalaman sahaja.
function baseItem(raw, mType, dayKey) {
  const title = raw.title || raw.name || 'Untitled';
  const rel = raw.release_date || raw.first_air_date || '';
  const year = rel ? rel.slice(0, 4) : '-';
  const popScore = Math.round(raw.popularity || 50);
  return {
    key: `${mType}-${raw.id}`,
    _type: mType,
    _tmdbId: raw.id,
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
    overview: String(raw.overview || `${title} (${year}).`).trim(),
    overview_ms: null,       // diisi dari translations semasa pengesahan
    genreIds: genreIdsOf(raw.genre_ids),
    poster: raw.poster_path ? `https://image.tmdb.org/t/p/w342${raw.poster_path}` : '',
    backdrop: raw.backdrop_path ? `https://image.tmdb.org/t/p/w780${raw.backdrop_path}` : '',
    availableApps: null,     // diisi selepas pengesahan; null = belum/tidak dapat disahkan
    otherProviders: []
  };
}

// Paparan item untuk respons. displayApp = platform lencana kad (tab semasa, atau yang pertama).
function view(c, displayApp) {
  const app = c.availableApps.find(a => a.id === displayApp) || c.availableApps[0];
  const { key, _type, _tmdbId, ...pub } = c;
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

async function buildTrending({ dayKey, startKey, now = Date.now }) {
  const deadline = now() + DEADLINE_MS;

  // ---- 1. Discover: calon setiap aplikasi ----
  const discovered = {};
  await Promise.all(APP_ORDER.map(async appId => {
    const provIds = PROVIDER_IDS_BY_APP[appId];
    const region = REGION_BY_APP[appId] ? await pickRegion(REGION_BY_APP[appId], provIds, startKey, dayKey) : 'MY';
    const common = { watch_region: region, with_watch_providers: provIds, with_watch_monetization_types: 'flatrate|free|ads', language: 'en-US', page: '1' };
    const mov = { ...common, 'primary_release_date.gte': startKey, 'primary_release_date.lte': dayKey };
    const tv = { ...common, 'first_air_date.gte': startKey, 'first_air_date.lte': dayKey };
    const [movPop, movNew, tvPop, tvNew, kdPop] = await Promise.all([
      fetchJsonSafe(tmdbUrl('/discover/movie', { ...mov, sort_by: 'popularity.desc', 'vote_count.gte': '5' })),
      fetchJsonSafe(tmdbUrl('/discover/movie', { ...mov, sort_by: 'primary_release_date.desc', 'vote_count.gte': '5' })),
      fetchJsonSafe(tmdbUrl('/discover/tv', { ...tv, sort_by: 'popularity.desc', 'vote_count.gte': '5' })),
      fetchJsonSafe(tmdbUrl('/discover/tv', { ...tv, sort_by: 'first_air_date.desc', 'vote_count.gte': '3' })),
      fetchJsonSafe(tmdbUrl('/discover/tv', { ...tv, with_original_language: 'ko', sort_by: 'popularity.desc', 'vote_count.gte': '5' }))
    ]);
    const valid = (j, mType) => {
      const out = [];
      const seen = new Set();
      for (const raw of (j && Array.isArray(j.results) ? j.results : [])) {
        if (!raw || !raw.id || seen.has(raw.id) || !raw.poster_path) continue;
        if (!isReleasedInWindow(raw.release_date || raw.first_air_date, dayKey, startKey)) continue;
        seen.add(raw.id);
        out.push(baseItem(raw, mType, dayKey));
        if (out.length >= PER_LIST) break;
      }
      return out;
    };
    discovered[appId] = {
      series: valid(tvPop, 'tv'),
      movies: valid(movPop, 'movie'),
      kdrama: valid(kdPop, 'tv').filter(x => x.isKdrama),
      newSeries: valid(tvNew, 'tv'),
      newMovies: valid(movNew, 'movie')
    };
  }));

  // ---- 2. Kumpulan calon unik, mengikut keutamaan (kedudukan dahulu, merentas aplikasi) ----
  const LISTS = ['series', 'movies', 'kdrama', 'newSeries', 'newMovies'];
  const pool = new Map();
  for (let i = 0; i < PER_LIST; i++) {
    for (const appId of APP_ORDER) {
      for (const l of LISTS) {
        const it = discovered[appId][l][i];
        if (it && !pool.has(it.key) && pool.size < MAX_VALIDATIONS) pool.set(it.key, it);
      }
    }
  }

  // ---- 3. Sahkan: SATU panggilan butiran bagi setiap tajuk, dengan watch/providers + translations
  //         (append_to_response), jadi bilangan panggilan TMDB tidak bertambah. Map = tiada panggilan berganda.
  const wpCache = new Map();
  const watchProviders = it => {
    if (!wpCache.has(it.key)) {
      wpCache.set(it.key, now() > deadline ? Promise.resolve(null)
        : fetchJsonSafe(tmdbUrl(`/${it._type}/${it._tmdbId}`, { language: 'en-US', append_to_response: 'watch/providers,translations' }), 4000));
    }
    return wpCache.get(it.key);
  };
  const candidates = [...pool.values()];
  await mapLimit(candidates, CONCURRENCY, async it => {
    const d = await watchProviders(it);
    if (!d || !d['watch/providers']) return; // tidak dapat disahkan → tidak dipaparkan
    const { apps, others } = providersFor(d['watch/providers'], 'MY');
    it.overview_ms = overviewMs(d.translations);
    if (!String(it.overview).trim() && d.overview) it.overview = String(d.overview).trim();
    it.availableApps = apps;
    it.otherProviders = others;
  });
  const verified = candidates.filter(it => it.availableApps && it.availableApps.length);
  // Disney+: guna keputusan Movie of the Night yang sudah dicache oleh carian (sama seperti carian).
  await applyDisneyCache(verified);

  const canon = key => {
    const c = pool.get(key);
    return c && c.availableApps && c.availableApps.length ? c : null;
  };

  // ---- 4. Senarai setiap aplikasi: hanya tajuk yang benar-benar ada di aplikasi itu ----
  const byApp = {};
  const removed = {}; // calon discover yang disahkan TIADA di aplikasi itu (untuk log)
  const shown = new Set(); // semua tajuk sah dari mana-mana senarai aplikasi → "All platforms"
  for (const appId of APP_ORDER) {
    const d = discovered[appId];
    removed[appId] = new Set(LISTS.flatMap(l => d[l]).map(x => canon(x.key)).filter(c => c && !c.availableApps.some(a => a.id === appId)).map(c => c.key)).size;
    const keep = list => list.map(x => canon(x.key)).filter(c => c && c.availableApps.some(a => a.id === appId));
    const series = keep(d.series), movies = keep(d.movies), kdrama = keep(d.kdrama);
    const newSeries = keep(d.newSeries), newMovies = keep(d.newMovies);
    const uniq = list => {
      const seen = new Set();
      return list.filter(c => !seen.has(c.key) && seen.add(c.key));
    };
    const all = uniq([...series, ...movies, ...kdrama, ...newSeries, ...newMovies]);
    all.forEach(c => shown.add(c.key));
    const v = list => list.map(c => view(c, appId));
    byApp[appId] = {
      label: APPS[appId].label,
      all: v(all.slice(0, 20)),
      movies: v(movies.slice(0, 10)),
      series: v(series.slice(0, 10)),
      newReleases: v(uniq([...newSeries, ...newMovies, ...series, ...movies]).slice(0, 10)),
      popcorn: v(movies.slice().sort((a, b) => ((Number(b.rating) || 0) * 10 + b.popularity) - ((Number(a.rating) || 0) * 10 + a.popularity)).slice(0, 10)),
      kdrama: v(kdrama.slice(0, 10)),
      onlyOn: v(all.filter(c => c.availableApps.length === 1).slice(0, 10))
    };
  }

  // ---- 5. "All platforms": susunan & platform paparan deterministik ----
  const sortedAll = [...shown].map(canon).filter(Boolean).sort(byPopularity);
  const va = list => list.map(c => view(c, c.availableApps[0].id));
  const categories = {
    tv_my: va(sortedAll.filter(x => x.mediaType === 'SERIES').slice(0, 10)),
    movie_my: va(sortedAll.filter(x => x.mediaType === 'MOVIE').slice(0, 10)),
    new_in: va(sortedAll.slice(0, 10)),
    popcorn: va(sortedAll.filter(x => x.mediaType === 'MOVIE').sort((a, b) => ((Number(b.rating) || 0) - (Number(a.rating) || 0)) || byPopularity(a, b)).slice(0, 10)),
    kdrama: va(sortedAll.filter(x => x.isKdrama).slice(0, 10)),
    only_on: va(sortedAll.filter(x => x.availableApps.length === 1).slice(0, 10))
  };

  return { byApp, categories, stats: { candidates: candidates.length, verified: verified.length, watchProviderCalls: wpCache.size, removed } };
}

module.exports = async (req, res) => {
  // Cache di CDN Vercel selama 1 jam — elak ratusan panggilan TMDB bagi setiap pelawat
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');

  const dayKey = getTodayKeyMY();
  const startKey = getWindowStartKey(dayKey);

  if (!TMDB_KEY) {
    return res.status(200).json({ day: dayKey, items: [], byApp: {}, categories: {} });
  }

  try {
    const { byApp, categories, stats } = await buildTrending({ dayKey, startKey });
    console.log('[trending]', JSON.stringify(stats));
    return res.status(200).json({ day: dayKey, byApp, categories });
  } catch (err) {
    console.error('[trending] error:', err);
    return res.status(500).json({ day: dayKey, items: [], byApp: {}, categories: {} });
  }
};

module.exports._test = { buildTrending, view };

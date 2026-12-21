// /api/search-title?q=...&region=MY — cari filem/siri dan platform tontonan.
const TMDB_KEY = process.env.TMDB_API_KEY || '';
const TMDB = 'https://api.themoviedb.org/3';

const APPS = {
  netflix: { id: 'netflix', label: 'Netflix' },
  disney: { id: 'disney', label: 'Disney+' },
  hbomax: { id: 'hbomax', label: 'HBO Max' },
  primevideo: { id: 'primevideo', label: 'Prime Video' }
};
// ID penyedia TMDB → aplikasi yang kami jual
const PROVIDER_MAP = {
  8: 'netflix', 1796: 'netflix',
  337: 'disney', 122: 'disney', 390: 'disney',
  1899: 'hbomax', 384: 'hbomax', 118: 'hbomax', 280: 'hbomax',
  119: 'primevideo', 9: 'primevideo', 10: 'primevideo'
};
// Data Disney+ untuk Malaysia di TMDB/JustWatch hampir kosong, jadi ketersediaan dianggar.
// 1) Utamakan Asia Tenggara (katalog Disney+ Hotstar paling hampir dengan Malaysia).
// 2) Hanya jika tajuk itu langsung tiada data di Asia Tenggara, rujuk AS sebagai sandaran.
//    (AS sahaja memberi positif palsu: cth. filem Sony ada di Disney+ AS tetapi bukan di Malaysia.)
const DISNEY_SEA_REGIONS = ['SG', 'ID', 'TH', 'PH'];
const DISNEY_LAST_RESORT = 'US';
const DISNEY_PROVIDER_IDS = [337, 122, 390];

// Pengesahan Disney+ Malaysia yang tepat melalui Streaming Availability API (Movie of the Night).
// Aktif hanya jika STREAMING_AVAILABILITY_KEY ditetapkan; jika tidak, anggaran kekal.
// Lalai: API rasmi Movie of the Night (developers.movieofthenight.com).
// Set STREAMING_AVAILABILITY_PROVIDER=rapidapi hanya jika kunci itu dari RapidAPI.
const SA_KEY = process.env.STREAMING_AVAILABILITY_KEY || '';
const SA_VIA_RAPIDAPI = String(process.env.STREAMING_AVAILABILITY_PROVIDER || '').toLowerCase() === 'rapidapi';
const SA_RAPID_HOST = 'streaming-availability.p.rapidapi.com';
const SA_BASE = SA_VIA_RAPIDAPI ? `https://${SA_RAPID_HOST}` : 'https://api.movieofthenight.com/v4';
const SA_HEADERS = SA_VIA_RAPIDAPI
  ? { 'X-RapidAPI-Key': SA_KEY, 'X-RapidAPI-Host': SA_RAPID_HOST }
  : { 'X-API-Key': SA_KEY };
const SA_MAX_LOOKUPS = 6;          // had semakan API bagi setiap carian (jimat kuota)
const SA_CACHE_MS = 3 * 24 * 3600 * 1000;
const SA_COLLECTION = 'spystore_disney_my';

let dbPromise = null;
function cacheDb() {
  if (!dbPromise) {
    dbPromise = Promise.resolve().then(() => {
      try { return require('./_lib/firebase').getDb(); } catch (e) { return null; }
    });
  }
  return dbPromise;
}

// true = ada di Disney+ Malaysia, false = tiada, null = tidak dapat dipastikan
async function disneyInMalaysia(type, id) {
  const key = `${type}-${id}`;
  const db = await cacheDb();
  if (db) {
    try {
      const snap = await db.collection(SA_COLLECTION).doc(key).get();
      if (snap.exists) {
        const c = snap.data();
        if (typeof c.available === 'boolean' && Date.now() - (c.checkedAt || 0) < SA_CACHE_MS) return c.available;
      }
    } catch (e) { console.error('[search-title] cache read:', e.message); }
  }
  let available = null;
  try {
    const r = await fetch(`${SA_BASE}/shows/${type}/${id}?country=my`, {
      headers: SA_HEADERS,
      signal: AbortSignal.timeout(3000)
    });
    if (r.status === 404) available = false;
    else if (r.ok) {
      const j = await r.json();
      const opts = (j && j.streamingOptions && j.streamingOptions.my) || [];
      available = opts.some(o => o && o.service && o.service.id === 'disney' && (o.type === 'subscription' || o.type === 'addon'));
    } else {
      let msg = '';
      try { msg = String((await r.json()).message || '').slice(0, 160); } catch (e) { /* abaikan */ }
      console.error('[search-title] streaming-availability:', r.status, msg);
      // 401/403/429: kunci/langganan bermasalah atau had kadar — hentikan semakan lain untuk carian ini
      if ([401, 403, 429].includes(r.status)) return 'stop';
    }
  } catch (e) {
    console.error('[search-title] streaming-availability:', e.message);
  }
  if (db && available !== null) {
    db.collection(SA_COLLECTION).doc(key).set({ available, checkedAt: Date.now() }).catch(() => {});
  }
  return available;
}

// Sahkan/buang Disney+ pada senarai hasil (mengikut kedudukan, maksimum SA_MAX_LOOKUPS semakan).
async function verifyDisney(items) {
  if (!SA_KEY) return;
  const targets = items.filter(it => !it.upcoming && !it.availableApps.some(a => a.id === 'disney' && !a.estimated))
    .slice(0, SA_MAX_LOOKUPS);
  // Satu demi satu: pelan percuma RapidAPI mengehadkan permintaan sesaat.
  for (const it of targets) {
    const ok = await disneyInMalaysia(it._type, it._tmdbId);
    if (ok === 'stop') break;
    if (ok === null) continue;
    it.availableApps = it.availableApps.filter(a => a.id !== 'disney');
    if (ok) it.availableApps.push({ ...APPS.disney, estimated: false });
  }
}

const BLOCKED = ['fan film', 'fan-made', 'fanmade', 'parody', 'making of', 'behind the scenes', 'featurette', 'deleted scenes', 'gag reel', 'bloopers'];
const compact = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

function matchScore(item, q) {
  const qc = compact(q);
  let best = 0;
  for (const t of [item.title, item.name, item.original_title, item.original_name]) {
    const tc = compact(t);
    if (!tc || !qc) continue;
    if (tc === qc) best = Math.max(best, 2.5);
    else if (tc.startsWith(qc)) best = Math.max(best, 1.5);
    else if (tc.includes(qc)) best = Math.max(best, 1);
  }
  return best;
}

// Kedudukan: padanan tajuk + populariti sebenar (bilangan undian) — elak tajuk lama yang tidak dikenali mendahului.
function rankScore(item, q) {
  return matchScore(item, q) + 1.5 * Math.log10((item.vote_count || 0) + 1) + Math.log10((item.popularity || 0) + 1);
}

async function tmdb(path, params = {}) {
  const u = new URL(TMDB + path);
  u.searchParams.set('api_key', TMDB_KEY);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u.toString());
  if (!r.ok) throw new Error(`TMDB ${r.status}`);
  return r.json();
}

function providersFor(wp, region) {
  const apps = [];
  const others = [];
  const reg = (wp && wp.results && wp.results[region]) || {};
  const list = [...(reg.flatrate || []), ...(reg.free || []), ...(reg.ads || [])];
  for (const p of list) {
    const app = PROVIDER_MAP[p.provider_id];
    if (app) {
      if (!apps.some(a => a.id === app)) apps.push({ ...APPS[app], estimated: false });
    } else if (p.provider_name && !others.some(o => o.name === p.provider_name)) {
      others.push({ name: p.provider_name, logo: p.logo_path ? `https://image.tmdb.org/t/p/w92${p.logo_path}` : '' });
    }
  }
  if (!apps.some(a => a.id === 'disney')) {
    const results = (wp && wp.results) || {};
    const hasDisney = r => ((results[r] && results[r].flatrate) || []).some(p => DISNEY_PROVIDER_IDS.includes(p.provider_id));
    const seaTracked = DISNEY_SEA_REGIONS.some(r => results[r]);
    const found = seaTracked ? DISNEY_SEA_REGIONS.some(hasDisney) : hasDisney(DISNEY_LAST_RESORT);
    if (found) apps.push({ ...APPS.disney, estimated: true });
  }
  return { apps, others: others.slice(0, 6) };
}

const { hit } = require('./_lib/ratelimit');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
  const q = String(req.query.q || '').trim().slice(0, 100);
  const region = /^[A-Z]{2}$/i.test(String(req.query.region || '')) ? String(req.query.region).toUpperCase() : 'MY';

  if (!q) return res.status(200).json({ items: [] });
  if (!TMDB_KEY) return res.status(503).json({ items: [], error: 'TMDB_API_KEY is not configured.' });
  // Had kadar: 30 carian / 10 minit setiap IP (carian sama sudah di-cache CDN, jadi ini hanya carian baharu)
  const rl = await hit(await cacheDb(), 'search', req, { limit: 30, windowSec: 600 });
  if (!rl.ok) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Retry-After', String(rl.retryAfter));
    return res.status(429).json({ items: [], error: 'Too many searches. Please wait a few minutes.' });
  }

  try {
    const pages = await Promise.all([1, 2].map(page =>
      tmdb('/search/multi', { query: q, include_adult: 'false', language: 'en-US', page: String(page) }).catch(() => ({ results: [] }))));
    const maxYear = new Date().getFullYear() + 2;
    const seen = new Set();
    const candidates = pages.flatMap(p => p.results || []).filter(r => {
      if (!r || (r.media_type !== 'movie' && r.media_type !== 'tv')) return false;
      const key = `${r.media_type}-${r.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      const title = String(r.title || r.name || '').toLowerCase();
      if (!title || BLOCKED.some(b => title.includes(b))) return false;
      const year = parseInt(String(r.release_date || r.first_air_date || '').slice(0, 4), 10);
      if (year > maxYear) return false;
      // Buang entri tanpa poster dan hampir tiada undian (biasanya data sampah)
      if (!r.poster_path && (r.vote_count || 0) < 5) return false;
      return true;
    });

    const top = candidates
      .map(r => ({ r, s: rankScore(r, q) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 12)
      .map(x => x.r);

    const today = new Date().toISOString().slice(0, 10);
    const items = await Promise.all(top.map(async item => {
      const type = item.media_type;
      let d = null;
      try {
        d = await tmdb(`/${type}/${item.id}`, { language: 'en-US', append_to_response: 'watch/providers' });
      } catch (e) {
        console.error('[search-title] details:', e.message);
      }
      const { apps, others } = providersFor(d && d['watch/providers'], region);
      const releaseDate = item.release_date || item.first_air_date || '';
      return {
        id: `${type}-${item.id}`,
        title: item.title || item.name || 'Untitled',
        originalTitle: item.original_title || item.original_name || '',
        year: releaseDate.slice(0, 4) || '',
        releaseDate,
        upcoming: Boolean(releaseDate && releaseDate > today),
        mediaType: type === 'tv' ? 'SERIES' : 'MOVIE',
        rating: item.vote_average > 0 && item.vote_count >= 5 ? item.vote_average.toFixed(1) : '',
        overview: String((d && d.overview) || item.overview || '').trim(),
        runtime: (d && (d.runtime || (d.episode_run_time || [])[0])) || null,
        seasons: (d && d.number_of_seasons) || null,
        genres: ((d && d.genres) || []).map(g => g.name).filter(Boolean).slice(0, 3),
        poster: item.poster_path ? `https://image.tmdb.org/t/p/w342${item.poster_path}` : '',
        backdrop: item.backdrop_path ? `https://image.tmdb.org/t/p/w780${item.backdrop_path}` : '',
        availableApps: apps,
        otherProviders: others,
        _type: type,
        _tmdbId: item.id
      };
    }));

    await verifyDisney(items);
    for (const it of items) { delete it._type; delete it._tmdbId; }

    return res.status(200).json({ region, items });
  } catch (err) {
    console.error('[search-title] error:', err.message);
    return res.status(502).json({ error: 'Search failed', items: [] });
  }
};

module.exports._test = { rankScore, providersFor, verifyDisney };

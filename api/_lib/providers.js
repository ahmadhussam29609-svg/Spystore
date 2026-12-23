// Satu sumber kebenaran untuk "di mana nak tonton": digunakan oleh /api/search-title dan /api/trending.
// Hanya perkhidmatan LANGGANAN dikira (flatrate/free/ads). Kedai sewa/beli (Amazon Video, Apple TV
// Store, Google Play Movies) TIDAK dipetakan: tajuk yang hanya boleh disewa di sana bukan "ada di Prime".

const LOGO = path => `https://image.tmdb.org/t/p/w92${path}`;
const APPS = {
  netflix: { id: 'netflix', label: 'Netflix' },
  disney: { id: 'disney', label: 'Disney+' },
  hbomax: { id: 'hbomax', label: 'HBO Max' },
  primevideo: { id: 'primevideo', label: 'Prime Video' },
  // Platform langganan lain yang ada data Malaysia di TMDB (/watch/providers/{movie,tv}?watch_region=MY).
  viu: { id: 'viu', label: 'Viu', logo: LOGO('/nBpJSaPMp3Ivg5Ny13ZU182D9w6.png') },
  appletv: { id: 'appletv', label: 'Apple TV+', logo: LOGO('/v9SnyvYt0U3KGgBH3Sbh3z4yODe.png') },
  crunchyroll: { id: 'crunchyroll', label: 'Crunchyroll', logo: LOGO('/uFL3c4Cq8M6WoLymlC5Y8bmGytV.png') },
  zee5: { id: 'zee5', label: 'Zee5', logo: LOGO('/uQvhdtB8skccsGHmvKi3y5bqBsX.png') },
  mubi: { id: 'mubi', label: 'MUBI', logo: LOGO('/k7iSlvgWzZuO4zU5PcBjhABMuia.png') },
  sunnxt: { id: 'sunnxt', label: 'Sun NXT', logo: LOGO('/1T9VcLknesOZZen9ZgLfcDdm5Ys.png') },
  hoichoi: { id: 'hoichoi', label: 'Hoichoi', logo: LOGO('/8dgAD4EzQWMsyudVwWCFg19998L.png') },
  lionsgateplay: { id: 'lionsgateplay', label: 'Lionsgate Play', logo: LOGO('/vvUYyCXlJMfKEo24vw4cEMavzvu.png') },
  curiositystream: { id: 'curiositystream', label: 'Curiosity Stream', logo: LOGO('/oPrhlrmvdq8QDWVXgHLAZz8B2Of.png') },
  plex: { id: 'plex', label: 'Plex', logo: LOGO('/blAEhvx3XX8sV0fFVFk88FFjubs.png') }
};
// 4 platform utama (dijual di kedai), kemudian Viu, kemudian yang lain. Tab trending disusun semula
// ikut bilangan tajuk selepas Viu (lihat api/_lib/home.js); susunan ini juga susunan "Tonton di".
const MAIN_APPS = ['netflix', 'disney', 'hbomax', 'primevideo'];
const APP_ORDER = [...MAIN_APPS, 'viu', 'appletv', 'crunchyroll', 'zee5', 'mubi', 'sunnxt', 'hoichoi', 'lionsgateplay', 'curiositystream', 'plex'];

// Platform langganan lain (tiada dalam PROVIDER_MAP) masih dipaparkan di "Tonton di" dengan nama TMDB.
const MAX_EXTRA_APPS = 6;
const slugOf = name => String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
const DISPLAY_ORDER = APP_ORDER;

// ID penyedia TMDB (watch/providers) → aplikasi. Komen = nama provider di TMDB.
// Disahkan dengan /3/watch/providers/{movie,tv}?watch_region=MY (dan senarai global), 23 Dis 2026.
const PROVIDER_MAP = {
  8: 'netflix',       // Netflix                          (MY, SG, SEA, US)
  175: 'netflix',     // Netflix Kids                     (MY) sebahagian langganan Netflix
  1796: 'netflix',    // Netflix Standard with Ads        (US)
  337: 'disney',      // Disney Plus                      (SG, ID tv, US; tiada di MY dalam TMDB)
  1899: 'hbomax',     // HBO Max                          (MY, SG, SEA, US)
  119: 'primevideo',  // Amazon Prime Video               (MY, SG, SEA)
  9: 'primevideo',    // Amazon Prime Video               (US dan rantau lain)
  2100: 'primevideo', // Amazon Prime Video with Ads      (US)
  158: 'viu',         // Viu                              (MY)
  350: 'appletv',     // Apple TV (langganan Apple TV+)   (MY)
  283: 'crunchyroll', // Crunchyroll                      (MY)
  232: 'zee5',        // Zee5                             (MY)
  11: 'mubi',         // MUBI                             (MY)
  309: 'sunnxt',      // Sun Nxt                          (MY)
  315: 'hoichoi',     // Hoichoi                          (MY)
  561: 'lionsgateplay', // Lionsgate Play                 (MY)
  190: 'curiositystream', // Curiosity Stream             (MY)
  538: 'plex'         // Plex                             (MY)
};
// Tidak dikira langsung (tidak dipetakan dan tidak dipaparkan di "Tonton di"):
//   2 Apple TV Store, 3 Google Play Movies, 10 Amazon Video: kedai sewa/beli
//   161 pawagam; 613 Amazon Prime Video Free with Ads (bukan langganan Prime); 160 iflix (sudah ditutup)
// iQIYI, WeTV, Tonton dan sooka tiada data Malaysia di TMDB, jadi tiada tab untuknya.
const EXCLUDED_PROVIDERS = new Set([2, 3, 10, 161, 613, 160]);

// ID mengikut aplikasi, untuk /discover (with_watch_providers) — diterbitkan dari PROVIDER_MAP.
const PROVIDER_IDS_BY_APP = APP_ORDER.reduce((acc, app) => {
  acc[app] = Object.keys(PROVIDER_MAP).filter(id => PROVIDER_MAP[id] === app).join('|');
  return acc;
}, {});

// Data Disney+ untuk Malaysia di TMDB/JustWatch hampir kosong, jadi ketersediaan dianggar.
// 1) Utamakan Asia Tenggara (katalog Disney+ Hotstar paling hampir dengan Malaysia).
// 2) Hanya jika tajuk itu langsung tiada data di Asia Tenggara, rujuk AS sebagai sandaran.
//    (AS sahaja memberi positif palsu: cth. filem Sony ada di Disney+ AS tetapi bukan di Malaysia.)
const DISNEY_SEA_REGIONS = ['SG', 'ID', 'TH', 'PH'];
const DISNEY_LAST_RESORT = 'US';
const DISNEY_PROVIDER_IDS = Object.keys(PROVIDER_MAP).filter(id => PROVIDER_MAP[id] === 'disney').map(Number);
// Rantau untuk /discover Disney+ (trending): SEA dahulu, AS terakhir.
const DISNEY_DISCOVER_REGIONS = [...DISNEY_SEA_REGIONS, DISNEY_LAST_RESORT];

const MONETIZATION = ['flatrate', 'free', 'ads'];

const orderOf = id => { const i = DISPLAY_ORDER.indexOf(id); return i < 0 ? DISPLAY_ORDER.length : i; };
// Stabil: aplikasi yang dijual ikut APP_ORDER, platform lain kekal dalam susunan asal TMDB.
const sortApps = apps => apps.map((a, i) => [a, i]).sort((x, y) => orderOf(x[0].id) - orderOf(y[0].id) || x[1] - y[1]).map(x => x[0]);

// wp = respons TMDB /{movie|tv}/{id}/watch/providers. Pulangkan { apps, others }.
function providersFor(wp, region = 'MY') {
  const apps = [];
  const others = [];
  const reg = (wp && wp.results && wp.results[region]) || {};
  const list = MONETIZATION.flatMap(m => (Array.isArray(reg[m]) ? reg[m] : []));
  for (const p of list) {
    if (EXCLUDED_PROVIDERS.has(p.provider_id)) continue;
    const app = PROVIDER_MAP[p.provider_id];
    if (app) {
      if (!apps.some(a => a.id === app)) apps.push({ ...APPS[app], estimated: false });
      continue;
    }
    const id = slugOf(p.provider_name);
    if (!id || apps.some(a => a.id === id) || apps.filter(a => !APPS[a.id]).length >= MAX_EXTRA_APPS) continue;
    apps.push({ id, label: p.provider_name, estimated: false, logo: p.logo_path ? `https://image.tmdb.org/t/p/w92${p.logo_path}` : '' });
  }
  if (!apps.some(a => a.id === 'disney')) {
    const results = (wp && wp.results) || {};
    const hasDisney = r => ((results[r] && results[r].flatrate) || []).some(p => DISNEY_PROVIDER_IDS.includes(p.provider_id));
    const seaTracked = DISNEY_SEA_REGIONS.some(r => results[r]);
    const found = seaTracked ? DISNEY_SEA_REGIONS.some(hasDisney) : hasDisney(DISNEY_LAST_RESORT);
    if (found) apps.push({ ...APPS.disney, estimated: true });
  }
  return { apps: sortApps(apps), others };
}

// ---------- Pengesahan Disney+ Malaysia (Streaming Availability API, Movie of the Night) ----------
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
      try { return require('./firebase').getDb(); } catch (e) { return null; }
    });
  }
  return dbPromise;
}

// Baca keputusan Disney+ Malaysia dari cache Firestore. true/false, atau null jika tiada/lapuk.
async function disneyCached(type, id) {
  const db = await cacheDb();
  if (!db) return null;
  try {
    const snap = await db.collection(SA_COLLECTION).doc(`${type}-${id}`).get();
    if (snap.exists) {
      const c = snap.data();
      if (typeof c.available === 'boolean' && Date.now() - (c.checkedAt || 0) < SA_CACHE_MS) return c.available;
    }
  } catch (e) { console.error('[providers] disney cache read:', e.message); }
  return null;
}

// true = ada di Disney+ Malaysia, false = tiada, null = tidak dapat dipastikan, 'stop' = hentikan semakan
async function disneyInMalaysia(type, id) {
  const cached = await disneyCached(type, id);
  if (cached !== null) return cached;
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
      console.error('[providers] streaming-availability:', r.status, msg);
      // 401/403/429: kunci/langganan bermasalah atau had kadar — hentikan semakan lain untuk permintaan ini
      if ([401, 403, 429].includes(r.status)) return 'stop';
    }
  } catch (e) {
    console.error('[providers] streaming-availability:', e.message);
  }
  const db = await cacheDb();
  if (db && available !== null) {
    db.collection(SA_COLLECTION).doc(`${type}-${id}`).set({ available, checkedAt: Date.now() }).catch(() => {});
  }
  return available;
}

function setDisney(item, ok) {
  item.availableApps = item.availableApps.filter(a => a.id !== 'disney');
  if (ok) item.availableApps = sortApps([...item.availableApps, { ...APPS.disney, estimated: false }]);
}

// Carian: sahkan/buang Disney+ (mengikut kedudukan, maksimum SA_MAX_LOOKUPS panggilan API).
// item perlu ada _type ('movie'|'tv'), _tmdbId dan availableApps.
async function verifyDisney(items) {
  if (!SA_KEY) return;
  const targets = items.filter(it => !it.upcoming && !it.availableApps.some(a => a.id === 'disney' && !a.estimated))
    .slice(0, SA_MAX_LOOKUPS);
  // Satu demi satu: pelan percuma RapidAPI mengehadkan permintaan sesaat.
  for (const it of targets) {
    const ok = await disneyInMalaysia(it._type, it._tmdbId);
    if (ok === 'stop') break;
    if (ok === null) continue;
    setDisney(it, ok);
  }
}

// Trending: guna keputusan yang SUDAH ada dalam cache sahaja (tiada panggilan API, jimat kuota),
// supaya tajuk yang telah disahkan oleh carian menunjukkan senarai yang sama di kedua-dua tempat.
async function applyDisneyCache(items, concurrency = 8) {
  if (!SA_KEY) return;
  const targets = items.filter(it => !it.availableApps.some(a => a.id === 'disney' && !a.estimated));
  await mapLimit(targets, concurrency, async it => {
    const ok = await disneyCached(it._type, it._tmdbId);
    if (ok !== null) setDisney(it, ok);
  });
}

// Jalankan fn ke atas setiap item dengan had serentak.
async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
  return out;
}

module.exports = {
  APPS, APP_ORDER, MAIN_APPS, PROVIDER_MAP, EXCLUDED_PROVIDERS, PROVIDER_IDS_BY_APP, DISNEY_DISCOVER_REGIONS,
  providersFor, sortApps, verifyDisney, applyDisneyCache, disneyInMalaysia, cacheDb, mapLimit
};

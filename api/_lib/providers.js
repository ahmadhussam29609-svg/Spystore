// Satu sumber kebenaran untuk "di mana nak tonton": digunakan oleh /api/search-title dan /api/trending.
// Hanya perkhidmatan LANGGANAN dikira (flatrate/free/ads). Kedai sewa/beli (Amazon Video, Apple TV
// Store, Google Play Movies) TIDAK dipetakan: tajuk yang hanya boleh disewa di sana bukan "ada di Prime".

const motn = require('./motn-guard');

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
// Laman rasmi setiap platform (https). Digunakan oleh entri manual admin dan pautan "Laman rasmi".
const HOMEPAGES = {
  netflix: 'https://www.netflix.com/my/', disney: 'https://www.disneyplus.com/en-my', hbomax: 'https://www.hbomax.com/my/en',
  primevideo: 'https://www.primevideo.com/', viu: 'https://www.viu.com/ott/my/', appletv: 'https://tv.apple.com/my',
  crunchyroll: 'https://www.crunchyroll.com/', zee5: 'https://www.zee5.com/', mubi: 'https://mubi.com/en/my',
  sunnxt: 'https://www.sunnxt.com/', hoichoi: 'https://www.hoichoi.tv/', lionsgateplay: 'https://www.lionsgateplay.com/',
  curiositystream: 'https://curiositystream.com/', plex: 'https://watch.plex.tv/'
};
for (const [id, url] of Object.entries(HOMEPAGES)) APPS[id].homepage = url;

// Platform tempatan TANPA data TMDB: hanya melalui entri manual admin (dan pautan "Semak di").
// Lencana teks berwarna (bukan logo rasmi). search: corak URL carian rasmi yang disahkan dengan curl
// (23 Dis 2026); null = tidak dapat disahkan, jadi pautan "Semak di" guna homepage sahaja.
const LOCAL_APPS = {
  tonton: { id: 'tonton', label: 'Tonton', homepage: 'https://www.tonton.com.my/', color: '#E4002B', search: null },
  sooka: { id: 'sooka', label: 'sooka', homepage: 'https://www.sooka.my/', color: '#6A1B9A', search: null },
  astrogo: { id: 'astrogo', label: 'Astro GO', homepage: 'https://astrogo.astro.com.my/', color: '#E6007E', search: null },
  iqiyi: { id: 'iqiyi', label: 'iQIYI', homepage: 'https://www.iq.com/', color: '#00A651', search: 'https://www.iq.com/search?query={q}' },
  wetv: { id: 'wetv', label: 'WeTV', homepage: 'https://wetv.vip/', color: '#FF6A00', search: 'https://wetv.vip/en/search/{q}' },
  rtmklik: { id: 'rtmklik', label: 'RTMKlik', homepage: 'https://rtmklik.rtm.gov.my/', color: '#0B3D91', search: null }
};
// Platform lain yang mungkin datang dari Movie of the Night (tiada dalam PROVIDER_MAP Malaysia).
const OTHER_APPS = {
  viki: { id: 'viki', label: 'Rakuten Viki', homepage: 'https://www.viki.com/', color: '#1E88E5' }
};
for (const a of [...Object.values(LOCAL_APPS), ...Object.values(OTHER_APPS)]) APPS[a.id] = { ...a, local: true };
const LOCAL_ORDER = Object.keys(LOCAL_APPS);
// Pendaftaran penuh (pilihan platform dalam admin): platform TMDB, tempatan, kemudian lain-lain.
const REGISTRY_ORDER = [];
// 4 platform utama, kemudian Viu, kemudian yang lain. Tab trending disusun semula
// ikut bilangan tajuk selepas Viu (lihat api/_lib/home.js); susunan ini juga susunan "Tonton di".
const MAIN_APPS = ['netflix', 'disney', 'hbomax', 'primevideo'];
const APP_ORDER = [...MAIN_APPS, 'viu', 'appletv', 'crunchyroll', 'zee5', 'mubi', 'sunnxt', 'hoichoi', 'lionsgateplay', 'curiositystream', 'plex'];

// Platform langganan lain (tiada dalam PROVIDER_MAP) masih dipaparkan di "Tonton di" dengan nama TMDB.
const MAX_EXTRA_APPS = 6;
const slugOf = name => String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
const DISPLAY_ORDER = [...APP_ORDER, ...LOCAL_ORDER, 'viki'];
REGISTRY_ORDER.push(...DISPLAY_ORDER);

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
// Stabil: aplikasi utama ikut APP_ORDER, platform lain kekal dalam susunan asal TMDB.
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
      if (!apps.some(a => a.id === app)) apps.push({ ...APPS[app], estimated: false, source: 'tmdb' });
      continue;
    }
    const id = slugOf(p.provider_name);
    if (!id || apps.some(a => a.id === id) || apps.filter(a => !APPS[a.id]).length >= MAX_EXTRA_APPS) continue;
    apps.push({ id, label: p.provider_name, estimated: false, source: 'tmdb', logo: p.logo_path ? `https://image.tmdb.org/t/p/w92${p.logo_path}` : '' });
  }
  if (!apps.some(a => a.id === 'disney')) {
    const results = (wp && wp.results) || {};
    const hasDisney = r => ((results[r] && results[r].flatrate) || []).some(p => DISNEY_PROVIDER_IDS.includes(p.provider_id));
    const seaTracked = DISNEY_SEA_REGIONS.some(r => results[r]);
    const found = seaTracked ? DISNEY_SEA_REGIONS.some(hasDisney) : hasDisney(DISNEY_LAST_RESORT);
    if (found) apps.push({ ...APPS.disney, estimated: true, source: 'tmdb' });
  }
  return { apps: sortApps(apps), others };
}

// ---------- Tajuk baru keluar ----------
// Sumber data lambat mengemas kini tajuk pada hari pertama, jadi jawapan "tiada" untuk tajuk baharu
// cepat lapuk dan mesti disemak semula lebih kerap daripada tajuk lama.
const DAY_MS = 24 * 3600 * 1000;
const RECENT_DAYS = 30;
function daysSinceRelease(date, now = Date.now()) {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? Date.parse(date) : NaN;
  return Number.isNaN(t) ? Infinity : (now - t) / DAY_MS;
}
const isRecent = (date, now) => daysSinceRelease(date, now) <= RECENT_DAYS;
// Tempoh simpan jawapan "tiada platform": 6 jam (baru keluar), 24 jam (dalam setahun), kemudian seperti biasa.
function emptyCacheMs(date, normal, now) {
  const d = daysSinceRelease(date, now);
  return d <= RECENT_DAYS ? 6 * 3600 * 1000 : d <= 365 ? DAY_MS : normal;
}

// Platform asal tajuk mengikut TMDB (networks bagi siri, homepage bagi filem), cth. Netflix Original.
// Digunakan hanya untuk tajuk baru keluar tanpa sebarang platform, dan dipaparkan sebagai "Mungkin".
const NETWORK_APPS = [[/^netflix$/i, 'netflix'], [/^disney\+$/i, 'disney'], [/^(hbo|hbo max|max)$/i, 'hbomax'], [/^(amazon )?prime video$/i, 'primevideo'], [/^apple tv\+?$/i, 'appletv']];
const HOST_APPS = { 'netflix.com': 'netflix', 'disneyplus.com': 'disney', 'hbomax.com': 'hbomax', 'max.com': 'hbomax', 'primevideo.com': 'primevideo', 'tv.apple.com': 'appletv' };
function officialApp(d) {
  if (!d) return null;
  let host = '';
  try { const u = new URL(d.homepage); if (u.protocol === 'https:') host = u.hostname.replace(/^www\./, ''); } catch (e) { /* tiada homepage */ }
  const byHost = HOST_APPS[host];
  const byNetwork = (d.networks || []).map(n => (NETWORK_APPS.find(([re]) => re.test((n && n.name) || '')) || [])[1]).find(Boolean);
  const id = byNetwork || byHost;
  return id ? { ...APPS[id], estimated: false, maybe: true, source: 'official', url: byHost === id ? d.homepage : '' } : null;
}

// ---------- Pengesahan Disney+ Malaysia (Streaming Availability API, Movie of the Night) ----------
// Aktif hanya jika STREAMING_AVAILABILITY_KEY ditetapkan; jika tidak, anggaran kekal.
// Lalai: API rasmi Movie of the Night (developers.movieofthenight.com).
// Set STREAMING_AVAILABILITY_PROVIDER=rapidapi hanya jika kunci itu dari RapidAPI.
const SA_KEY = process.env.STREAMING_AVAILABILITY_KEY || '';
const MOTN_COLLECTION = motn.COLLECTION; // cache Movie of the Night Malaysia (lihat availability.js)
const SA_VIA_RAPIDAPI = String(process.env.STREAMING_AVAILABILITY_PROVIDER || '').toLowerCase() === 'rapidapi';
const SA_RAPID_HOST = 'streaming-availability.p.rapidapi.com';
const SA_BASE = SA_VIA_RAPIDAPI ? `https://${SA_RAPID_HOST}` : 'https://api.movieofthenight.com/v4';
const SA_HEADERS = SA_VIA_RAPIDAPI
  ? { 'X-RapidAPI-Key': SA_KEY, 'X-RapidAPI-Host': SA_RAPID_HOST }
  : { 'X-API-Key': SA_KEY };
const SA_MAX_LOOKUPS = 6;          // had semakan API bagi setiap carian (jimat kuota)
const DISNEY_QUOTA = { prefix: '_quota-disney', max: 40 }; // panggilan sehari (sandaran carian: 60 sehari)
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
async function disneyCached(type, id, falseMs = SA_CACHE_MS) {
  const db = await cacheDb();
  if (!db) return null;
  try {
    const snap = await db.collection(SA_COLLECTION).doc(`${type}-${id}`).get();
    if (snap.exists) {
      const c = snap.data();
      if (typeof c.available === 'boolean' && Date.now() - (c.checkedAt || 0) < (c.available ? SA_CACHE_MS : falseMs)) return c.available;
    }
  } catch (e) { console.error('[providers] disney cache read:', e.message); }
  return null;
}

// Satu panggilan API (tanpa membaca cache). true = ada di Disney+ Malaysia, false = tiada,
// null = tidak dapat dipastikan, 'stop' = hentikan semakan.
async function disneyLookup(type, id) {
  let available = null;
  let raw = null; // semua pilihan tontonan MY dari respons yang sama (untuk sandaran carian, tanpa panggilan kedua)
  try {
    const r = await fetch(`${SA_BASE}/shows/${type}/${id}?country=my`, {
      headers: SA_HEADERS,
      signal: AbortSignal.timeout(3000)
    });
    if (r.status === 404) { available = false; raw = []; }
    else if (r.ok) {
      const j = await r.json();
      const opts = (j && j.streamingOptions && j.streamingOptions.my) || [];
      raw = opts.filter(o => o && o.service && o.service.id).map(o => ({ s: String(o.service.id), t: String(o.type || ''), l: typeof o.link === 'string' ? o.link.slice(0, 300) : '' })).slice(0, 40);
      available = opts.some(o => o && o.service && o.service.id === 'disney' && (o.type === 'subscription' || o.type === 'addon'));
    } else {
      let msg = '';
      try { msg = String((await r.json()).message || '').slice(0, 160); } catch (e) { /* abaikan */ }
      console.error('[providers] streaming-availability:', r.status, msg);
      // 401/403/429: hentikan semua panggilan baharu, termasuk untuk carian lain (lihat motn-guard.js)
      if (motn.STOP_CODES.includes(r.status)) { await motn.block(await cacheDb(), r.status); return 'stop'; }
    }
  } catch (e) {
    console.error('[providers] streaming-availability:', e.message);
  }
  const db = await cacheDb();
  if (db && available !== null) {
    db.collection(SA_COLLECTION).doc(`${type}-${id}`).set({ available, checkedAt: Date.now() }).catch(() => {});
  }
  if (db && raw) db.collection(MOTN_COLLECTION).doc(`${type}-${id}`).set({ raw, checkedAt: Date.now() }).catch(() => {});
  return available;
}

async function disneyInMalaysia(type, id) {
  const cached = await disneyCached(type, id);
  if (cached !== null) return cached;
  const db = await cacheDb();
  if (await motn.isBlocked(db) || !(await motn.takeQuota(db, Date.now, DISNEY_QUOTA))) return 'stop';
  return disneyLookup(type, id);
}

function setDisney(item, ok) {
  item.availableApps = item.availableApps.filter(a => a.id !== 'disney');
  if (ok) item.availableApps = sortApps([...item.availableApps, { ...APPS.disney, estimated: false, source: 'motn' }]);
}

// Carian: sahkan/buang Disney+ (mengikut kedudukan, maksimum SA_MAX_LOOKUPS panggilan API).
// item perlu ada _type ('movie'|'tv'), _tmdbId dan availableApps.
async function verifyDisney(items) {
  if (!SA_KEY) return;
  const targets = items.filter(it => !it.upcoming && !it.availableApps.some(a => a.id === 'disney' && !a.estimated))
    .slice(0, SA_MAX_LOOKUPS);
  // Cache dibaca serentak; hanya tajuk yang belum disemak memerlukan panggilan API.
  const db = await cacheDb();
  const [blocked, cached] = await Promise.all([motn.isBlocked(db), Promise.all(targets.map(it =>
    disneyCached(it._type, it._tmdbId, it.availableApps.length ? SA_CACHE_MS : Math.min(SA_CACHE_MS, emptyCacheMs(it.releaseDate, SA_CACHE_MS)))))]);
  targets.forEach((it, i) => { if (cached[i] !== null) setDisney(it, cached[i]); });
  if (blocked) return;
  // Satu demi satu: had permintaan sesaat, dan berhenti serta-merta pada 401/403/429.
  for (const it of targets.filter((_, i) => cached[i] === null)) {
    if (!(await motn.takeQuota(db, Date.now, DISNEY_QUOTA))) break;
    const ok = await disneyLookup(it._type, it._tmdbId);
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
  SA_KEY, SA_BASE, SA_HEADERS, MOTN_COLLECTION, HOMEPAGES, LOCAL_APPS, LOCAL_ORDER, REGISTRY_ORDER,
  APPS, APP_ORDER, MAIN_APPS, PROVIDER_MAP, EXCLUDED_PROVIDERS, PROVIDER_IDS_BY_APP, DISNEY_DISCOVER_REGIONS,
  isRecent, emptyCacheMs, officialApp, providersFor, sortApps, verifyDisney, applyDisneyCache, disneyInMalaysia, cacheDb, mapLimit
};

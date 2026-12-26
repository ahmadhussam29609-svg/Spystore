// Indeks ketersediaan Malaysia: gabungan semua sumber, tanpa pendua.
//   1. TMDB watch/providers MY          source 'tmdb'   (providersFor)
//   2. Sitemap rasmi Viu Malaysia        source 'viu'    (api/_lib/viu.js)
//   3. Movie of the Night (kuota percuma, semasa carian sahaja, sandaran terakhir)  source 'motn'
//   4. Entri manual admin                source 'manual' ('add' menambah, 'remove' menyembunyikan)
const { APPS, REGISTRY_ORDER, sortApps, SA_KEY, SA_BASE, SA_HEADERS, MOTN_COLLECTION, emptyCacheMs } = require('./providers');
const { loadViuIndex } = require('./viu');
const motn = require('./motn-guard');

/* ---------- Entri manual admin ---------- */
const MANUAL_COLLECTION = 'spystore_manual_availability';
const MANUAL_DEFAULT_DAYS = 365;
const MANUAL_MEMO_MS = 60 * 1000;
const TYPES = ['movie', 'tv'];

// Sahkan input entri manual. Pulangkan { entry } atau { error }.
function validateManual(body, now = Date.now()) {
  const b = body || {};
  const type = String(b.type || '').toLowerCase();
  const tmdbId = Number(b.tmdbId);
  const platformId = String(b.platformId || '');
  const action = String(b.action || 'add');
  if (!TYPES.includes(type)) return { error: 'type must be movie or tv.' };
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) return { error: 'tmdbId is required.' };
  if (!REGISTRY_ORDER.includes(platformId)) return { error: 'Unknown platform.' };
  if (!['add', 'remove'].includes(action)) return { error: 'action must be add or remove.' };
  const url = String(b.url || '').trim();
  if (url && !/^https:\/\/[^\s"'<>]+$/i.test(url)) return { error: 'Link must start with https://' };
  const days = Number(b.days) > 0 ? Math.min(Number(b.days), 3650) : MANUAL_DEFAULT_DAYS;
  return {
    entry: {
      type, tmdbId, platformId, action,
      url: url.slice(0, 500),
      note: String(b.note || '').trim().slice(0, 300),
      title: String(b.title || '').trim().slice(0, 200),
      addedAt: now,
      expiresAt: Number(b.expiresAt) > now ? Number(b.expiresAt) : now + days * 24 * 3600 * 1000
    }
  };
}

let manualMemo = null;
// Map tmdbKey -> [entri aktif]. Entri tamat tempoh diabaikan.
async function loadManual(db, now = Date.now) {
  if (manualMemo && now() - manualMemo.at < MANUAL_MEMO_MS) return manualMemo.byKey;
  const byKey = new Map();
  if (!db) return byKey;
  try {
    const snap = await db.collection(MANUAL_COLLECTION).get();
    for (const d of snap.docs) {
      const e = d.data();
      if (!e || !(e.expiresAt > now())) continue;
      const key = `${e.type}-${e.tmdbId}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push({ id: d.id, ...e });
    }
  } catch (err) {
    console.error('[availability] manual read:', err.message);
  }
  manualMemo = { at: now(), byKey };
  return byKey;
}

const platformEntry = (id, extra) => {
  const a = APPS[id] || { id, label: id };
  return { ...a, estimated: false, ...extra };
};

// Gabung sumber ke dalam item.availableApps (diubah di tempat). key = 'tv-123'.
//   viu: indeks Viu { map }; minConfidence 'high' (trending) atau 'medium' (carian)
//   manual: Map dari loadManual
function mergeAvailability(item, key, { viu, manual, minConfidence = 'medium' } = {}) {
  let apps = Array.isArray(item.availableApps) ? item.availableApps.slice() : [];
  const v = viu && viu.map && viu.map[key];
  if (v && (v.confidence === 'high' || (minConfidence === 'medium' && v.confidence === 'medium'))) {
    const cur = apps.find(a => a.id === 'viu');
    // "Buka di Viu" guna URL dari sitemap, walaupun TMDB juga ada Viu.
    if (cur) Object.assign(cur, { url: v.url });
    else apps.push(platformEntry('viu', { source: 'viu', url: v.url, confidence: v.confidence, maybe: v.confidence === 'medium' }));
  }
  const entries = (manual && manual.get(key)) || [];
  for (const e of entries) {
    if (e.action !== 'add' || apps.some(a => a.id === e.platformId)) continue;
    apps.push(platformEntry(e.platformId, { source: 'manual', url: e.url || '' })); // tanpa pautan: "Laman rasmi"
  }
  const removed = new Set(entries.filter(e => e.action === 'remove').map(e => e.platformId));
  if (removed.size) apps = apps.filter(a => !removed.has(a.id));
  item.availableApps = sortApps(apps);
  return item;
}

// Muat kedua-dua indeks sekali bagi setiap permintaan/binaan.
async function loadSources(db) {
  const [viu, manual] = await Promise.all([loadViuIndex(db), loadManual(db)]);
  return { viu, manual };
}

/* ---------- Movie of the Night (kuota percuma) ---------- */
const MOTN_CACHE_MS = 7 * 24 * 3600 * 1000; // "tiada" untuk tajuk baharu disimpan lebih singkat (emptyCacheMs)
const MOTN_PER_SEARCH = 3;
// Pelan percuma: 1,000 permintaan sebulan, had keras (akses disekat sehingga kitaran bil seterusnya).
// 20 di sini + 12 semakan Disney+ (DISNEY_QUOTA) = 32 sehari, maksimum 992 dalam bulan 31 hari.
const MOTN_PER_DAY = 20;
const MOTN_TYPES = ['subscription', 'free'];
// ID perkhidmatan Movie of the Night -> platform kita.
const MOTN_SERVICES = {
  netflix: 'netflix', prime: 'primevideo', hbo: 'hbomax', max: 'hbomax', disney: 'disney', apple: 'appletv',
  crunchyroll: 'crunchyroll', mubi: 'mubi', zee5: 'zee5', plex: 'plex', rakutenviki: 'viki', curiosity: 'curiositystream'
};

// Pilihan tontonan MY ringkas [{ s: serviceId, t: type, l: link }] dari respons Movie of the Night.
const rawOptions = json => ((json && json.streamingOptions && json.streamingOptions.my) || [])
  .filter(o => o && o.service && o.service.id).map(o => ({ s: String(o.service.id), t: String(o.type || ''), l: typeof o.link === 'string' ? o.link : '' }));

// [{ s, t, l }] -> [{ id, url }]: langganan/percuma sahaja, perkhidmatan yang dikenali, tanpa pendua.
function motnApps(raw) {
  const out = [];
  for (const o of raw || []) {
    if (!MOTN_TYPES.includes(o.t)) continue;
    const id = MOTN_SERVICES[o.s];
    if (!id || out.some(a => a.id === id)) continue;
    out.push({ id, url: /^https:\/\//.test(o.l || '') ? o.l : '' });
  }
  return out;
}

// Sandaran carian: hanya item TANPA sebarang platform MY (TMDB, Viu, manual). Maksimum 3 panggilan
// baharu bagi setiap carian dan MOTN_PER_DAY sehari. Berhenti serta-merta pada 401/403/429. Tiada ralat dipaparkan.
// items: [{ id: 'tv-123', availableApps, upcoming }]. Pulangkan statistik.
async function motnFallback(items, { db, fetchImpl = fetch, now = Date.now, key = SA_KEY } = {}) {
  const stats = { cached: 0, calls: 0, stopped: null, limited: false };
  if (!key) return stats;
  const targets = items.filter(it => !it.upcoming && !(it.availableApps || []).length && /^(movie|tv)-\d+$/.test(it.id));
  let blocked = null; // sekatan selepas 401/403/429 dibaca sekali, hanya jika panggilan baharu diperlukan
  const writes = [];
  const show = (it, found) => {
    if (found.length) it.availableApps = sortApps(found.map(f => platformEntry(f.id, { source: 'motn', url: f.url || '' })));
    it._checked = true;
  };
  // Cache dibaca serentak: satu demi satu terlalu perlahan untuk had masa carian.
  const refs = targets.map(it => (db ? db.collection(MOTN_COLLECTION).doc(it.id) : null));
  const cached = await Promise.all(targets.map(async (it, i) => {
    const ref = refs[i];
    let found = null;
    if (ref) {
      try {
        const s = await ref.get();
        // Cache dari sandaran ini atau dari semakan Disney+ sedia ada (respons yang sama, tiada panggilan kedua).
        if (s.exists) {
          const apps = motnApps(s.data().raw);
          const ttl = apps.length ? MOTN_CACHE_MS : emptyCacheMs(it.releaseDate, MOTN_CACHE_MS, now());
          if (now() - (s.data().checkedAt || 0) < ttl) { found = apps; stats.cached++; }
        }
      } catch (e) { console.error('[motn] cache read:', e.message); }
    }
    if (found) show(it, found);
    return found;
  }));
  const missing = targets.map((it, i) => ({ it, ref: refs[i] })).filter((_, i) => cached[i] === null);
  // Di luar had setiap carian: tiada semakan lanjut sekarang, jadi jangan kata "sedang disemak".
  missing.slice(MOTN_PER_SEARCH).forEach(({ it }) => { it._checked = true; });
  for (const { it, ref } of missing) {
    if (stats.calls >= MOTN_PER_SEARCH) { stats.limited = true; continue; }
    if (blocked === null) blocked = await motn.isBlocked(db, now);
    if (blocked) { stats.limited = true; continue; }
    if (!(await motn.takeQuota(db, now, { max: MOTN_PER_DAY }))) { stats.limited = true; break; }
    const [type, id] = it.id.split('-');
    stats.calls++;
    let r;
    try {
      r = await fetchImpl(`${SA_BASE}/shows/${type}/${id}?country=my`, { headers: SA_HEADERS, signal: AbortSignal.timeout(3000) });
    } catch (e) {
      console.error('[motn] fetch:', e.message);
      continue;
    }
    if (motn.STOP_CODES.includes(r.status)) { await motn.block(db, r.status, now); stats.stopped = r.status; console.error('[motn] berhenti:', r.status); break; }
    let raw;
    if (r.status === 404) raw = [];
    else if (r.ok) raw = rawOptions(await r.json().catch(() => null));
    else continue;
    show(it, motnApps(raw));
    if (ref) writes.push(ref.set({ raw: raw.slice(0, 40), checkedAt: now() }).catch(() => {}));
  }
  await Promise.all(writes); // tanpa ini, tulisan boleh hilang apabila fungsi dibekukan selepas jawapan
  return stats;
}

module.exports = {
  MANUAL_COLLECTION, MOTN_COLLECTION, MOTN_PER_SEARCH, MOTN_PER_DAY, MOTN_SERVICES,
  validateManual, loadManual, mergeAvailability, loadSources, motnFallback, motnApps,
  _reset: () => { manualMemo = null; }
};

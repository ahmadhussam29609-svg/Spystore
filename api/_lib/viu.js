// Indeks Viu Malaysia dari sitemap rasmi Viu (bukan TMDB): tajuk dan URL sahaja.
// - Baca robots.txt, sitemapindex.xml dan fail my-*-vod-*.xml SEKALI sehari, dengan User-Agent yang jelas.
// - Slug URL (/ott/my/{bahasa}/vod/{id}/{Slug}) ditukar kepada tajuk, kemudian dipadankan dengan TMDB
//   (search/multi, en-US). Hanya padanan TEPAT diterima.
// - Firestore: spystore_viu_map/{slug} (satu dokumen setiap tajuk, untuk binaan berperingkat) dan
//   spystore_viu_index/all (satu dokumen padat tmdbKey -> { url, confidence }, untuk bacaan pantas).
// Gambar dan sinopsis Viu TIDAK disimpan.

const UA = 'SW2W-bot/1.0 (+https://sw2w.vercel.app)';
const VIU_ORIGIN = 'https://www.viu.com';
const SITEMAP_INDEX = `${VIU_ORIGIN}/site-sitemap/sitemapindex.xml`;
const MY_SITEMAP = /\/my-[a-z]+-vod-\d+\.xml$/i;
const VOD_URL = /^https:\/\/www\.viu\.com\/ott\/my\/([a-z]{2})\/vod\/(\d+)\/([^/?#]+)$/i;

const MAP_COLLECTION = 'spystore_viu_map';
const INDEX_COLLECTION = 'spystore_viu_index';
const DAY_MS = 24 * 3600 * 1000;
const SITEMAP_TTL_MS = DAY_MS;            // satu permintaan bagi setiap fail sekali sehari
const RUN_EVERY_MS = 20 * 3600 * 1000;    // larian terjadual sekali sehari (dengan kelonggaran)
const RECHECK_UNMATCHED_MS = 7 * DAY_MS;  // semak semula 'unmatched' sekali seminggu
const MAX_PER_RUN = 300;                  // maksimum slug BAHARU dipadankan bagi setiap larian
const CONCURRENCY = 8;
const LOCK_MS = 5 * 60 * 1000;

/* ---------- robots.txt ---------- */
// Peraturan untuk "User-agent: *" (dan kumpulan yang sepadan dengan nama bot kita).
function parseRobots(txt) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const k = m[1].toLowerCase();
    const v = m[2].trim();
    if (k === 'user-agent') {
      if (!lastWasAgent || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(v.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (k === 'allow' || k === 'disallow')) cur.rules.push({ allow: k === 'allow', path: v });
    }
  }
  const agentMatches = a => a === '*' || /^\*?sw2w/.test(a.replace(/\*$/, '')) || 'sw2w-bot'.includes(a.replace(/\*/g, ''));
  // Kumpulan khusus untuk bot kita mengatasi '*'; jika tiada, guna '*'.
  const own = groups.filter(g => g.agents.some(a => a !== '*' && agentMatches(a)));
  const chosen = own.length ? own : groups.filter(g => g.agents.includes('*'));
  return chosen.flatMap(g => g.rules).filter(r => r.path !== '' || !r.allow);
}

const patternToRe = p => new RegExp('^' + p.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*').replace(/\\\$$/, '$'));

// Laluan dibenarkan? Peraturan paling panjang yang sepadan menang; Allow menang jika sama panjang.
function robotsAllows(rules, pathWithQuery) {
  let best = null;
  for (const r of rules) {
    if (!r.path) continue; // "Disallow:" kosong = benarkan semua
    let pat = r.path;
    if (pat.startsWith('*') === false && !pat.startsWith('/')) pat = '/' + pat;
    if (!patternToRe(pat).test(pathWithQuery)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return !best || best.allow;
}

/* ---------- Sitemap ---------- */
const locsOf = xml => [...String(xml || '').matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map(m => m[1].replace(/&amp;/g, '&'));
// <url><loc>..</loc><lastmod>..</lastmod></url>
function urlEntries(xml) {
  return [...String(xml || '').matchAll(/<url>([\s\S]*?)<\/url>/gi)].map(m => {
    const loc = (m[1].match(/<loc>\s*([^<\s]+)\s*<\/loc>/i) || [])[1] || '';
    const lastmod = (m[1].match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i) || [])[1] || '';
    return { loc: loc.replace(/&amp;/g, '&'), lastmod: lastmod.slice(0, 10) };
  }).filter(e => e.loc);
}
const mySitemaps = indexXml => locsOf(indexXml).filter(u => MY_SITEMAP.test(u));

/* ---------- Slug -> tajuk ---------- */
const HAS_LETTER = /[\p{L}\p{N}]/u;
const LATIN = /^[\p{Script=Latin}\p{N}'’.&!:,]+$/u;
const PREFIXES = /^(?:(?:viu|iqiyi|iq|wetv)\s+originals?|viu\s+exclusive)\s+/i;
const TRAILER = /^(?:trailer|treler|teaser|preview)\b/i;
// Entri yang bukan tajuk tontonan: treler/teaser (awal atau hujung), bahan bonus, pakej langganan.
const NOT_A_TITLE = /(?:^|\s)(?:trailer|treler|teaser)$|\sbonus\s(?:materials?|videos?|clips?)$|(?:^|\s)bundle$/i;
// Akhiran versi yang bukan sebahagian tajuk.
const VERSION_SUFFIX = /\s+(?:censored|uncensored|uncut)\s+version$/i;
const EPISODIC = 3; // >= 3 URL (episod) untuk tajuk yang sama: rancangan bersiri, bukan filem

// Buang tahun di hujung ("Moms Diary 2026") dan "Season N" ("2 Days 1 Night Season 4 2026").
function stripTail(t) {
  let s = t.trim();
  for (let i = 0; i < 3; i++) {
    const before = s;
    s = s.replace(/\s+(?:19|20)\d{2}$/, '').replace(/\s+(?:season|musim)\s+\d+$/i, '').trim();
    if (s === before) break;
  }
  return s;
}

// Normalisasi untuk padanan dan pendua: huruf kecil, tanpa diakritik, tanpa tanda baca/jarak.
const normTitle = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');

// { lang, vodId, slug, title, alt, key, trailer } atau null jika URL bukan halaman VOD Malaysia.
function slugInfo(url) {
  const m = String(url || '').match(VOD_URL);
  if (!m) return null;
  let decoded = m[3];
  try { decoded = decodeURIComponent(m[3]); } catch (e) { /* biarkan */ }
  const words = decoded.split('-').filter(w => HAS_LETTER.test(w));
  const latin = words.filter(w => LATIN.test(w));
  const other = words.filter(w => !LATIN.test(w));
  const rawTitle = latin.join(' ');
  const trailer = TRAILER.test(rawTitle) || NOT_A_TITLE.test(rawTitle);
  const title = stripTail(rawTitle.replace(PREFIXES, '').replace(TRAILER, '').replace(VERSION_SUFFIX, '').trim());
  const alt = stripTail(other.join(' '));
  const key = normTitle(title) || normTitle(alt);
  return { lang: m[1].toLowerCase(), vodId: m[2], slug: m[3], title, alt, key, trailer };
}

// Satu entri bagi setiap tajuk ternormal. URL: utamakan versi EN; lastmod terkini disimpan.
function dedupeEntries(entries) {
  const byKey = new Map();
  for (const e of entries) {
    const info = slugInfo(e.loc);
    if (!info || !info.key || info.trailer) continue;
    const cur = byKey.get(info.key);
    const lastmod = e.lastmod || '';
    if (!cur) { byKey.set(info.key, { key: info.key, title: info.title || info.alt, alt: info.alt, url: e.loc, lang: info.lang, lastmod, urls: 1 }); continue; }
    cur.urls++;
    if (lastmod > cur.lastmod) cur.lastmod = lastmod;
    if (!cur.alt && info.alt) cur.alt = info.alt;
    if (cur.lang !== 'en' && info.lang === 'en') { cur.url = e.loc; cur.lang = 'en'; if (info.title) cur.title = info.title; }
  }
  return [...byKey.values()];
}

/* ---------- Padanan TMDB (tepat sahaja) ---------- */
// Tajuk dengan banyak URL episod hanya dipadankan dengan siri (elak filem bernama sama).
function exactMatches(results, entry, { key = entry.key, tvOnly = (entry.urls || 0) >= EPISODIC } = {}) {
  const altKey = normTitle(entry.alt);
  const ok = r => r && (r.media_type === 'tv' || (!tvOnly && r.media_type === 'movie'));
  const titles = r => [r.title, r.name, r.original_title, r.original_name].filter(Boolean).map(normTitle);
  const list = (results || []).filter(ok);
  // Tajuk asal (cth. Cina) yang sepadan lebih khusus: utamakan jika ada.
  const byAlt = altKey ? list.filter(r => titles(r).includes(altKey)) : [];
  if (byAlt.length) return byAlt;
  return list.filter(r => titles(r).includes(key));
}

// Pulangkan { tmdbKey, confidence, popularity, refDate, posterPath } (confidence: high | medium | unmatched).
async function matchEntry(tmdb, entry) {
  const queries = [entry.title, entry.alt].filter(Boolean);
  let found = [];
  for (const q of queries) {
    const j = await tmdb.get('/search/multi', { query: q, include_adult: 'false', language: 'en-US', page: '1' });
    found = exactMatches(j && j.results, entry);
    if (found.length) break;
  }
  // Nombor musim di hujung ("Taxi Driver 3"): cuba tajuk asas, siri sahaja.
  const base = String(entry.title || '').match(/^(.+?)\s+(\d{1,2})$/);
  if (!found.length && base && Number(base[2]) >= 2) {
    const j = await tmdb.get('/search/multi', { query: base[1], include_adult: 'false', language: 'en-US', page: '1' });
    found = exactMatches(j && j.results, entry, { key: normTitle(base[1]), tvOnly: true });
  }
  if (!found.length) return { tmdbKey: null, confidence: 'unmatched', popularity: 0, refDate: '', posterPath: '' };
  const best = found.slice().sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];
  return {
    tmdbKey: `${best.media_type}-${best.id}`,
    confidence: found.length === 1 ? 'high' : 'medium',
    popularity: Math.round((best.popularity || 0) * 10) / 10,
    refDate: best.release_date || best.first_air_date || '',
    posterPath: best.poster_path || ''
  };
}

/* ---------- Penyimpanan ---------- */
const docIdOf = key => String(key).slice(0, 400).replace(/\//g, '_') || 'x';

// Indeks padat dari semua dokumen peta. 'high' mengatasi 'medium' untuk tmdbKey yang sama.
function buildIndex(docs) {
  const map = {};
  const counts = { titles: 0, high: 0, medium: 0, unmatched: 0 };
  const rank = c => (c === 'high' ? 2 : c === 'medium' ? 1 : 0);
  for (const d of docs) {
    counts.titles++;
    counts[d.confidence] = (counts[d.confidence] || 0) + 1;
    if (!d.tmdbKey || d.confidence === 'unmatched') continue;
    const cur = map[d.tmdbKey];
    if (!cur || rank(d.confidence) > rank(cur.confidence)) {
      map[d.tmdbKey] = { url: d.url, confidence: d.confidence, p: d.popularity || 0, m: d.lastmod || '', d: d.refDate || '' };
    }
  }
  return { map, counts };
}

async function fetchText(fetchImpl, url) {
  const r = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'application/xml,text/xml,text/plain' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Viu ${r.status} ${url}`);
  return r.text();
}

// Baca sitemap (robots.txt dihormati). Pulangkan { entries, files, fetched }.
async function readSitemaps(fetchImpl) {
  const robots = parseRobots(await fetchText(fetchImpl, `${VIU_ORIGIN}/robots.txt`).catch(() => ''));
  const allowed = u => robotsAllows(robots, new URL(u).pathname + new URL(u).search);
  if (!allowed(SITEMAP_INDEX)) throw new Error('robots.txt: sitemap index disekat');
  const files = mySitemaps(await fetchText(fetchImpl, SITEMAP_INDEX)).filter(allowed);
  const entries = [];
  for (const f of files) entries.push(...urlEntries(await fetchText(fetchImpl, f)));
  return { entries: entries.filter(e => VOD_URL.test(e.loc)), files, fetched: files.length + 2 };
}

async function acquireLock(db, owner, now) {
  const ref = db.collection(INDEX_COLLECTION).doc('lock');
  return db.runTransaction(async tx => {
    const s = await tx.get(ref);
    const cur = s.exists ? s.data() : null;
    if (cur && cur.until > now() && cur.owner !== owner) return false;
    tx.set(ref, { owner, until: now() + LOCK_MS });
    return true;
  });
}

// Satu larian: sitemap (jika lapuk), padankan maksimum `limit` slug baharu, simpan peta dan indeks.
async function syncViu({ db, tmdb, fetchImpl = fetch, now = Date.now, limit = MAX_PER_RUN, force = false } = {}) {
  if (!db || !tmdb) return { ok: false, reason: 'no-db' };
  const t0 = now();
  const metaRef = db.collection(INDEX_COLLECTION).doc('meta');
  const metaSnap = await metaRef.get();
  const meta = metaSnap.exists ? metaSnap.data() : {};
  if (!force && meta.lastRunAt && now() - meta.lastRunAt < RUN_EVERY_MS && !(meta.pending > 0)) {
    return { ok: true, skipped: 'recent', lastRunAt: meta.lastRunAt };
  }
  const owner = `${t0}-${Math.random().toString(36).slice(2)}`;
  if (!(await acquireLock(db, owner, now))) return { ok: true, skipped: 'locked' };
  try {
    let entries = meta.entries;
    let fetched = 0;
    if (!Array.isArray(entries) || !meta.sitemapFetchedAt || now() - meta.sitemapFetchedAt >= SITEMAP_TTL_MS) {
      const r = await readSitemaps(fetchImpl);
      entries = dedupeEntries(r.entries);
      fetched = r.fetched;
      await metaRef.set({ ...meta, entries, sitemapFetchedAt: now(), sitemapFiles: r.files, sitemapUrls: r.entries.length }, { merge: true });
    }
    const existing = new Map();
    (await db.collection(MAP_COLLECTION).get()).docs.forEach(d => existing.set(d.id, d.data()));
    const due = e => {
      const cur = existing.get(docIdOf(e.key));
      if (!cur) return 2; // baharu
      if (cur.confidence === 'unmatched' && now() - (cur.checkedAt || 0) >= RECHECK_UNMATCHED_MS) return 1;
      return 0;
    };
    const todo = entries.filter(e => due(e) > 0).sort((a, b) => due(b) - due(a)).slice(0, limit);
    const calls0 = tmdb.stats ? tmdb.stats.calls : 0;
    const results = await Promise.all(todo.map(async e => ({ e, m: await matchEntry(tmdb, e) })));
    for (const { e, m } of results) {
      existing.set(docIdOf(e.key), { ...m, url: e.url, title: e.title, lastmod: e.lastmod, checkedAt: now() });
    }
    // Tulis berkumpulan (had batch Firestore 500)
    for (let i = 0; i < results.length; i += 400) {
      const batch = db.batch();
      for (const { e } of results.slice(i, i + 400)) batch.set(db.collection(MAP_COLLECTION).doc(docIdOf(e.key)), existing.get(docIdOf(e.key)));
      await batch.commit();
    }
    const live = new Set(entries.map(e => docIdOf(e.key)));
    const docs = [...existing.entries()].filter(([id]) => live.has(id)).map(([, d]) => d);
    const { map, counts } = buildIndex(docs);
    const pending = entries.filter(e => !existing.has(docIdOf(e.key))).length;
    const stats = { matchedThisRun: todo.length, tmdbCalls: (tmdb.stats ? tmdb.stats.calls : 0) - calls0, sitemapRequests: fetched, ms: now() - t0, pending, ...counts };
    await db.collection(INDEX_COLLECTION).doc('all').set({ map, counts, builtAt: now() });
    await metaRef.set({ lastRunAt: now(), pending, stats }, { merge: true });
    memo = { at: now(), index: { map, counts } };
    return { ok: true, stats };
  } finally {
    await db.collection(INDEX_COLLECTION).doc('lock').set({ owner: null, until: 0 }).catch(() => {});
  }
}

// Bacaan pantas indeks (memo 10 minit setiap instance).
let memo = null;
async function loadViuIndex(db, now = Date.now) {
  if (memo && now() - memo.at < 10 * 60 * 1000) return memo.index;
  if (!db) return { map: {}, counts: {} };
  try {
    const s = await db.collection(INDEX_COLLECTION).doc('all').get();
    const index = s.exists ? { map: s.data().map || {}, counts: s.data().counts || {} } : { map: {}, counts: {} };
    memo = { at: now(), index };
    return index;
  } catch (e) {
    console.error('[viu] index read:', e.message);
    return { map: {}, counts: {} };
  }
}

module.exports = {
  UA, SITEMAP_INDEX, MAX_PER_RUN, RECHECK_UNMATCHED_MS, MAP_COLLECTION, INDEX_COLLECTION,
  parseRobots, robotsAllows, mySitemaps, urlEntries, slugInfo, stripTail, normTitle, dedupeEntries,
  exactMatches, matchEntry, buildIndex, readSitemaps, syncViu, loadViuIndex,
  _reset: () => { memo = null; }
};

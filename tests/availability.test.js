// Indeks ketersediaan Malaysia: gabungan sumber, entri manual, Movie of the Night, /api/availability, /api/report.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { memdb } = require('./helpers/memdb');

const DB = memdb();
const state = { db: DB };
const fresh = () => { DB.store.clear(); return DB; }; // satu objek (cacheDb memoize), kosongkan antara ujian
const fbPath = path.join(__dirname, '../api/_lib/firebase.js');
require.cache[fbPath] = { id: fbPath, filename: fbPath, loaded: true, exports: { getDb: () => state.db } };
process.env.TMDB_API_KEY = 'test';
process.env.STREAMING_AVAILABILITY_KEY = 'test';
process.env.ADMIN_API_KEY = 'admin-key-for-tests-0123456789';
delete process.env.TELEGRAM_BOT_TOKEN;

const av = require('../api/_lib/availability');
const viu = require('../api/_lib/viu');
const { APPS } = require('../api/_lib/providers');

function mockRes() {
  const r = { statusCode: 200, headers: {}, body: null };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.status = c => { r.statusCode = c; return r; };
  r.json = b => { r.body = b; return r; };
  return r;
}
const req = (o = {}) => ({ method: 'GET', query: {}, headers: { 'x-real-ip': o.ip || '203.0.113.9', ...(o.headers || {}) }, ...o });
const tmdbApp = id => ({ ...APPS[id], estimated: false, source: 'tmdb' });
const ids = it => it.availableApps.map(a => `${a.id}:${a.source}`);

/* ---------- Gabungan sumber ---------- */
test('gabungan: Viu dari TMDB + sitemap = SATU entri, URL sitemap dilampirkan, sumber kekal tmdb', () => {
  const it = { availableApps: [tmdbApp('netflix'), tmdbApp('viu')] };
  av.mergeAvailability(it, 'tv-1', { viu: { map: { 'tv-1': { url: 'https://www.viu.com/ott/my/en/vod/1/X', confidence: 'high' } } } });
  assert.deepStrictEqual(ids(it), ['netflix:tmdb', 'viu:tmdb']);
  assert.strictEqual(it.availableApps[1].url, 'https://www.viu.com/ott/my/en/vod/1/X');
});

test('gabungan: Viu dari sitemap sahaja => source viu; medium => "Mungkin" (carian), diabaikan untuk trending', () => {
  const map = { 'tv-2': { url: 'https://www.viu.com/ott/my/en/vod/2/Y', confidence: 'medium' }, 'tv-3': { url: 'https://www.viu.com/ott/my/en/vod/3/Z', confidence: 'high' } };
  const a = av.mergeAvailability({ availableApps: [] }, 'tv-2', { viu: { map }, minConfidence: 'medium' });
  assert.deepStrictEqual(ids(a), ['viu:viu']);
  assert.strictEqual(a.availableApps[0].maybe, true);
  const b = av.mergeAvailability({ availableApps: [] }, 'tv-2', { viu: { map }, minConfidence: 'high' });
  assert.deepStrictEqual(ids(b), []);
  const c = av.mergeAvailability({ availableApps: [] }, 'tv-3', { viu: { map }, minConfidence: 'high' });
  assert.deepStrictEqual(ids(c), ['viu:viu']);
  assert.strictEqual(c.availableApps[0].maybe, false);
});

test('gabungan: manual "add" => source manual (tiada pendua); manual "remove" menyembunyikan platform', () => {
  const manual = new Map([['tv-4', [
    { action: 'add', platformId: 'netflix', url: '' },
    { action: 'add', platformId: 'tonton', url: 'https://www.tonton.com.my/x' },
    { action: 'remove', platformId: 'primevideo' }
  ]]]);
  const it = { availableApps: [tmdbApp('netflix'), tmdbApp('primevideo')] };
  av.mergeAvailability(it, 'tv-4', { manual });
  assert.deepStrictEqual(ids(it), ['netflix:tmdb', 'tonton:manual']);
  assert.strictEqual(it.availableApps[1].url, 'https://www.tonton.com.my/x');
  assert.strictEqual(it.availableApps[1].color, '#E4002B');
  // remove juga terpakai pada Viu dari sitemap
  const v = av.mergeAvailability({ availableApps: [] }, 'tv-5', {
    viu: { map: { 'tv-5': { url: 'https://www.viu.com/ott/my/en/vod/5/A', confidence: 'high' } } },
    manual: new Map([['tv-5', [{ action: 'remove', platformId: 'viu' }]]])
  });
  assert.deepStrictEqual(ids(v), []);
});

test('entri manual: tamat tempoh diabaikan; pengesahan input', async () => {
  state.db = fresh(); av._reset();
  const now = Date.now();
  await state.db.collection(av.MANUAL_COLLECTION).add({ type: 'tv', tmdbId: 7, platformId: 'netflix', action: 'add', expiresAt: now + 1000 });
  await state.db.collection(av.MANUAL_COLLECTION).add({ type: 'tv', tmdbId: 8, platformId: 'netflix', action: 'add', expiresAt: now - 1 });
  const m = await av.loadManual(state.db);
  assert.deepStrictEqual([...m.keys()], ['tv-7']);
  assert.ok(av.validateManual({ type: 'tv', tmdbId: 1, platformId: 'nope' }).error);
  assert.ok(av.validateManual({ type: 'tv', tmdbId: 1, platformId: 'netflix', url: 'http://x' }).error);
  const ok = av.validateManual({ type: 'tv', tmdbId: 1, platformId: 'sooka', action: 'remove' }, 1000).entry;
  assert.strictEqual(ok.expiresAt, 1000 + 365 * 24 * 3600 * 1000);
});

/* ---------- Movie of the Night ---------- */
function motnFetch(handler) {
  const calls = [];
  const f = async url => { calls.push(url); return handler(url, calls.length); };
  f.calls = calls;
  return f;
}
const okJson = body => ({ ok: true, status: 200, json: async () => body });
const motnBody = services => ({ streamingOptions: { my: services.map(([id, type]) => ({ service: { id }, type, link: `https://example.com/${id}` })) } });

test('MOTN: hanya untuk tajuk TANPA platform lain; jenis subscription/free; peta perkhidmatan', async () => {
  state.db = fresh();
  const items = [
    { id: 'tv-10', availableApps: [tmdbApp('netflix')] },
    { id: 'tv-11', availableApps: [], upcoming: true },
    { id: 'tv-12', availableApps: [] }
  ];
  const f = motnFetch(() => okJson(motnBody([['netflix', 'subscription'], ['prime', 'rent'], ['rakutenviki', 'free'], ['unknown', 'free']])));
  const st = await av.motnFallback(items, { db: state.db, fetchImpl: f });
  assert.strictEqual(f.calls.length, 1);
  assert.match(f.calls[0], /\/shows\/tv\/12\?country=my$/);
  assert.deepStrictEqual(ids(items[2]), ['netflix:motn', 'viki:motn']);
  assert.deepStrictEqual(ids(items[0]), ['netflix:tmdb']);
  assert.strictEqual(st.calls, 1);
});

test('MOTN: cache 7 hari digunakan (termasuk "tiada"); maksimum 3 panggilan baharu setiap carian', async () => {
  state.db = fresh();
  let t = 1_000_000;
  const now = () => t;
  const f = motnFetch(() => ({ ok: false, status: 404, json: async () => ({}) }));
  const items = () => [1, 2, 3, 4, 5].map(n => ({ id: `movie-${n}`, availableApps: [] }));
  const a = await av.motnFallback(items(), { db: state.db, fetchImpl: f, now });
  assert.strictEqual(f.calls.length, 3);
  assert.ok(a.limited);
  const b = await av.motnFallback(items(), { db: state.db, fetchImpl: f, now });
  assert.strictEqual(b.cached, 3);
  assert.strictEqual(f.calls.length, 5); // 2 baki sahaja
  t += 8 * 24 * 3600 * 1000; // cache tamat
  await av.motnFallback(items().slice(0, 1), { db: state.db, fetchImpl: f, now });
  assert.strictEqual(f.calls.length, 6);
});

test('MOTN: had harian (kaunter Firestore) dipatuhi tanpa ralat', async () => {
  state.db = fresh();
  const now = () => Date.parse('2026-12-23T10:00:00Z');
  await state.db.collection(av.MOTN_COLLECTION).doc('_quota-2026-12-23').set({ n: av.MOTN_PER_DAY });
  const f = motnFetch(() => okJson(motnBody([['netflix', 'subscription']])));
  const st = await av.motnFallback([{ id: 'tv-99', availableApps: [] }], { db: state.db, fetchImpl: f, now });
  assert.strictEqual(f.calls.length, 0);
  assert.ok(st.limited);
  assert.strictEqual(av.MOTN_PER_DAY, 20);
  assert.strictEqual(av.MOTN_PER_SEARCH, 3);
});

for (const code of [401, 403, 429]) {
  test(`MOTN: berhenti serta-merta pada ${code}`, async () => {
    state.db = fresh();
    const f = motnFetch(() => ({ ok: false, status: code, json: async () => ({}) }));
    const items = [1, 2, 3].map(n => ({ id: `tv-${n}`, availableApps: [] }));
    const st = await av.motnFallback(items, { db: state.db, fetchImpl: f });
    assert.strictEqual(f.calls.length, 1);
    assert.strictEqual(st.stopped, code);
    assert.ok(items.every(it => !it.availableApps.length));
    // tiada cache "tiada" ditulis untuk ralat had
    assert.strictEqual((await state.db.collection(av.MOTN_COLLECTION).doc('tv-1').get()).exists, false);
  });
}

/* ---------- Kes Khunsa (tv-249110) melalui /api/search-title ---------- */
function khunsaFetch({ motn }) {
  const calls = { motn: 0 };
  const f = async url => {
    const u = new URL(url);
    if (u.hostname === 'api.movieofthenight.com') { calls.motn++; return motn(); }
    if (u.pathname.endsWith('/search/multi')) {
      return okJson({ results: u.searchParams.get('page') === '1' ? [{ media_type: 'tv', id: 249110, name: 'KHUN:SA', original_name: 'KHUN:SA', first_air_date: '2024-03-11', vote_count: 5, popularity: 3, poster_path: '/k.jpg' }] : [] });
    }
    if (u.pathname.endsWith('/tv/249110')) return okJson({ id: 249110, name: 'KHUN:SA', first_air_date: '2024-03-11', genres: [], 'watch/providers': { results: {} }, translations: { translations: [] } });
    return okJson({ results: [] });
  };
  f.calls = calls;
  return f;
}
async function searchKhunsa(fetchImpl) {
  const realFetch = global.fetch;
  global.fetch = fetchImpl;
  try {
    const handler = require('../api/search-title');
    const res = mockRes();
    await handler(req({ query: { q: 'khunsa' }, ip: `198.51.100.${Math.floor(Math.random() * 200)}` }), res);
    return res.body.items.find(i => i.id === 'tv-249110');
  } finally { global.fetch = realFetch; }
}

test('Khunsa: carian "khunsa" memaparkan Netflix melalui entri manual (Disahkan admin)', async () => {
  state.db = fresh(); av._reset(); viu._reset();
  await state.db.collection(av.MANUAL_COLLECTION).add({ type: 'tv', tmdbId: 249110, platformId: 'netflix', action: 'add', url: 'https://www.netflix.com/title/81737482', expiresAt: Date.now() + 1e9 });
  const f = khunsaFetch({ motn: () => ({ ok: false, status: 404, json: async () => ({}) }) });
  const it = await searchKhunsa(f);
  assert.deepStrictEqual(ids(it), ['netflix:manual']);
  // Hanya semakan Disney+ sedia ada (1 panggilan); sandaran MOTN tidak dipanggil kerana manual sudah ada.
  assert.strictEqual(f.calls.motn, 1);
});

test('Khunsa: tanpa entri manual, Netflix dari Movie of the Night (jika ada data) dipaparkan', async () => {
  state.db = fresh(); av._reset(); viu._reset();
  const f = khunsaFetch({ motn: () => okJson(motnBody([['netflix', 'subscription']])) });
  const it = await searchKhunsa(f);
  assert.deepStrictEqual(ids(it), ['netflix:motn']);
  // Respons semakan Disney+ digunakan semula: tiada panggilan kedua untuk tajuk yang sama.
  assert.strictEqual(f.calls.motn, 1);
});

/* ---------- /api/availability ---------- */
test('/api/availability: tanpa kunci admin => 401; dengan kunci: POST/GET/DELETE, entri tamat ditanda', async () => {
  state.db = fresh(); av._reset();
  const handler = require('../api/availability');
  const ip = '192.0.2.50';
  let res = mockRes();
  await handler(req({ ip }), res);
  assert.strictEqual(res.statusCode, 401);
  const h = { 'x-admin-key': process.env.ADMIN_API_KEY };
  res = mockRes();
  await handler(req({ ip, method: 'POST', headers: h, body: { type: 'tv', tmdbId: 249110, platformId: 'netflix', action: 'add', title: 'KHUN:SA' } }), res);
  assert.strictEqual(res.statusCode, 201);
  res = mockRes();
  await handler(req({ ip, method: 'POST', headers: h, body: { type: 'tv', tmdbId: 1, platformId: 'bogus' } }), res);
  assert.strictEqual(res.statusCode, 400);
  await state.db.collection(av.MANUAL_COLLECTION).add({ type: 'tv', tmdbId: 2, platformId: 'sooka', action: 'add', addedAt: 1, expiresAt: 2 });
  res = mockRes();
  await handler(req({ ip, headers: h }), res);
  assert.strictEqual(res.body.entries.length, 2);
  assert.deepStrictEqual(res.body.entries.map(e => e.expired), [false, true]);
  assert.ok(res.body.platforms.some(p => p.id === 'rtmklik' && p.local));
  const id = res.body.entries[0].id;
  res = mockRes();
  await handler(req({ ip, method: 'DELETE', headers: h, query: { id } }), res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual((await state.db.collection(av.MANUAL_COLLECTION).get()).size, 1);
  // entri tamat tempoh tidak digunakan dalam gabungan
  const m = await av.loadManual(state.db);
  assert.strictEqual(m.size, 0);
});

/* ---------- /api/report ---------- */
test('/api/report: tanpa tajuk => 400; had 5 setiap 10 minit setiap IP; pautan admin dengan key', async tc => {
  state.db = fresh();
  const handler = require('../api/report');
  let res = mockRes();
  await handler(req({ method: 'POST', body: { tmdbKey: 'tv-1' } }), res);
  assert.strictEqual(res.statusCode, 400);
  process.env.TELEGRAM_BOT_TOKEN = 't'; process.env.TELEGRAM_CHAT_ID = 'c';
  const realFetch = global.fetch;
  global.fetch = async () => okJson({ ok: true });
  tc.after(() => { global.fetch = realFetch; delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID; });
  const codes = [];
  for (let i = 0; i < 6; i++) {
    res = mockRes();
    await handler(req({ method: 'POST', ip: '203.0.113.77', body: { title: 'KHUN:SA', tmdbKey: 'tv-249110', note: 'Ada di Netflix' } }), res);
    codes.push(res.statusCode);
  }
  assert.deepStrictEqual(codes, [200, 200, 200, 200, 200, 429]);
  // IP lain tidak terjejas; tiada IP mentah disimpan
  res = mockRes();
  await handler(req({ method: 'POST', ip: '203.0.113.78', body: { title: 'X' } }), res);
  assert.strictEqual(res.statusCode, 200);
  assert.ok(![...state.db.store.keys()].some(k => k.includes('203.0.113')));
  assert.ok(![...state.db.store.values()].some(v => JSON.stringify(v).includes('203.0.113')));
  const { reportText } = handler._test;
  const txt = reportText({ title: 'A <b> & B', tmdbKey: 'tv-249110', note: '' });
  assert.match(txt, /admin\.html#availability\?key=tv-249110&amp;title=A\+%3Cb%3E\+%26\+B/);
  assert.match(txt, /A &lt;b&gt; &amp; B/);
});

test('/api/report: mesej dihantar ke Telegram dengan TELEGRAM_* sedia ada', async () => {
  state.db = fresh();
  process.env.TELEGRAM_BOT_TOKEN = 't'; process.env.TELEGRAM_CHAT_ID = 'c';
  const realFetch = global.fetch;
  const sent = [];
  global.fetch = async (url, opts) => { sent.push({ url, body: JSON.parse(opts.body) }); return okJson({ ok: true }); };
  try {
    const res = mockRes();
    await require('../api/report')(req({ method: 'POST', ip: '198.51.100.3', body: { title: 'KHUN:SA', tmdbKey: 'tv-249110' } }), res);
    assert.strictEqual(res.body.telegram, 'sent');
    assert.match(sent[0].url, /^https:\/\/api\.telegram\.org\/bott\/sendMessage$/);
    assert.match(sent[0].body.text, /LAPORAN PLATFORM/);
  } finally { global.fetch = realFetch; delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID; }
});

test('/api/report: Telegram gagal atau tidak ditetapkan => 502, bukan "terima kasih"', async () => {
  state.db = fresh();
  const res = mockRes();
  await require('../api/report')(req({ method: 'POST', ip: '198.51.100.4', body: { title: 'X' } }), res);
  assert.strictEqual(res.statusCode, 502);
  assert.strictEqual(res.body.ok, false);
});

/* ---------- Sekatan Movie of the Night dan kegagalan carian ---------- */
test('MOTN: selepas 429, carian lain dan semakan Disney+ juga tidak memanggil API sehingga sekatan tamat', async () => {
  state.db = fresh();
  let t = Date.now();
  const now = () => t;
  const f = motnFetch(() => ({ ok: false, status: 429, json: async () => ({}) }));
  const one = id => [{ id, availableApps: [], _type: 'tv', _tmdbId: 5 }];
  await av.motnFallback(one('tv-1'), { db: state.db, fetchImpl: f, now });
  await av.motnFallback(one('tv-2'), { db: state.db, fetchImpl: f, now });
  assert.strictEqual(f.calls.length, 1);
  const realFetch = global.fetch;
  global.fetch = f;
  try { await require('../api/_lib/providers').verifyDisney(one('tv-5')); } finally { global.fetch = realFetch; }
  assert.strictEqual(f.calls.length, 1);
  t += 7 * 3600 * 1000;
  await av.motnFallback(one('tv-3'), { db: state.db, fetchImpl: f, now });
  assert.strictEqual(f.calls.length, 2);
});

test('MOTN: jumlah had harian muat pelan percuma (1,000 sebulan) walaupun bulan 31 hari', () => {
  assert.ok((av.MOTN_PER_DAY + require('../api/_lib/providers').DISNEY_QUOTA.max) * 31 <= 1000);
});

test('Disney+: had harian dipatuhi', async () => {
  state.db = fresh();
  await state.db.collection(av.MOTN_COLLECTION).doc(`_quota-disney-${new Date().toISOString().slice(0, 10)}`).set({ n: require('../api/_lib/providers').DISNEY_QUOTA.max - 1 });
  const f = motnFetch(() => okJson(motnBody([])));
  const realFetch = global.fetch;
  global.fetch = f;
  try { await require('../api/_lib/providers').verifyDisney([1, 2, 3].map(n => ({ availableApps: [], _type: 'tv', _tmdbId: n }))); } finally { global.fetch = realFetch; }
  assert.strictEqual(f.calls.length, 1);
});

async function search(q, fetchImpl) {
  const realFetch = global.fetch;
  global.fetch = fetchImpl;
  try {
    const res = mockRes();
    await require('../api/search-title')(req({ query: { q }, ip: '198.51.100.250' }), res);
    return res;
  } finally { global.fetch = realFetch; }
}

test('carian: TMDB gagal => 502 tanpa cache; butiran gagal => unverified tanpa cache', async () => {
  state.db = fresh(); av._reset(); viu._reset();
  let res = await search('a', async () => ({ ok: false, status: 500, json: async () => ({}) }));
  assert.strictEqual(res.statusCode, 502);
  assert.strictEqual(res.headers['cache-control'], 'no-store');
  const base = khunsaFetch({ motn: () => ({ ok: false, status: 404, json: async () => ({}) }) });
  res = await search('b', async url => (String(url).includes('/tv/249110?') ? { ok: false, status: 429, json: async () => ({}) } : base(url)));
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.headers['cache-control'], 'no-store');
  assert.strictEqual(res.body.items[0].unverified, true);
  assert.strictEqual(base.calls.motn, 0, 'tiada kuota digunakan untuk tajuk yang gagal');
});

test('carian: Movie of the Night perlahan => jawapan pending dalam had masa, kemudian lengkap', async () => {
  state.db = fresh(); av._reset(); viu._reset();
  const slow = khunsaFetch({ motn: async () => { await new Promise(r => setTimeout(r, 1800)); return okJson(motnBody([['netflix', 'subscription']])); } });
  const t0 = Date.now();
  let res = await search('c', slow);
  assert.ok(Date.now() - t0 < 1750);
  assert.strictEqual(res.body.pending, true);
  assert.strictEqual(res.headers['cache-control'], 'no-store');
  assert.strictEqual(res.body.items[0].unverified, true);
  await new Promise(r => setTimeout(r, 500)); // semakan di latar selesai dan masuk cache
  res = await search('c', slow);
  assert.strictEqual(res.body.pending, undefined);
  assert.deepStrictEqual(ids(res.body.items[0]), ['netflix:motn']);
  assert.strictEqual(slow.calls.motn, 1);
});

test('MOTN: cache dibaca serentak dan tulisan ditunggu (Firestore perlahan)', async () => {
  state.db = fresh();
  const wait = ms => new Promise(r => setTimeout(r, ms));
  let saved = 0;
  const slow = { collection: c => ({ doc: id => {
    const real = state.db.collection(c).doc(id);
    return { get: async () => { await wait(60); return real.get(); }, set: async v => { await wait(60); saved++; return real.set(v); } };
  } }), runTransaction: fn => state.db.runTransaction(fn) };
  for (let i = 1; i <= 10; i++) await state.db.collection(av.MOTN_COLLECTION).doc(`tv-${i}`).set({ raw: [], checkedAt: Date.now() });
  const items = Array.from({ length: 14 }, (_, i) => ({ id: `tv-${i + 1}`, availableApps: [] }));
  const t0 = Date.now();
  const st = await av.motnFallback(items.slice(0, 10), { db: slow, fetchImpl: motnFetch(() => okJson(motnBody([]))) });
  assert.strictEqual(st.cached, 10);
  assert.ok(Date.now() - t0 < 300, 'serentak, bukan 10 x 60 ms');
  assert.ok(items.slice(0, 10).every(i => i._checked));
  const real = slow.runTransaction;
  slow.runTransaction = () => real(async () => true);
  await av.motnFallback(items.slice(10), { db: slow, fetchImpl: motnFetch(() => okJson(motnBody([]))) });
  assert.strictEqual(saved, 3, 'tulisan selesai sebelum fungsi tamat');
  assert.ok(items[13]._checked, 'di luar had setiap carian');
});

/* ---------- Tajuk baru keluar ---------- */
const providers = require('../api/_lib/providers');
const isoDay = ms => new Date(ms).toISOString().slice(0, 10);

test('MOTN: "tiada" untuk tajuk baru keluar disemak semula selepas 6 jam, bukan 7 hari', async () => {
  state.db = fresh();
  let t = Date.parse('2026-12-26T00:00:00Z');
  const now = () => t;
  let body = motnBody([]);
  const f = motnFetch(() => okJson(body));
  const run = async (id, releaseDate) => { const it = { id, availableApps: [], releaseDate }; await av.motnFallback([it], { db: state.db, fetchImpl: f, now }); return ids(it); };
  assert.deepStrictEqual(await run('tv-1', '2026-12-25'), []);
  assert.deepStrictEqual(await run('tv-2', '2015-01-01'), []);
  body = motnBody([['hbo', 'subscription']]);
  t += 5 * 3600 * 1000;
  assert.deepStrictEqual(await run('tv-1', '2026-12-25'), []);
  t += 2 * 3600 * 1000;
  assert.deepStrictEqual(await run('tv-1', '2026-12-25'), ['hbomax:motn']);
  assert.deepStrictEqual(await run('tv-2', '2015-01-01'), [], 'tajuk lama: cache 7 hari kekal');
});

test('platform asal: dari networks atau homepage; pautan hanya jika https dan sepadan', () => {
  const o = d => { const a = providers.officialApp(d); return a && [a.id, a.url, a.maybe]; };
  assert.deepStrictEqual(o({ networks: [{ name: 'HBO' }], homepage: 'https://www.hbo.com/harry-potter' }), ['hbomax', '', true]);
  assert.deepStrictEqual(o({ homepage: 'https://www.netflix.com/title/1' }), ['netflix', 'https://www.netflix.com/title/1', true]);
  assert.strictEqual(o({ homepage: 'https://netflix.com.evil.test/' }), null);
  assert.strictEqual(o({ networks: [{ name: 'BBC One' }] }), null);
});

test('carian: siri HBO baru keluar => "Mungkin" HBO Max; tanpa platform asal => justReleased; entri remove menang', async () => {
  const run = async networks => {
    av._reset(); viu._reset();
    const base = khunsaFetch({ motn: () => ({ ok: false, status: 404, json: async () => ({}) }) });
    const day = isoDay(Date.now() - 24 * 3600 * 1000);
    return search('baru', async url => {
      const r = await base(url);
      const j = await r.json();
      if (j.results && j.results[0]) j.results[0].first_air_date = day;
      if (j.id) j.networks = networks;
      return { ...r, json: async () => j };
    });
  };
  state.db = fresh();
  let res = await run([{ name: 'HBO' }]);
  assert.deepStrictEqual(ids(res.body.items[0]), ['hbomax:official']);
  assert.strictEqual(res.headers['cache-control'], 'public, s-maxage=600');
  res = await run([{ name: 'BBC One' }]);
  assert.strictEqual(res.body.items[0].justReleased, true);
  await state.db.collection(av.MANUAL_COLLECTION).add({ type: 'tv', tmdbId: 249110, platformId: 'hbomax', action: 'remove', expiresAt: Date.now() + 1e9 });
  res = await run([{ name: 'HBO' }]);
  assert.deepStrictEqual(ids(res.body.items[0]), []);
});

test('carian: tarikh "akan datang" ikut waktu Malaysia, bukan UTC', () => {
  const { todayMY } = require('../api/_lib/home');
  assert.strictEqual(todayMY(Date.parse('2026-12-25T17:00:00Z')), '2026-12-26');
  assert.match(require('fs').readFileSync(path.join(__dirname, '../api/search-title.js'), 'utf8'), /const today = todayMY\(\);/);
});

/* ---------- Tiada "—" dalam teks baharu ---------- */
test('tiada simbol "—" dalam teks baharu yang dilihat pengguna', () => {
  const fs = require('fs');
  const root = path.join(__dirname, '..');
  const i18n = fs.readFileSync(path.join(root, 'assets/js/i18n.js'), 'utf8');
  for (const line of i18n.split('\n').filter(l => /'(watch\.(openIn|adminVerified|viuMaybeHint)|check\.label|report\.[a-zA-Z]+)'/.test(l))) {
    assert.ok(!line.includes('—'), line);
  }
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  const section = admin.slice(admin.indexOf('id="availabilityView"'), admin.indexOf('</main>'));
  assert.ok(section.length > 100 && !section.includes('—'));
  const adminJs = fs.readFileSync(path.join(root, 'assets/js/admin.js'), 'utf8');
  const availJs = adminJs.slice(adminJs.indexOf('/* Ketersediaan manual'), adminJs.indexOf('function route()'));
  assert.ok(availJs.length > 100 && !availJs.includes('—'));
  const appJs = fs.readFileSync(path.join(root, 'assets/js/app.js'), 'utf8');
  const block = appJs.slice(appJs.indexOf('function checkBlock'), appJs.indexOf('async function sendReport'));
  assert.ok(block.length > 100 && !block.includes('—'));
  const { reportText } = require('../api/report')._test;
  assert.ok(!reportText({ title: 'X', tmdbKey: 'tv-1', note: 'n' }).includes('—'));
});

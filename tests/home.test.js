// Ujian snapshot muka depan (api/_lib/home.js) dengan fetch & Firestore tiruan: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const fbPath = path.join(__dirname, '../api/_lib/firebase.js');
require.cache[fbPath] = { id: fbPath, filename: fbPath, loaded: true, exports: { getDb: () => null } };
process.env.TMDB_API_KEY = 'test-key';

const { providersFor, PROVIDER_MAP, EXCLUDED_PROVIDERS, APP_ORDER } = require('../api/_lib/providers');
const home = require('../api/_lib/home');

const TODAY = home.todayMY();
const PAST = home.addDays(TODAY, -10);
const FUTURE = home.addDays(TODAY, 14);
const P = (id, name) => ({ provider_id: id, provider_name: name || `P${id}`, logo_path: `/p${id}.png` });
const ids = r => r.apps.map(a => a.id);

/* ---------- Tab platform ---------- */
test('pemetaan ID platform Malaysia betul (rujukan TMDB yang disahkan)', () => {
  const expected = {
    8: 'netflix', 175: 'netflix', 337: 'disney', 119: 'primevideo', 1899: 'hbomax',
    158: 'viu', 350: 'appletv', 283: 'crunchyroll', 232: 'zee5', 11: 'mubi', 309: 'sunnxt',
    315: 'hoichoi', 561: 'lionsgateplay', 190: 'curiositystream', 538: 'plex'
  };
  for (const [id, app] of Object.entries(expected)) {
    assert.equal(PROVIDER_MAP[id], app, `ID ${id}`);
    assert.deepEqual(ids(providersFor({ results: { MY: { flatrate: [P(Number(id))] } } }, 'MY')), [app], `ID ${id}`);
  }
  // Netflix Kids dikira Netflix (tiada aplikasi berasingan)
  assert.deepEqual(ids(providersFor({ results: { MY: { flatrate: [P(8), P(175)] } } }, 'MY')), ['netflix']);
});

test('pengecualian dipatuhi: kedai sewa/beli, pawagam, Prime Free with Ads, iflix', () => {
  for (const id of [2, 3, 10, 161, 613, 160]) {
    assert.ok(EXCLUDED_PROVIDERS.has(id), `ID ${id}`);
    assert.equal(PROVIDER_MAP[id], undefined, `ID ${id}`);
    for (const m of ['flatrate', 'free', 'ads']) {
      const r = providersFor({ results: { MY: { [m]: [P(id, `Provider ${id}`)] } } }, 'MY');
      assert.deepEqual(ids(r), [], `ID ${id} (${m}) tidak sepatutnya dipaparkan`);
    }
  }
});

test('tab hanya muncul pada >= 6 tajuk; 4 platform utama, kemudian Viu, kemudian ikut bilangan', () => {
  const counts = { netflix: 40, disney: 5, hbomax: 6, primevideo: 30, viu: 6, appletv: 9, mubi: 20, plex: 6, crunchyroll: 0, zee5: 5 };
  assert.deepEqual(home.platformTabs(counts), ['netflix', 'hbomax', 'primevideo', 'viu', 'mubi', 'appletv', 'plex']);
  assert.ok(!home.platformTabs(counts).includes('disney'), 'Disney+ (5) tidak sepatutnya ada tab');
  assert.ok(!home.platformTabs({ viu: 5 }).includes('viu'));
  assert.equal(home.MIN_TAB_TITLES, 6);
});

/* ---------- Latar hero ---------- */
test('latar hero: tiada genre Horror (27) atau adult, poster w185, maksimum 18', () => {
  const mk = (i, extra = {}) => ({ _posterPath: `/h${i}.jpg`, genreIds: [18], adult: false, ...extra });
  const items = [
    mk(1), mk(2, { genreIds: [27, 53] }), mk(3, { adult: true }), mk(4, { genreIds: [35, 18, 10749, 27] }),
    ...Array.from({ length: 30 }, (_, i) => mk(10 + i))
  ];
  const hero = home.heroPosters(items);
  assert.equal(hero.length, 18);
  assert.ok(hero.every(u => /^https:\/\/image\.tmdb\.org\/t\/p\/w185\//.test(u)));
  for (const bad of ['/h2.jpg', '/h3.jpg', '/h4.jpg']) assert.ok(!hero.some(u => u.endsWith(bad)), bad);
});

/* ---------- Dunia tiruan untuk binaan penuh ---------- */
function installWorld({ delay = 0 } = {}) {
  const calls = [];
  const json = b => ({ ok: true, status: 200, json: async () => b });
  const movie = (id, title, extra = {}) => ({ id, title, media_type: 'movie', popularity: 100 - id % 50, poster_path: `/m${id}.jpg`, release_date: PAST, vote_average: 7, vote_count: 50, genre_ids: [28], ...extra });
  const tv = (id, name, extra = {}) => ({ id, name, media_type: 'tv', popularity: 60, poster_path: `/t${id}.jpg`, first_air_date: FUTURE, vote_average: 0, genre_ids: [18], ...extra });
  const WATCH = {
    'movie-11': { results: { MY: { flatrate: [P(8, 'Netflix')] } } },        // ada di Netflix MY
    'movie-12': { results: { US: { flatrate: [P(8, 'Netflix')] } } },        // tiada platform MY
    'movie-31': { results: {} }
  };
  const RELEASES = {
    'movie-31': [{ type: 3, release_date: `${PAST}T00:00:00.000Z` }],
    'movie-41': [{ type: 3, release_date: `${FUTURE}T00:00:00.000Z` }],
    'movie-42': [{ type: 3, release_date: `${TODAY}T00:00:00.000Z` }], // hari ini: bukan "akan datang"
    'movie-43': [{ type: 3, release_date: `${PAST}T00:00:00.000Z` }]   // sudah tayang
  };
  global.fetch = async url => {
    const u = new URL(url);
    calls.push(u);
    if (delay) await new Promise(r => setTimeout(r, delay));
    const p = u.pathname.replace(/^\/3/, '');
    const page = u.searchParams.get('page');
    if (p === '/trending/all/week') {
      return json({ results: page === '1' ? [
        movie(11, 'On Netflix'), movie(12, 'Not In Malaysia'), movie(31, 'In Cinemas Too'),
        { id: 99, media_type: 'person', name: 'Some Actor' }, movie(13, 'Adult Title', { adult: true })
      ] : [] });
    }
    if (p === '/movie/now_playing') return json({ results: page === '1' ? [movie(31, 'In Cinemas Too')] : [] });
    if (p === '/movie/upcoming') return json({ results: page === '1' ? [movie(41, 'Future Film'), movie(42, 'Today Film'), movie(43, 'Past Film')] : [] });
    if (p === '/discover/tv' && !u.searchParams.get('with_watch_providers')) {
      return json({ results: page === '1' ? [
        tv(51, 'Future Drama'), tv(52, 'Talk Show', { genre_ids: [10767] }), tv(53, 'Tiny Show', { popularity: 1 }),
        tv(54, 'Airs Today', { first_air_date: TODAY })
      ] : [] });
    }
    if (/^\/discover\//.test(p)) return json({ total_results: 50, results: [] });
    const m = p.match(/^\/(movie|tv)\/(\d+)$/);
    if (m) {
      const k = `${m[1]}-${m[2]}`;
      return json({
        id: Number(m[2]), overview: 'English overview', genres: [{ id: 18, name: 'Drama' }],
        'watch/providers': WATCH[k] || { results: {} },
        translations: { translations: [] },
        release_dates: { results: RELEASES[k] ? [{ iso_3166_1: 'MY', release_dates: RELEASES[k] }] : [] },
        videos: { results: [{ site: 'YouTube', type: 'Teaser', key: 'teaser12345' }, { site: 'YouTube', type: 'Trailer', key: 'trailer1234', official: true }] }
      });
    }
    throw new Error('URL tidak dijangka: ' + url);
  };
  return calls;
}

test('Sedunia: tanpa person/adult; tajuk tanpa platform MY tiada availableApps (lencana "Belum ada di Malaysia")', async () => {
  installWorld();
  const snap = await home.buildSnapshot();
  const world = snap.world.map(k => snap.items[k]);
  assert.deepEqual(world.map(w => w.id), [11, 12, 31]);
  assert.deepEqual(snap.items['movie-11'].availableApps.map(a => a.id), ['netflix']);
  assert.deepEqual(snap.items['movie-12'].availableApps, [], 'tiada platform MY: frontend papar "Belum ada di Malaysia"');
  // Logik providers.js yang SAMA seperti carian
  assert.deepEqual(snap.items['movie-11'].availableApps, providersFor({ results: { MY: { flatrate: [P(8, 'Netflix')] } } }, 'MY').apps);
  // Filem sedunia yang juga di pawagam: lencana "Di pawagam"
  assert.equal(snap.items['movie-31'].inCinemas, true);
  assert.ok(!snap.items['movie-11'].inCinemas);
});

test('Di Pawagam: region=MY; Akan Datang: hanya tarikh selepas hari ini (filem & siri)', async () => {
  const calls = installWorld();
  const snap = await home.buildSnapshot();
  const np = calls.filter(u => u.pathname === '/3/movie/now_playing');
  assert.ok(np.length >= 1 && np.length <= 2);
  assert.ok(np.every(u => u.searchParams.get('region') === 'MY'));
  assert.ok(calls.filter(u => u.pathname === '/3/movie/upcoming').every(u => u.searchParams.get('region') === 'MY'));
  assert.deepEqual(snap.cinemas, ['movie-31']);
  assert.equal(snap.items['movie-31'].releaseMY, PAST);

  const upM = snap.upcoming.movies.map(k => snap.items[k]);
  assert.deepEqual(upM.map(x => x.id), [41]);
  assert.ok(upM.every(x => x.releaseMY > TODAY));
  const upT = snap.upcoming.tv.map(k => snap.items[k]);
  assert.deepEqual(upT.map(x => x.id), [51], 'Talk, populariti rendah dan tayangan hari ini dibuang');
  assert.ok(upT.every(x => x.releaseMY > TODAY));
  // discover/tv akan datang: 90 hari, susun ikut populariti, kecualikan Talk/News/Reality/Soap
  const dtv = calls.find(u => u.pathname === '/3/discover/tv' && !u.searchParams.get('with_watch_providers'));
  assert.equal(dtv.searchParams.get('first_air_date.gte'), TODAY);
  assert.equal(dtv.searchParams.get('first_air_date.lte'), home.addDays(TODAY, 90));
  assert.equal(dtv.searchParams.get('sort_by'), 'popularity.desc');
  assert.deepEqual(dtv.searchParams.get('without_genres').split('|').map(Number).sort(), [10763, 10764, 10766, 10767]);
  // Treler: YouTube type Trailer sahaja
  assert.equal(snap.items['movie-41'].trailer, 'trailer1234');
});

test('had konkurensi TMDB maksimum 8; jumlah panggilan dan masa dilaporkan', async () => {
  installWorld({ delay: 3 });
  const snap = await home.buildSnapshot();
  assert.ok(snap.stats.maxConcurrent <= 8, `serentak ${snap.stats.maxConcurrent}`);
  assert.ok(snap.stats.calls > 0 && typeof snap.stats.ms === 'number');
  assert.equal(snap.platforms.length, APP_ORDER.length);
});

test('trailerOf & releaseDateMY', () => {
  assert.equal(home.trailerOf({ results: [{ site: 'Vimeo', type: 'Trailer', key: 'abcdefg' }] }), null);
  assert.equal(home.trailerOf({ results: [{ site: 'YouTube', type: 'Trailer', key: 'notofficial1', official: false }, { site: 'YouTube', type: 'Trailer', key: 'official1234', official: true }] }), 'official1234');
  assert.equal(home.releaseDateMY({ results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: '2026-01-01T00:00:00Z' }] }] }), null);
  assert.equal(home.releaseDateMY({ results: [{ iso_3166_1: 'MY', release_dates: [{ type: 4, release_date: '2026-01-01' }, { type: 3, release_date: '2026-02-05T00:00:00Z' }] }] }), '2026-02-05');
});

/* ---------- Snapshot: lama dipulangkan semasa binaan semula; tiada binaan serentak ---------- */
function fakeDb() {
  const store = new Map();
  let chain = Promise.resolve();
  const docRef = (c, id) => ({
    _k: `${c}/${id}`,
    async get() { const d = store.get(`${c}/${id}`); return { exists: Boolean(d), data: () => d }; },
    async set(v) { store.set(`${c}/${id}`, v); },
    async delete() { store.delete(`${c}/${id}`); }
  });
  return {
    store,
    collection: c => ({ doc: id => docRef(c, id) }),
    runTransaction(fn) {
      const run = chain.then(() => fn({
        get: ref => ref.get(),
        set: (ref, v) => { store.set(ref._k, v); },
        delete: ref => { store.delete(ref._k); }
      }));
      chain = run.catch(() => {});
      return run;
    }
  };
}

test('snapshot lama (> 3 jam) dipulangkan serta-merta; binaan semula di latar belakang', async () => {
  home._test._reset();
  const db = fakeDb();
  let clock = 1e12;
  const now = () => clock;
  let builds = 0;
  let finish;
  const build = () => { builds++; return new Promise(r => { finish = () => r({ v: 1, builtAt: clock, stats: {}, marker: 'baharu' }); }); };
  // Snapshot lama dalam Firestore
  await home.rebuild({ db, now, build: async () => ({ v: 1, builtAt: clock, stats: {}, marker: 'lama' }) });
  builds = 0;
  home._test._reset();
  clock += home.MAX_AGE_MS + 60 * 1000;
  const bg = [];
  const r = await home.getSnapshot({ db, now, build, waitUntil: p => bg.push(p) });
  assert.equal(r.snap.marker, 'lama', 'snapshot lama mesti dipulangkan serta-merta');
  assert.equal(r.stale, true);
  assert.equal(bg.length, 1, 'binaan semula dijadualkan dengan waitUntil');
  await new Promise(r2 => setImmediate(r2));
  assert.equal(builds, 1);
  finish();
  await bg[0];
  home._test._reset();
  const after = await home.getSnapshot({ db, now, build, waitUntil: () => {} });
  assert.equal(after.snap.marker, 'baharu');
});

test('kunci Firestore: tiada dua binaan serentak (merentas instance)', async () => {
  const db = fakeDb();
  const now = () => 1e12;
  // Instance A memegang kunci
  assert.equal(await home._test.acquireLock(db, 'A', now), true);
  assert.equal(await home._test.acquireLock(db, 'B', now), false);
  // Instance B cuba bina semula: tiada binaan kerana kunci dipegang
  home._test._reset();
  let builds = 0;
  const res = await home.rebuild({ db, now, build: async () => { builds++; return { builtAt: 1, stats: {} }; } });
  assert.equal(res, null);
  assert.equal(builds, 0);
  // Kunci tamat sendiri (binaan gagal di tengah jalan): binaan baharu dibenarkan
  assert.equal(await home._test.acquireLock(db, 'C', () => 1e12 + 6 * 60 * 1000), true);
});

test('dalam satu instance, permintaan serentak berkongsi satu binaan', async () => {
  home._test._reset();
  const db = fakeDb();
  let builds = 0;
  const build = async () => { builds++; await new Promise(r => setTimeout(r, 20)); return { builtAt: Date.now(), stats: {} }; };
  const [a, b] = await Promise.all([home.rebuild({ db, build }), home.rebuild({ db, build })]);
  assert.equal(builds, 1);
  assert.equal(a, b);
  assert.equal(db.store.has('spystore_snapshot/lock'), false, 'kunci dilepaskan selepas binaan');
  assert.ok(db.store.get('spystore_snapshot/home').gz, 'snapshot disimpan (gzip)');
});

test('/api/trending: bentuk lama dari snapshot yang sama', async () => {
  installWorld();
  home._test._reset();
  const snap = await home.buildSnapshot();
  const tr = home.expandTrending(snap);
  assert.ok(tr.byApp && tr.categories && tr.day);
  assert.ok(Object.keys(tr.byApp).includes('viu'));
});

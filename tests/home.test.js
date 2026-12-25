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

test('tab hanya muncul pada >= 10 tajuk; 4 platform utama, kemudian Viu, kemudian ikut bilangan', () => {
  const counts = { netflix: 40, disney: 9, hbomax: 10, primevideo: 30, viu: 10, appletv: 19, mubi: 20, plex: 10, crunchyroll: 0, zee5: 6 };
  assert.deepEqual(home.platformTabs(counts), ['netflix', 'hbomax', 'primevideo', 'viu', 'mubi', 'appletv', 'plex']);
  assert.ok(!home.platformTabs(counts).includes('disney'), 'Disney+ (9) tidak sepatutnya ada tab');
  assert.ok(!home.platformTabs({ viu: 9 }).includes('viu'));
  assert.equal(home.MIN_TAB_TITLES, 10);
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
    'movie-31': { results: {} },                                              // hanya di pawagam
    'movie-15': { results: { MY: { flatrate: [P(158, 'Viu')] } } },          // halaman 2, ada di Viu MY
    'tv-61': { results: { MY: { flatrate: [P(283, 'Crunchyroll')] } } },     // anime lama di Crunchyroll
    'tv-63': { results: { MY: { flatrate: [P(158, 'Viu')] } } },             // siri lama, musim baharu di Viu
    'movie-62': { results: { MY: { flatrate: [P(158, 'Viu')] } } }           // filem Viu lama (luar 12 bulan)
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
      if (page === '1') {
        return json({ results: [
          movie(11, 'On Netflix'), movie(12, 'Not In Malaysia'), movie(31, 'In Cinemas Too'),
          { id: 99, media_type: 'person', name: 'Some Actor' }, movie(13, 'Adult Title', { adult: true }),
          movie(14, 'Not Released Yet', { release_date: FUTURE })
        ] });
      }
      return json({ results: page === '2' ? [movie(15, 'Page Two On Viu'), movie(11, 'On Netflix')] : [] });
    }
    if (p === '/movie/now_playing') return json({ results: page === '1' ? [movie(31, 'In Cinemas Too')] : [] });
    if (p === '/movie/upcoming') return json({ results: page === '1' ? [movie(41, 'Future Film'), movie(42, 'Today Film'), movie(43, 'Past Film')] : [] });
    if (p === '/discover/tv' && !u.searchParams.get('with_watch_providers')) {
      return json({ results: page === '1' ? [
        tv(51, 'Future Drama'), tv(52, 'Talk Show', { genre_ids: [10767] }), tv(53, 'Tiny Show', { popularity: 1 }),
        tv(54, 'Airs Today', { first_air_date: TODAY })
      ] : [] });
    }
    const prov = u.searchParams.get('with_watch_providers');
    if (prov === '283' && p === '/discover/tv') {
      return json({ total_results: 50, results: page === '1' ? [tv(61, 'One Piece', { first_air_date: '1999-10-20', vote_average: 8.7, vote_count: 900 })] : [] });
    }
    if (prov === '158' && p === '/discover/tv') return json({ results: [tv(63, 'Old Show New Season', { first_air_date: '2015-01-01', vote_average: 8, vote_count: 40 })] });
    if (prov === '158' && p === '/discover/movie') return json({ results: [movie(62, 'Old Viu Film', { release_date: '2015-01-01' })] });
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

test('Sedunia: hanya tajuk yang sudah boleh ditonton di Malaysia; halaman 1-5 sehingga 20 tajuk', async () => {
  const calls = installWorld();
  const snap = await home.buildSnapshot();
  const world = snap.world.map(k => snap.items[k]);
  // 12 (tiada platform MY), 31 (hanya di pawagam), 14 (belum ditayangkan), person dan adult dibuang
  assert.deepEqual(world.map(w => w.id), [11, 15]);
  assert.ok(world.every(w => w.availableApps.length >= 1), 'setiap kad ada lencana platform');
  assert.ok(world.every(w => w.releaseDate <= TODAY), 'tiada tajuk belum ditayangkan');
  assert.ok(world.every(w => !w.inCinemas), 'tiada lencana "Di pawagam" dalam trending');
  assert.ok(!snap.items['movie-12'] || !snap.world.includes('movie-12'));
  // Logik providers.js yang SAMA seperti carian
  assert.deepEqual(snap.items['movie-11'].availableApps, providersFor({ results: { MY: { flatrate: [P(8, 'Netflix')] } } }, 'MY').apps);
  // Kurang 20: baca sehingga halaman 5, tidak lebih; tajuk belum ditayangkan tidak dibuat panggilan butiran
  const pages = calls.filter(u => u.pathname === '/3/trending/all/week').map(u => Number(u.searchParams.get('page')));
  assert.deepEqual(pages, [1, 2, 3, 4, 5]);
  assert.equal(snap.stats.worldPages, 5);
  assert.ok(!calls.some(u => u.pathname === '/3/movie/14'));
  // Tajuk pawagam kekal dalam baris Di Pawagam
  assert.deepEqual(snap.cinemas, ['movie-31']);
});

test('Sedunia: berhenti membaca halaman selepas 20 tajuk tersedia', async () => {
  const calls = [];
  const json = b => ({ ok: true, status: 200, json: async () => b });
  global.fetch = async url => {
    const u = new URL(url); calls.push(u);
    const p = u.pathname.replace(/^\/3/, '');
    const page = Number(u.searchParams.get('page') || 1);
    if (p === '/trending/all/week') {
      return json({ results: Array.from({ length: 20 }, (_, i) => ({ id: page * 100 + i, media_type: 'movie', title: `W${page}-${i}`, poster_path: '/w.jpg', release_date: PAST, popularity: 10 })) });
    }
    const m = p.match(/^\/(movie|tv)\/(\d+)$/);
    if (m) {
      const id = Number(m[2]);
      // separuh tersedia di Netflix MY
      return json({ id, genres: [], translations: { translations: [] }, 'watch/providers': id % 2 ? { results: { MY: { flatrate: [P(8)] } } } : { results: {} } });
    }
    return json({ results: [] });
  };
  const list = await home._test.buildWorld({ tmdb: home._test.createTmdb(), dayKey: TODAY, known: new Map() });
  assert.equal(list.length, 20);
  assert.ok(list.every(w => w.availableApps.length >= 1));
  assert.deepEqual(calls.filter(u => u.pathname === '/3/trending/all/week').map(u => u.searchParams.get('page')), ['1', '2']);
});

test('trending Malaysia: tiada tajuk dengan tarikh tayangan selepas hari ini', async () => {
  installWorld();
  const snap = await home.buildSnapshot();
  const keys = new Set([
    ...Object.values(snap.my.byApp).flatMap(b => Object.values(b).filter(Array.isArray).flat()),
    ...Object.values(snap.my.categories).flat()
  ]);
  assert.ok(keys.size > 0);
  for (const k of keys) assert.ok(snap.items[k].releaseDate <= TODAY, `${k} ${snap.items[k].releaseDate}`);
});

/* ---------- Had 12 bulan dengan sandaran (peringkat 2) ---------- */
// Dunia tiruan bertarikh: discover mematuhi penapis tarikh (first_air_date / air_date / primary_release_date),
// jenis dan bahasa asal. tier t = tarikh kira-kira (12 bulan x t + 100 hari) yang lalu.
const tierDate = t => home.addDays(TODAY, -(365 * t + 100));
function installWorldByTier(spec) {
  const { PROVIDER_IDS_BY_APP } = require('../api/_lib/providers');
  const appOf = Object.fromEntries(Object.entries(PROVIDER_IDS_BY_APP).map(([a, v]) => [String(v), a]));
  const titles = []; // { app, type, id, date, pop, ko }
  for (const [app, list] of Object.entries(spec)) {
    list.forEach(([type, tier, n, pop, ko], i) => {
      for (let k = 0; k < n; k++) titles.push({ app, type, id: (APP_ORDER.indexOf(app) + 1) * 100000 + i * 1000 + k, date: tierDate(tier), pop: pop - k * 0.01, ko: Boolean(ko) });
    });
  }
  const byKey = new Map(titles.map(t => [`${t.type}-${t.id}`, t]));
  const calls = [];
  const json = b => ({ ok: true, status: 200, json: async () => b });
  global.fetch = async url => {
    const u = new URL(url); calls.push(u);
    const p = u.pathname.replace(/^\/3/, '');
    const q = u.searchParams;
    const m = p.match(/^\/(movie|tv)\/(\d+)$/);
    if (m) {
      const t = byKey.get(`${m[1]}-${m[2]}`);
      const pid = t ? Number(String(PROVIDER_IDS_BY_APP[t.app]).split('|')[0]) : 0;
      return json({ id: Number(m[2]), genres: [], translations: { translations: [] }, last_air_date: t && t.type === 'tv' ? t.date : undefined,
        'watch/providers': t ? { results: { MY: { flatrate: [P(pid)] } } } : { results: {} } });
    }
    const d = p.match(/^\/discover\/(movie|tv)$/);
    if (!d) return json({ results: [] });
    if (q.get('with_watch_monetization_types') === 'flatrate') return json({ total_results: 50, results: [] }); // rantau Disney+
    const app = appOf[q.get('with_watch_providers')];
    const gte = q.get('first_air_date.gte') || q.get('air_date.gte') || q.get('primary_release_date.gte') || '0000-00-00';
    const lte = q.get('first_air_date.lte') || q.get('air_date.lte') || q.get('primary_release_date.lte') || '9999-99-99';
    const list = titles.filter(t => t.app === app && t.type === d[1] && t.date >= gte && t.date <= lte && (q.get('with_original_language') !== 'ko' || t.ko))
      .sort((a, b) => b.pop - a.pop);
    const page = Number(q.get('page') || 1);
    return json({ total_results: list.length, results: list.slice((page - 1) * 20, page * 20).map(t => ({
      id: t.id, [t.type === 'tv' ? 'name' : 'title']: `${t.app}-${t.id}`, poster_path: `/${t.id}.jpg`,
      [t.type === 'tv' ? 'first_air_date' : 'release_date']: t.date, popularity: t.pop, vote_average: 7, vote_count: 100, original_language: t.ko ? 'ko' : 'en'
    })) });
  };
  return { calls, titles };
}
const runMY = (o = {}) => home._test.buildTrendingMY({ tmdb: home._test.createTmdb(), dayKey: TODAY, deadline: Date.now() + 60000, now: Date.now, ...o });
const tierOfC = c => { const days = Math.round((Date.parse(TODAY) - Date.parse(c.recentDate || c.releaseDate)) / 86400000); return days <= 0 ? 0 : Math.floor((days - 1) / 365); };
const nonDecreasing = xs => xs.every((x, i) => i === 0 || xs[i - 1] <= x);

test('12 bulan terkini > popular: tajuk 12 bulan didahulukan walaupun tajuk lama lebih popular; tetingkap ikut urutan', async () => {
  // ZEE5: 3 siri baharu (populariti rendah), siri 12-24 bulan, dan siri 36-48 bulan yang PALING popular.
  installWorldByTier({ zee5: [['tv', 0, 3, 5], ['tv', 1, 6, 50], ['tv', 3, 10, 900]] });
  const r = await runMY();
  const z = r.byApp.zee5;
  assert.equal(z.series.length, 10);
  assert.deepEqual(z.series.map(tierOfC), [0, 0, 0, 1, 1, 1, 1, 1, 1, 3]);
  // Dalam tetingkap yang sama: ikut populariti
  const t1 = z.series.filter(c => tierOfC(c) === 1).map(c => c.popularity);
  assert.deepEqual(t1, t1.slice().sort((a, b) => b - a));
  assert.ok(nonDecreasing(z.all.map(tierOfC)), 'Semua: tetingkap tidak pernah menurun');
  assert.equal(r.counts12.zee5, 3);
});

test('isi sehingga 10: tetingkap dilanjutkan 12 bulan demi 12 bulan, kemudian tanpa had; berhenti apabila cukup', async () => {
  const { calls } = installWorldByTier({ lionsgateplay: [['movie', 0, 2, 30], ['movie', 2, 3, 20], ['movie', 7, 9, 10]] });
  const r = await runMY();
  assert.deepEqual(r.byApp.lionsgateplay.movies.map(tierOfC), [0, 0, 2, 2, 2, 7, 7, 7, 7, 7]);
  const mv = calls.filter(u => u.pathname === '/3/discover/movie' && u.searchParams.get('with_watch_providers') === String(require('../api/_lib/providers').PROVIDER_IDS_BY_APP.lionsgateplay) && u.searchParams.get('vote_count.gte') === '1');
  const windows = [...new Set(mv.map(u => `${u.searchParams.get('primary_release_date.gte') || '-'}..${u.searchParams.get('primary_release_date.lte')}`))];
  assert.deepEqual(windows, [
    `${home.addDays(TODAY, -365)}..${TODAY}`,
    `${home.addDays(TODAY, -730)}..${home.addDays(TODAY, -366)}`,
    `${home.addDays(TODAY, -1095)}..${home.addDays(TODAY, -731)}`,
    `${home.addDays(TODAY, -1460)}..${home.addDays(TODAY, -1096)}`,
    `${home.addDays(TODAY, -1825)}..${home.addDays(TODAY, -1461)}`,
    `-..${home.addDays(TODAY, -1826)}`
  ]);
});

test('platform yang sudah cukup 10 dalam 12 bulan tidak ditambah tajuk lama', async () => {
  const { calls } = installWorldByTier({ netflix: [['tv', 0, 12, 50], ['movie', 0, 12, 40], ['tv', 0, 12, 30, true], ['tv', 2, 20, 999], ['movie', 2, 20, 999]] });
  const r = await runMY();
  const n = r.byApp.netflix;
  for (const l of ['series', 'movies', 'kdrama', 'newReleases', 'popcorn']) {
    assert.equal(n[l].length, 10, l);
    assert.ok(n[l].every(c => tierOfC(c) === 0), `${l}: tiada tajuk lama`);
  }
  const old = calls.filter(u => u.searchParams.get('with_watch_providers') === '8|175' && /^\/3\/discover/.test(u.pathname) &&
    [...u.searchParams.entries()].some(([k, v]) => /date\.lte$/.test(k) && v < home.addDays(TODAY, -365)));
  assert.equal(old.length, 0, 'tiada discover tetingkap lama untuk Netflix');
});

test('senarai < 10 selepas semua tetingkap disembunyikan (kosong); tab perlukan >= 10 tajuk', async () => {
  installWorldByTier({ mubi: [['movie', 0, 4, 20], ['movie', 3, 8, 10], ['tv', 1, 3, 5]], hoichoi: [['tv', 0, 4, 9]] });
  const r = await runMY();
  assert.equal(r.byApp.mubi.movies.length, 10);
  assert.deepEqual(r.byApp.mubi.series, [], 'siri MUBI hanya 3: disembunyikan');
  assert.deepEqual(r.byApp.mubi.kdrama, []);
  assert.equal(r.byApp.mubi.all.length, 15);
  assert.equal(r.counts.hoichoi, 4);
  assert.deepEqual(r.byApp.hoichoi.series, []);
  const tabs = home.platformTabs(r.counts);
  assert.ok(tabs.includes('mubi') && !tabs.includes('hoichoi'));
  for (const list of Object.values(r.categories)) assert.ok(list.length === 0 || list.length === 10);
});

test('"Baharu" ikut tarikh tayangan pertama (12 bulan dahulu); "Semua platform" juga tetingkap dahulu', async () => {
  installWorldByTier({ zee5: [['tv', 0, 4, 1], ['movie', 1, 8, 80]], plex: [['movie', 0, 6, 2], ['tv', 2, 10, 500]] });
  const r = await runMY();
  const nr = r.byApp.zee5.newReleases;
  assert.equal(nr.length, 10);
  assert.ok(nonDecreasing(nr.map(c => tierOfC({ releaseDate: c.releaseDate }))));
  assert.ok(nr.slice(0, 4).every(c => c.mediaType === 'SERIES'));
  for (const [name, list] of Object.entries(r.categories)) {
    if (name === 'new_in' || name === 'popcorn') continue;
    assert.ok(nonDecreasing(list.map(tierOfC)), name);
  }
  assert.ok(nonDecreasing(r.categories.popcorn.map(tierOfC)));
});

test('peringkat 2: bajet pengesahan berasingan dipatuhi', async () => {
  const spec = Object.fromEntries(APP_ORDER.map(a => [a, [['tv', 2, 30, 10], ['movie', 2, 30, 10], ['tv', 3, 30, 10, true]]]));
  installWorldByTier(spec);
  const r = await runMY({ fillBudget: 100 });
  assert.ok(r.stats.fill.candidates <= 100, String(r.stats.fill.candidates));
  assert.ok(r.stats.candidates <= home._test.MAX_VALIDATIONS);
});

test('snapshot: tiada bendera usesAllTime; count12 = tajuk 12 bulan terkini', async () => {
  installWorldByTier({ netflix: [['tv', 0, 12, 50]], zee5: [['tv', 0, 3, 5], ['tv', 1, 10, 50]] });
  const snap = await home.buildSnapshot();
  assert.equal(snap.v, home.SNAPSHOT_VERSION);
  assert.ok(!('usesAllTime' in snap.my.byApp.zee5));
  const z = snap.platforms.find(p => p.id === 'zee5');
  assert.ok(!('usesAllTime' in z));
  assert.equal(z.count12, 3);
  assert.equal(z.count, 13);
  assert.ok(snap.stats.fill && snap.stats.fill.rounds >= 1);
});

test('giliran adil peringkat 1: setiap platform tambahan dijamin 12 slot pengesahan', async () => {
  const json = b => ({ ok: true, status: 200, json: async () => b });
  const owner = new Map();
  let next = 1;
  global.fetch = async url => {
    const u = new URL(url);
    const p = u.pathname.replace(/^\/3/, '');
    const prov = u.searchParams.get('with_watch_providers');
    if (p === '/watch/providers/movie' || p === '/watch/providers/tv') return json({ results: [] });
    if (/^\/discover\//.test(p)) {
      // Setiap senarai penuh dengan tajuk unik: calon melebihi MAX_VALIDATIONS
      const type = p.endsWith('tv') ? 'tv' : 'movie';
      const results = Array.from({ length: 20 }, () => {
        const id = next++; owner.set(`${type}-${id}`, prov);
        return { id, [type === 'tv' ? 'name' : 'title']: `T${id}`, poster_path: '/x.jpg', [type === 'tv' ? 'first_air_date' : 'release_date']: PAST, popularity: 50, vote_count: 100, vote_average: 7 };
      });
      return json({ total_results: 100, results });
    }
    const m = p.match(/^\/(movie|tv)\/(\d+)$/);
    if (m) return json({ id: Number(m[2]), genres: [], translations: { translations: [] }, 'watch/providers': { results: {} } });
    return json({ results: [] });
  };
  const { stats } = await home._test.buildTrendingMY({ tmdb: home._test.createTmdb(), dayKey: TODAY, deadline: Date.now() + 60000, now: Date.now, maxValidations: 150 });
  // Had rendah: tanpa giliran adil, giliran biasa hanya memberi platform tambahan ~8 slot
  assert.equal(stats.candidates, 150, 'calon melebihi had');
  const per = stats.candidatesByApp;
  const { PROVIDER_IDS_BY_APP } = require('../api/_lib/providers');
  for (const app of APP_ORDER.filter(a => !['netflix', 'disney', 'hbomax', 'primevideo'].includes(a))) {
    assert.ok(per[app] >= 12, `${app}: ${per[app]} slot`);
  }
  assert.ok(PROVIDER_IDS_BY_APP.crunchyroll);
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

test('Akan Datang (Filem): minimum 10; sumber tambahan hanya jika kurang; tarikh selepas hari ini sahaja', async () => {
  const json = b => ({ ok: true, status: 200, json: async () => b });
  const mk = (id, date, pop) => ({ id, title: `F${id}`, poster_path: `/${id}.jpg`, release_date: date, popularity: pop });
  const seen = [];
  global.fetch = async url => {
    const u = new URL(url); const p = u.pathname.replace(/^\/3/, ''); seen.push(p + (u.searchParams.get('with_release_type') ? ':MY' : u.searchParams.get('primary_release_date.gte') ? ':global' : ''));
    if (p === '/movie/upcoming') return json({ results: u.searchParams.get('page') === '1' ? [1, 2, 3, 4].map(i => mk(i, FUTURE, 50 - i)).concat([mk(5, PAST, 99)]) : [] });
    if (p === '/discover/movie' && u.searchParams.get('with_release_type')) return json({ results: u.searchParams.get('page') === '1' ? [11, 12, 13].map(i => mk(i, FUTURE, 30 - i)) : [] });
    if (p === '/discover/movie') return json({ results: u.searchParams.get('page') === '1' ? [21, 22, 23, 24, 25].map(i => mk(i, FUTURE, 30 - i)) : [] });
    if (/^\/movie\/\d+$/.test(p)) return json({ id: 1, release_dates: { results: [] }, translations: { translations: [] } });
    return json({ results: [] });
  };
  const list = await home._test.buildUpcomingMovies({ tmdb: home._test.createTmdb(), dayKey: TODAY });
  assert.ok(list.length >= home._test.UPCOMING_MIN, String(list.length));
  assert.ok(list.every(it => it.releaseMY > TODAY), 'tiada tajuk yang sudah ditayangkan');
  assert.ok(!list.some(it => it.key === 'movie-5'));
  const pops = list.map(it => it.popularity);
  assert.deepEqual(pops, pops.slice().sort((a, b) => b - a));
  assert.ok(seen.includes('/discover/movie:MY') && seen.includes('/discover/movie:global'));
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

// Kandungan minimum supaya binaan tiruan tidak ditolak oleh rejectReason.
const OK_MY = { byApp: {}, categories: { tv_my: ['tv-1'] } };

test('snapshot lama (> 3 jam) dipulangkan serta-merta; binaan semula di latar belakang', async () => {
  home._test._reset();
  const db = fakeDb();
  let clock = 1e12;
  const now = () => clock;
  let builds = 0;
  let finish;
  const build = () => { builds++; return new Promise(r => { finish = () => r({ v: 1, my: OK_MY, builtAt: clock, stats: {}, marker: 'baharu' }); }); };
  // Snapshot lama dalam Firestore
  await home.rebuild({ db, now, build: async () => ({ v: 1, my: OK_MY, builtAt: clock, stats: {}, marker: 'lama' }) });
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
  const build = async () => { builds++; await new Promise(r => setTimeout(r, 20)); return { my: OK_MY, builtAt: Date.now(), stats: {} }; };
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

test('snapshot dari versi kod lain dikira lapuk: dipulangkan serta-merta, dibina semula di latar', async () => {
  home._test._reset();
  const now = () => 1_000_000_000;
  const old = { v: home.SNAPSHOT_VERSION - 1, builtAt: now() - 60_000, items: {} };
  assert.equal(home.isStale(old, now), true, 'versi lama walaupun baru dibina');
  assert.equal(home.isStale({ ...old, v: home.SNAPSHOT_VERSION }, now), false);
  assert.equal(home.isStale(null, now), true);
});

test('binaan rosak semasa gangguan TMDB ditolak: snapshot baik kekal dan kunci menghalang binaan berulang', async () => {
  home._test._reset();
  const db = fakeDb();
  const good = { v: home.SNAPSHOT_VERSION, my: OK_MY, builtAt: Date.now() - home.MAX_AGE_MS - 1000, stats: {}, marker: 'baik' };
  await home.rebuild({ db, build: async () => good });
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
  try {
    home._test._reset();
    assert.equal(await home.rebuild({ db }), null, 'binaan kosong ditolak');
  } finally { global.fetch = realFetch; }
  home._test._reset();
  assert.equal((await home.loadSnapshot(db)).marker, 'baik');
  assert.ok(db.store.has('spystore_snapshot/lock'), 'kunci kekal sehingga tamat');
  assert.ok(home.rejectReason({ my: OK_MY, stats: { calls: 100, failed: 31 } }));
  assert.equal(home.rejectReason({ my: OK_MY, stats: { calls: 100, failed: 30 } }), null);
});

test('rating hanya dipaparkan dengan >= 5 undian', () => {
  const b = n => home._test.baseItem({ id: 1, title: 'X', vote_average: 10, vote_count: n }, 'movie', '2026-12-25').rating;
  assert.equal(b(1), 'N/A');
  assert.equal(b(5), '10.0');
});

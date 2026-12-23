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
const OLD = '2015-01-01';
// Dunia tiruan: tajuk baharu (peringkat 1, ada penapis tarikh) dan tajuk lama (peringkat 2, tanpa tarikh).
function installStages({ recent = {}, old = {} } = {}) {
  const { PROVIDER_IDS_BY_APP } = require('../api/_lib/providers');
  const appOf = Object.fromEntries(Object.entries(PROVIDER_IDS_BY_APP).map(([a, ids]) => [String(ids), a]));
  const idx = a => APP_ORDER.indexOf(a) + 1;
  const owner = new Map();
  const calls = [];
  const json = b => ({ ok: true, status: 200, json: async () => b });
  const mk = (app, n, date, pop, type = 'tv') => {
    const id = idx(app) * 10000 + n;
    owner.set(`${type}-${id}`, app);
    return { id, [type === 'tv' ? 'name' : 'title']: `${app}-${n}`, poster_path: `/${id}.jpg`, [type === 'tv' ? 'first_air_date' : 'release_date']: date, popularity: pop, vote_average: 7, vote_count: 100 };
  };
  global.fetch = async url => {
    const u = new URL(url); calls.push(u);
    const p = u.pathname.replace(/^\/3/, '');
    const q = u.searchParams;
    const m = p.match(/^\/(movie|tv)\/(\d+)$/);
    if (m) {
      const app = owner.get(`${m[1]}-${m[2]}`);
      const pid = app ? Number(String(PROVIDER_IDS_BY_APP[app]).split('|')[0]) : 0;
      return json({ id: Number(m[2]), genres: [], translations: { translations: [] }, 'watch/providers': app ? { results: { MY: { flatrate: [P(pid)] } } } : { results: {} } });
    }
    if (!/^\/discover\//.test(p)) return json({ results: [] });
    const app = appOf[q.get('with_watch_providers')];
    if (!app) return json({ results: [] });
    if (q.get('with_watch_monetization_types') === 'flatrate') return json({ total_results: 50, results: [] }); // pilih rantau Disney+
    const dated = [...q.keys()].some(k => /date/.test(k));
    if (dated) {
      if (p !== '/discover/tv' || q.get('with_original_language')) return json({ results: [] });
      return json({ results: Array.from({ length: recent[app] || 0 }, (_, n) => mk(app, n + 1, PAST, 10 + n)) });
    }
    // Peringkat 2: tanpa penapis tarikh. Sehingga 10 tajuk lama setiap halaman tv, 5 filem lama.
    const page = Number(q.get('page'));
    const anime = q.get('with_genres') === '16';
    const total = old[app] || 0;
    if (p === '/discover/movie') return json({ results: Array.from({ length: Math.min(5, total) }, (_, n) => mk(app, 900 + n, OLD, 40 - n, 'movie')) });
    const base = (anime ? 500 : 100) + (page - 1) * 10;
    const list = Array.from({ length: Math.max(0, Math.min(10, total - (page - 1) * 10)) }, (_, n) => mk(app, base + n, OLD, 90 - n - (page - 1) * 10 - (anime ? 1 : 0)));
    if (page === 1 && recent[app]) list.push(mk(app, 1, PAST, 10)); // pendua tajuk baharu
    return json({ results: list });
  };
  return { calls, owner };
}
const runMY = () => home._test.buildTrendingMY({ tmdb: home._test.createTmdb(), dayKey: TODAY, deadline: Date.now() + 60000, now: Date.now });
const isOld = c => c.releaseDate < home.addDays(TODAY, -365);
const noDate = u => ![...u.searchParams.keys()].some(k => /date/.test(k));

test('sandaran: platform dengan >= 10 tajuk 12 bulan tidak ditambah tajuk lama', async () => {
  const { calls } = installStages({ recent: { netflix: 12 }, old: { netflix: 30 } });
  const r = await runMY();
  assert.equal(r.counts12.netflix, 12);
  assert.equal(r.usesAllTime.netflix, false);
  assert.ok(r.byApp.netflix.all.every(c => !isOld(c)), 'tiada tajuk lama');
  assert.equal(r.counts.netflix, 12);
  assert.ok(!r.stats.stage2.apps.includes('netflix'));
  const s2 = calls.filter(u => u.searchParams.get('with_watch_providers') === '8|175' && noDate(u) && u.searchParams.get('vote_count.gte') === '20');
  assert.equal(s2.length, 0, 'tiada discover tanpa tarikh untuk Netflix');
});

test('sandaran: platform < 10 tajuk: tajuk 12 bulan di hadapan, kemudian tajuk lama, maksimum 20, tiada pendua', async () => {
  const { calls } = installStages({ recent: { zee5: 3 }, old: { zee5: 30 } });
  const r = await runMY();
  const z = r.byApp.zee5;
  assert.equal(r.counts12.zee5, 3);
  assert.equal(r.usesAllTime.zee5, true);
  assert.equal(z.usesAllTime, true);
  assert.equal(z.all.length, 20);
  assert.equal(r.counts.zee5, 20);
  assert.equal(new Set(z.all.map(c => c.key)).size, 20, 'tiada pendua');
  // 3 tajuk 12 bulan dahulu, ikut populariti (walaupun tajuk lama lebih popular)
  assert.deepEqual(z.all.slice(0, 3).map(c => c.popularity), [12, 11, 10]);
  assert.ok(z.all.slice(0, 3).every(c => !isOld(c)));
  assert.ok(z.all.slice(3).every(isOld), 'diikuti tajuk lama');
  const oldPops = z.all.slice(3).map(c => c.popularity);
  assert.deepEqual(oldPops, oldPops.slice().sort((a, b) => b - a), 'tajuk lama ikut populariti');
  // "New" dan "Semua platform" tanpa tajuk lama
  assert.ok(z.newReleases.every(c => !isOld(c)));
  assert.ok(Object.values(r.categories).flat().every(c => !isOld(c)));
  // Discover peringkat 2: tanpa tarikh, MY, flatrate|free|ads, popularity.desc, vote_count >= 20; tv 1-2 + filem 1
  const s2 = calls.filter(u => u.searchParams.get('with_watch_providers') === '232' && u.searchParams.get('vote_count.gte') === '20');
  assert.deepEqual(s2.map(u => `${u.pathname} ${u.searchParams.get('page')}`).sort(), ['/3/discover/movie 1', '/3/discover/tv 1', '/3/discover/tv 2']);
  for (const u of s2) {
    assert.ok(noDate(u), u.search);
    assert.equal(u.searchParams.get('watch_region'), 'MY');
    assert.equal(u.searchParams.get('with_watch_monetization_types'), 'flatrate|free|ads');
    assert.equal(u.searchParams.get('sort_by'), 'popularity.desc');
  }
});

test('Crunchyroll: tajuk lama mesti ada walaupun ada >= 10 tajuk baharu; "New" tanpa tajuk lama', async () => {
  const { calls } = installStages({ recent: { crunchyroll: 12 }, old: { crunchyroll: 8 } });
  const r = await runMY();
  const cr = r.byApp.crunchyroll;
  assert.equal(r.counts12.crunchyroll, 12);
  assert.equal(r.usesAllTime.crunchyroll, true);
  assert.ok(cr.all.some(isOld), 'tajuk lama (lebih 12 bulan) dalam senarai popular');
  const pops = cr.all.map(c => c.popularity);
  assert.deepEqual(pops, pops.slice().sort((a, b) => b - a), 'ikut populariti tanpa mengira tarikh');
  assert.equal(new Set(cr.all.map(c => c.key)).size, cr.all.length);
  assert.ok(cr.newReleases.length > 0 && cr.newReleases.every(c => !isOld(c)), '"New" hanya tajuk baharu');
  // Senarai anime Jepun tambahan, halaman 1-2, vote_count >= 20
  const anime = calls.filter(u => u.searchParams.get('with_watch_providers') === '283' && u.searchParams.get('with_genres') === '16');
  assert.deepEqual(anime.map(u => u.searchParams.get('page')).sort(), ['1', '2']);
  assert.ok(anime.every(u => u.searchParams.get('with_original_language') === 'ja' && u.searchParams.get('vote_count.gte') === '20' && noDate(u)));
  // Platform tambahan (Viu) peringkat 1: siri ikut air_date 12 bulan, vote_count >= 2
  const viuTv = calls.find(u => u.searchParams.get('with_watch_providers') === '158' && u.pathname === '/3/discover/tv' && u.searchParams.get('air_date.gte'));
  assert.equal(viuTv.searchParams.get('air_date.lte'), TODAY);
  assert.equal(viuTv.searchParams.get('vote_count.gte'), '2');
});

test('peringkat 2: bajet berasingan, maksimum 20 calon setiap platform dan 120 semua; ambang tab dikira selepasnya', async () => {
  const old = Object.fromEntries(APP_ORDER.map(a => [a, 30]));
  installStages({ recent: { netflix: 12, disney: 12, hbomax: 12, primevideo: 12 }, old });
  const r = await runMY();
  const s2 = r.stats.stage2;
  assert.ok(s2.apps.includes('crunchyroll') && !s2.apps.includes('netflix'));
  assert.equal(s2.candidates, 120, `jumlah ${s2.candidates}`);
  for (const a of s2.apps) assert.ok(r.byApp[a].all.length <= 20, a);
  assert.equal(r.counts.crunchyroll, 20);
  // Ambang tab (6) dikira selepas peringkat 2
  assert.equal(r.counts12.crunchyroll, 0);
  const tabs = home.platformTabs(r.counts);
  assert.ok(tabs.includes('crunchyroll'));
  for (const a of APP_ORDER) assert.equal(tabs.includes(a), r.counts[a] >= 6, a);
  // Bajet peringkat 1 berasingan
  assert.ok(r.stats.candidates <= home._test.MAX_VALIDATIONS);
});

test('snapshot menyimpan bendera usesAllTime bagi setiap platform', async () => {
  installStages({ recent: { netflix: 12, zee5: 3 }, old: { zee5: 30, crunchyroll: 10 } });
  const snap = await home.buildSnapshot();
  assert.equal(snap.my.byApp.zee5.usesAllTime, true);
  assert.equal(snap.my.byApp.crunchyroll.usesAllTime, true);
  assert.equal(snap.my.byApp.netflix.usesAllTime, false);
  const z = snap.platforms.find(p => p.id === 'zee5');
  assert.equal(z.usesAllTime, true);
  assert.equal(z.count12, 3);
  assert.equal(home.expandTrending(snap).byApp.zee5.usesAllTime, true);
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

test('snapshot dari versi kod lain dikira lapuk: dipulangkan serta-merta, dibina semula di latar', async () => {
  home._test._reset();
  const now = () => 1_000_000_000;
  const old = { v: home.SNAPSHOT_VERSION - 1, builtAt: now() - 60_000, items: {} };
  assert.equal(home.isStale(old, now), true, 'versi lama walaupun baru dibina');
  assert.equal(home.isStale({ ...old, v: home.SNAPSHOT_VERSION }, now), false);
  assert.equal(home.isStale(null, now), true);
});

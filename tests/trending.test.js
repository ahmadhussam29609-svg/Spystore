// Ujian trending dengan fetch tiruan (tiada rangkaian): node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const fbPath = path.join(__dirname, '../api/_lib/firebase.js');
require.cache[fbPath] = { id: fbPath, filename: fbPath, loaded: true, exports: { getDb: () => null } };
process.env.TMDB_API_KEY = 'test-key';

const TODAY = '2026-12-22';
const START = '2025-12-22';
const movie = (id, title, popularity) => ({ id, title, popularity, poster_path: `/p${id}.jpg`, release_date: '2026-12-10', vote_average: 7.5, vote_count: 100, original_language: 'en' });
const tv = (id, name, popularity, lang = 'en') => ({ id, name, popularity, poster_path: `/t${id}.jpg`, first_air_date: '2026-11-01', vote_average: 8, vote_count: 50, original_language: lang });

// Dunia tiruan: calon discover setiap aplikasi + watch/providers sebenar di MY.
const SPIDER = movie(969681, 'Spider-Man: Brand New Day', 900);
const PRIME_ONLY = movie(500, 'Prime Original', 300);
const NETFLIX_SHOW = tv(700, 'Netflix Show', 400);
const DISCOVER = {
  primevideo: { movie: [SPIDER, PRIME_ONLY], tv: [] },
  netflix: { movie: [SPIDER], tv: [NETFLIX_SHOW] },
  disney: { movie: [], tv: [] },
  hbomax: { movie: [], tv: [] }
};
const WATCH = {
  'movie-969681': { results: { MY: {
    flatrate: [{ provider_id: 8, provider_name: 'Netflix' }],
    rent: [{ provider_id: 10, provider_name: 'Amazon Video' }, { provider_id: 2, provider_name: 'Apple TV Store' }],
    buy: [{ provider_id: 10, provider_name: 'Amazon Video' }]
  } } },
  'movie-500': { results: { MY: { flatrate: [{ provider_id: 119, provider_name: 'Amazon Prime Video' }] } } },
  'tv-700': { results: { MY: { flatrate: [{ provider_id: 8, provider_name: 'Netflix' }] } } }
};
const TRANSLATIONS = {
  'tv-700': { translations: [
    { iso_639_1: 'ms', iso_3166_1: 'SG', data: { overview: 'Sinopsis ms-SG' } },
    { iso_639_1: 'ms', iso_3166_1: 'MY', data: { overview: 'Sinopsis BM rancangan Netflix.' } }
  ] },
  'movie-500': { translations: [{ iso_639_1: 'ms', iso_3166_1: 'MY', data: { overview: '   ' } }] }
};
// ID provider (with_watch_providers) → aplikasi, termasuk platform tambahan (Viu, Apple TV+, ...).
const { PROVIDER_IDS_BY_APP } = require('../api/_lib/providers');
const APP_BY_PROVIDERS = Object.fromEntries(Object.entries(PROVIDER_IDS_BY_APP).map(([app, ids]) => [ids, app]));

let calls;
const EXTRA_DETAIL = {}; // medan butiran tambahan (calon dari indeks Viu)
function installFetch() {
  calls = { watch: {}, discover: 0 };
  global.fetch = async (url) => {
    const u = new URL(url);
    const json = b => ({ ok: true, status: 200, json: async () => b });
    // Satu panggilan butiran per tajuk: /{type}/{id}?append_to_response=watch/providers,translations
    const m = u.pathname.match(/^\/3\/(movie|tv)\/(\d+)$/);
    if (m) {
      assert.equal(u.searchParams.get('append_to_response'), 'watch/providers,translations');
      const k = `${m[1]}-${m[2]}`;
      calls.watch[k] = (calls.watch[k] || 0) + 1;
      return json({ id: Number(m[2]), overview: 'English overview', 'watch/providers': WATCH[k] || { results: {} }, translations: TRANSLATIONS[k] || { translations: [] }, ...(EXTRA_DETAIL[k] || {}) });
    }
    const d = u.pathname.match(/^\/3\/discover\/(movie|tv)$/);
    if (d) {
      calls.discover++;
      const app = APP_BY_PROVIDERS[u.searchParams.get('with_watch_providers')];
      assert.ok(app, `provider tidak dikenali: ${u.searchParams.get('with_watch_providers')}`);
      const list = (DISCOVER[app] && DISCOVER[app][d[1]]) || [];
      const ko = u.searchParams.get('with_original_language') === 'ko';
      return json({ total_results: 50, results: ko ? list.filter(x => x.original_language === 'ko') : list });
    }
    throw new Error('URL tidak dijangka: ' + url);
  };
}

// Trending Malaysia dari pembina snapshot (api/_lib/home.js), dipaparkan dalam bentuk lama /api/trending.
const home = require('../api/_lib/home');
async function buildTrending({ dayKey }) {
  const tmdb = home.createTmdb({ key: 'test-key' });
  // listMin 1: dunia tiruan kecil (3 tajuk); peraturan minimum 10 diuji dalam tests/home.test.js.
  const r = await home._test.buildTrendingMY({ tmdb, dayKey, deadline: Infinity, now: Date.now, listMin: 1 });
  const { view } = home._test;
  const byApp = {};
  for (const [app, lists] of Object.entries(r.byApp)) {
    byApp[app] = { label: lists.label };
    for (const [n, list] of Object.entries(lists)) if (Array.isArray(list)) byApp[app][n] = list.map(c => view(c, app));
  }
  const categories = {};
  for (const [n, list] of Object.entries(r.categories)) categories[n] = list.map(c => view(c, c.availableApps[0].id));
  return { byApp, categories, counts: r.counts, stats: tmdb.stats, fill: r.stats.fill };
}
const keysOf = list => list.map(x => x.id);

test('calon Prime yang hanya Netflix flatrate + Amazon Video sewa dibuang dari Prime', async () => {
  installFetch();
  const { byApp, categories } = await buildTrending({ dayKey: TODAY, startKey: START });
  assert.ok(!keysOf(byApp.primevideo.all).includes(969681), 'Spider-Man masih dalam Prime');
  assert.ok(!keysOf(byApp.primevideo.movies).includes(969681));
  assert.deepEqual(keysOf(byApp.primevideo.movies), [500]);
  const sp = byApp.netflix.movies.find(x => x.id === 969681);
  assert.ok(sp, 'Spider-Man sepatutnya dalam Netflix');
  assert.deepEqual(sp.availableApps.map(a => a.id), ['netflix']);
  assert.equal(sp.platformId, 'netflix');
  // "All platforms": platform paparan = aplikasi pertama (netflix)
  const all = categories.movie_my.find(x => x.id === 969681);
  assert.equal(all.platformId, 'netflix');
  assert.deepEqual(all.availableApps.map(a => a.id), ['netflix']);
  // Senarai platform sama persis seperti carian (fungsi providersFor yang sama)
  const search = require('../api/_lib/providers').providersFor(WATCH['movie-969681'], 'MY');
  assert.deepEqual(all.availableApps, search.apps);
  assert.deepEqual(all.otherProviders, search.others);
});

test('watch/providers dipanggil sekali sahaja bagi setiap tajuk (termasuk semakan onlyOn)', async () => {
  installFetch();
  await buildTrending({ dayKey: TODAY, startKey: START });
  for (const [k, n] of Object.entries(calls.watch)) assert.equal(n, 1, `${k} dipanggil ${n} kali`);
  assert.deepEqual(Object.keys(calls.watch).sort(), ['movie-500', 'movie-969681', 'tv-700']);
});

test('onlyOn berdasarkan availableApps yang disahkan', async () => {
  installFetch();
  const { byApp } = await buildTrending({ dayKey: TODAY, startKey: START });
  assert.deepEqual(keysOf(byApp.primevideo.onlyOn), [500]);
  assert.ok(byApp.netflix.onlyOn.every(x => x.availableApps.length === 1 && x.availableApps[0].id === 'netflix'));
});

test('platform paparan "All" deterministik walaupun susunan siap discover berbeza', async () => {
  WATCH['movie-969681'].results.MY.flatrate.push({ provider_id: 119, provider_name: 'Amazon Prime Video' });
  try {
    const results = [];
    for (const delays of [{ netflix: 30, primevideo: 0 }, { netflix: 0, primevideo: 30 }]) {
      installFetch();
      const base = global.fetch;
      global.fetch = async url => {
        const app = APP_BY_PROVIDERS[new URL(url).searchParams.get('with_watch_providers')];
        if (app && delays[app]) await new Promise(r => setTimeout(r, delays[app]));
        return base(url);
      };
      const { categories } = await buildTrending({ dayKey: TODAY, startKey: START });
      results.push(categories.movie_my.map(x => `${x.id}:${x.platformId}`).join(','));
    }
    assert.equal(results[0], results[1]);
    assert.ok(results[0].includes('969681:netflix'), results[0]);
  } finally {
    WATCH['movie-969681'].results.MY.flatrate.pop();
  }
});

test('calon yang watch/providers gagal tidak dipaparkan', async () => {
  installFetch();
  const base = global.fetch;
  global.fetch = async url => (/\/3\/movie\/500\?/.test(url) ? { ok: false, status: 500, json: async () => ({}) } : base(url));
  const { byApp, categories } = await buildTrending({ dayKey: TODAY, startKey: START });
  assert.ok(!keysOf(byApp.primevideo.all).includes(500));
  assert.ok(!keysOf(categories.new_in).includes(500));
});

test('bilangan panggilan TMDB terkawal: peringkat 1 + peringkat 2 (isi tetingkap) hanya untuk senarai yang kurang, 1 butiran setiap tajuk', async () => {
  installFetch();
  let total = 0;
  const base = global.fetch;
  global.fetch = async url => { total++; return base(url); };
  const r = await buildTrending({ dayKey: TODAY, startKey: START });
  // Peringkat 2 berhenti selepas langkah terakhir (12 bulan, 4 tetingkap 12 bulan, kemudian lebih lama).
  assert.ok(r.fill.rounds <= home._test.FILL_STEPS + 2);
  // Calon peringkat 2 yang sudah disahkan di peringkat 1 tidak disahkan semula: hanya 3 butiran.
  assert.equal(Object.values(calls.watch).reduce((a, b) => a + b, 0), 3);
  assert.equal(total, calls.discover + 3);
});

test('trending: overview kekal English, overview_ms dari translations (ms-MY diutamakan, kosong = null), genreIds', async () => {
  installFetch();
  const { byApp } = await buildTrending({ dayKey: TODAY, startKey: START });
  const show = byApp.netflix.all.find(x => x.id === 700);
  assert.equal(show.overview_ms, 'Sinopsis BM rancangan Netflix.');
  assert.ok(show.overview.length > 0);
  const prime = byApp.primevideo.all.find(x => x.id === 500);
  assert.equal(prime.overview_ms, null);
  assert.ok(Array.isArray(prime.genreIds));
});

test('indeks Viu ("high" sahaja) menambah calon Viu dalam tetingkap 12 bulan; K-Drama Viu; manual remove dipatuhi', async () => {
  installFetch();
  const kd = { name: 'Viu K-Drama', original_language: 'ko', poster_path: '/v.jpg', first_air_date: '2026-10-01', last_air_date: '2026-12-15', popularity: 80, vote_average: 8, vote_count: 30, genres: [{ id: 18, name: 'Drama' }] };
  Object.assign(EXTRA_DETAIL, {
    'tv-800': kd,
    'tv-801': { ...kd, name: 'Old Viu Variety', first_air_date: '2010-07-11', last_air_date: '2026-12-20', popularity: 900 }, // seperti Running Man
    'tv-802': { ...kd, name: 'Medium Match' }
  });
  const url = id => `https://www.viu.com/ott/my/en/vod/${id}/X`;
  const sources = {
    viu: { map: { 'tv-800': { url: url(800), confidence: 'high', p: 80 }, 'tv-801': { url: url(801), confidence: 'high', p: 70 }, 'tv-802': { url: url(802), confidence: 'medium', p: 90 } } },
    manual: new Map([['tv-700', [{ action: 'remove', platformId: 'netflix' }]]])
  };
  const tmdb = home.createTmdb({ key: 'test-key' });
  const r = await home._test.buildTrendingMY({ tmdb, dayKey: TODAY, deadline: Infinity, now: Date.now, sources, listMin: 1 });
  // Tajuk 12 bulan terkini (tv-800) dahulu; tajuk Viu lama (2019) disimpan tetapi di belakang
  // walaupun indeksnya lebih awal dalam senarai populariti.
  const viuAll = r.byApp.viu ? r.byApp.viu.all.map(c => c.key) : [];
  assert.deepEqual(viuAll, ['tv-800', 'tv-801']);
  assert.deepEqual(r.byApp.viu.kdrama.map(c => c.key), ['tv-800', 'tv-801']);
  const it = r.byApp.viu.all[0];
  assert.deepEqual(it.availableApps.map(a => `${a.id}:${a.source}`), ['viu:viu']);
  assert.equal(it.availableApps[0].url, url(800));
  assert.equal(calls.watch['tv-802'], undefined); // 'medium' tidak divalidasi untuk trending
  assert.ok(!r.byApp.netflix.all.some(c => c.key === 'tv-700'), 'manual remove: tv-700 tiada dalam Netflix');
  assert.deepEqual(r.stats.viuIndex, { candidates: 2, added: 2 });
  for (const k of Object.keys(EXTRA_DETAIL)) delete EXTRA_DETAIL[k];
});

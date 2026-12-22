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
const APP_BY_PROVIDERS = { '8|175|1796': 'netflix', '337': 'disney', '1899': 'hbomax', '9|119|2100': 'primevideo' };

let calls;
function installFetch() {
  calls = { watch: {}, discover: 0 };
  global.fetch = async (url) => {
    const u = new URL(url);
    const json = b => ({ ok: true, status: 200, json: async () => b });
    const m = u.pathname.match(/^\/3\/(movie|tv)\/(\d+)\/watch\/providers$/);
    if (m) {
      const k = `${m[1]}-${m[2]}`;
      calls.watch[k] = (calls.watch[k] || 0) + 1;
      return json(WATCH[k] || { results: {} });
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

const { buildTrending } = require('../api/trending')._test;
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
  global.fetch = async url => (/\/movie\/500\/watch/.test(url) ? { ok: false, status: 500, json: async () => ({}) } : base(url));
  const { byApp, categories } = await buildTrending({ dayKey: TODAY, startKey: START });
  assert.ok(!keysOf(byApp.primevideo.all).includes(500));
  assert.ok(!keysOf(categories.new_in).includes(500));
});

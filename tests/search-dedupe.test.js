const test = require('node:test');
const assert = require('node:assert');
const { dedupe, JUNK_PREFIX } = require('../api/search-title')._test;
const { providersFor } = require('../api/_lib/providers');

test('"Sinopsis Polis Evo 3" (0 undian) dikenal pasti sebagai sampah', () => {
  assert.ok(JUNK_PREFIX.test('Sinopsis Polis Evo 3'));
  assert.ok(!JUNK_PREFIX.test('Polis Evo 3'));
});

test('pendua tajuk + tahun sama: simpan yang lebih dikenali', () => {
  const a = { media_type: 'movie', id: 1, title: 'Polis Evo 3', release_date: '2023-05-25', vote_count: 7, popularity: 0.6 };
  const b = { media_type: 'movie', id: 2, title: 'Polis Evo 3', release_date: '2023-01-01', vote_count: 0, popularity: 1.1 };
  const c = { media_type: 'movie', id: 3, title: 'Polis Evo 2', release_date: '2018-11-22', vote_count: 10 };
  assert.deepStrictEqual(dedupe([b, a, c]).map(x => x.id), [1, 3]);
});

test('tajuk sama tetapi tahun berbeza (remake) TIDAK dibuang', () => {
  const a = { media_type: 'tv', id: 243761, name: 'Good Partner', first_air_date: '2024-07-12', vote_count: 50 };
  const b = { media_type: 'tv', id: 84257, name: 'Good Partner', first_air_date: '2016-04-21', vote_count: 3 };
  assert.strictEqual(dedupe([a, b]).length, 2);
});

test('Viu (158) dipaparkan di "Tonton di", selepas aplikasi yang dijual, bukan di "Juga di"', () => {
  const wp = { results: { MY: { flatrate: [
    { provider_id: 158, provider_name: 'Viu', logo_path: '/viu.png' },
    { provider_id: 8, provider_name: 'Netflix' }
  ] } } };
  const { apps, others } = providersFor(wp);
  assert.deepStrictEqual(apps.map(a => a.id), ['netflix', 'viu']);
  // Logo tetap dari peta platform (APPS.viu), bukan logo_path setiap tajuk.
  assert.match(apps[1].logo, /^https:\/\/image\.tmdb\.org\/t\/p\/w92\/.+\.png$/);
  assert.strictEqual(others.length, 0);
});

test('semua platform langganan lain (cth. Crunchyroll) di "Tonton di", bukan "Juga di"', () => {
  const wp = { results: { MY: { flatrate: [
    { provider_id: 283, provider_name: 'Crunchyroll', logo_path: '/cr.png' },
    { provider_id: 119, provider_name: 'Amazon Prime Video' }
  ], rent: [{ provider_id: 10, provider_name: 'Amazon Video' }] } } };
  const { apps, others } = providersFor(wp);
  assert.deepStrictEqual(apps.map(a => a.id), ['primevideo', 'crunchyroll']);
  assert.strictEqual(apps[1].label, 'Crunchyroll');
  assert.strictEqual(others.length, 0);
});

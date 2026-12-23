// Ujian tanpa rangkaian: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

// Firestore dimatikan (tiada cache Disney) — stub sebelum modul dimuat.
const fbPath = path.join(__dirname, '../api/_lib/firebase.js');
require.cache[fbPath] = { id: fbPath, filename: fbPath, loaded: true, exports: { getDb: () => null } };

const { providersFor, PROVIDER_MAP, PROVIDER_IDS_BY_APP } = require('../api/_lib/providers');
const ids = r => r.apps.map(a => a.id);
const wp = MY => ({ results: { MY } });
const P = (id, name) => ({ provider_id: id, provider_name: name || `P${id}` });

test('Amazon Video (10) sewa/beli TIDAK dikira Prime Video', () => {
  const r = providersFor(wp({ rent: [P(10, 'Amazon Video')], buy: [P(10, 'Amazon Video')] }), 'MY');
  assert.deepEqual(ids(r), []);
});

test('Amazon Video (10) walaupun tersenarai sebagai flatrate TIDAK dikira Prime', () => {
  const r = providersFor(wp({ flatrate: [P(10, 'Amazon Video')] }), 'MY');
  assert.ok(!ids(r).includes('primevideo'));
  assert.equal(PROVIDER_MAP[10], undefined);
  assert.ok(!PROVIDER_IDS_BY_APP.primevideo.split('|').includes('10'));
});

test('flatrate 119 dikira Prime Video', () => {
  assert.deepEqual(ids(providersFor(wp({ flatrate: [P(119, 'Amazon Prime Video')] }), 'MY')), ['primevideo']);
});

test('1796 (Netflix with Ads) dikira Netflix', () => {
  assert.deepEqual(ids(providersFor(wp({ ads: [P(1796, 'Netflix Standard with Ads')] }), 'MY')), ['netflix']);
});

test('kedai sewa/beli & Prime "Free with Ads" tidak dipetakan', () => {
  for (const id of [2, 3, 10, 613]) assert.equal(PROVIDER_MAP[id], undefined, `ID ${id}`);
});

test('Netflix Kids (175) dikira Netflix; Prime Video ID 9 dan 2100 dikira Prime', () => {
  assert.deepEqual(ids(providersFor(wp({ flatrate: [P(175, 'Netflix Kids')] }), 'MY')), ['netflix']);
  assert.deepEqual(ids(providersFor(wp({ flatrate: [P(9)] }), 'MY')), ['primevideo']);
  assert.deepEqual(ids(providersFor(wp({ ads: [P(2100)] }), 'MY')), ['primevideo']);
});

test('data sebenar TMDB untuk 969681 (MY): hanya Netflix', () => {
  const real = { results: { MY: {
    buy: [P(2, 'Apple TV Store'), P(10, 'Amazon Video')],
    flatrate: [P(8, 'Netflix')],
    rent: [P(2, 'Apple TV Store'), P(10, 'Amazon Video')]
  } } };
  assert.deepEqual(ids(providersFor(real, 'MY')), ['netflix']);
});

test('Netflix flatrate + Amazon Video sewa → hanya Netflix (kes Spider-Man: Brand New Day)', () => {
  const r = providersFor(wp({ flatrate: [P(8, 'Netflix')], rent: [P(10, 'Amazon Video'), P(2, 'Apple TV Store')] }), 'MY');
  assert.deepEqual(ids(r), ['netflix']);
});

test('susunan availableApps tetap: netflix, disney, hbomax, primevideo', () => {
  const r = providersFor(wp({ flatrate: [P(119), P(1899), P(8), P(337)] }), 'MY');
  assert.deepEqual(ids(r), ['netflix', 'disney', 'hbomax', 'primevideo']);
});

test('Disney+ anggaran dari Asia Tenggara kekal estimated:true', () => {
  const r = providersFor({ results: { MY: { flatrate: [P(8)] }, SG: { flatrate: [P(337)] } } }, 'MY');
  const pick = ({ id, label, estimated, source }) => ({ id, label, estimated, source });
  assert.deepEqual(r.apps.map(pick), [{ id: 'netflix', label: 'Netflix', estimated: false, source: 'tmdb' }, { id: 'disney', label: 'Disney+', estimated: true, source: 'tmdb' }]);
  assert.equal(r.apps[0].homepage, 'https://www.netflix.com/my/');
});

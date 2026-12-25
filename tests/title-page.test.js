// Halaman tajuk (/title/:key) dan sitemap.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { memdb } = require('./helpers/memdb');

const db = memdb();
const fb = path.join(__dirname, '../api/_lib/firebase.js');
require.cache[fb] = { id: fb, filename: fb, loaded: true, exports: { getDb: () => db } };
process.env.TMDB_API_KEY = 'test';

const { renderTitle } = require('../api/_lib/title-page');
const { sitemapXml } = require('../api/sitemap')._test;
const handler = require('../api/title');

async function get(key, fetchImpl) {
  const real = global.fetch;
  global.fetch = fetchImpl || (async () => { throw new Error('fetch tidak dijangka'); });
  const r = { h: {}, setHeader(k, v) { this.h[k] = v; }, status(c) { this.code = c; return this; }, send(b) { this.body = b; return this; } };
  try { await handler({ query: { key }, headers: {} }, r); } finally { global.fetch = real; }
  return r;
}
const reply = (status, body = {}) => async () => ({ ok: status === 200, status, json: async () => body });

test('halaman tajuk: teks luar di-escape, pautan bukan https dibuang, dua bahasa, tiada em dash', () => {
  const html = renderTitle('movie-1', {
    title: 'A </script><b>', year: '2026', mediaType: 'MOVIE', rating: 'N/A', overview: 'One \u2014 two',
    availableApps: [{ id: 'viu', label: 'Viu', url: 'javascript:alert(1)', homepage: 'http://x' }]
  });
  assert.ok(!html.includes('</script><b>'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(!html.includes('\u2014'));
  assert.match(html, /Di mana nak tonton/);
  assert.match(html, /rel="canonical" href="https:\/\/sw2w\.vercel\.app\/title\/movie-1"/);
});

test('/title: kunci salah 404 tanpa panggilan; TMDB 404 => 404; TMDB gagal => 503 tanpa cache; berjaya => 200', async () => {
  assert.equal((await get('../x')).code, 404);
  assert.equal((await get('movie-9', reply(404))).code, 404);
  const bad = await get('movie-9', reply(500));
  assert.equal(bad.code, 503);
  assert.equal(bad.h['Cache-Control'], 'no-store');
  const ok = await get('tv-9', reply(200, { id: 9, name: 'Siri', first_air_date: '2020-01-01', genres: [], 'watch/providers': { results: { MY: { flatrate: [{ provider_id: 8, provider_name: 'Netflix' }] } } } }));
  assert.equal(ok.code, 200);
  assert.match(ok.body, /Netflix/);
});

test('sitemap: laman utama dan tajuk yang ada jawapan sahaja; masih sah tanpa snapshot', () => {
  const xml = sitemapXml({ day: '2026-12-25', items: { 'tv-1': { availableApps: [{}] }, 'movie-2': { availableApps: [] }, 'movie-3': { upcoming: true, availableApps: [] } } });
  assert.match(xml, /title\/tv-1</);
  assert.match(xml, /title\/movie-3</);
  assert.ok(!xml.includes('movie-2'));
  assert.match(sitemapXml(null), /<loc>https:\/\/sw2w\.vercel\.app\/<\/loc>/);
});

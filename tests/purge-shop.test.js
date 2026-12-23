// /api/purge-shop (sementara): padam data kedai lama sahaja; koleksi lain tidak disentuh.
const test = require('node:test');
const assert = require('node:assert/strict');
const { memdb } = require('./helpers/memdb');
const { _test: P } = require('../api/purge-shop');

async function seed() {
  const db = memdb();
  for (let i = 0; i < 450; i++) await db.collection('spystore_orders').doc(`SPY-261201-${String(i).padStart(6, '0')}`).set({ name: 'Ali', phone: '60123456789' });
  await db.collection('spystore_config').doc('catalog_v2').set({ products: [] });
  await db.collection('spystore_config').doc('lain').set({ x: 1 });
  await db.collection('spystore_ratelimit').doc('orders_abc').set({ count: 1 });
  await db.collection('spystore_ratelimit').doc('orders_all').set({ count: 3 });
  await db.collection('spystore_ratelimit').doc('report_abc').set({ count: 1 });
  await db.collection('spystore_ratelimit').doc('adminfail_abc').set({ count: 1 });
  await db.collection('spystore_snapshot').doc('home').set({ gz: 'x' });
  await db.collection('spystore_manual_availability').doc('m1').set({ a: 1 });
  await db.collection('spystore_viu_index').doc('all').set({ map: {} });
  return db;
}

test('purge-shop: kiraan tanpa perubahan, kemudian padam hanya data kedai (melebihi satu batch)', async () => {
  const db = await seed();
  const before = db.store.size;
  assert.deepEqual(await P.counts(db), { orders: 450, catalog: 1, ratelimit: 2 });
  assert.equal(db.store.size, before, 'GET tidak mengubah apa-apa');
  const r = await P.purge(db);
  assert.deepEqual(r.deleted, { orders: 450, catalog: 1, ratelimit: 2 });
  assert.deepEqual(r.remaining, { orders: 0, catalog: 0, ratelimit: 0 });
  const keys = [...db.store.keys()].sort();
  assert.deepEqual(keys, ['spystore_config/lain', 'spystore_manual_availability/m1', 'spystore_ratelimit/adminfail_abc',
    'spystore_ratelimit/report_abc', 'spystore_snapshot/home', 'spystore_viu_index/all']);
  assert.deepEqual((await P.purge(db)).deleted, { orders: 0, catalog: 0, ratelimit: 0 }, 'kali kedua: tiada apa');
});

test('purge-shop: perlukan kunci admin dan pengesahan "PADAM"', async () => {
  const handler = require('../api/purge-shop');
  const mk = (method, body, key) => ({ method, body, headers: key ? { 'x-admin-key': key } : {}, socket: {} });
  const res = () => { const r = { code: 0, json(j) { r.body = j; return r; }, status(c) { r.code = c; return r; }, setHeader() {} }; return r; };
  const old = process.env.ADMIN_API_KEY;
  process.env.ADMIN_API_KEY = 'k'.repeat(24);
  try {
    const r1 = res(); await handler(mk('GET'), r1); assert.equal(r1.code, 401);
    const r2 = res(); await handler(mk('POST', { confirm: 'PADAM' }, 'salah-kunci-xxxxxxxx'), r2); assert.equal(r2.code, 401);
    const r3 = res(); await handler(mk('POST', {}, 'k'.repeat(24)), r3); assert.equal(r3.code, 400, 'tanpa pengesahan PADAM');
    const r4 = res(); await handler(mk('POST', { confirm: 'padam' }, 'k'.repeat(24)), r4); assert.equal(r4.code, 400);
  } finally { process.env.ADMIN_API_KEY = old; }
});

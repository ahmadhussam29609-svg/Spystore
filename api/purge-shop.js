// /api/purge-shop: SEMENTARA. Padam data kedai SPYSTORE lama dari Firestore selepas kedai ditutup.
// Akan dibuang dalam PR susulan selepas data dipadam.
// GET  : jumlah data yang akan dipadam (tiada perubahan)
// POST : { confirm: 'PADAM' } padam semua pesanan, katalog tersuai dan rekod had kadar pesanan
// Koleksi lain (snapshot, Viu, ketersediaan, MOTN, had kadar lain) TIDAK disentuh.
const { getDb } = require('./_lib/firebase');
const { requireAdmin } = require('./_lib/auth');

const ORDERS = 'spystore_orders';
const CATALOG = ['spystore_config', 'catalog_v2'];
const RATELIMIT = 'spystore_ratelimit';
const RL_PREFIX = 'orders_';

async function targets(db) {
  const orders = (await db.collection(ORDERS).get()).docs.map(d => d.ref);
  const cat = db.collection(CATALOG[0]).doc(CATALOG[1]);
  const catalog = (await cat.get()).exists ? [cat] : [];
  const ratelimit = (await db.collection(RATELIMIT).get()).docs.filter(d => d.id.startsWith(RL_PREFIX)).map(d => d.ref);
  return { orders, catalog, ratelimit };
}
const countsOf = t => ({ orders: t.orders.length, catalog: t.catalog.length, ratelimit: t.ratelimit.length });

async function counts(db) { return countsOf(await targets(db)); }

async function purge(db) {
  const t = await targets(db);
  const refs = [...t.orders, ...t.catalog, ...t.ratelimit];
  for (let i = 0; i < refs.length; i += 400) {
    const batch = db.batch();
    refs.slice(i, i + 400).forEach(r => batch.delete(r));
    await batch.commit();
  }
  return { deleted: countsOf(t), remaining: await counts(db) };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await requireAdmin(req, res))) return;
  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (body.confirm !== 'PADAM') return res.status(400).json({ error: 'Confirmation required: send { "confirm": "PADAM" }.' });
  }
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'Database is not configured.' });
  try {
    if (req.method === 'GET') return res.status(200).json({ counts: await counts(db) });
    if (req.method === 'POST') {
      const r = await purge(db);
      console.log('[purge-shop] dipadam', JSON.stringify(r.deleted));
      return res.status(200).json(r);
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (e) {
    console.error('[purge-shop]', e.message);
    return res.status(500).json({ error: 'Purge failed.' });
  }
};
module.exports._test = { counts, purge, ORDERS, CATALOG, RATELIMIT };

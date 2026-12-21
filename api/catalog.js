// /api/catalog — GET awam (katalog semasa), POST hanya admin (simpan katalog).
const { getDb } = require('./_lib/firebase');
const { requireAdmin } = require('./_lib/auth');
const { sanitizeCatalog, loadCatalog, saveCatalog, DEFAULT } = require('./_lib/catalog');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const db = getDb();

  if (req.method === 'GET') {
    const cat = await loadCatalog(db);
    return res.status(200).json(cat);
  }

  if (req.method === 'POST') {
    if (!(await requireAdmin(req, res))) return;
    const body = req.body || {};
    if (body.reset === true) {
      if (!db) return res.status(503).json({ error: 'Firestore is not configured.' });
      await db.collection('spystore_config').doc('catalog_v2').delete();
      return res.status(200).json({ ok: true, products: DEFAULT.products, source: 'default' });
    }
    const { products, errors } = sanitizeCatalog(body.products);
    if (errors.length || !products) {
      return res.status(400).json({ error: errors[0] || 'Invalid catalog.', errors: errors.slice(0, 20) });
    }
    if (!db) return res.status(503).json({ error: 'Firestore is not configured.' });
    try {
      const updatedAt = await saveCatalog(db, products);
      return res.status(200).json({ ok: true, products, source: 'custom', updatedAt });
    } catch (e) {
      console.error('[catalog] save error:', e.message);
      return res.status(500).json({ error: 'Could not save catalog.' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

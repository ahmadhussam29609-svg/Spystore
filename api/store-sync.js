// /api/store-sync — tetapan kedai dikongsi (katalog, admin disahkan, tab trending, templat).
// GET  : awam (laman perlukan katalog & templat).
// POST : HANYA admin (header x-admin-key).
const { getDb } = require('./_lib/firebase');
const { requireAdmin } = require('./_lib/auth');

const MAX_BODY_CHARS = 200000;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  const db = getDb();

  if (req.method === 'GET') {
    if (!db) return res.status(200).json({ verifiedAdmins: [], catalog: null, trendingTabs: null, templates: null, updatedAt: null });
    try {
      const snap = await db.collection('spystore_config').doc('shared_store').get();
      const d = snap.exists ? snap.data() : {};
      return res.status(200).json({
        verifiedAdmins: Array.isArray(d.verifiedAdmins) ? d.verifiedAdmins : [],
        catalog: Array.isArray(d.catalog) ? d.catalog : null,
        trendingTabs: Array.isArray(d.trendingTabs) ? d.trendingTabs : null,
        templates: d.templates && typeof d.templates === 'object' ? d.templates : null,
        updatedAt: d.updatedAt || null
      });
    } catch (e) {
      console.error('[store-sync] GET error:', e.message);
      return res.status(500).json({ error: 'Gagal membaca tetapan.' });
    }
  }

  if (req.method === 'POST') {
    if (!requireAdmin(req, res)) return;
    const body = req.body || {};
    if (JSON.stringify(body).length > MAX_BODY_CHARS) return res.status(413).json({ error: 'Data terlalu besar.' });

    const update = { updatedAt: new Date().toISOString() };
    if (Array.isArray(body.verifiedAdmins)) {
      update.verifiedAdmins = Array.from(new Set(body.verifiedAdmins.map(x => String(x || '').trim().toLowerCase().slice(0, 120)).filter(Boolean))).slice(0, 50);
    }
    if (Array.isArray(body.catalog)) {
      update.catalog = body.catalog.filter(x => x && typeof x === 'object' && typeof x.id === 'string').slice(0, 100);
    }
    if (Array.isArray(body.trendingTabs)) {
      update.trendingTabs = body.trendingTabs.map(x => String(x).slice(0, 40)).slice(0, 20);
    }
    if (body.templates && typeof body.templates === 'object') {
      update.templates = {
        wa: String(body.templates.wa || '').slice(0, 2000),
        tg: String(body.templates.tg || '').slice(0, 2000)
      };
    }

    if (!db) return res.status(503).json({ error: 'Firestore belum dikonfigurasi (FIREBASE_SERVICE_ACCOUNT_JSON).' });
    try {
      await db.collection('spystore_config').doc('shared_store').set(update, { merge: true });
      return res.status(200).json({ ok: true, updatedAt: update.updatedAt });
    } catch (e) {
      console.error('[store-sync] POST error:', e.message);
      return res.status(500).json({ error: 'Gagal menyimpan tetapan.' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

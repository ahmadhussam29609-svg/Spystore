// /api/availability: entri ketersediaan manual (admin sahaja).
// GET    : senarai entri (termasuk yang tamat tempoh, ditanda) + pendaftaran platform
// POST   : { type, tmdbId, platformId, action: 'add'|'remove', url?, note?, title?, days? }
// DELETE : ?id=<docId>
const { getDb } = require('./_lib/firebase');
const { requireAdmin } = require('./_lib/auth');
const { APPS, REGISTRY_ORDER } = require('./_lib/providers');
const { MANUAL_COLLECTION, validateManual, _reset } = require('./_lib/availability');

const registry = () => REGISTRY_ORDER.map(id => ({ id, label: APPS[id].label, homepage: APPS[id].homepage || '', local: Boolean(APPS[id].local) }));

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await requireAdmin(req, res))) return;
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'Database is not configured.' });
  try {
    if (req.method === 'GET') {
      const now = Date.now();
      const snap = await db.collection(MANUAL_COLLECTION).get();
      const entries = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .map(e => ({ ...e, expired: !(e.expiresAt > now) }))
        .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
      return res.status(200).json({ entries, platforms: registry() });
    }
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
      const { entry, error } = validateManual(body);
      if (error) return res.status(400).json({ error });
      const ref = await db.collection(MANUAL_COLLECTION).add(entry);
      _reset();
      return res.status(201).json({ ok: true, id: ref.id, entry });
    }
    if (req.method === 'DELETE') {
      const id = String(req.query.id || '');
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return res.status(400).json({ error: 'id is required.' });
      await db.collection(MANUAL_COLLECTION).doc(id).delete();
      _reset();
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error('[availability]', e.message);
    return res.status(500).json({ error: 'Could not save. Please try again.' });
  }
};

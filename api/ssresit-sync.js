// /api/ssresit-sync — rekod pesanan / resit.
// GET  : HANYA admin (mengandungi data peribadi pelanggan).
// POST : awam boleh MENCIPTA rekod pesanan baharu (status sentiasa PENDING);
//        hanya admin boleh mengemas kini rekod sedia ada, menetapkan status atau melampirkan resit PNG.
const { getDb } = require('./_lib/firebase');
const { isAdminRequest, requireAdmin } = require('./_lib/auth');

const REF_RX = /^[A-Z0-9-]{4,40}$/i;
const clip = (v, n) => String(v ?? '').slice(0, n);

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  const db = getDb();

  if (req.method === 'GET') {
    if (!requireAdmin(req, res)) return;
    if (!db) return res.status(200).json({ orders: [] });
    try {
      const snap = await db.collection('spystore_orders').orderBy('syncedAt', 'desc').limit(100).get();
      const list = [];
      snap.forEach(doc => list.push(doc.data()));
      return res.status(200).json({ orders: list });
    } catch (e) {
      console.error('[ssresit-sync] GET error:', e.message);
      return res.status(500).json({ error: 'Gagal membaca pesanan.' });
    }
  }

  if (req.method === 'POST') {
    const admin = isAdminRequest(req);
    const o = req.body || {};
    const recNo = clip(o.receiptNo || o.ref, 40).trim();
    if (!REF_RX.test(recNo)) return res.status(400).json({ error: 'receiptNo tidak sah.' });

    const record = {
      receiptNo: recNo,
      ref: recNo,
      app: clip(o.app, 300),
      months: clip(o.months, 20),
      total: clip(o.total, 20),
      date: clip(o.date, 30),
      customerName: clip(o.customerName, 80),
      customerPhone: clip(o.customerPhone, 30),
      customerEmail: clip(o.customerEmail, 120),
      customerDevice: clip(o.customerDevice, 200),
      paymentMethod: clip(o.paymentMethod, 40),
      status: admin ? clip(o.status, 40) : 'PENDING (WhatsApp)',
      syncedAt: new Date().toISOString()
    };
    if (admin && o.generatedReceipt && typeof o.generatedReceipt === 'object') {
      const png = String(o.generatedReceipt.pngDataUrl || '');
      if (png.startsWith('data:image/png;base64,') && png.length < 900000) {
        record.generatedReceipt = { receiptNo: recNo, pngDataUrl: png, generatedAt: new Date().toISOString() };
      }
    }

    if (!db) return res.status(503).json({ error: 'Firestore belum dikonfigurasi.' });
    try {
      const ref = db.collection('spystore_orders').doc(recNo);
      if (!admin) {
        // Orang awam hanya boleh cipta rekod baharu, tidak boleh tulis ganti
        await ref.create(record);
      } else {
        await ref.set(record, { merge: true });
      }
      return res.status(200).json({ ok: true });
    } catch (e) {
      if (e.code === 6 || /already exists/i.test(e.message)) return res.status(409).json({ error: 'Rekod sudah wujud.' });
      console.error('[ssresit-sync] POST error:', e.message);
      return res.status(500).json({ error: 'Gagal menyimpan pesanan.' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

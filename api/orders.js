// /api/orders
// POST  : awam — cipta tempahan baharu. Harga dikira semula di pelayan dari katalog.
// GET   : admin — senarai tempahan terkini.
// PATCH : admin — kemas kini status tempahan.
const crypto = require('crypto');
const { getDb } = require('./_lib/firebase');
const { requireAdmin } = require('./_lib/auth');
const { loadCatalog, unitPrice } = require('./_lib/catalog');

const COLLECTION = 'spystore_orders';
const STATUSES = ['baru', 'dibayar', 'selesai', 'batal'];
const str = (v, n) => String(v ?? '').trim().slice(0, n);

function makeRef() {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: '2-digit', month: '2-digit', day: '2-digit' })
    .format(new Date()).replace(/-/g, '');
  return `SPY-${d}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

// Kira semula setiap baris tempahan. Pulangkan { lines, total, needs } atau { error }.
function priceOrder(items, products) {
  if (!Array.isArray(items) || !items.length) return { error: 'Troli kosong.' };
  if (items.length > 15) return { error: 'Terlalu banyak item.' };
  const lines = [];
  const needs = new Set();
  for (const it of items) {
    const p = products.find(x => x.id === str(it && it.productId, 40));
    if (!p || p.active === false) return { error: 'Produk tidak tersedia.' };
    const o = (p.options || []).find(x => x.key === str(it.optionKey, 40));
    if (!o) return { error: `Pilihan untuk ${p.short} tidak sah.` };
    if (!(o.stock > 0)) return { error: `${p.short} (${o.label}) kehabisan stok.` };
    const hasDur = Array.isArray(p.durations) && p.durations.length > 0;
    const months = hasDur ? Number(it.months) : null;
    if (hasDur && !p.durations.includes(months)) return { error: `Tempoh untuk ${p.short} tidak sah.` };
    const qty = Math.floor(Number(it.qty));
    if (!(qty >= 1 && qty <= 10)) return { error: 'Kuantiti tidak sah.' };
    const unit = unitPrice(p, o, months);
    if (p.needs) needs.add(p.needs);
    lines.push({
      productId: p.id, name: p.short, optionKey: o.key, optionLabel: o.label,
      months, qty, unit, subtotal: Math.round(unit * qty * 100) / 100
    });
  }
  const total = Math.round(lines.reduce((s, l) => s + l.subtotal, 0) * 100) / 100;
  return { lines, total, needs: [...needs] };
}

function orderText(o) {
  const rows = o.lines.map(l => `• ${l.name} ${l.optionLabel}${l.months ? ` · ${l.months} bulan` : ''}${l.qty > 1 ? ` × ${l.qty}` : ''} — RM${l.subtotal.toFixed(2)}`);
  const extra = [];
  if (o.details.device) extra.push(`Peranti: ${o.details.device}`);
  if (o.details.email) extra.push(`E-mel: ${o.details.email}`);
  if (o.details.roblox) extra.push(`Roblox: ${o.details.roblox}`);
  return [`🛒 Tempahan baharu ${o.ref}`, ...rows, `Jumlah: RM${o.total.toFixed(2)}`, `Nama: ${o.name}`, `WhatsApp: ${o.phone}`, ...extra].join('\n');
}

async function notifyTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000) }), signal: ctrl.signal
    });
    clearTimeout(t);
  } catch (e) {
    console.error('[orders] telegram error:', e.message);
  }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const db = getDb();

  if (req.method === 'POST') {
    const b = req.body || {};
    const name = str(b.name, 80);
    const phone = str(b.phone, 20).replace(/[^\d+]/g, '');
    if (name.length < 2) return res.status(400).json({ error: 'Sila isi nama anda.' });
    if (!/^\+?\d{9,15}$/.test(phone)) return res.status(400).json({ error: 'Nombor WhatsApp tidak sah.' });

    const { products } = await loadCatalog(db);
    const priced = priceOrder(b.items, products);
    if (priced.error) return res.status(400).json({ error: priced.error });

    const d = b.details || {};
    const details = {
      device: priced.needs.includes('device') ? str(d.device, 80) : '',
      email: priced.needs.includes('email') ? str(d.email, 120) : '',
      roblox: priced.needs.includes('roblox') ? str(d.roblox, 40) : ''
    };
    if (priced.needs.includes('device') && !details.device) return res.status(400).json({ error: 'Sila nyatakan peranti yang digunakan.' });
    if (priced.needs.includes('email') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email)) return res.status(400).json({ error: 'Sila isi e-mel yang sah.' });
    if (priced.needs.includes('roblox') && !/^[A-Za-z0-9_]{3,20}$/.test(details.roblox)) return res.status(400).json({ error: 'Username Roblox tidak sah.' });

    const order = {
      ref: makeRef(), createdAt: new Date().toISOString(), status: 'baru',
      name, phone, details, lines: priced.lines, total: priced.total
    };
    let saved = false;
    if (db) {
      try {
        await db.collection(COLLECTION).doc(order.ref).create(order);
        saved = true;
      } catch (e) {
        console.error('[orders] save error:', e.message);
      }
    }
    await notifyTelegram(orderText(order));
    return res.status(200).json({ ok: true, saved, ref: order.ref, lines: order.lines, total: order.total });
  }

  if (req.method === 'GET') {
    if (!requireAdmin(req, res)) return;
    if (!db) return res.status(200).json({ orders: [], note: 'Firestore belum dikonfigurasi.' });
    try {
      const snap = await db.collection(COLLECTION).orderBy('createdAt', 'desc').limit(200).get();
      const orders = [];
      snap.forEach(doc => orders.push(doc.data()));
      return res.status(200).json({ orders });
    } catch (e) {
      console.error('[orders] list error:', e.message);
      return res.status(500).json({ error: 'Gagal membaca tempahan.' });
    }
  }

  if (req.method === 'PATCH') {
    if (!requireAdmin(req, res)) return;
    const ref = str(req.body && req.body.ref, 40);
    const status = str(req.body && req.body.status, 20);
    if (!/^SPY-\d{6}-[A-F0-9]{6}$/.test(ref) || !STATUSES.includes(status)) return res.status(400).json({ error: 'Data tidak sah.' });
    if (!db) return res.status(503).json({ error: 'Firestore belum dikonfigurasi.' });
    try {
      await db.collection(COLLECTION).doc(ref).update({ status, updatedAt: new Date().toISOString() });
      return res.status(200).json({ ok: true });
    } catch (e) {
      if (e.code === 5 || /not.?found/i.test(e.message)) return res.status(404).json({ error: 'Tempahan tidak dijumpai.' });
      console.error('[orders] update error:', e.message);
      return res.status(500).json({ error: 'Gagal mengemas kini.' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

module.exports.priceOrder = priceOrder;

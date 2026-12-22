// /api/orders — kedai SPYSTORE by SW2W
// POST  : awam — cipta tempahan baharu. Harga dikira semula di pelayan dari katalog.
// GET   : admin — senarai tempahan terkini.
// PATCH : admin — kemas kini status tempahan.
const { SITE_URL } = require('./_lib/site');
const crypto = require('crypto');
const { getDb } = require('./_lib/firebase');
const { requireAdmin } = require('./_lib/auth');
const { hit, tooMany } = require('./_lib/ratelimit');
const { loadCatalog, unitPrice, regularPrice, promoActive } = require('./_lib/catalog');

const COLLECTION = 'spystore_orders';
const STATUSES = ['baru', 'dibayar', 'selesai', 'batal'];
const str = (v, n) => String(v ?? '').trim().slice(0, n);

const MSG = {
  en: {
    empty: 'Your cart is empty.', tooMany: 'Too many items in one order.', unavailable: 'This product is no longer available.',
    option: p => `Invalid plan for ${p}.`, stock: (p, o) => `${p} (${o}) is out of stock.`, duration: p => `Invalid duration for ${p}.`,
    qty: 'Invalid quantity.', name: 'Please enter your name.', phone: 'Please enter a valid WhatsApp number.',
    device: 'Please tell us which device you will use.', email: 'Please enter a valid email address.', roblox: 'Invalid Roblox username.',
    rate: 'Too many orders from your connection. Please wait a few minutes, or message us on WhatsApp.',
    busy: 'We are receiving a lot of orders right now. Please try again shortly, or message us on WhatsApp.'
  },
  ms: {
    empty: 'Troli anda kosong.', tooMany: 'Terlalu banyak item dalam satu tempahan.', unavailable: 'Produk ini tidak lagi tersedia.',
    option: p => `Pelan untuk ${p} tidak sah.`, stock: (p, o) => `${p} (${o}) kehabisan stok.`, duration: p => `Tempoh untuk ${p} tidak sah.`,
    qty: 'Kuantiti tidak sah.', name: 'Sila isi nama anda.', phone: 'Sila isi nombor WhatsApp yang sah.',
    device: 'Sila nyatakan peranti yang digunakan.', email: 'Sila isi alamat e-mel yang sah.', roblox: 'Username Roblox tidak sah.',
    rate: 'Terlalu banyak tempahan dari sambungan anda. Sila tunggu beberapa minit, atau hubungi kami di WhatsApp.',
    busy: 'Kami sedang menerima banyak tempahan. Sila cuba sebentar lagi, atau hubungi kami di WhatsApp.'
  }
};

// Rujukan pesanan kedai SPYSTORE: "SPY-YYMMDD-XXXXXX". "SW2W-…" (dibuat seketika sebelum ini) masih diterima oleh admin.
const ORDER_REF_RE = /^(SPY|SW2W)-\d{6}-[A-F0-9]{6}$/;

function makeRef() {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: '2-digit', month: '2-digit', day: '2-digit' })
    .format(new Date()).replace(/-/g, '');
  return `SPY-${d}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

// Kira semula setiap baris tempahan. Pulangkan { lines, total, needs } atau { error }.
function priceOrder(items, products, lang = 'en') {
  const M = MSG[lang] || MSG.en;
  if (!Array.isArray(items) || !items.length) return { error: M.empty };
  if (items.length > 15) return { error: M.tooMany };
  const lines = [];
  const needs = new Set();
  for (const it of items) {
    const p = products.find(x => x.id === str(it && it.productId, 40));
    if (!p || p.active === false) return { error: M.unavailable };
    const o = (p.options || []).find(x => x.key === str(it.optionKey, 40));
    if (!o) return { error: M.option(p.short) };
    if (!(o.stock > 0)) return { error: M.stock(p.short, o.label) };
    const hasDur = Array.isArray(p.durations) && p.durations.length > 0;
    const months = hasDur ? Number(it.months) : null;
    if (hasDur && !p.durations.includes(months)) return { error: M.duration(p.short) };
    const qty = Math.floor(Number(it.qty));
    if (!(qty >= 1 && qty <= 10)) return { error: M.qty };
    const unit = unitPrice(p, o, months);
    const regular = regularPrice(p, o, months); // harga tanpa promosi
    if (p.needs) needs.add(p.needs);
    const line = {
      productId: p.id, name: p.short, optionKey: o.key, optionLabel: o.label,
      months, qty, unit, subtotal: Math.round(unit * qty * 100) / 100
    };
    if (promoActive(p) && unit < regular) { line.promo = true; line.regular = regular; }
    lines.push(line);
  }
  const total = Math.round(lines.reduce((s, l) => s + l.subtotal, 0) * 100) / 100;
  return { lines, total, needs: [...needs] };
}

const html = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = n => 'RM' + Number(n).toFixed(2);

// Templat notifikasi Telegram (HTML) untuk admin.
function telegramText(o) {
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(o.createdAt));
  const items = o.lines.map((l, i) => {
    const plan = [l.optionLabel, l.months ? `${l.months} month${l.months > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
    const promo = l.promo ? ` <i>(promo, was ${money(l.regular)})</i>` : '';
    return `${i + 1}. <b>${html(l.name)}</b> — ${html(plan)}${l.qty > 1 ? ` × ${l.qty}` : ''}\n    ${money(l.subtotal)}${promo}`;
  });
  const d = o.details;
  const customer = [
    `Name: ${html(o.name)}`,
    `WhatsApp: <a href="https://wa.me/${o.phone.replace(/\D/g, '')}">+${html(o.phone.replace(/\D/g, ''))}</a>`,
    d.device ? `Device: ${html(d.device)}` : '',
    d.email ? `Email: ${html(d.email)}` : '',
    d.roblox ? `Roblox username: ${html(d.roblox)}` : ''
  ].filter(Boolean);
  return [
    `🛒 <b>SPYSTORE · New order</b>  <code>${html(o.ref)}</code>`,
    `${when} (MYT) · ${o.lang === 'ms' ? 'Malay' : 'English'} site`,
    '',
    '<b>Items</b>',
    ...items,
    '',
    `<b>Total: ${money(o.total)}</b>`,
    '',
    '<b>Customer</b>',
    ...customer,
    '',
    'Status: <b>New</b> — awaiting payment confirmation.',
    `Manage orders: ${SITE_URL}/admin`
  ].filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n').trim();
}

// Hantar ke Telegram. Pulangkan 'sent', 'failed' atau 'off' (tidak ditetapkan) — dan log sebab kegagalan.
async function notifyTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) { console.warn('[orders] telegram: TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID tidak ditetapkan'); return 'off'; }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true }), signal: ctrl.signal
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) {
      console.error(`[orders] telegram gagal: HTTP ${r.status} ${String(j.description || '').slice(0, 200)}`);
      return 'failed';
    }
    return 'sent';
  } catch (e) {
    console.error('[orders] telegram error:', e.name === 'AbortError' ? 'timeout' : e.message);
    return 'failed';
  } finally {
    clearTimeout(t);
  }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const db = getDb();

  if (req.method === 'POST') {
    const b = req.body || {};
    const lang = b.lang === 'ms' ? 'ms' : 'en';
    const M = MSG[lang];
    // Had kadar: 5 tempahan / 10 minit setiap IP, 60 / jam keseluruhan (lindungi Telegram daripada spam)
    const perIp = await hit(db, 'orders', req, { limit: 5, windowSec: 600 });
    if (!perIp.ok) return tooMany(res, perIp.retryAfter, M.rate);
    const all = await hit(db, 'orders', req, { limit: 60, windowSec: 3600, global: true });
    if (!all.ok) return tooMany(res, all.retryAfter, M.busy);
    const name = str(b.name, 80);
    const phone = str(b.phone, 20).replace(/[^\d+]/g, '');
    if (name.length < 2) return res.status(400).json({ error: M.name });
    if (!/^\+?\d{9,15}$/.test(phone)) return res.status(400).json({ error: M.phone });

    const { products } = await loadCatalog(db);
    const priced = priceOrder(b.items, products, lang);
    if (priced.error) return res.status(400).json({ error: priced.error });

    const d = b.details || {};
    const details = {
      device: priced.needs.includes('device') ? str(d.device, 80) : '',
      email: priced.needs.includes('email') ? str(d.email, 120) : '',
      roblox: priced.needs.includes('roblox') ? str(d.roblox, 40) : ''
    };
    if (priced.needs.includes('device') && !details.device) return res.status(400).json({ error: M.device });
    if (priced.needs.includes('email') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email)) return res.status(400).json({ error: M.email });
    if (priced.needs.includes('roblox') && !/^[A-Za-z0-9_]{3,20}$/.test(details.roblox)) return res.status(400).json({ error: M.roblox });

    const order = {
      ref: makeRef(), createdAt: new Date().toISOString(), status: 'baru', lang,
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
    const telegram = await notifyTelegram(telegramText(order));
    if (saved && telegram !== 'sent') {
      // Tanda di /admin supaya tempahan tidak terlepas pandang
      try { await db.collection(COLLECTION).doc(order.ref).update({ telegram }); } catch (e) { console.error('[orders] mark telegram:', e.message); }
    }
    return res.status(200).json({ ok: true, saved, ref: order.ref, createdAt: order.createdAt, lines: order.lines, total: order.total });
  }

  if (req.method === 'GET') {
    if (!(await requireAdmin(req, res))) return;
    if (!db) return res.status(200).json({ orders: [], note: 'Firestore is not configured.' });
    try {
      const snap = await db.collection(COLLECTION).orderBy('createdAt', 'desc').limit(200).get();
      const orders = [];
      snap.forEach(doc => orders.push(doc.data()));
      return res.status(200).json({ orders });
    } catch (e) {
      console.error('[orders] list error:', e.message);
      return res.status(500).json({ error: 'Could not load orders.' });
    }
  }

  if (req.method === 'PATCH') {
    if (!(await requireAdmin(req, res))) return;
    const ref = str(req.body && req.body.ref, 40);
    const status = str(req.body && req.body.status, 20);
    if (!ORDER_REF_RE.test(ref) || !STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid data.' });
    if (!db) return res.status(503).json({ error: 'Firestore is not configured.' });
    try {
      await db.collection(COLLECTION).doc(ref).update({ status, updatedAt: new Date().toISOString() });
      return res.status(200).json({ ok: true });
    } catch (e) {
      if (e.code === 5 || /not.?found/i.test(e.message)) return res.status(404).json({ error: 'Order not found.' });
      console.error('[orders] update error:', e.message);
      return res.status(500).json({ error: 'Update failed.' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

module.exports.priceOrder = priceOrder;
module.exports.telegramText = telegramText;
module.exports.ORDER_REF_RE = ORDER_REF_RE;

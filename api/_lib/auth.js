// Pengesahan kunci admin untuk endpoint sensitif.
// Tetapkan ADMIN_API_KEY (rentetan rawak panjang) di Vercel → Settings → Environment Variables.
// Owner/Admin masukkan kunci ini sekali di laman (menu ☰ → alat admin).
const crypto = require('crypto');
const { getDb } = require('./firebase');
const { hit, tooMany } = require('./ratelimit');

function isAdminRequest(req) {
  const expected = process.env.ADMIN_API_KEY || '';
  const given = String(req.headers['x-admin-key'] || '');
  if (!expected || expected.length < 16 || !given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

// Kunci admin salah 10 kali dalam 15 minit dari IP yang sama → disekat sehingga tempoh tamat.
const FAIL_LIMIT = 10;
const FAIL_WINDOW_SEC = 15 * 60;

async function requireAdmin(req, res) {
  const db = getDb();
  const lock = await hit(db, 'adminfail', req, { limit: FAIL_LIMIT, windowSec: FAIL_WINDOW_SEC, count: false });
  if (!lock.ok) { tooMany(res, lock.retryAfter, 'Too many wrong admin keys. Try again later.'); return false; }
  if (isAdminRequest(req)) return true;
  if (!process.env.ADMIN_API_KEY) console.error('[auth] ADMIN_API_KEY belum ditetapkan — semua permintaan admin ditolak.');
  await hit(db, 'adminfail', req, { limit: FAIL_LIMIT, windowSec: FAIL_WINDOW_SEC });
  res.status(401).json({ error: 'Unauthorized: admin key required.' });
  return false;
}

module.exports = { isAdminRequest, requireAdmin };

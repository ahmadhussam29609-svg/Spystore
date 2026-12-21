// Pengesahan kunci admin untuk endpoint sensitif.
// Tetapkan ADMIN_API_KEY (rentetan rawak panjang) di Vercel → Settings → Environment Variables.
// Owner/Admin masukkan kunci ini sekali di laman (menu ☰ → alat admin).
const crypto = require('crypto');

function isAdminRequest(req) {
  const expected = process.env.ADMIN_API_KEY || '';
  const given = String(req.headers['x-admin-key'] || '');
  if (!expected || expected.length < 16 || !given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function requireAdmin(req, res) {
  if (isAdminRequest(req)) return true;
  if (!process.env.ADMIN_API_KEY) console.error('[auth] ADMIN_API_KEY belum ditetapkan — semua permintaan admin ditolak.');
  res.status(401).json({ error: 'Unauthorized: kunci admin diperlukan.' });
  return false;
}

module.exports = { isAdminRequest, requireAdmin };

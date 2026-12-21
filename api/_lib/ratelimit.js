// Had kadar ringkas untuk endpoint awam.
// Kiraan disimpan dalam Firestore (dikongsi antara semua instance Vercel) dengan sandaran memori.
// IP tidak disimpan: hanya cincangan SHA-256 yang dipotong.
// Firestore: hidupkan dasar TTL pada medan `expireAt` dalam koleksi `spystore_ratelimit`
// supaya dokumen lama dipadam secara automatik (pilihan; tanpa TTL dokumen kekal tetapi kecil).
const crypto = require('crypto');

const COLLECTION = 'spystore_ratelimit';
const memory = new Map();

function clientIp(req) {
  const h = req.headers || {};
  const real = String(h['x-real-ip'] || '').trim();
  if (real) return real;
  const fwd = String(h['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || (req.socket && req.socket.remoteAddress) || 'unknown';
}

const hashKey = s => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);

function memoryHit(id, limit, windowMs, now, count) {
  for (const [k, v] of memory) if (v.reset <= now) memory.delete(k);
  const cur = memory.get(id) || { n: 0, reset: now + windowMs };
  if (count) cur.n += 1;
  memory.set(id, cur);
  return cur.n;
}

// Semak (dan kira, jika count=true) satu permintaan. Pulangkan { ok, retryAfter }.
// global=true: satu kiraan untuk semua pelawat (had keseluruhan).
// Gagal terbuka: jika Firestore bermasalah, guna kiraan memori instance ini.
async function hit(db, bucket, req, { limit, windowSec, count = true, global = false }) {
  const now = Date.now();
  const windowMs = windowSec * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const retryAfter = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000));
  const id = `${bucket}_${global ? 'all' : hashKey(clientIp(req))}_${windowStart}`;
  let n;
  if (db) {
    try {
      const ref = db.collection(COLLECTION).doc(id);
      n = await db.runTransaction(async tx => {
        const snap = await tx.get(ref);
        const cur = snap.exists ? (snap.data().n || 0) : 0;
        if (!count) return cur;
        tx.set(ref, { n: cur + 1, bucket, expireAt: new Date(windowStart + windowMs * 2) });
        return cur + 1;
      });
    } catch (e) {
      console.error('[ratelimit]', bucket, e.message);
      n = undefined;
    }
  }
  if (n === undefined) n = memoryHit(id, limit, windowMs, now, count);
  // count=true: permintaan ke-(limit+1) ditolak. count=false: tolak jika sudah mencapai had.
  return { ok: count ? n <= limit : n < limit, retryAfter };
}

function tooMany(res, retryAfter, message) {
  res.setHeader('Retry-After', String(retryAfter));
  return res.status(429).json({ error: message || 'Too many requests. Please try again later.' });
}

module.exports = { hit, tooMany, clientIp };

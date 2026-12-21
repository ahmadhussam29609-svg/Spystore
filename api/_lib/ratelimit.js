// Had kadar ringkas untuk endpoint awam.
// Kiraan disimpan dalam Firestore (dikongsi antara semua instance Vercel) dengan sandaran memori.
// IP tidak disimpan: hanya cincangan SHA-256 yang dipotong.
// Satu dokumen sahaja bagi setiap pelawat untuk setiap jenis had (digunakan semula; kiraan
// diset semula apabila tetingkap masa baharu bermula). Dokumen pelawat yang tidak kembali
// dipadam sendiri oleh pembersihan berkala di bawah, jadi dasar TTL Firestore tidak diperlukan.
const crypto = require('crypto');

const COLLECTION = 'spystore_ratelimit';
const memory = new Map();
const CLEANUP_CHANCE = 0.02; // ~1 dalam 50 permintaan menjalankan pembersihan
const CLEANUP_BATCH = 100;

// Padam dokumen yang sudah tamat (expireAt telah lepas). Kecil dan jarang; ralat diabaikan.
async function cleanup(db, now) {
  try {
    const snap = await db.collection(COLLECTION).where('expireAt', '<', new Date(now)).limit(CLEANUP_BATCH).get();
    if (snap.empty) return 0;
    const batch = db.batch();
    snap.forEach(d => batch.delete(d.ref));
    await batch.commit();
    return snap.size;
  } catch (e) {
    console.error('[ratelimit] cleanup', e.message);
    return 0;
  }
}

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
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const cur = memory.get(id) || { n: 0, reset: windowStart + windowMs };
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
  const id = `${bucket}_${global ? 'all' : hashKey(clientIp(req))}`;
  let n;
  if (db) {
    try {
      const ref = db.collection(COLLECTION).doc(id);
      n = await db.runTransaction(async tx => {
        const snap = await tx.get(ref);
        const d = snap.exists ? snap.data() : null;
        // Tetingkap lama → mula semula dari 0 (dokumen yang sama digunakan semula).
        const cur = d && d.windowStart === windowStart ? (d.n || 0) : 0;
        if (!count) return cur;
        tx.set(ref, { n: cur + 1, bucket, windowStart, expireAt: new Date(windowStart + windowMs) });
        return cur + 1;
      });
    } catch (e) {
      console.error('[ratelimit]', bucket, e.message);
      n = undefined;
    }
    if (n !== undefined && count && Math.random() < CLEANUP_CHANCE) await cleanup(db, now);
  }
  if (n === undefined) n = memoryHit(id, limit, windowMs, now, count);
  // count=true: permintaan ke-(limit+1) ditolak. count=false: tolak jika sudah mencapai had.
  return { ok: count ? n <= limit : n < limit, retryAfter };
}

function tooMany(res, retryAfter, message) {
  res.setHeader('Retry-After', String(retryAfter));
  return res.status(429).json({ error: message || 'Too many requests. Please try again later.' });
}

module.exports = { hit, tooMany, clientIp, cleanup };

// Kawalan panggilan Movie of the Night, dikongsi oleh semakan Disney+ (providers.js) dan sandaran
// carian (availability.js):
// - Selepas 401, 403 atau 429, SEMUA panggilan baharu dihentikan untuk semua pelawat sehingga tempoh
//   sekatan tamat (bukan hanya untuk carian semasa). Keputusan dalam cache masih digunakan.
// - Kaunter harian Firestore bagi setiap kegunaan.
const COLLECTION = 'spystore_motn_my';
const HOUR_MS = 3600 * 1000;
const BLOCK_MS = { 401: 24 * HOUR_MS, 403: 24 * HOUR_MS, 429: 6 * HOUR_MS };
const STOP_CODES = Object.keys(BLOCK_MS).map(Number);

const dayKeyUTC = now => new Date(now()).toISOString().slice(0, 10);
let memoryUntil = 0; // sandaran apabila tiada pangkalan data

async function isBlocked(db, now = Date.now) {
  if (!db) return memoryUntil > now();
  try {
    const s = await db.collection(COLLECTION).doc('_block').get();
    return s.exists && Number(s.data().until) > now();
  } catch (e) {
    console.error('[motn] block read:', e.message);
    return true; // ragu-ragu: jangan panggil
  }
}

async function block(db, status, now = Date.now) {
  const until = now() + (BLOCK_MS[status] || HOUR_MS);
  if (!db) { memoryUntil = until; return; }
  try {
    await db.collection(COLLECTION).doc('_block').set({ status, until, at: now() });
  } catch (e) { console.error('[motn] block write:', e.message); }
}

// Pulangkan true jika satu panggilan baharu dibenarkan hari ini (dan dikira).
async function takeQuota(db, now, { prefix = '_quota', max }) {
  if (!db) return true;
  const day = dayKeyUTC(now);
  const ref = db.collection(COLLECTION).doc(`${prefix}-${day}`);
  try {
    return await db.runTransaction(async tx => {
      const s = await tx.get(ref);
      const n = s.exists ? Number(s.data().n) || 0 : 0;
      if (n >= max) return false;
      tx.set(ref, { n: n + 1, day, expireAt: new Date(now() + 3 * 24 * HOUR_MS) });
      return true;
    });
  } catch (e) {
    console.error('[motn] quota:', e.message);
    return false; // ragu-ragu: jangan guna kuota
  }
}

module.exports = { COLLECTION, STOP_CODES, isBlocked, block, takeQuota, _reset: () => { memoryUntil = 0; } };

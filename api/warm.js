// /api/warm: pemanas snapshot, dipanggil oleh Vercel Schedules setiap 3 jam (vercel.json).
// Bina semula hanya jika snapshot berumur lebih 2.5 jam (atau dari versi kod lain); kunci Firestore menghalang binaan berganda,
// jadi panggilan awam tidak boleh memaksa binaan tambahan.
const { loadSnapshot, rebuild, isStale } = require('./_lib/home');
const { cacheDb } = require('./_lib/providers');

const WARM_AFTER_MS = 2.5 * 3600 * 1000;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.TMDB_API_KEY) return res.status(200).json({ ok: false, reason: 'no-key' });
  const db = await cacheDb();
  const cur = await loadSnapshot(db);
  if (!isStale(cur, Date.now, WARM_AFTER_MS)) return res.status(200).json({ ok: true, built: false, builtAt: cur.builtAt });
  const snap = await rebuild({ db });
  return res.status(200).json({ ok: true, built: Boolean(snap), stats: snap ? snap.stats : null });
};

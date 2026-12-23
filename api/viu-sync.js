// /api/viu-sync: larian harian indeks Viu (Vercel Schedules, vercel.json).
// Selamat dipanggil awam: sitemap dibaca maksimum sekali sehari, larian dilangkau jika baru berjalan
// (kecuali masih ada slug tertunggak), dan kunci Firestore menghalang larian serentak.
const { getDb } = require('./_lib/firebase');
const { createTmdb } = require('./_lib/home');
const { syncViu } = require('./_lib/viu');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.TMDB_API_KEY) return res.status(200).json({ ok: false, reason: 'no-key' });
  const db = getDb();
  if (!db) return res.status(200).json({ ok: false, reason: 'no-db' });
  try {
    const r = await syncViu({ db, tmdb: createTmdb() });
    return res.status(200).json(r);
  } catch (e) {
    console.error('[viu-sync]', e.message);
    return res.status(200).json({ ok: false, reason: 'error' });
  }
};

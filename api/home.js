// /api/home: snapshot muka depan (trending Malaysia & sedunia, di pawagam, akan datang, poster hero,
// tab platform). Dibina dalam api/_lib/home.js dan disimpan dalam Firestore (spystore_snapshot/home).
const { waitUntil } = require('@vercel/functions');
const { getSnapshot } = require('./_lib/home');
const { cacheDb } = require('./_lib/providers');

module.exports = async (req, res) => {
  if (!process.env.TMDB_API_KEY) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ v: 1, items: {}, tabs: [], platforms: [], my: { byApp: {}, categories: {} }, world: [], cinemas: [], upcoming: { movies: [], tv: [] }, hero: [] });
  }
  try {
    const { snap, stale } = await getSnapshot({ db: await cacheDb(), waitUntil });
    if (!snap) throw new Error('no snapshot');
    // Snapshot lama: cache CDN pendek supaya versi baharu (dibina di latar) cepat sampai.
    res.setHeader('Cache-Control', stale ? 'public, s-maxage=60, stale-while-revalidate=600' : 'public, s-maxage=900, stale-while-revalidate=86400');
    const { stats, ...pub } = snap;
    return res.status(200).json({ ...pub, meta: { builtAt: snap.builtAt, calls: stats && stats.calls, failed: stats && stats.failed, ms: stats && stats.ms } });
  } catch (err) {
    console.error('[home] error:', err.message);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Home data is not available right now.' });
  }
};

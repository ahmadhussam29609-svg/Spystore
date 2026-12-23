// /api/trending: trending Malaysia dalam bentuk lama ({ day, byApp, categories }), dari snapshot
// yang sama dengan /api/home (api/_lib/home.js). Tiada binaan berasingan.
const { waitUntil } = require('@vercel/functions');
const { getSnapshot, expandTrending, todayMY } = require('./_lib/home');
const { cacheDb } = require('./_lib/providers');

module.exports = async (req, res) => {
  const empty = { day: todayMY(), items: [], byApp: {}, categories: {} };
  if (!process.env.TMDB_API_KEY) return res.status(200).json(empty);
  try {
    const { snap, stale } = await getSnapshot({ db: await cacheDb(), waitUntil });
    if (!snap) throw new Error('no snapshot');
    res.setHeader('Cache-Control', stale ? 'public, s-maxage=60, stale-while-revalidate=600' : 'public, s-maxage=900, stale-while-revalidate=86400');
    return res.status(200).json(expandTrending(snap));
  } catch (err) {
    console.error('[trending] error:', err);
    return res.status(500).json(empty);
  }
};

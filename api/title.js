// /title/:key (vercel.json rewrite ke /api/title?key=): halaman satu tajuk.
// Data dari snapshot muka depan jika ada; jika tidak, satu panggilan butiran TMDB. Tiada panggilan Movie of the Night.
const { loadSnapshot, titleItem } = require('./_lib/home');
const { cacheDb } = require('./_lib/providers');
const { hit } = require('./_lib/ratelimit');
const { KEY_RE, renderTitle, renderMessage } = require('./_lib/title-page');

module.exports = async (req, res) => {
  const send = (code, html, cache = 'no-store') => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', cache);
    return res.status(code).send(html);
  };
  const notFound = () => send(404, renderMessage('Title not found', 'Tajuk tidak dijumpai'), 'public, s-maxage=3600');
  const busy = code => send(code, renderMessage('This page is not available right now. Please try again shortly.', 'Halaman ini tidak tersedia buat masa ini. Sila cuba sebentar lagi.'));
  const key = String(req.query.key || '');
  if (!KEY_RE.test(key)) return notFound();
  try {
    const db = await cacheDb();
    const snap = await loadSnapshot(db);
    let item = snap && snap.items && snap.items[key];
    if (!item) {
      if (!process.env.TMDB_API_KEY) return busy(503);
      const rl = await hit(db, 'title', req, { limit: 60, windowSec: 600 });
      if (!rl.ok) { res.setHeader('Retry-After', String(rl.retryAfter)); return busy(429); }
      const r = await titleItem(key, { db });
      if (r.status === 404) return notFound();
      if (!r.item) return busy(503);
      item = r.item;
    }
    return send(200, renderTitle(key, item), 'public, s-maxage=3600, stale-while-revalidate=86400');
  } catch (err) {
    console.error('[title] error:', err.message);
    return busy(503);
  }
};

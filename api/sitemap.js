// /sitemap.xml (vercel.json rewrite): laman utama dan halaman tajuk dari snapshot semasa.
const { loadSnapshot } = require('./_lib/home');
const { cacheDb } = require('./_lib/providers');
const { SITE_URL } = require('./_lib/site');
const { KEY_RE } = require('./_lib/title-page');

function sitemapXml(snap) {
  const urls = [`  <url><loc>${SITE_URL}/</loc>${snap && snap.day ? `<lastmod>${snap.day}</lastmod>` : ''}</url>`];
  for (const [key, it] of Object.entries((snap && snap.items) || {})) {
    // Hanya halaman yang ada jawapan: platform, pawagam atau tarikh akan datang.
    if (KEY_RE.test(key) && ((it.availableApps || []).length || it.inCinemas || it.upcoming)) urls.push(`  <url><loc>${SITE_URL}/title/${key}</loc></url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

module.exports = async (req, res) => {
  const snap = await loadSnapshot(await cacheDb()).catch(() => null);
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', snap ? 'public, s-maxage=3600, stale-while-revalidate=86400' : 'no-store');
  return res.status(200).send(sitemapXml(snap));
};
module.exports._test = { sitemapXml };

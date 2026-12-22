// URL kanonik laman: https://sw2w.vercel.app (dahulu spystore.vercel.app, kini redirect 308 dalam vercel.json kecuali /api/*).
//   index.html  (link canonical, og:url, og:image, twitter:image, JSON-LD "url")
//   sitemap.xml (<loc>), robots.txt (Sitemap:)
// site.webmanifest dan aset lain guna laluan relatif, jadi tidak perlu diubah.
// Boleh ditimpa dengan pemboleh ubah persekitaran SITE_URL tanpa mengubah kod.
const SITE_URL = String(process.env.SITE_URL || 'https://sw2w.vercel.app').replace(/\/+$/, '');

module.exports = { SITE_URL };

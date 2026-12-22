// URL kanonik laman (satu tempat untuk kod JS). Apabila domain bertukar, kemas kini juga:
//   index.html  (link canonical, og:url, og:image, twitter:image, JSON-LD "url")
//   sitemap.xml (<loc>), robots.txt (Sitemap:)
// site.webmanifest dan aset lain guna laluan relatif, jadi tidak perlu diubah.
// Boleh ditimpa dengan pemboleh ubah persekitaran SITE_URL tanpa mengubah kod.
const SITE_URL = String(process.env.SITE_URL || 'https://spystore.vercel.app').replace(/\/+$/, '');

module.exports = { SITE_URL };

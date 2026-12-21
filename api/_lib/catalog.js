// Katalog produk: lalai dari data/catalog.json, boleh ditimpa oleh admin (Firestore).
const DEFAULT = require('../../data/catalog.json');

const DOC_PATH = ['spystore_config', 'catalog_v2'];
const CATEGORIES = ['streaming', 'music', 'creative', 'gaming'];
const NEEDS = ['device', 'email', 'roblox'];

const str = (v, n) => String(v ?? '').trim().slice(0, n);
const money = v => {
  const n = Math.round(Number(v) * 100) / 100;
  return Number.isFinite(n) && n >= 0 && n <= 10000 ? n : null;
};
const int = (v, max) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : 0;
};

const LOGO_PATH = /^\/assets\/[a-zA-Z0-9/_.-]+$/;
const LOGO_DATA = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const MAX_LOGO_CHARS = 60000;      // ~45 KB imej (admin mengecilkan ke 96px sebelum muat naik)
const MAX_CATALOG_CHARS = 900000;  // had dokumen Firestore ialah 1 MB
const MAX_MONTHS = 12;
const mapVal = (m, d, legacy) => (m && typeof m === 'object' && m[d] != null && m[d] !== '') ? m[d] : legacy;
const round2 = n => Math.round(n * 100) / 100;
const slug = (v, n) => String(v ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, n);

function cleanLogo(v) {
  const s = String(v || '');
  if (LOGO_PATH.test(s)) return s;
  if (s.length <= MAX_LOGO_CHARS && LOGO_DATA.test(s)) return s;
  return '';
}

function cleanDate(v) {
  if (!v) return '';
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
}

// Bersihkan katalog dari admin. Pulangkan { products, errors }: errors tidak kosong = jangan simpan.
function sanitizeCatalog(input) {
  const errors = [];
  if (!Array.isArray(input) || !input.length) return { products: null, errors: ['The catalog is empty.'] };
  if (input.length > 50) errors.push('Maximum 50 products.');
  const seen = new Set();
  const out = [];
  input.slice(0, 50).forEach((p, i) => {
    if (!p || typeof p !== 'object') { errors.push(`Product #${i + 1} is invalid.`); return; }
    const name = str(p.name, 80);
    const label = name || `Product #${i + 1}`;
    const id = slug(p.id || name, 40);
    if (!name) errors.push(`${label}: name is required.`);
    if (!id) { errors.push(`${label}: ID is required.`); return; }
    if (seen.has(id)) { errors.push(`${label}: ID "${id}" is used twice.`); return; }
    seen.add(id);

    const durations = [...new Set((Array.isArray(p.durations) ? p.durations : []).map(Number)
      .filter(d => Number.isInteger(d) && d >= 1 && d <= MAX_MONTHS))].sort((a, b) => a - b);
    const options = [];
    const seenOpt = new Set();
    const rawOpts = Array.isArray(p.options) ? p.options.slice(0, 30) : [];
    if (!rawOpts.length) errors.push(`${label}: add at least one plan/package.`);
    rawOpts.forEach((o, j) => {
      const olabel = str(o && o.label, 60);
      const key = (str(o && o.key, 40).replace(/[^a-zA-Z0-9_-]/g, '')) || slug(olabel, 40);
      const where = `${label} → ${olabel || `plan #${j + 1}`}`;
      // Harga 1 bulan wajib jika produk dijual sebulan atau sebagai pakej; jika tidak, ia pilihan
      // (digunakan sebagai harga asas: kosong pada tempoh lain = harga bulanan × bulan).
      const needsBase = !durations.length || durations.includes(1);
      const rawPrice = money(o && o.price);
      const price = rawPrice > 0 ? rawPrice : null;
      if (!olabel) errors.push(`${where}: plan name is required.`);
      if (!key) return;
      if (seenOpt.has(key)) { errors.push(`${where}: duplicate plan.`); return; }
      if (rawPrice === null && o && o.price !== '' && o.price != null && o.price !== 0) { errors.push(`${where}: price is not valid.`); return; }
      if (needsBase && !price) { errors.push(`${where}: price must be more than 0.`); return; }
      seenOpt.add(key);
      const opt = { key, label: olabel || key, stock: int(o.stock, 9999) };
      if (price) opt.price = price;
      const promo = money(o.promo);
      if (promo && price) {
        if (promo >= price) errors.push(`${where}: promo price must be lower than RM${price.toFixed(2)}.`);
        else opt.promo = promo;
      }
      // Harga & promo untuk tempoh 2–12 bulan
      const prices = {}, promos = {};
      let missing = false;
      durations.filter(d => d > 1).forEach(d => {
        const v = money(mapVal(o.prices, d, d === 2 ? o.price2 : null));
        if (v) prices[d] = v;
        const normal = v || (price ? round2(price * d) : null);
        if (!normal) { errors.push(`${where}: enter a price for ${d === 12 ? '1 year' : `${d} months`}.`); missing = true; return; }
        const pv = money(mapVal(o.promos, d, d === 2 ? o.promo2 : null));
        if (pv) {
          if (pv >= normal) errors.push(`${where}: ${d}-month promo price must be lower than RM${normal.toFixed(2)}.`);
          else promos[d] = pv;
        }
      });
      if (missing) return;
      if (Object.keys(prices).length) opt.prices = prices;
      if (Object.keys(promos).length) opt.promos = promos;
      options.push(opt);
    });

    const logo = cleanLogo(p.logo);
    if (p.logo && !logo) errors.push(`${label}: logo image is too large or not supported (use PNG, JPG or WebP).`);

    out.push({
      id,
      name: name || id,
      short: str(p.short, 40) || name.slice(0, 40) || id,
      category: CATEGORIES.includes(p.category) ? p.category : 'streaming',
      logo,
      type: str(p.type, 40),
      needs: NEEDS.includes(p.needs) ? p.needs : null,
      durations,
      active: p.active !== false,
      desc: str(p.desc, 300),
      desc_ms: str(p.desc_ms, 300),
      promoLabel: str(p.promoLabel, 30),
      promoLabel_ms: str(p.promoLabel_ms, 30),
      promoEnds: cleanDate(p.promoEnds),
      options
    });
  });
  if (JSON.stringify(out).length > MAX_CATALOG_CHARS) errors.push('Catalog is too large — use smaller logo images.');
  return { products: out.length ? out : null, errors };
}

async function loadCatalog(db) {
  if (db) {
    try {
      const snap = await db.collection(DOC_PATH[0]).doc(DOC_PATH[1]).get();
      const d = snap.exists ? snap.data() : null;
      if (d && Array.isArray(d.products) && d.products.length) {
        return { products: d.products, source: 'custom', updatedAt: d.updatedAt || null };
      }
    } catch (e) {
      console.error('[catalog] read error:', e.message);
    }
  }
  return { products: DEFAULT.products, source: 'default', updatedAt: null };
}

async function saveCatalog(db, products) {
  const updatedAt = new Date().toISOString();
  await db.collection(DOC_PATH[0]).doc(DOC_PATH[1]).set({ products, updatedAt });
  return updatedAt;
}

const hasPromo = o => !!(o.promo || o.promo2 || (o.promos && Object.keys(o.promos).length));

// Promosi aktif jika ada harga promo dan belum melepasi tarikh tamat (jika ditetapkan).
function promoActive(product, now = Date.now()) {
  if (!product.options || !product.options.some(hasPromo)) return false;
  return !product.promoEnds || now < Date.parse(product.promoEnds);
}

// Harga biasa untuk satu tempoh (price2/promo2 ialah format lama untuk 2 bulan).
function regularPrice(product, option, months) {
  if (!product.durations || !product.durations.length || !months || months === 1) return option.price;
  return mapVal(option.prices, months, months === 2 ? option.price2 : null) || round2(option.price * months);
}

// Harga sebenar untuk satu pilihan & tempoh (pelayan sentiasa kira semula).
function unitPrice(product, option, months, now = Date.now()) {
  const regular = regularPrice(product, option, months);
  if (!promoActive(product, now)) return regular;
  if (!product.durations || !product.durations.length || !months || months === 1) return option.promo || option.price;
  const pm = mapVal(option.promos, months, months === 2 ? option.promo2 : null);
  if (pm) return pm;
  return option.promo ? Math.min(regular, round2(option.promo * months)) : regular;
}

module.exports = { DEFAULT, sanitizeCatalog, loadCatalog, saveCatalog, unitPrice, regularPrice, promoActive, MAX_MONTHS };

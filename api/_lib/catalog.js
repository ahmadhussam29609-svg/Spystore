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

    const durations = (Array.isArray(p.durations) ? p.durations : []).map(Number).filter(d => d === 1 || d === 2);
    const options = [];
    const seenOpt = new Set();
    const rawOpts = Array.isArray(p.options) ? p.options.slice(0, 30) : [];
    if (!rawOpts.length) errors.push(`${label}: add at least one plan/package.`);
    rawOpts.forEach((o, j) => {
      const olabel = str(o && o.label, 60);
      const key = (str(o && o.key, 40).replace(/[^a-zA-Z0-9_-]/g, '')) || slug(olabel, 40);
      const where = `${label} → ${olabel || `plan #${j + 1}`}`;
      const price = money(o && o.price);
      if (!olabel) errors.push(`${where}: plan name is required.`);
      if (!key) return;
      if (seenOpt.has(key)) { errors.push(`${where}: duplicate plan.`); return; }
      if (price === null || price <= 0) { errors.push(`${where}: price must be more than 0.`); return; }
      seenOpt.add(key);
      const opt = { key, label: olabel || key, price, stock: int(o.stock, 9999) };
      const p2 = money(o.price2);
      if (durations.length && p2) opt.price2 = p2;
      const promo = money(o.promo);
      if (promo) {
        if (promo >= price) errors.push(`${where}: promo price must be lower than RM${price.toFixed(2)}.`);
        else opt.promo = promo;
      }
      const promo2 = money(o.promo2);
      if (durations.length && promo2) {
        const normal2 = opt.price2 || Math.round(price * 2 * 100) / 100;
        if (promo2 >= normal2) errors.push(`${where}: 2-month promo price must be lower than RM${normal2.toFixed(2)}.`);
        else opt.promo2 = promo2;
      }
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

// Promosi aktif jika ada harga promo dan belum melepasi tarikh tamat (jika ditetapkan).
function promoActive(product, now = Date.now()) {
  if (!product.options || !product.options.some(o => o.promo || o.promo2)) return false;
  return !product.promoEnds || now < Date.parse(product.promoEnds);
}

// Harga sebenar untuk satu pilihan & tempoh (pelayan sentiasa kira semula).
function unitPrice(product, option, months, now = Date.now()) {
  const promo = promoActive(product, now);
  const base1 = promo && option.promo ? option.promo : option.price;
  if (!product.durations || !product.durations.length || months !== 2) return base1;
  const normal2 = option.price2 || Math.round(option.price * 2 * 100) / 100;
  if (!promo) return normal2;
  if (option.promo2) return option.promo2;
  return Math.min(normal2, Math.round(base1 * 2 * 100) / 100);
}

module.exports = { DEFAULT, sanitizeCatalog, loadCatalog, saveCatalog, unitPrice, promoActive };

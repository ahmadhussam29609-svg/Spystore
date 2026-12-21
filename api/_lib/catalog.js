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

// Bersihkan katalog dari admin supaya hanya medan yang dikenali disimpan.
function sanitizeCatalog(input) {
  if (!Array.isArray(input)) return null;
  const seen = new Set();
  const out = [];
  for (const p of input.slice(0, 50)) {
    if (!p || typeof p !== 'object') continue;
    const id = str(p.id, 40).toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!id || seen.has(id)) continue;
    const options = [];
    const seenOpt = new Set();
    for (const o of (Array.isArray(p.options) ? p.options : []).slice(0, 30)) {
      const key = str(o && o.key, 40).replace(/[^a-zA-Z0-9_-]/g, '');
      const price = money(o && o.price);
      if (!key || seenOpt.has(key) || price === null) continue;
      seenOpt.add(key);
      const opt = { key, label: str(o.label, 60) || key, price, stock: int(o.stock, 9999) };
      const p2 = money(o.price2);
      if (p2) opt.price2 = p2;
      options.push(opt);
    }
    if (!options.length) continue;
    seen.add(id);
    out.push({
      id,
      name: str(p.name, 80) || id,
      short: str(p.short, 40) || str(p.name, 40) || id,
      category: CATEGORIES.includes(p.category) ? p.category : 'streaming',
      logo: /^\/assets\/[a-zA-Z0-9/_.-]+$/.test(String(p.logo || '')) ? p.logo : '',
      type: str(p.type, 40),
      needs: NEEDS.includes(p.needs) ? p.needs : null,
      durations: (Array.isArray(p.durations) ? p.durations : []).map(Number).filter(d => d === 1 || d === 2),
      active: p.active !== false,
      desc: str(p.desc, 300),
      desc_ms: str(p.desc_ms, 300),
      options
    });
  }
  return out.length ? out : null;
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

// Harga sebenar untuk satu pilihan & tempoh (pelayan sentiasa kira semula).
function unitPrice(product, option, months) {
  if (!product.durations || !product.durations.length) return option.price;
  if (months === 2) return option.price2 || Math.round(option.price * 2 * 100) / 100;
  return option.price;
}

module.exports = { DEFAULT, sanitizeCatalog, loadCatalog, saveCatalog, unitPrice };

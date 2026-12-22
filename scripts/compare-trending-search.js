#!/usr/bin/env node
// Bandingkan availableApps tajuk trending teratas dengan /api/search-title untuk tajuk yang sama.
// Guna: node scripts/compare-trending-search.js https://spystore.vercel.app [bilangan=10]
// Had kadar carian ialah 30 / 10 minit setiap IP, jadi skrip ini membuat paling banyak 10 carian
// dengan jeda antara setiap satu.
const sig = apps => (apps || []).map(a => `${a.id}${a.estimated ? '~' : ''}`).join(',') || '(tiada)';
const keyOf = it => `${it.mediaType === 'SERIES' ? 'tv' : 'movie'}-${it.id}`;

// Senarai unik tajuk trending (All platforms dahulu, kemudian setiap aplikasi).
function topTrending(trending, n = 10) {
  const out = [];
  const seen = new Set();
  const lists = [trending.categories && trending.categories.new_in,
    ...Object.values(trending.byApp || {}).map(a => a.all)];
  for (const list of lists) for (const it of list || []) {
    const k = keyOf(it);
    if (!seen.has(k) && out.length < n) { seen.add(k); out.push(it); }
  }
  return out;
}

// searchById: { 'movie-123': itemDariCarian | null }
function compare(items, searchById) {
  return items.map(it => {
    const k = keyOf(it);
    const s = searchById[k];
    const trend = sig(it.availableApps);
    const search = s ? sig(s.availableApps) : 'TIDAK DIJUMPAI';
    return { key: k, title: it.title, trending: trend, search, same: Boolean(s) && trend === search };
  });
}

async function main() {
  const base = String(process.argv[2] || '').replace(/\/$/, '');
  const n = Math.min(10, Number(process.argv[3]) || 10);
  if (!/^https?:\/\//.test(base)) {
    console.error('Guna: node scripts/compare-trending-search.js https://spystore.vercel.app [bilangan]');
    process.exit(2);
  }
  const trending = await (await fetch(`${base}/api/trending`)).json();
  const items = topTrending(trending, n);
  const searchById = {};
  for (const it of items) {
    const r = await fetch(`${base}/api/search-title?q=${encodeURIComponent(it.title)}`);
    if (r.status === 429) { console.error('Had kadar carian dicapai; cuba lagi selepas 10 minit.'); break; }
    const j = await r.json();
    const id = `${it.mediaType === 'SERIES' ? 'tv' : 'movie'}-${it.id}`;
    searchById[id] = (j.items || []).find(x => x.id === id) || null;
    await new Promise(res => setTimeout(res, 1500));
  }
  const rows = compare(items, searchById);
  console.table(rows);
  const bad = rows.filter(r => !r.same);
  console.log(bad.length ? `${bad.length} tajuk berbeza.` : 'Semua sama.');
  process.exit(bad.length ? 1 : 0);
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(2); });
module.exports = { topTrending, compare, sig };

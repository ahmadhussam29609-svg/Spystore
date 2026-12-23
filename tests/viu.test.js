// Indeks Viu Malaysia dari sitemap rasmi: slug -> tajuk, normalisasi, pendua, padanan tepat, larian berperingkat.
const test = require('node:test');
const assert = require('node:assert');
const viu = require('../api/_lib/viu');
const { memdb } = require('./helpers/memdb');

const U = (lang, id, slug) => `https://www.viu.com/ott/my/${lang}/vod/${id}/${slug}`;

test('slug -> tajuk: sempang jadi jarak, buang awalan "iQIYI Original", tahun di hujung dan "Season N"', () => {
  assert.strictEqual(viu.slugInfo(U('en', 1, 'iQIYI-Original-Mr-BAD')).title, 'Mr BAD');
  assert.strictEqual(viu.slugInfo(U('en', 2, 'Hangout-with-Yoo-2025')).title, 'Hangout with Yoo');
  assert.strictEqual(viu.slugInfo(U('en', 3, '2-Days-1-Night-Season-4-2026')).title, '2 Days 1 Night');
  const d = viu.slugInfo(U('en', 4, 'Dazzling-%E8%80%80%E7%9C%BC'));
  assert.strictEqual(d.title, 'Dazzling');
  assert.strictEqual(d.alt, '耀眼');
  assert.strictEqual(viu.slugInfo(U('ms', 5, 'Queen-Woo-Censored-Version')).title, 'Queen Woo');
  // bukan tajuk: treler, bahan bonus, pakej
  for (const s of ['Trailer-Cold-Eyes', 'Treler-Fresh-Off-The-Sea-3', 'Space-Rice-Cake-Trailer', 'Bite-Me-Sweet-Bonus-Videos', 'Viu-iQIYI-Bundle']) {
    assert.ok(viu.slugInfo(U('en', 6, s)).trailer, s);
  }
  assert.strictEqual(viu.slugInfo('https://www.viu.com/ott/sg/en/vod/1/X'), null); // bukan Malaysia
});

test('normalisasi dan pendua: EN diutamakan, lastmod terkini, satu entri setiap tajuk', () => {
  assert.strictEqual(viu.normTitle("Mom's Diary"), viu.normTitle('Moms-Diary'.replace('-', ' ')));
  assert.strictEqual(viu.normTitle('KHUN:SA'), 'khunsa');
  const entries = viu.dedupeEntries([
    { loc: U('ms', 10, 'My-Show-2026'), lastmod: '2026-12-01' },
    { loc: U('en', 11, 'My-Show'), lastmod: '2026-11-01' },
    { loc: U('en', 12, 'My-Show-2026'), lastmod: '2026-12-20' },
    { loc: U('en', 13, 'Trailer-My-Show'), lastmod: '2026-12-21' },
    { loc: U('ms', 14, 'Other'), lastmod: '2026-10-01' }
  ]);
  assert.strictEqual(entries.length, 2);
  const my = entries.find(e => e.key === 'myshow');
  assert.strictEqual(my.lang, 'en');
  assert.match(my.url, /\/en\/vod\/11\//);
  assert.strictEqual(my.lastmod, '2026-12-20');
  assert.strictEqual(my.urls, 3);
});

const R = (type, id, title, popularity = 1, extra = {}) => ({ media_type: type, id, [type === 'tv' ? 'name' : 'title']: title, popularity, ...extra });
const fakeTmdb = byQuery => ({ stats: { calls: 0 }, async get(path, p) { this.stats.calls++; return { results: byQuery[p.query] || [] }; } });

test('padanan TEPAT sahaja: satu => high, beberapa => medium (paling popular), tiada => unmatched', async () => {
  const tmdb = fakeTmdb({
    'Mr BAD': [R('tv', 1, 'Mr. Bad Guy', 50), R('tv', 2, 'Mr. BAD', 3)],
    'Running Man': [R('tv', 3, 'Running Man', 600, { first_air_date: '2010-07-11' }), R('tv', 4, 'Running Man', 5), R('movie', 5, 'The Running Man', 90)],
    'Nope': [R('tv', 6, 'Nope Nope', 9)],
    'Dazzling': [R('tv', 7, 'Dazzling', 20), R('tv', 8, 'Dazzling', 2, { original_name: '耀眼' })]
  });
  const one = await viu.matchEntry(tmdb, { key: 'mrbad', title: 'Mr BAD', alt: '', urls: 5 });
  assert.deepStrictEqual([one.tmdbKey, one.confidence], ['tv-2', 'high']);
  const many = await viu.matchEntry(tmdb, { key: 'runningman', title: 'Running Man', alt: '', urls: 5 });
  assert.deepStrictEqual([many.tmdbKey, many.confidence, many.refDate], ['tv-3', 'medium', '2010-07-11']);
  const none = await viu.matchEntry(tmdb, { key: 'nope', title: 'Nope', alt: '' });
  assert.deepStrictEqual([none.tmdbKey, none.confidence], [null, 'unmatched']);
  // tajuk asal (Cina dari slug) memilih padanan khusus
  const alt = await viu.matchEntry(tmdb, { key: 'dazzling', title: 'Dazzling', alt: '耀眼', urls: 5 });
  assert.deepStrictEqual([alt.tmdbKey, alt.confidence], ['tv-8', 'high']);
});

test('tajuk bersiri (banyak URL episod) tidak dipadankan dengan filem bernama sama; "Taxi Driver 3" -> siri asas', async () => {
  const tmdb = fakeTmdb({ 'The Killer': [R('movie', 1, 'The Killer', 9)], 'Taxi Driver 3': [], 'Taxi Driver': [R('movie', 2, 'Taxi Driver', 40), R('tv', 3, 'Taxi Driver', 30)] });
  const a = await viu.matchEntry(tmdb, { key: 'thekiller', title: 'The Killer', alt: '', urls: 16 });
  assert.strictEqual(a.confidence, 'unmatched');
  const b = await viu.matchEntry(tmdb, { key: 'thekiller', title: 'The Killer', alt: '', urls: 1 });
  assert.strictEqual(b.tmdbKey, 'movie-1');
  const c = await viu.matchEntry(tmdb, { key: 'taxidriver3', title: 'Taxi Driver 3', alt: '', urls: 16 });
  assert.deepStrictEqual([c.tmdbKey, c.confidence], ['tv-3', 'high']);
});

test('robots.txt dihormati', () => {
  const rules = viu.parseRobots('User-agent: *\nDisallow: /api/container/\nDisallow: /*keyword=*\nAllow: /\n\nUser-agent: OtherBot\nDisallow: /');
  assert.ok(viu.robotsAllows(rules, '/site-sitemap/sitemapindex.xml'));
  assert.ok(viu.robotsAllows(rules, '/ott/my/v1/sitemap/my-en-vod-01.xml'));
  assert.ok(!viu.robotsAllows(rules, '/api/container/load'));
  assert.ok(!viu.robotsAllows(rules, '/ott/my/search?keyword=abc'));
  const own = viu.parseRobots('User-agent: *\nAllow: /\nUser-agent: SW2W-bot\nDisallow: /');
  assert.ok(!viu.robotsAllows(own, '/site-sitemap/sitemapindex.xml'));
});

// Sitemap tiruan: N tajuk, 2 bahasa.
function fakeViu(n, { robots = 'User-agent: *\nAllow: /' } = {}) {
  const urls = lang => Array.from({ length: n }, (_, i) => `<url><loc>${U(lang, i, `Show-${i}`)}</loc><lastmod>2026-12-01</lastmod></url>`).join('');
  const files = {
    '/robots.txt': robots,
    '/site-sitemap/sitemapindex.xml': '<sitemapindex><sitemap><loc>https://www.viu.com/ott/my/v1/sitemap/my-en-vod-01.xml</loc></sitemap><sitemap><loc>https://www.viu.com/ott/my/v1/sitemap/my-ms-vod-01.xml</loc></sitemap><sitemap><loc>https://www.viu.com/ott/sg/v1/sitemap/sg-en-vod-01.xml</loc></sitemap></sitemapindex>',
    '/ott/my/v1/sitemap/my-en-vod-01.xml': `<urlset>${urls('en')}</urlset>`,
    '/ott/my/v1/sitemap/my-ms-vod-01.xml': `<urlset>${urls('ms')}</urlset>`
  };
  const f = async (url, opts) => {
    f.calls.push(url);
    assert.strictEqual(opts.headers['User-Agent'], 'SW2W-bot/1.0 (+https://sw2w.vercel.app)');
    const body = files[new URL(url).pathname];
    return body === undefined ? { ok: false, status: 404 } : { ok: true, status: 200, text: async () => body };
  };
  f.calls = [];
  return f;
}
const numberedTmdb = () => ({ stats: { calls: 0 }, async get(path, p) {
  this.stats.calls++;
  const n = Number(String(p.query).split(' ')[1]);
  return { results: n % 10 === 0 ? [] : [R('tv', 1000 + n, `Show ${n}`, n)] }; // setiap ke-10 tiada padanan
} });

test('larian berperingkat: maksimum 300 slug BAHARU setiap larian; sitemap sekali sehari; indeks padat', async () => {
  const db = memdb();
  let t = Date.parse('2026-12-23T03:00:00Z');
  const now = () => t;
  const fetchImpl = fakeViu(350);
  const r1 = await viu.syncViu({ db, tmdb: numberedTmdb(), fetchImpl, now });
  assert.strictEqual(r1.stats.matchedThisRun, 300);
  assert.strictEqual(r1.stats.pending, 50);
  assert.strictEqual(fetchImpl.calls.length, 4); // robots + index + 2 fail MY (fail SG diabaikan)
  assert.ok(fetchImpl.calls.every(u => !/sg-en/.test(u)));
  // larian seterusnya hari yang sama: baki 50, TIADA permintaan sitemap baharu
  t += 60 * 1000;
  const r2 = await viu.syncViu({ db, tmdb: numberedTmdb(), fetchImpl, now });
  assert.strictEqual(r2.stats.matchedThisRun, 50);
  assert.strictEqual(fetchImpl.calls.length, 4);
  assert.deepStrictEqual([r2.stats.titles, r2.stats.high, r2.stats.unmatched], [350, 315, 35]);
  const idx = (await db.collection(viu.INDEX_COLLECTION).doc('all').get()).data();
  assert.deepStrictEqual(idx.map['tv-1001'], { url: U('en', 1, 'Show-1'), confidence: 'high', p: 1, m: '2026-12-01', d: '' });
  assert.strictEqual(Object.keys(idx.map).length, 315);
  const doc = (await db.collection(viu.MAP_COLLECTION).doc('show1').get()).data();
  for (const k of ['tmdbKey', 'confidence', 'url', 'title', 'popularity', 'refDate', 'posterPath', 'checkedAt']) assert.ok(k in doc, k);
  // larian ketiga terlalu awal: dilangkau
  t += 60 * 1000;
  assert.strictEqual((await viu.syncViu({ db, tmdb: numberedTmdb(), fetchImpl, now })).skipped, 'recent');
  // esok: sitemap dibaca semula (sekali), 'unmatched' BELUM disemak semula (mingguan)
  t += 24 * 3600 * 1000;
  const r4 = await viu.syncViu({ db, tmdb: numberedTmdb(), fetchImpl, now });
  assert.strictEqual(fetchImpl.calls.length, 8);
  assert.strictEqual(r4.stats.matchedThisRun, 0);
  // seminggu kemudian: 35 'unmatched' disemak semula
  t += 7 * 24 * 3600 * 1000;
  const r5 = await viu.syncViu({ db, tmdb: numberedTmdb(), fetchImpl, now });
  assert.strictEqual(r5.stats.matchedThisRun, 35);
});

test('robots.txt menyekat sitemap => tiada fail sitemap dibaca', async () => {
  const db = memdb();
  const fetchImpl = fakeViu(3, { robots: 'User-agent: *\nDisallow: /site-sitemap/' });
  await assert.rejects(viu.syncViu({ db, tmdb: numberedTmdb(), fetchImpl, force: true }), /robots/);
  assert.deepStrictEqual(fetchImpl.calls.map(u => new URL(u).pathname), ['/robots.txt']);
});

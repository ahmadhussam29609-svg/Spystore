// Ujian teks yang dilihat pengguna & gaya hero (tanpa pelayar): node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const EM = '\u2014';
const EN = '\u2013';

function i18n() {
  const ctx = { window: {} };
  vm.runInNewContext(read('assets/js/i18n.js'), ctx);
  return ctx.window.SPY_I18N;
}
// Buang komen (komen kod tidak perlu diubah). Cukup untuk fail kami: "//" selepas ruang/awal baris.
const stripJsComments = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const stripHtmlComments = src => src.replace(/<!--[\s\S]*?-->/g, '');
const linesWith = (src, ch) => src.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => l.includes(ch)).map(([n, l]) => `${n}: ${l.trim().slice(0, 120)}`);

test('tiada "—" dalam teks i18n (EN dan BM)', () => {
  const d = i18n();
  for (const lang of ['en', 'ms']) {
    const bad = Object.entries(d[lang]).filter(([, v]) => String(v).includes(EM)).map(([k]) => k);
    assert.deepEqual(bad, [], `${lang}: ${bad.join(', ')}`);
  }
});

test('tiada "—" dalam HTML yang dilihat pengguna (index.html, admin.html, manifest)', () => {
  for (const f of ['index.html', 'admin.html', '404.html', 'site.webmanifest']) {
    assert.deepEqual(linesWith(stripHtmlComments(read(f)), EM), [], f);
  }
});

test('tiada "—" dalam teks UI (app.js, admin.js, API carian & muka depan)', () => {
  for (const f of ['assets/js/app.js', 'assets/js/admin.js', 'api/search-title.js', 'api/home.js', 'api/report.js', 'api/availability.js']) {
    assert.deepEqual(linesWith(stripJsComments(read(f)), EM), [], f);
  }
});

test('tiada kedai: tiada troli, katalog, produk, harga, WhatsApp atau pesanan dalam laman', () => {
  const fs2 = require('fs');
  for (const f of ['api/orders.js', 'api/catalog.js', 'api/_lib/catalog.js', 'data/catalog.json', 'assets/img/spystore-wordmark.webp']) {
    assert.ok(!fs2.existsSync(path.join(root, f)), `${f} sepatutnya dibuang`);
  }
  const html = stripHtmlComments(read('index.html'));
  for (const re of [/id="catalog"/, /cartDrawer/, /productModal/, /data-open-cart/, /data-wa/, /wa-float/, /wa\.me/, /#catalog/, /SPYSTORE shop/]) {
    assert.ok(!re.test(html), `index.html: ${re}`);
  }
  const js = stripJsComments(read('assets/js/app.js'));
  for (const re of [/\/api\/orders/, /\/api\/catalog/, /wa\.me/, /openCart|renderCart|addToCart|submitCheckout|openProduct/, /data-product/, /watch\.subscribe/, /RM'/]) {
    assert.ok(!re.test(js), `app.js: ${re}`);
  }
  const admin = read('admin.html') + read('assets/js/admin.js');
  for (const re of [/ordersView|catalogView|\/api\/orders|\/api\/catalog/]) assert.ok(!re.test(admin), `admin: ${re}`);
  const d = i18n();
  for (const lang of ['en', 'ms']) {
    const bad = Object.keys(d[lang]).filter(k => /^(cart|catalog|price|promo|stock|product|qty|form|err|done|wa)\./.test(k) || k === 'nav.catalog' || k === 'watch.subscribe');
    assert.deepEqual(bad, [], lang);
  }
  // Kunci localStorage spystore_* dan pembersihannya tidak diubah.
  assert.match(read('assets/js/app.js'), /const KEYS = \{ cart: 'spystore_cart_v2', customer: 'spystore_customer_v2', lang: 'spystore_lang', theme: 'spystore_theme', trendScope: 'spystore_trend_scope' \};/);
  assert.match(js, /function cleanupOldStorage\(\)/);
});

test('spystore.vercel.app redirect ke laman utama SW2W (bukan #catalog); /api tidak diredirect', () => {
  const v = JSON.parse(read('vercel.json'));
  const r = v.redirects.filter(x => x.has.some(h => h.type === 'host' && h.value === 'spystore.vercel.app'));
  assert.ok(r.length >= 2);
  assert.ok(r.every(x => !x.destination.includes('#catalog')));
  assert.ok(r.some(x => x.source === '/' && x.destination === 'https://sw2w.vercel.app/'));
  assert.ok(r.some(x => x.source.includes('(?!api')));
});

test('tajuk laman, og:title, twitter:title dan aria-label jenama tanpa "—"; tiada kedai dalam meta', () => {
  const d = i18n();
  assert.equal(d.en['meta.title'], 'SW2W | Where to Watch in Malaysia');
  assert.equal(d.ms['meta.title'], 'SW2W | Where to Watch di Malaysia');
  const html = read('index.html');
  assert.match(html, /<title>SW2W \| Where to Watch in Malaysia<\/title>/);
  assert.match(html, /property="og:title" content="SW2W \| Where to Watch in Malaysia"/);
  assert.match(html, /name="twitter:title" content="SW2W \| Where to Watch in Malaysia"/);
  assert.match(html, /class="brand" aria-label="SW2W \| Where to Watch"/);
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(!/SPYSTORE|subscribe|shop/i.test(head), 'meta/JSON-LD masih menyebut kedai');
  assert.match(html, /name="google-site-verification"/);
});

test('julat nombor guna "-", bukan "–"', () => {
  const d = i18n();
  const range = new RegExp(`\\d\\s*${EN}\\s*\\d`);
  for (const lang of ['en', 'ms']) {
    const bad = Object.entries(d[lang]).filter(([, v]) => range.test(String(v))).map(([k]) => k);
    assert.deepEqual(bad, [], lang);
  }
  for (const f of ['index.html', 'admin.html']) assert.ok(!range.test(stripHtmlComments(read(f))), f);
  assert.ok(!range.test(stripJsComments(read('assets/js/admin.js'))));
});

test('teks luar (sinopsis TMDB) dinormalkan semasa dipaparkan', () => {
  const src = read('assets/js/app.js');
  const m = src.match(/const cleanText = (v => [^\n]+);/);
  assert.ok(m, 'cleanText tidak dijumpai dalam app.js');
  const cleanText = vm.runInNewContext(m[1]);
  assert.equal(cleanText(`A hero returns ${EM} and the city falls.`), 'A hero returns, and the city falls.');
  assert.equal(cleanText(`Love${EM}war`), 'Love, war');
  assert.equal(cleanText(`Episodes 1${EN}8, 2024${EN}2025`), 'Episodes 1-8, 2024-2025');
  assert.equal(cleanText(`Rock ${EN} roll`), `Rock ${EN} roll`); // "–" bukan di antara nombor kekal
  assert.match(src, /const overviewFor = it => cleanText\(/);
});

test('hero: poster statik apabila prefers-reduced-motion; tiada logo lockup; poster hiasan sahaja', () => {
  const css = read('assets/css/style.css');
  assert.match(css, /\.hero-bg\.static \.hero-strip \{ animation: none; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ animation: none !important;/);
  assert.match(css, /\.hero-bg \{[^}]*pointer-events: none/);
  const app = read('assets/js/app.js');
  assert.match(app, /prefers-reduced-motion: reduce\)'\)\.matches;\s*const rows/);
  assert.match(app, /box\.classList\.toggle\('static', reduce\)/);
  assert.match(app, /conn && conn\.saveData\)\) return;/);
  const html = read('index.html');
  assert.match(html, /<div class="hero-bg" id="heroBg" aria-hidden="true"><\/div>/);
  assert.ok(!/hero-lockup|hero-logo/.test(html), 'logo lockup hero sepatutnya dibuang');
  assert.match(html, /class="eyebrow" data-i18n="hero.eyebrow"/);
});

/* ---------- Kontras WCAG AA hero (kes terburuk: poster putih / hitam di bawah lapisan) ---------- */
const hex = h => { const n = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(n.slice(i, i + 2), 16)); };
const lum = rgb => { const c = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const blend = (top, alpha, under) => top.map((v, i) => v * alpha + under[i] * (1 - alpha));

function themeVars(css, dark) {
  const block = dark ? css.slice(css.indexOf('[data-theme="dark"]')) : css;
  const v = name => { const m = block.match(new RegExp(`--${name}:\\s*([^;]+);`)); return m && m[1].trim(); };
  return { text: v('text'), lead: v('hero-lead'), veil: v('hero-veil') };
}

test('kontras tajuk & lead hero memenuhi WCAG AA (4.5:1) dalam mod cerah dan gelap', () => {
  const css = read('assets/css/style.css');
  for (const dark of [false, true]) {
    const { text, lead, veil } = themeVars(css, dark);
    const m = veil.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/);
    const color = [m[1], m[2], m[3]].map(Number);
    const alpha = Number(m[4]);
    assert.equal(color.join(','), dark ? '14,11,26' : '255,255,255');
    assert.ok(dark ? Math.abs(alpha - 0.8) < 0.051 : Math.abs(alpha - 0.85) < 0.051, `alpha ${alpha}`);
    for (const under of [[255, 255, 255], [0, 0, 0], [200, 30, 30], [20, 60, 200]]) {
      const bg = blend(color, alpha, under);
      for (const [name, c] of [['tajuk', text], ['lead', lead]]) {
        const r = ratio(hex(c), bg);
        assert.ok(r >= 4.5, `${dark ? 'gelap' : 'cerah'} ${name} di atas poster ${under}: ${r.toFixed(2)}:1`);
      }
    }
  }
});

test('teks baharu (trending sedunia, pawagam, akan datang, treler) ada dalam BM dan EN', () => {
  const d = i18n();
  const keys = ['trending.titleWorld', 'trending.scopeMY', 'trending.scopeWorld', 'badge.cinema',
    'cinema.title', 'cinema.date', 'upcoming.title', 'upcoming.movies', 'upcoming.series', 'upcoming.date',
    'title.trailer', 'title.notYet', 'cat.all'];
  for (const k of keys) {
    assert.ok(d.en[k], `en ${k}`);
    assert.ok(d.ms[k], `ms ${k}`);
  }
  assert.equal(d.ms['trending.title'], 'Trending di Malaysia');
  assert.equal(d.ms['trending.titleWorld'], 'Trending Sedunia');
  assert.equal(d.ms['trending.subAllTime'], undefined);
  assert.equal(d.ms['trending.subCrunchyroll'], undefined);
  // Lencana "Belum ada di Malaysia" dibuang sepenuhnya (trending hanya tajuk yang tersedia)
  assert.equal(d.ms['trending.notInMY'], undefined);
  assert.equal(d.en['trending.notInMY'], undefined);
  assert.ok(!/notInMY|muted-flag/.test(read('assets/js/app.js')));
  assert.ok(!/muted-flag/.test(read('assets/css/style.css')));
  assert.equal(d.ms['badge.cinema'], 'Di pawagam');
  assert.equal(d.ms['upcoming.date'], 'Tayang {date}');
  assert.equal(d.ms['title.notYet'], 'Belum tersedia untuk ditonton.');
});

test('pilihan togol trending disimpan dalam localStorage spystore_trend_scope (tidak dipadam oleh pembersihan)', () => {
  const app = read('assets/js/app.js');
  assert.match(app, /trendScope: 'spystore_trend_scope'/);
  assert.match(app, /const KEYS = \{[^}]*trendScope: 'spystore_trend_scope'/);
  assert.match(app, /const keep = new Set\(\[KEYS\.lang, KEYS\.theme, KEYS\.trendScope\]\)/, 'troli dan data pelanggan lama dipadam');
});

test('baris poster: lebar kad tetap (tidak melebar walaupun 1 tajuk), sama untuk trending, pawagam dan akan datang', () => {
  const css = read('assets/css/style.css');
  const rule = (css.match(/\.poster-row\s*\{[^}]*\}/) || [''])[0];
  assert.match(rule, /grid-auto-columns:\s*clamp\(140px,\s*40vw,\s*180px\)/);
  assert.match(rule, /justify-content:\s*start/, 'senarai pendek dijajarkan ke kiri');
  assert.ok(!/minmax\([^)]*1fr\)/.test(rule), 'tiada 1fr: kad tidak boleh melebar');
  // Desktop: 5 kad bagi setiap paparan, lebar dikira dari bekas (bukan dari bilangan kad)
  const desk = (css.match(/@media \(min-width: 1000px\) \{[^@]*?\.poster-row \{[^}]*\}/) || [''])[0];
  assert.match(desk, /container-type:\s*inline-size/);
  assert.match(desk, /grid-auto-columns:\s*calc\(\(100cqi - 4 \* 14px\) \/ 5\)/);
  assert.ok(!/1fr|auto-fit|auto-fill/.test(desk));
  // Semua baris guna kelas yang sama
  const html = read('index.html');
  for (const id of ['trendingRow', 'cinemaRow', 'upcomingRow']) assert.match(html, new RegExp(`id="${id}"[^>]*class="[^"]*poster-row|class="[^"]*poster-row[^"]*"[^>]*id="${id}"`), id);
});

test('cip kategori kosong disembunyikan; tukar platform memilih cip pertama yang ada tajuk', () => {
  const js = read('assets/js/app.js');
  assert.match(js, /const cats = ids\.filter\(id => trendList\(id\)\.length\)/);
  assert.match(js, /state\.trendCat = ids\.find\(id => trendList\(id\)\.length\) \|\| ids\[0\]/);
});

test('sub-tajuk trending: "yang terkini didahulukan" untuk semua tab Malaysia (BM dan EN), tanpa "—"', () => {
  const d = i18n();
  const src = read('assets/js/app.js');
  const body = src.slice(src.indexOf('function trendSubText('), src.indexOf('function renderTrendTabs('));
  const run = (lang, trendApp, world = false) => {
    const t = key => d[lang][key] ?? d.en[key];
    return vm.runInNewContext(`${body}; trendSubText(${world})`, { t, state: { trendApp, home: { my: { byApp: {} } } } });
  };
  assert.equal(d.ms['trending.sub'], 'Tajuk paling popular, yang terkini didahulukan. Dikemas kini setiap hari.');
  assert.equal(d.en['trending.sub'], 'Most popular titles, newest first. Updated daily.');
  for (const lang of ['ms', 'en']) {
    for (const app of ['all', 'netflix', 'crunchyroll', 'zee5']) assert.equal(run(lang, app), d[lang]['trending.sub']);
    assert.equal(run(lang, 'crunchyroll', true), d[lang]['trending.subWorld']);
    assert.ok(!d[lang]['trending.sub'].includes('—'));
  }
  assert.ok(!/usesAllTime/.test(src));
});

test('tiada SPYSTORE yang dilihat pengguna (FAQ dibuang); nama dalaman spystore_* kekal', () => {
  const d = i18n();
  for (const lang of ['en', 'ms']) {
    const bad = Object.entries(d[lang]).filter(([, v]) => /spystore/i.test(String(v))).map(([k]) => k);
    assert.deepEqual(bad, [], lang);
    assert.equal(d[lang]['faq.q5'], undefined);
  }
  const html = stripHtmlComments(read('index.html'));
  assert.doesNotMatch(html.replace(/spystore\.vercel\.app|spystore_\w+/gi, ''), /spystore/i);
  assert.match(read('assets/js/app.js'), /cart: 'spystore_cart_v2'/, 'kunci localStorage tidak diubah');
});

test('footer: atribusi JustWatch (BM dan EN) dengan pautan justwatch.com; TMDB dan Movie of the Night kekal', () => {
  const d = i18n();
  assert.match(d.en['footer.legal'], /Streaming availability data by <a href="https:\/\/www\.justwatch\.com\/" target="_blank" rel="noopener">JustWatch<\/a>/);
  assert.match(d.ms['footer.legal'], /Data ketersediaan penstriman oleh <a href="https:\/\/www\.justwatch\.com\/" target="_blank" rel="noopener">JustWatch<\/a>/);
  for (const lang of ['en', 'ms']) {
    assert.match(d[lang]['footer.legal'], /themoviedb\.org/);
    assert.match(d[lang]['footer.legal'], /movieofthenight\.com/);
  }
});

test('Akan Datang disusun ikut tarikh keluar terdekat; contoh carian dari Trending dengan sandaran statik', () => {
  const app = read('assets/js/app.js');
  assert.match(app, /const upcomingList = \(\) => byRelease\(/);
  const src = app.match(/const byRelease = [\s\S]*?\.map\(x => x\[0\]\);/)[0];
  const byRelease = new Function(src + '; return byRelease;')();
  const out = byRelease([{ t: 'c', releaseMY: '2027-01-04' }, { t: 'x' }, { t: 'a', releaseMY: '2026-12-24' }, { t: 'b', releaseMY: '2026-12-24' }]);
  assert.deepEqual(out.map(x => x.t), ['a', 'b', 'c', 'x']);
  assert.match(app, /trendList\('series', 'all', 'my'\)\.slice\(0, 3\)/);
  assert.match(app, /t\('search\.placeholder'\)/, 'sandaran statik');
  const d = i18n();
  assert.equal(d.en['search.placeholderDyn'], 'e.g. {titles}…');
  assert.equal(d.ms['search.placeholderDyn'], 'Cth: {titles}…');
});

test('bahasa lalai: pilihan tersimpan diutamakan, kemudian navigator.language "ms*" → BM', () => {
  const app = read('assets/js/app.js');
  const m = app.match(/if \(saved === 'ms' \|\| saved === 'my'\) state\.lang = 'ms';[\s\S]*?: 'en';/);
  assert.ok(m, 'logik bahasa lalai');
  const pick = (saved, language) => { const state = {}; const navigator = { language }; new Function('state', 'saved', 'navigator', m[0])(state, saved, navigator); return state.lang; };
  assert.equal(pick(null, 'ms-MY'), 'ms');
  assert.equal(pick(null, 'ms'), 'ms');
  assert.equal(pick(null, 'en-US'), 'en');
  assert.equal(pick(null, 'mss'), 'en');
  assert.equal(pick('en', 'ms-MY'), 'en', 'pilihan tersimpan diutamakan');
  assert.equal(pick('ms', 'en-GB'), 'ms');
  assert.equal(pick(null, ''), 'en');
});

test('tajuk dianimasikan: ruang antara perkataan dipelihara; pencetus hanya bila tajuk dipaparkan', () => {
  const a = read('assets/js/anim.js');
  assert.match(a, /keepSpaces\(split\.words\)/);
  assert.match(a, /if \(!h\.getClientRects\(\)\.length\)/);
  assert.doesNotMatch(a, /gsap\.set\(split\.words/);
});

test('teks statik index.html sama dengan i18n EN (yang dilihat enjin carian sebelum JavaScript)', () => {
  const en = i18n().en;
  const un = x => x.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const found = [...read('index.html').matchAll(/<(\w+)[^>]*\bdata-i18n="([^"]+)"[^>]*>([^<]*)<\/\1>/g)];
  assert.ok(found.length > 30);
  for (const [, , key, text] of found) assert.equal(un(text), en[key], key);
});

test('hasil carian boleh dibuka dengan papan kekunci; dokumen dalaman tidak dihantar ke Vercel', () => {
  assert.match(read('assets/js/app.js'), /<button type="button" class="title-btn" data-result=/);
  const ignore = read('.vercelignore').split('\n');
  for (const p of ['CLAUDE.md', 'assets/brand/', '.github/']) assert.ok(ignore.includes(p), p);
});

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
  for (const f of ['index.html', 'admin.html', 'site.webmanifest']) {
    assert.deepEqual(linesWith(stripHtmlComments(read(f)), EM), [], f);
  }
});

test('tiada "—" dalam templat mesej & teks UI (app.js, admin.js, orders.js, ralat katalog)', () => {
  for (const f of ['assets/js/app.js', 'assets/js/admin.js', 'api/orders.js', 'api/_lib/catalog.js', 'api/catalog.js', 'api/search-title.js', 'api/home.js']) {
    assert.deepEqual(linesWith(stripJsComments(read(f)), EM), [], f);
  }
});

test('mesej WhatsApp & Telegram: pengepala "NEW ORDER | SPYSTORE", tiada "—" dalam baris pesanan', () => {
  const d = i18n();
  assert.equal(d.en['wa.header'], 'NEW ORDER | SPYSTORE');
  assert.equal(d.ms['wa.header'], 'TEMPAHAN BAHARU | SPYSTORE');
  const orders = require('../api/orders');
  const txt = orders.telegramText({
    ref: 'SPY-261223-A1B2C3', createdAt: Date.now(), lang: 'en', total: 30,
    lines: [{ name: 'Netflix', optionLabel: 'Private', months: 1, qty: 2, subtotal: 30 }],
    name: 'Ali', phone: '60123456789', details: { device: 'TV' }
  });
  assert.ok(!txt.includes(EM), txt);
});

test('tajuk laman, og:title, twitter:title dan aria-label jenama tanpa "—"', () => {
  const d = i18n();
  assert.equal(d.en['meta.title'], 'SW2W | Where to Watch in Malaysia · SPYSTORE shop');
  assert.equal(d.ms['meta.title'], 'SW2W | Where to Watch di Malaysia · Kedai SPYSTORE');
  const html = read('index.html');
  assert.match(html, /<title>SW2W \| Where to Watch in Malaysia · SPYSTORE shop<\/title>/);
  assert.match(html, /property="og:title" content="SW2W \| Where to Watch in Malaysia · SPYSTORE shop"/);
  assert.match(html, /name="twitter:title" content="SW2W \| Where to Watch in Malaysia · SPYSTORE shop"/);
  assert.match(html, /class="brand" aria-label="SW2W \| Where to Watch"/);
});

test('julat masa guna "-" (5-15 minit, 3-20 aksara), bukan "–"', () => {
  const d = i18n();
  const range = new RegExp(`\\d\\s*${EN}\\s*\\d`);
  for (const lang of ['en', 'ms']) {
    const bad = Object.entries(d[lang]).filter(([, v]) => range.test(String(v))).map(([k]) => k);
    assert.deepEqual(bad, [], lang);
  }
  for (const f of ['index.html', 'admin.html']) assert.ok(!range.test(stripHtmlComments(read(f))), f);
  assert.ok(!range.test(stripJsComments(read('assets/js/admin.js'))));
  assert.match(d.en['how.s3d'], /5-15 minutes/);
  assert.match(d.ms['feat.2d'], /5-15 minit/);
  assert.match(d.en['err.roblox'], /3-20/);
});

test('teks luar (sinopsis TMDB, deskripsi katalog) dinormalkan semasa dipaparkan', () => {
  const src = read('assets/js/app.js');
  const m = src.match(/const cleanText = (v => [^\n]+);/);
  assert.ok(m, 'cleanText tidak dijumpai dalam app.js');
  const cleanText = vm.runInNewContext(m[1]);
  assert.equal(cleanText(`A hero returns ${EM} and the city falls.`), 'A hero returns, and the city falls.');
  assert.equal(cleanText(`Love${EM}war`), 'Love, war');
  assert.equal(cleanText(`Episodes 1${EN}8, 2024${EN}2025`), 'Episodes 1-8, 2024-2025');
  assert.equal(cleanText(`Rock ${EN} roll`), `Rock ${EN} roll`); // "–" bukan di antara nombor kekal
  assert.match(src, /const overviewFor = it => cleanText\(/);
  assert.match(src, /const descOf = p => cleanText\(/);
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
  const keys = ['trending.titleWorld', 'trending.scopeMY', 'trending.scopeWorld', 'trending.subAllTime', 'badge.cinema',
    'cinema.title', 'cinema.date', 'upcoming.title', 'upcoming.movies', 'upcoming.series', 'upcoming.date',
    'title.trailer', 'title.notYet', 'cat.all'];
  for (const k of keys) {
    assert.ok(d.en[k], `en ${k}`);
    assert.ok(d.ms[k], `ms ${k}`);
  }
  assert.equal(d.ms['trending.title'], 'Trending di Malaysia');
  assert.equal(d.ms['trending.titleWorld'], 'Trending Sedunia');
  assert.equal(d.ms['trending.subAllTime'], 'Tajuk paling popular di {platform} sekarang');
  assert.equal(d.en['trending.subAllTime'], 'Most popular on {platform} right now');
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
  assert.match(app, /const keep = new Set\(Object\.values\(KEYS\)\)/);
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

test('sub-tajuk trending ikut tab: usesAllTime -> "paling popular sekarang", lain kekal 12 bulan (BM dan EN)', () => {
  const d = i18n();
  const src = read('assets/js/app.js');
  const body = src.slice(src.indexOf('function trendSubText('), src.indexOf('function renderTrendTabs('));
  const run = (lang, home, trendApp, world = false) => {
    const t = (key, vars) => { let s = d[lang][key] ?? d.en[key]; if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v); return s; };
    return vm.runInNewContext(`${body}; trendSubText(${world})`, { t, state: { trendApp, home } });
  };
  const home = { my: { byApp: {
    crunchyroll: { label: 'Crunchyroll', usesAllTime: true },
    zee5: { label: 'Zee5', usesAllTime: true },
    netflix: { label: 'Netflix', usesAllTime: false }
  } } };
  assert.equal(run('ms', home, 'crunchyroll'), 'Tajuk paling popular di Crunchyroll sekarang');
  assert.equal(run('en', home, 'crunchyroll'), 'Most popular on Crunchyroll right now');
  assert.equal(run('ms', home, 'zee5'), 'Tajuk paling popular di Zee5 sekarang');
  assert.equal(run('en', home, 'zee5'), 'Most popular on Zee5 right now');
  for (const lang of ['ms', 'en']) {
    assert.equal(run(lang, home, 'netflix'), d[lang]['trending.sub']);
    assert.equal(run(lang, home, 'all'), d[lang]['trending.sub']);
    assert.equal(run(lang, home, 'crunchyroll', true), d[lang]['trending.subWorld']);
  }
  assert.match(d.ms['trending.sub'], /12 bulan/);
  assert.match(d.en['trending.sub'], /12 months/);
});

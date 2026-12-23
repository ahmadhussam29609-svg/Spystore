// Tatal automatik baris poster: fungsi tulen, klon, dan konfigurasi CSS/app.js (tanpa pelayar).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const RA = require('../assets/js/row-autoscroll.js');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('kelajuan ikut tetikus: tengah = 0, hujung = maksimum, simetri kiri dan kanan', () => {
  const W = 1200;
  const zone = RA.edgeZone(W);
  assert.equal(zone, 216); // 18% daripada 1200
  assert.equal(RA.speedAt(W / 2, W), 0);
  assert.equal(RA.speedAt(zone, W), 0, 'sempadan dalam zon kiri');
  assert.equal(RA.speedAt(W - zone, W), 0, 'sempadan dalam zon kanan');
  assert.equal(RA.speedAt(0, W), -RA.EDGE_MAX_SPEED);
  assert.equal(RA.speedAt(W, W), RA.EDGE_MAX_SPEED);
  for (const d of [1, 20, 50, 100, 150, 200]) {
    assert.equal(RA.speedAt(d, W), -RA.speedAt(W - d, W), `simetri pada ${d}px`);
  }
  // Naik secara beransur (kuadratik): separuh zon = suku kelajuan.
  assert.equal(RA.speedAt(W - zone / 2, W), RA.EDGE_MAX_SPEED / 4);
  // Monoton ke arah hujung
  let prev = 0;
  for (let x = W - zone; x <= W; x += 10) { const v = RA.speedAt(x, W); assert.ok(v >= prev); prev = v; }
  assert.equal(RA.speedAt(100, 0), 0, 'lebar 0: tiada gerakan');
});

test('zon tepi: 18% lebar, minimum 80px, maksimum 220px', () => {
  assert.equal(RA.edgeZone(300), 80);
  assert.equal(RA.edgeZone(1000), 180);
  assert.equal(RA.edgeZone(2000), 220);
});

test('fungsi pusingan (wrap) sentiasa dalam [0, lebar set)', () => {
  assert.equal(RA.wrap(0, 1000), 0);
  assert.equal(RA.wrap(999.5, 1000), 999.5);
  assert.equal(RA.wrap(1000, 1000), 0);
  assert.equal(RA.wrap(1234.25, 1000), 234.25);
  assert.equal(RA.wrap(-10, 1000), 990);
  assert.equal(RA.wrap(-2010, 1000), 990);
  assert.equal(RA.wrap(55, 0), 55, 'tiada set: tidak diubah');
});

test('autoplay: hanya bila kad melimpah, autoplay diminta dan tiada reduced motion', () => {
  const base = { autoplay: true, reducedMotion: false, contentWidth: 2000, viewWidth: 1200 };
  assert.equal(RA.shouldAutoplay(base), true);
  assert.equal(RA.shouldAutoplay({ ...base, contentWidth: 1200 }), false, 'kad muat: tiada autoplay');
  assert.equal(RA.shouldAutoplay({ ...base, contentWidth: 900 }), false);
  assert.equal(RA.shouldAutoplay({ ...base, reducedMotion: true }), false, 'reduced motion mematikan autoplay');
  assert.equal(RA.shouldAutoplay({ ...base, autoplay: false }), false, 'Trending: tiada autoplay');
  assert.equal(RA.shouldAutoplay(null), false);
});

test('pemalar kelajuan mudah diubah: autoplay 35 px/s, tepi 900 px/s', () => {
  assert.equal(RA.AUTOPLAY_SPEED, 35);
  assert.equal(RA.EDGE_MAX_SPEED, 900);
});

// DOM tiruan yang kecil: cukup untuk buildClones.
function fakeEl(tag, attrs = {}, kids = []) {
  const el = {
    tagName: tag, attrs: { ...attrs }, children: [], parent: null,
    hasAttribute: n => n in el.attrs, getAttribute: n => (n in el.attrs ? el.attrs[n] : null),
    setAttribute: (n, v) => { el.attrs[n] = String(v); }, removeAttribute: n => { delete el.attrs[n]; },
    appendChild: c => { c.parent = el; el.children.push(c); return c; },
    removeChild: c => { el.children.splice(el.children.indexOf(c), 1); c.parent = null; return c; },
    cloneNode: () => fakeEl(tag, el.attrs, el.children.map(k => k.cloneNode(true))),
    querySelectorAll: () => { const out = []; const walk = n => n.children.forEach(k => { if (k.tagName === 'BUTTON' || k.tagName === 'A') out.push(k); walk(k); }); walk(el); return out; }
  };
  kids.forEach(k => el.appendChild(k));
  return el;
}

test('klon: aria-hidden="true" dan inert (Tab & pembaca skrin melangkau), dibina sekali sahaja', () => {
  const row = fakeEl('DIV', { id: 'cinemaRow' }, [0, 1, 2].map(i => fakeEl('BUTTON', { class: 'poster-card', 'data-i': String(i), id: 'c' + i }, [fakeEl('A', { href: '#' })])));
  assert.equal(RA.buildClones(row), 3);
  assert.equal(row.children.length, 6);
  const clones = row.children.slice(3);
  for (const c of clones) {
    assert.equal(c.getAttribute('aria-hidden'), 'true');
    assert.ok(c.hasAttribute('inert'), 'inert');
    assert.equal(c.getAttribute('tabindex'), '-1');
    assert.ok(c.hasAttribute('data-ras-clone'));
    assert.equal(c.getAttribute('id'), null, 'tiada id pendua');
    assert.equal(c.children[0].getAttribute('tabindex'), '-1', 'pautan dalam klon juga tidak boleh difokus');
  }
  assert.deepEqual(clones.map(c => c.getAttribute('data-i')), ['0', '1', '2'], 'klik klon membuka tajuk yang sama');
  // Bina semula (tukar tab / muat semula data): tiada klon berganda.
  RA.buildClones(row);
  assert.equal(row.children.length, 6);
  assert.ok(row.children.slice(0, 3).every(c => !c.hasAttribute('aria-hidden')), 'kad asal tidak disembunyikan');
});

test('CSS: scroll-snap kekal untuk telefon, dimatikan hanya di desktop (.ras-on); scrollbar disembunyikan di desktop sahaja', () => {
  const css = read('assets/css/style.css');
  assert.match(css, /\.poster-row \{[^}]*scroll-snap-type: x mandatory/, 'baris asal: snap kekal');
  assert.match(css, /\.poster-card \{[^}]*scroll-snap-align: start/, 'kad asal: snap kekal');
  assert.match(css, /\.ras-on > \.poster-row \{[^}]*scroll-snap-type: none[^}]*scrollbar-width: none/);
  assert.match(css, /\.ras-on > \.poster-row::-webkit-scrollbar \{ display: none; \}/);
  // Semua peraturan baharu yang mematikan snap mesti di bawah .ras-on
  const offs = css.split('\n').filter(l => /scroll-snap-type: none|scroll-snap-align: none/.test(l));
  assert.ok(offs.length >= 2 && offs.every(l => l.startsWith('.ras-on')), offs.join('\n'));
});

test('app.js: desktop sahaja (hover + pointer halus); Trending tiada autoplay; Di Pawagam & Akan Datang autoplay', () => {
  const app = read('assets/js/app.js');
  assert.match(app, /matchMedia\('\(hover: hover\) and \(pointer: fine\)'\)/);
  assert.match(app, /\['trendingRow', false, 'row\.trending'\]/);
  assert.match(app, /\['cinemaRow', true, 'row\.cinema'\]/);
  assert.match(app, /\['upcomingRow', true, 'row\.upcoming'\]/);
  assert.match(app, /else RA\.detach\(row\)/, 'bukan desktop: tiada perubahan');
  const html = read('index.html');
  assert.ok(html.indexOf('row-autoscroll.js') < html.indexOf('/assets/js/app.js'), 'modul dimuat sebelum app.js');
});

test('label baharu ada dalam BM dan EN, tanpa "—"', () => {
  const vm = require('vm');
  const ctx = { window: {} };
  vm.runInNewContext(read('assets/js/i18n.js'), ctx);
  const d = ctx.window.SPY_I18N;
  for (const k of ['row.trending', 'row.cinema', 'row.upcoming', 'row.prev', 'row.next']) {
    for (const lang of ['en', 'ms']) {
      assert.ok(d[lang][k], `${lang}.${k}`);
      assert.ok(!d[lang][k].includes('\u2014'), `${lang}.${k}`);
    }
    assert.notEqual(d.en[k], d.ms[k], k);
  }
  assert.ok(!read('assets/js/row-autoscroll.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').includes('\u2014'));
});

test('kabus tepi hanya setinggi poster (tidak menutup tajuk & tarikh kad)', () => {
  const css = read('assets/css/style.css');
  assert.match(css, /\.ras-fade \{[^}]*height: var\(--ras-poster-h/);
  assert.doesNotMatch(css, /\.ras-fade \{[^}]*bottom:/);
  assert.match(read('assets/js/row-autoscroll.js'), /setProperty\('--ras-poster-h'/);
});

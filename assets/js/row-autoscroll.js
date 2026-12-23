/* Tatal automatik baris poster (desktop sahaja: hover + penuding halus).
   API: RowAutoscroll.attach(row, { edgeHover, autoplay, labelKey, t }) dan RowAutoscroll.detach(row).

   A. Tatal ikut kedudukan tetikus: zon tepi kiri/kanan, kelajuan naik secara kuadratik ke hujung.
   B. Bergerak sendiri (autoplay) dengan pusingan tanpa jahitan: set kad diklon sekali di hujung.

   Kenapa transform, bukan scrollLeft: scrollLeft boleh dibundarkan kepada piksel penuh, jadi pada
   35 px/s (kira-kira 0.25 px setiap bingkai di 144Hz) baris bergerak 1px setiap beberapa bingkai
   dan nampak tersentak. translate3d menerima nilai perpuluhan dan dilukis oleh GPU (subpiksel),
   jadi gerakan licin pada semua kadar segar semula. Kedudukan disimpan sebagai nombor perpuluhan.
   Baris tidak lagi menjadi bekas tatal di desktop (overflow: visible); pembalut memotong dengan
   overflow-x: clip, jadi fokus papan kekunci tidak boleh menatal pembalut secara tersembunyi. */
(function (root) {
  'use strict';

  var AUTOPLAY_SPEED = 35;   // px/s: kelajuan gerak sendiri (Di Pawagam, Akan Datang)
  var EDGE_MAX_SPEED = 900;  // px/s: kelajuan maksimum di hujung zon tepi
  var EDGE_RATIO = 0.18;     // lebar zon tepi berbanding lebar baris
  var EDGE_MIN = 80;
  var EDGE_MAX = 220;
  var RESUME_DELAY = 1500;   // ms selepas tetikus keluar / fokus hilang
  var RAMP_MS = 1200;        // ms untuk autoplay naik dari 0 ke kelajuan penuh
  var VEL_SMOOTH = 7;        // pemalar pelicin kelajuan (1/s): berhenti lancar, bukan mengejut
  var STEP_SMOOTH = 9;       // pemalar pelicin untuk butang anak panah dan papan kekunci
  var ARROW_CARDS = 3;

  /* ---------- Fungsi tulen (diuji dalam tests/row-autoscroll.test.js) ---------- */
  function edgeZone(width) {
    return Math.max(EDGE_MIN, Math.min(EDGE_MAX, width * EDGE_RATIO));
  }
  // Kelajuan (px/s) daripada kedudukan tetikus x dalam baris selebar width. Negatif = ke kiri.
  // 0 di sempadan dalam zon, naik secara kuadratik ke max di hujung tepi; simetri kiri dan kanan.
  function speedAt(x, width, max) {
    if (max == null) max = EDGE_MAX_SPEED;
    if (!(width > 0)) return 0;
    var zone = Math.min(edgeZone(width), width / 2);
    var t = 0, dir = 0;
    if (x < zone) { t = (zone - x) / zone; dir = -1; }
    else if (x > width - zone) { t = (x - (width - zone)) / zone; dir = 1; }
    if (!dir) return 0;
    t = Math.max(0, Math.min(1, t));
    return dir * max * t * t;
  }
  // Pusingan: kedudukan sentiasa dalam [0, setWidth).
  function wrap(pos, setWidth) {
    if (!(setWidth > 0)) return pos;
    var r = pos % setWidth;
    return r < 0 ? r + setWidth : r;
  }
  function shouldAutoplay(o) {
    return Boolean(o && o.autoplay && !o.reducedMotion && o.contentWidth > o.viewWidth + 1);
  }
  function smoothstep(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }

  // Klon set kad asal sekali di hujung baris. Klon ialah aria-hidden="true" dan inert: pembaca skrin
  // dan kekunci Tab melangkaunya. inert juga menghalang klik pada klon, jadi klik di atas klon
  // diteruskan kepada kad asal yang sama oleh pendengar klik baris (lihat onCloneClick).
  var FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]';
  function buildClones(row) {
    removeClones(row);
    var originals = Array.prototype.filter.call(row.children, function (c) { return !c.hasAttribute('data-ras-clone'); });
    originals.forEach(function (el) {
      var c = el.cloneNode(true);
      c.setAttribute('data-ras-clone', '');
      c.setAttribute('aria-hidden', 'true');
      c.setAttribute('inert', '');
      c.setAttribute('tabindex', '-1');
      c.removeAttribute('id');
      Array.prototype.forEach.call(c.querySelectorAll(FOCUSABLE), function (f) { f.setAttribute('tabindex', '-1'); });
      row.appendChild(c);
    });
    return originals.length;
  }
  function removeClones(row) {
    Array.prototype.slice.call(row.children).forEach(function (c) { if (c.hasAttribute('data-ras-clone')) row.removeChild(c); });
  }

  /* ---------- Keadaan global: modal, tab tersembunyi, reduced motion ---------- */
  var instances = new Set();
  var globalsReady = false;
  var modalOpen = false;
  var reduceMQ = null;
  function notifyAll() { instances.forEach(function (s) { s.refreshPause(); }); }
  function initGlobals() {
    if (globalsReady || typeof document === 'undefined') return;
    globalsReady = true;
    var checkModal = function () {
      var open = !!document.querySelector('dialog[open]');
      if (open !== modalOpen) { modalOpen = open; notifyAll(); }
    };
    new MutationObserver(checkModal).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    checkModal();
    document.addEventListener('visibilitychange', notifyAll);
    reduceMQ = root.matchMedia('(prefers-reduced-motion: reduce)');
    var onReduce = function () { instances.forEach(function (s) { s.rebuild(); }); };
    if (reduceMQ.addEventListener) reduceMQ.addEventListener('change', onReduce);
  }

  /* ---------- Satu baris ---------- */
  var states = new WeakMap();

  function attach(row, opts) {
    if (!row || states.has(row)) return states.get(row);
    initGlobals();
    opts = opts || {};
    var t = typeof opts.t === 'function' ? opts.t : function (k) { return k; };
    var doc = row.ownerDocument;

    // Pembalut: pemotong + kabus dan anak panah. Dibina sekali; detach() memulihkan semuanya.
    var wrapEl = doc.createElement('div');
    wrapEl.className = 'ras';
    row.parentNode.insertBefore(wrapEl, row);
    wrapEl.appendChild(row);
    var mkSide = function (side) {
      var fade = doc.createElement('div');
      fade.className = 'ras-fade ras-' + side;
      var b = doc.createElement('button');
      b.type = 'button';
      b.className = 'ras-arrow';
      b.tabIndex = -1; // papan kekunci: anak panah kiri/kanan pada baris itu sendiri
      var key = side === 'left' ? 'row.prev' : 'row.next';
      b.setAttribute('data-i18n-aria', key);
      b.setAttribute('aria-label', t(key));
      b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="' +
        (side === 'left' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7') + '" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      fade.appendChild(b);
      wrapEl.appendChild(fade);
      return { fade: fade, btn: b };
    };
    var L = mkSide('left'), R = mkSide('right');

    var prevAttr = {
      tabindex: row.getAttribute('tabindex'), role: row.getAttribute('role'),
      label: row.getAttribute('aria-label'), i18n: row.getAttribute('data-i18n-aria')
    };
    row.setAttribute('tabindex', '0');
    row.setAttribute('role', 'region');
    if (opts.labelKey) {
      row.setAttribute('data-i18n-aria', opts.labelKey);
      row.setAttribute('aria-label', t(opts.labelKey));
    }
    wrapEl.classList.add('ras-on');
    row.scrollLeft = 0;

    var s = {
      pos: 0, vel: 0, remaining: 0,
      viewW: 0, contentW: 0, setW: 0, step: 200, left: 0,
      looping: false, hovering: false, mouseX: 0, focused: false, inView: true,
      paused: true, resumeAt: 0, resumeTimer: 0,
      raf: 0, lastT: 0, canL: null, canR: null, selfMutating: false
    };

    function maxPos() { return Math.max(0, s.contentW - s.viewW); }
    function render() {
      row.style.transform = s.pos ? 'translate3d(' + (-s.pos).toFixed(2) + 'px,0,0)' : '';
      var canL = s.looping || s.pos > 0.5;
      var canR = s.looping || s.pos < maxPos() - 0.5;
      if (canL !== s.canL) { s.canL = canL; wrapEl.classList.toggle('ras-can-left', canL); }
      if (canR !== s.canR) { s.canR = canR; wrapEl.classList.toggle('ras-can-right', canR); }
    }
    function bound() {
      if (s.looping) { s.pos = wrap(s.pos, s.setW); return; }
      var m = maxPos();
      if (s.pos < 0) { s.pos = 0; s.vel = 0; s.remaining = 0; }
      else if (s.pos > m) { s.pos = m; s.vel = 0; s.remaining = 0; }
    }

    // Ukur sekali (dan semula hanya apabila saiz atau kandungan berubah).
    function originalsOf() { return Array.prototype.filter.call(row.children, function (c) { return !c.hasAttribute('data-ras-clone'); }); }
    function measure() {
      var rect = wrapEl.getBoundingClientRect();
      s.left = rect.left;
      s.viewW = rect.width;
      var orig = originalsOf();
      if (!orig.length || orig[0].classList.contains('state')) { s.contentW = 0; s.step = 200; return; }
      var first = orig[0], last = orig[orig.length - 1];
      s.contentW = last.offsetLeft + last.offsetWidth - first.offsetLeft;
      var gap = orig.length > 1 ? orig[1].offsetLeft - first.offsetLeft - first.offsetWidth : 14;
      s.step = first.offsetWidth + gap;
      s.setW = s.contentW + gap;
      // Kabus dan anak panah hanya meliputi poster, bukan tajuk dan tarikh kad.
      var img = first.querySelector('.img-wrap');
      if (img) wrapEl.style.setProperty('--ras-poster-h', img.offsetHeight + 'px');
    }

    // Bina semula: dipanggil apabila kandungan baris dilukis semula (tukar tab, muat semula data,
    // tukar bahasa) atau saiz berubah. Kembali ke kedudukan awal.
    function rebuild(keepPos) {
      s.selfMutating = true;
      removeClones(row);
      measure();
      s.looping = shouldAutoplay({
        autoplay: opts.autoplay, reducedMotion: reduceMQ && reduceMQ.matches,
        contentWidth: s.contentW, viewWidth: s.viewW
      });
      if (s.looping) buildClones(row);
      mo.takeRecords();
      s.selfMutating = false;
      row.classList.toggle('ras-looping', s.looping);
      // Kembali ke awal; autoplay naik semula dari 0 (tiada lompatan kelajuan).
      if (!keepPos) { s.pos = 0; s.vel = 0; s.remaining = 0; s.paused = true; clearTimeout(s.resumeTimer); s.resumeTimer = 0; }
      bound();
      s.canL = s.canR = null;
      render();
      refreshPause(true);
    }

    function autoplayBlocked() {
      return !s.looping || s.hovering || s.focused || modalOpen || doc.hidden || !s.inView;
    }
    // delayed: sambung semula selepas RESUME_DELAY (tetikus keluar / fokus hilang).
    function refreshPause(immediate) {
      var blocked = autoplayBlocked();
      if (blocked) {
        clearTimeout(s.resumeTimer); s.resumeTimer = 0;
        s.paused = true;
        kick();
        return;
      }
      if (!s.paused || s.resumeTimer) return;
      var go = function () { s.resumeTimer = 0; if (autoplayBlocked()) return; s.paused = false; s.resumeAt = now(); kick(); };
      if (immediate) go(); else s.resumeTimer = setTimeout(go, RESUME_DELAY);
    }

    function now() { return root.performance ? root.performance.now() : Date.now(); }
    function kick() { if (!s.raf) { s.lastT = 0; s.raf = root.requestAnimationFrame(frame); } }

    function frame(ts) {
      s.raf = 0;
      var dt = s.lastT ? Math.min(0.05, (ts - s.lastT) / 1000) : 1 / 60; // delta masa: sama di 60Hz dan 144Hz
      s.lastT = ts;
      var target = 0;
      if (s.hovering && opts.edgeHover !== false) target = speedAt(s.mouseX, s.viewW);
      else if (!s.paused) target = AUTOPLAY_SPEED * smoothstep((now() - s.resumeAt) / RAMP_MS);
      if (s.remaining) target = 0; // anak panah / papan kekunci mengambil alih seketika
      s.vel += (target - s.vel) * (1 - Math.exp(-dt * VEL_SMOOTH));
      if (Math.abs(s.vel) < 0.5 && !target) s.vel = 0;
      var move = s.vel * dt;
      if (s.remaining) {
        var m = s.remaining * (1 - Math.exp(-dt * STEP_SMOOTH));
        if (Math.abs(s.remaining - m) < 0.5) m = s.remaining;
        s.remaining -= m;
        move += m;
      }
      s.pos += move;
      bound();
      render();
      // Tiada kerja bila tiada animasi: rAF berhenti sepenuhnya.
      if (s.vel || s.remaining || target || !s.paused) s.raf = root.requestAnimationFrame(frame);
    }

    function stepBy(dir, cards) {
      if (!s.contentW) return;
      var add = dir * s.step * cards;
      if (!s.looping) {
        var dest = Math.max(0, Math.min(maxPos(), s.pos + s.remaining + add));
        s.remaining = dest - s.pos;
      } else s.remaining += add;
      kick();
    }

    /* ---------- Pendengar acara (sekali bagi setiap baris; dibuang oleh detach) ---------- */
    var onMove = function (e) { s.mouseX = e.clientX - s.left; if (!s.hovering) { s.hovering = true; refreshPause(); } kick(); };
    var onEnter = function (e) { s.left = wrapEl.getBoundingClientRect().left; onMove(e); };
    var onLeave = function () { s.hovering = false; refreshPause(); kick(); };
    var onWheel = function (e) {
      // Hanya gerak isyarat mendatar (trackpad, Shift+roda). Roda menegak dibiarkan menatal halaman.
      var dx = e.deltaX, dy = e.deltaY;
      if (e.shiftKey && !dx) { dx = dy; dy = 0; }
      if (!dx || Math.abs(dx) <= Math.abs(dy)) return;
      if (!s.looping && ((dx < 0 && s.pos <= 0) || (dx > 0 && s.pos >= maxPos()))) return;
      e.preventDefault();
      s.pos += dx * (e.deltaMode === 1 ? 16 : 1);
      s.remaining = 0;
      bound(); render();
    };
    var onKey = function (e) {
      if (e.target !== row || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); stepBy(1, 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); stepBy(-1, 1); }
    };
    var onFocusIn = function (e) {
      s.focused = true; refreshPause();
      var card = e.target !== row && e.target.closest && e.target.closest('.poster-card');
      if (card && card.parentNode === row) {
        // Bawa kad yang difokus ke dalam paparan (pembalut tidak boleh ditatal oleh pelayar).
        var cl = card.offsetLeft - (row.firstElementChild ? row.firstElementChild.offsetLeft : 0);
        var dest = s.pos + s.remaining;
        if (cl < dest) dest = cl;
        else if (cl + card.offsetWidth > dest + s.viewW) dest = cl + card.offsetWidth - s.viewW;
        if (!s.looping) dest = Math.max(0, Math.min(maxPos(), dest));
        s.remaining = dest - s.pos;
        kick();
      }
    };
    var onFocusOut = function (e) { if (!wrapEl.contains(e.relatedTarget)) { s.focused = false; refreshPause(); } };
    // Klon inert tidak menerima klik; pelayar menghantar klik kepada baris atau pembalut. Cari klon di bawah
    // penuding (geometri) dan klik kad asal yang sepadan, supaya butiran tajuk dibuka seperti biasa.
    var onCloneClick = function (e) {
      if (!s.looping || (e.target !== row && e.target !== wrapEl)) return;
      var clones = row.querySelectorAll('[data-ras-clone]');
      for (var i = 0; i < clones.length; i++) {
        var r = clones[i].getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
          var orig = originalsOf()[i];
          if (orig) orig.click();
          return;
        }
      }
    };
    var onArrowL = function () { stepBy(-1, ARROW_CARDS); };
    var onArrowR = function () { stepBy(1, ARROW_CARDS); };

    wrapEl.addEventListener('mouseenter', onEnter);
    wrapEl.addEventListener('mousemove', onMove);
    wrapEl.addEventListener('mouseleave', onLeave);
    wrapEl.addEventListener('wheel', onWheel, { passive: false });
    wrapEl.addEventListener('focusin', onFocusIn);
    wrapEl.addEventListener('focusout', onFocusOut);
    row.addEventListener('keydown', onKey);
    wrapEl.addEventListener('click', onCloneClick);
    L.btn.addEventListener('click', onArrowL);
    R.btn.addEventListener('click', onArrowR);

    // Kandungan dilukis semula oleh app.js (innerHTML) → bina semula klon dan kembali ke awal.
    var rebuildQueued = false;
    var mo = new MutationObserver(function () {
      if (s.selfMutating || rebuildQueued) return;
      rebuildQueued = true;
      root.requestAnimationFrame(function () { rebuildQueued = false; if (states.get(row) === s) rebuild(false); });
    });
    mo.observe(row, { childList: true });
    var lastW = -1;
    var ro = new ResizeObserver(function (entries) {
      var w = entries[0].contentRect.width;
      if (w === lastW) return;
      lastW = w;
      rebuild(true);
    });
    ro.observe(wrapEl);
    var io = new IntersectionObserver(function (entries) {
      s.inView = entries[entries.length - 1].isIntersecting;
      refreshPause(true);
    });
    io.observe(wrapEl);

    s.refreshPause = function () { refreshPause(true); };
    s.rebuild = function () { rebuild(false); };
    s.detach = function () {
      instances.delete(s);
      states.delete(row);
      if (s.raf) root.cancelAnimationFrame(s.raf);
      clearTimeout(s.resumeTimer);
      mo.disconnect(); ro.disconnect(); io.disconnect();
      row.removeEventListener('keydown', onKey);
      removeClones(row);
      row.classList.remove('ras-looping');
      row.style.transform = '';
      var restore = function (name, v) { if (v == null) row.removeAttribute(name); else row.setAttribute(name, v); };
      restore('tabindex', prevAttr.tabindex); restore('role', prevAttr.role);
      restore('aria-label', prevAttr.label); restore('data-i18n-aria', prevAttr.i18n);
      wrapEl.parentNode.insertBefore(row, wrapEl);
      wrapEl.remove(); // pendengar pada pembalut dan anak panah hilang bersamanya
    };
    s._debug = function () { return { pos: s.pos, vel: s.vel, looping: s.looping, paused: s.paused, raf: !!s.raf, setW: s.setW, viewW: s.viewW, contentW: s.contentW, inView: s.inView, hovering: s.hovering, focused: s.focused, modalOpen: modalOpen, timer: !!s.resumeTimer }; };

    states.set(row, s);
    instances.add(s);
    rebuild(false);
    return s;
  }

  function detach(row) {
    var s = row && states.get(row);
    if (s) s.detach();
  }
  function stateOf(row) { var s = row && states.get(row); return s ? s._debug() : null; }

  var api = {
    attach: attach, detach: detach, stateOf: stateOf,
    speedAt: speedAt, edgeZone: edgeZone, wrap: wrap, shouldAutoplay: shouldAutoplay, buildClones: buildClones,
    AUTOPLAY_SPEED: AUTOPLAY_SPEED, EDGE_MAX_SPEED: EDGE_MAX_SPEED
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RowAutoscroll = api;
})(typeof window !== 'undefined' ? window : globalThis);

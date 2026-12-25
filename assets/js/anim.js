/* Animasi halus SW2W: tidak mengubah susun atur, warna atau kandungan.
   1. Lenis: tatalan lancar, diselaraskan dengan GSAP ScrollTrigger (satu jam/ticker).
   2. Tajuk h1/h2: muncul perkataan demi perkataan (GSAP SplitText + ScrollTrigger), sekali sahaja.
   3. Kad: muncul berselang (Motion inView + animate), sekali sahaja; hover: naik sedikit, bayang lembut.
   Hanya transform & opacity dianimasikan (tiada anjakan susun atur). Menghormati prefers-reduced-motion. */
(function () {
  'use strict';
  var root = document.documentElement;
  var gsap = window.gsap, ScrollTrigger = window.ScrollTrigger, SplitText = window.SplitText;
  var Lenis = window.Lenis, Motion = window.Motion;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Tiada animasi: pastikan semuanya kelihatan seperti biasa.
  if (!root.classList.contains('anim') || reduce || !gsap || !ScrollTrigger || !SplitText || !Lenis || !Motion) {
    root.classList.remove('anim');
    return;
  }

  // ---- Tetapan gerakan (ease-out, 0.4–0.8 s, 10–30 px) ----
  var EASE_GSAP = 'power3.out';
  var EASE_MOTION = [0.22, 1, 0.36, 1]; // ease-out lembut
  var WORD = { y: 16, duration: 0.6, stagger: 0.06 };
  var CARD = { y: 20, duration: 0.55, stagger: 0.07, maxSteps: 8 };
  var HOVER = { y: -6, duration: 0.4 };

  gsap.registerPlugin(ScrollTrigger, SplitText);
  ScrollTrigger.config({ ignoreMobileResize: true }); // elak kiraan semula bila bar alamat telefon berubah

  // ---------- 1. Lenis + ScrollTrigger ----------
  var lenis = new Lenis({
    autoRaf: false,          // GSAP ticker yang memacu Lenis → satu kitaran bingkai untuk kedua-duanya
    anchors: true,           // pautan #seksyen ditatal lancar (menghormati scroll-padding-top)
    prevent: function (node) { return node.nodeName === 'DIALOG'; } // dialog (troli, modal) guna tatalan asli
    // syncTouch kekal false: sentuhan pada telefon guna tatalan asli (paling lancar)
  });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add(function (time) { lenis.raf(time * 1000); });
  gsap.ticker.lagSmoothing(0);

  // Butiran tajuk dibuka: halaman di belakang tidak menatal (CSS html:has(dialog[open]) mengunci tatalan asli).
  document.querySelectorAll('dialog').forEach(function (d) {
    new MutationObserver(function () { if (d.open) lenis.stop(); else lenis.start(); }).observe(d, { attributes: true, attributeFilter: ['open'] });
  });

  // Kandungan dimuatkan kemudian (katalog, trending) mengubah ketinggian halaman → kira semula pencetus.
  var refreshTimer;
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(function () { ScrollTrigger.refresh(); }, 150);
    }).observe(document.body);
  }

  // ---------- 2. Tajuk: perkataan demi perkataan ----------
  // SplitText kadang-kadang tidak meninggalkan ruang antara perkataan (cth. tajuk dalam seksyen yang
  // masih tersembunyi semasa dipecah: "ComingSoon"). Pastikan ada satu ruang selepas setiap perkataan
  // kecuali yang terakhir. Perkataan ialah inline-block, jadi ruang ini yang memberi jarak.
  function keepSpaces(words) {
    for (var i = 0; i < words.length - 1; i++) {
      var next = words[i].nextSibling;
      var hasSpace = false;
      while (next && next !== words[i + 1]) {
        if (next.nodeType === 3 && /\s/.test(next.nodeValue)) { hasSpace = true; break; }
        next = next.nextSibling;
      }
      if (!hasSpace) words[i].parentNode.insertBefore(document.createTextNode(' '), words[i].nextSibling);
    }
  }
  function setupHeading(h) {
    var split = SplitText.create(h, { type: 'words', wordsClass: 'anim-word', aria: 'auto' });
    keepSpaces(split.words);
    // Keadaan awal dengan gaya inline, BUKAN gsap.set: untuk tajuk dalam seksyen yang masih tersembunyi
    // (display: none), GSAP mengalihkan elemen sementara untuk membaca transform dan ruang antara
    // perkataan hilang ("ComingSoon"). gsap.to di bawah hanya berjalan bila tajuk sudah kelihatan.
    split.words.forEach(function (w) { w.style.opacity = '0'; w.style.visibility = 'hidden'; w.style.transform = 'translate(0px, ' + WORD.y + 'px)'; });
    // Tajuk dalam seksyen tersembunyi (Di Pawagam, Akan Datang sebelum data dimuat) tiada kedudukan:
    // ScrollTrigger akan menganggapnya "sudah masuk" dan GSAP menganimasikan elemen tersembunyi
    // (ruang antara perkataan hilang). Jadi pencetus hanya dibina bila tajuk sudah dipaparkan.
    var st = null, ro = null;
    function arm() {
      if (!h.getClientRects().length) {
        if (!ro && window.ResizeObserver) {
          ro = new ResizeObserver(function () { if (h.getClientRects().length) { ro.disconnect(); ro = null; arm(); } });
          ro.observe(h);
        }
        return;
      }
      st = ScrollTrigger.create({
        trigger: h,
        start: 'top 90%',
        once: true,
        onEnter: function () {
          h.dataset.animPlayed = '1';
          gsap.to(split.words, {
            autoAlpha: 1, y: 0, duration: WORD.duration, ease: EASE_GSAP, stagger: WORD.stagger,
            clearProps: 'transform' // selepas siap, tiada transform tertinggal
          });
        }
      });
    }
    arm();
    // Tukar bahasa menggantikan teks tajuk. Buang label aria lama; jika belum dimainkan, pecah semula.
    var mo = new MutationObserver(function () {
      if (split.words[0] && h.contains(split.words[0])) return; // perubahan oleh SplitText sendiri
      mo.disconnect();
      if (st) st.kill();
      if (ro) { ro.disconnect(); ro = null; }
      // SplitText memulihkan teks LAMA yang disimpannya semasa revert/pecah semula, jadi simpan teks baharu dahulu.
      var text = h.textContent;
      split.revert();
      h.textContent = text;
      h.removeAttribute('aria-label');
      if (!h.dataset.animPlayed) setupHeading(h);
    });
    mo.observe(h, { childList: true });
  }
  document.querySelectorAll('main h1, main h2:not(#searchTitle)').forEach(setupHeading);

  // ---------- 3. Kad: Motion ----------
  var animate = Motion.animate, inView = Motion.inView, hover = Motion.hover;
  var CARD_SEL = '.result, .poster-card, .steps > li, .feature';
  var HOVER_SEL = '.result, .steps > li, .feature, .poster-card';
  var seen = new WeakSet();

  var isSkeleton = function (el) {
    return el.classList.contains('result-skeleton') || !!el.querySelector('.skeleton');
  };
  var cssVar = function (name) { return getComputedStyle(root).getPropertyValue(name).trim(); };

  // Selepas animasi tamat, buang gaya inline supaya CSS kembali mengawal (cth. hover kad).
  // Satu bingkai kemudian, kerana Motion menulis nilai akhirnya pada bingkai terakhir.
  function settle(card) {
    requestAnimationFrame(function () {
      if (card.dataset.animHover) return;           // masih dihover: biar Motion kawal
      card.style.transform = '';
      if (card.dataset.animIn) card.style.opacity = '';
    });
  }

  // Kumpul kad yang masuk ke skrin dalam bingkai yang sama, kemudian mainkan berselang.
  var pending = [], flushQueued = false;
  function queueReveal(el) {
    pending.push(el);
    if (flushQueued) return;
    flushQueued = true;
    requestAnimationFrame(function () {
      flushQueued = false;
      var batch = pending.splice(0).sort(function (a, b) {
        return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
      });
      batch.forEach(function (card, i) {
        var target = card.dataset.animOpacity || '1';
        var delay = Math.min(i, CARD.maxSteps) * CARD.stagger;
        animate(card, { opacity: [0, Number(target)], y: [CARD.y, 0] }, {
          duration: CARD.duration, ease: EASE_MOTION, delay: delay
        });
        // Pemasa, bukan promise: jika hover bermula di tengah animasi, Motion menghentikan
        // animasi y dan promise kemasukan tidak akan selesai.
        setTimeout(function () { card.dataset.animIn = '1'; settle(card); }, (delay + CARD.duration) * 1000 + 50);
      });
    });
  }

  function addHover(card) {
    if (!card.matches(HOVER_SEL)) return;
    // Kad poster tiada latar: bayang diletakkan pada imej.
    var shadowEl = card.classList.contains('poster-card') ? card.querySelector('.img-wrap') : card;
    hover(card, function () { // Motion abaikan sentuhan: tiada "hover melekat" pada telefon
      card.dataset.animHover = '1';
      animate(card, { y: HOVER.y }, { duration: HOVER.duration, ease: EASE_MOTION });
      if (shadowEl) animate(shadowEl, { boxShadow: [cssVar('--shadow-rest'), cssVar('--shadow-soft')] }, { duration: HOVER.duration, ease: EASE_MOTION });
      return function () {
        delete card.dataset.animHover;
        animate(card, { y: 0 }, { duration: HOVER.duration, ease: EASE_MOTION }).then(function () { settle(card); });
        if (shadowEl) animate(shadowEl, { boxShadow: cssVar('--shadow-rest') }, { duration: HOVER.duration, ease: EASE_MOTION }).then(function () {
          requestAnimationFrame(function () { if (!card.dataset.animHover) shadowEl.style.boxShadow = ''; });
        });
      };
    });
  }

  function prepareCard(el) {
    if (seen.has(el) || isSkeleton(el) || el.closest('dialog')) return;
    seen.add(el);
    // Opacity asal dari CSS (cth. kad stok habis = .6). '0' bermakna sedang disembunyikan oleh
    // CSS pra-animasi, bukan nilai sebenar → sasaran 1.
    var target = getComputedStyle(el).opacity;
    if (target !== '1' && target !== '0') el.dataset.animOpacity = target;
    // Keadaan awal ditetapkan sebelum bingkai dilukis (MutationObserver berjalan sebelum lukisan).
    el.style.opacity = '0';
    el.style.transform = 'translateY(' + CARD.y + 'px)';
    addHover(el);
    var row = el.closest('.poster-row');
    if (row) rowReveal(row, el);
    else inView(el, function () { queueReveal(el); }, { amount: 0.15 });
  }

  // Baris poster menatal mendatar: mainkan semua poster sebaik baris kelihatan,
  // supaya poster di luar skrin (kanan) tidak kosong semasa diseret.
  var rows = new WeakMap();
  function rowReveal(row, el) {
    var r = rows.get(row);
    if (!r) {
      r = { visible: false, waiting: [] };
      rows.set(row, r);
      new IntersectionObserver(function (entries) {
        r.visible = entries[entries.length - 1].isIntersecting;
        if (r.visible) r.waiting.splice(0).forEach(queueReveal);
      }, { threshold: 0.1 }).observe(row);
    }
    if (r.visible) queueReveal(el); else r.waiting.push(el);
  }

  function scan(node) {
    if (!(node instanceof Element)) return;
    if (node.matches(CARD_SEL)) prepareCard(node);
    node.querySelectorAll(CARD_SEL).forEach(prepareCard);
  }

  var main = document.getElementById('main') || document.body;
  scan(main);
  // Kad katalog, trending dan hasil carian dijana selepas data dimuatkan.
  new MutationObserver(function (list) {
    list.forEach(function (m) { m.addedNodes.forEach(scan); });
  }).observe(main, { childList: true, subtree: true });

  root.classList.add('anim-ready');
})();

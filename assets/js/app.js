/* SW2W (Where to Watch) — carian & trending "di mana nak tonton", dengan kedai SPYSTORE by SW2W (katalog, troli, pesanan).
   Kunci localStorage spystore_* dikekalkan dengan sengaja (troli, bahasa, tema pelanggan sedia ada). */
(() => {
  'use strict';

  const WA_NUMBER = '60189066291';
  const KEYS = { cart: 'spystore_cart_v2', customer: 'spystore_customer_v2', lang: 'spystore_lang', theme: 'spystore_theme', trendScope: 'spystore_trend_scope' };
  const TREND_CATS = [
    { id: 'series', all: 'tv_my', app: 'series' },
    { id: 'movies', all: 'movie_my', app: 'movies' },
    { id: 'new', all: 'new_in', app: 'newReleases' },
    { id: 'kdrama', all: 'kdrama', app: 'kdrama' },
    { id: 'top', all: 'popcorn', app: 'popcorn' },
    { id: 'exclusive', all: 'only_on', app: 'onlyOn' }
  ];
  // Mod Sedunia: hanya penapis yang masuk akal untuk senarai trending mingguan TMDB.
  const WORLD_CATS = ['all', 'series', 'movies', 'top'];
  const NEEDS = {
    device: { label: 'form.device', ph: 'form.devicePh', hint: 'form.deviceHint', type: 'text' },
    email: { label: 'form.email', ph: 'form.emailPh', hint: 'form.emailHint', type: 'email' },
    roblox: { label: 'form.roblox', ph: 'form.robloxPh', hint: 'form.robloxHint', type: 'text' }
  };

  const state = {
    lang: 'en',
    products: [],
    cart: readJSON(KEYS.cart, []),
    home: null,
    trendScope: 'my',
    trendApp: 'all',
    upType: 'movie',
    trendCat: 'series',
    catalogFilter: 'all',
    results: null,
    lastQuery: '',
    openProduct: null,
    checkoutDone: null
  };

  /* ---------- Utiliti ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rm = n => 'RM' + Number(n || 0).toFixed(2).replace(/\.00$/, '');
  const rm2 = n => 'RM' + Number(n || 0).toFixed(2);
  const round2 = n => Math.round(n * 100) / 100;
  // Teks dari luar (sinopsis TMDB, deskripsi katalog): tiada "—" semasa dipaparkan; julat nombor guna "-".
  const cleanText = v => String(v ?? '').replace(/\s*\u2014\s*/g, ', ').replace(/(\d)\s*\u2013\s*(\d)/g, '$1-$2');

  function t(key, vars) {
    const dict = window.SPY_I18N || {};
    let s = (dict[state.lang] && dict[state.lang][key]) ?? (dict.en && dict.en[key]) ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v);
    return s;
  }
  const monthsLabel = n => n === 12 ? t('product.year') : t(n > 1 ? 'product.months' : 'product.month', { n });

  function readJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* storan penuh/disekat */ }
  }

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  async function getJSON(url) {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  const waLink = text => `https://wa.me/${WA_NUMBER}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
  const openDialog = id => { const d = document.getElementById(id); if (!d.open) d.showModal(); };
  const closeDialog = id => { const d = document.getElementById(id); if (d.open) d.close(); };

  /* ---------- Bahasa & tema ---------- */
  function applyStatic() {
    document.documentElement.lang = state.lang;
    document.title = t('meta.title');
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = t(el.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    document.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
    const lt = $('#langToggle');
    lt.textContent = state.lang === 'en' ? 'BM' : 'EN';
    lt.setAttribute('aria-label', t('lang.switch'));
    lt.title = t('lang.switch');
    updateThemeButton();
    document.querySelectorAll('[data-wa]').forEach(a => { a.href = waLink(t('wa.enquiry')); a.target = '_blank'; a.rel = 'noopener'; });
  }

  function setLang(lang) {
    state.lang = lang === 'ms' ? 'ms' : 'en';
    try { localStorage.setItem(KEYS.lang, state.lang); } catch { /* abaikan */ }
    applyStatic();
    renderCatalogFilter();
    renderCatalog();
    renderTrendTabs();
    renderTrending();
    renderExtraRows();
    renderSuggestions();
    if (state.results) renderResults();
    if ($('#titleModal').open) renderTitle();
    if ($('#cartDrawer').open) { if (state.checkoutDone) renderDone(); else renderCart(); }
    if ($('#productModal').open && state.openProduct) state.openProduct();
  }

  function currentTheme() { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }
  function updateThemeButton() {
    const b = $('#themeToggle');
    const label = t(currentTheme() === 'dark' ? 'theme.light' : 'theme.dark');
    b.setAttribute('aria-label', label);
    b.title = label;
  }
  function toggleTheme() {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem(KEYS.theme, next); } catch { /* abaikan */ }
    updateThemeButton();
  }

  /* ---------- Katalog ---------- */
  const productById = id => state.products.find(p => p.id === id);
  // Rujukan tempahan "SPY-…" (awalan kedai SPYSTORE). Admin juga menerima "SW2W-…" yang dibuat seketika sebelum ini.
  const ORDER_REF_RE = /^(SPY|SW2W)-\d{6}-[A-F0-9]{6}$/;
  // Laman rasmi platform (laman utama sahaja), dipapar bersebelahan butang beli supaya "Tonton di" kekal neutral.
  const APP_HOME = {
    netflix: 'https://www.netflix.com/my/', disney: 'https://www.disneyplus.com/en-my', hbomax: 'https://www.hbomax.com/my/en',
    primevideo: 'https://www.primevideo.com/', viu: 'https://www.viu.com/ott/my/', youtube: 'https://www.youtube.com/premium'
  };
  const appHome = app => APP_HOME[app.id] || APP_HOME[String(app.label || '').toLowerCase().replace(/[^a-z]/g, '')] || (/^https:\/\//.test(app.homepage || '') ? app.homepage : '');
  // Platform tempatan yang TIDAK dijejak automatik: pautan carian rasmi (disahkan dengan curl), atau laman
  // utama jika corak carian tidak dapat disahkan. Lencana teks berwarna, bukan logo rasmi.
  const CHECK_SITES = [
    { id: 'tonton', label: 'Tonton', color: '#E4002B', home: 'https://www.tonton.com.my/' },
    { id: 'sooka', label: 'sooka', color: '#6A1B9A', home: 'https://www.sooka.my/' },
    { id: 'astrogo', label: 'Astro GO', color: '#E6007E', home: 'https://astrogo.astro.com.my/' },
    { id: 'iqiyi', label: 'iQIYI', color: '#00A651', home: 'https://www.iq.com/', search: 'https://www.iq.com/search?query={q}' },
    { id: 'wetv', label: 'WeTV', color: '#FF6A00', home: 'https://wetv.vip/', search: 'https://wetv.vip/en/search/{q}' },
    { id: 'rtmklik', label: 'RTMKlik', color: '#0B3D91', home: 'https://rtmklik.rtm.gov.my/' }
  ];
  const checkUrl = (site, title) => (site.search ? site.search.replace('{q}', encodeURIComponent(title)) : site.home);
  const initials = label => String(label || '?').replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
  const textBadge = (label, color) => `<span class="provider-badge" style="background:${/^#[0-9a-f]{6}$/i.test(color || '') ? color : '#556'}" aria-hidden="true">${esc(initials(label))}</span>`;
  const keyOf = it => (it && (it.key || it.id)) || '';
  // Produk untuk platform tontonan: ID sama dahulu (netflix, disney, ...), kemudian nama pendek produk
  // yang sama dengan nama platform (cth. produk 'viu-premium-lite' dengan nama pendek "Viu").
  const squash = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const productForApp = app => productById(app.id) || state.products.find(p =>
    p.category === 'streaming' && p.active !== false && (squash(p.short) === squash(app.label) || squash(p.short) === squash(app.id)));
  const hasDurations = p => Array.isArray(p.durations) && p.durations.length > 0;
  const inStock = p => p.active !== false && p.options.some(o => o.stock > 0);
  const descOf = p => cleanText((state.lang === 'ms' && p.desc_ms) ? p.desc_ms : p.desc);
  // Sama seperti api/_lib/catalog.js — pelayan tetap kira semula harga semasa tempahan.
  const mapVal = (m, d, legacy) => (m && typeof m === 'object' && m[d] != null && m[d] !== '') ? m[d] : legacy;
  const hasPromo = o => !!(o.promo || o.promo2 || (o.promos && Object.keys(o.promos).length));
  function promoActive(p) {
    if (!p.options.some(hasPromo)) return false;
    return !p.promoEnds || Date.now() < Date.parse(p.promoEnds);
  }
  function regularPrice(p, o, months) {
    if (!hasDurations(p) || !months || months === 1) return o.price;
    return mapVal(o.prices, months, months === 2 ? o.price2 : null) || round2(o.price * months);
  }
  function unitPrice(p, o, months) {
    const regular = regularPrice(p, o, months);
    if (!promoActive(p)) return regular;
    if (!hasDurations(p) || !months || months === 1) return o.promo || o.price;
    const pm = mapVal(o.promos, months, months === 2 ? o.promo2 : null);
    if (pm) return pm;
    return o.promo ? Math.min(regular, round2(o.promo * months)) : regular;
  }
  // Tempoh terpendek yang dijual (tiada minimum: produk boleh dijual 1 tahun sahaja)
  const firstDur = p => hasDurations(p) ? p.durations[0] : null;
  const perLabel = p => { const d = firstDur(p); return !d ? '' : d === 1 ? t('price.perMonth') : `/ ${monthsLabel(d)}`; };
  const minPrice = p => Math.min(...p.options.map(o => unitPrice(p, o, firstDur(p))));
  const minRegular = p => Math.min(...p.options.map(o => regularPrice(p, o, firstDur(p))));
  // Harga dengan harga asal dipotong jika promosi aktif
  function priceHtml(now, was) {
    return now < was ? `<s class="was">${esc(rm(was))}</s> ${esc(rm(now))}` : esc(rm(now));
  }
  function promoBadge(p) {
    if (!promoActive(p)) return '';
    const label = (state.lang === 'ms' && p.promoLabel_ms) ? p.promoLabel_ms : (p.promoLabel || t('promo.badge'));
    const ends = p.promoEnds ? new Intl.DateTimeFormat(state.lang === 'ms' ? 'ms-MY' : 'en-GB', { day: 'numeric', month: 'short' }).format(new Date(p.promoEnds)) : '';
    return `<span class="promo-badge">${esc(label)}</span>${ends ? `<span class="promo-ends">${esc(t('promo.ends', { date: ends }))}</span>` : ''}`;
  }

  async function loadCatalog() {
    try {
      state.products = (await getJSON('/api/catalog')).products;
    } catch {
      try { state.products = (await getJSON('/data/catalog.json')).products; } catch { state.products = []; }
    }
    state.products = state.products.filter(p => p.active !== false);
    // Buang item yang tiada lagi dalam katalog — tetapi jangan kosongkan troli jika katalog gagal dimuat.
    if (state.products.length) {
      state.cart = state.cart.filter(it => {
        const p = productById(it.productId);
        return p && p.options.some(o => o.key === it.optionKey);
      });
      saveCart();
    }
    state.catalogReady = true;
    if ($('#cartDrawer').open) renderCart();
    renderCatalogFilter();
    renderCatalog();
  }

  function renderCatalogFilter() {
    const cats = ['all', ...new Set(state.products.map(p => p.category))];
    $('#catalogFilter').innerHTML = cats.map(c =>
      `<button type="button" class="chip" data-cat="${esc(c)}" aria-pressed="${c === state.catalogFilter}">${esc(t('catalog.' + c))}</button>`).join('');
  }

  function renderCatalog() {
    const list = state.products.filter(p => state.catalogFilter === 'all' || p.category === state.catalogFilter);
    $('#productGrid').innerHTML = list.map(p => {
      const ok = inStock(p);
      return `<button type="button" class="product${ok ? '' : ' disabled'}" data-product="${esc(p.id)}">
        <div class="product-top">
          <img src="${esc(p.logo || '/assets/img/favicon-48.png')}" alt="" width="48" height="48" loading="lazy">
          <div><div class="product-name">${esc(p.name)}</div><div class="tags"><span class="tag">${esc(p.type)}</span>${promoBadge(p)}</div></div>
        </div>
        <p class="product-desc">${esc(descOf(p))}</p>
        <div class="product-foot">
          <span class="price">${(p.options || []).length > 1 || hasDurations(p) ? `<small>${esc(t('price.from'))} </small>` : ''}${priceHtml(minPrice(p), minRegular(p))}${hasDurations(p) ? `<small> ${esc(perLabel(p))}</small>` : ''}</span>
          <span class="stock${ok ? '' : ' out'}">${esc(t(ok ? 'stock.in' : 'stock.out'))}</span>
        </div>
      </button>`;
    }).join('');
  }

  /* ---------- Modal produk ---------- */
  function openProduct(id) {
    const p = productById(id);
    if (!p) return;
    const firstOpt = p.options.find(o => o.stock > 0) || p.options[0];
    const sel = { optionKey: firstOpt.key, months: hasDurations(p) ? p.durations[0] : null, qty: 1 };
    const body = $('#productModalBody');

    const render = () => {
      const o = p.options.find(x => x.key === sel.optionKey);
      const unit = unitPrice(p, o, sel.months);
      const ok = o.stock > 0;
      const perMo = hasDurations(p) ? ` ${perLabel(p)}` : '';
      body.innerHTML = `
        <button type="button" class="icon-btn modal-close" data-close aria-label="${esc(t('close'))}">✕</button>
        <div class="product-top">
          <img src="${esc(p.logo || '/assets/img/favicon-48.png')}" alt="" width="48" height="48">
          <div><h2 id="productModalName" class="modal-title">${esc(p.name)}</h2><div class="tags"><span class="tag">${esc(p.type)}</span>${promoBadge(p)}</div></div>
        </div>
        <p class="muted" style="margin-top:12px">${esc(descOf(p))}</p>
        ${p.options.length > 1 ? `
          <div class="option-label">${esc(t(hasDurations(p) ? 'product.plan' : 'product.package'))}</div>
          <div class="option-grid">${p.options.map(x => `
            <label class="option"><input type="radio" name="opt" value="${esc(x.key)}" ${x.key === sel.optionKey ? 'checked' : ''} ${x.stock > 0 ? '' : 'disabled'}>
              <span>${esc(x.label)}<small>${x.stock > 0 ? priceHtml(unitPrice(p, x, firstDur(p)), regularPrice(p, x, firstDur(p))) + esc(perMo) : esc(t('stock.out'))}</small></span></label>`).join('')}
          </div>` : ''}
        ${hasDurations(p) ? `
          <div class="option-label">${esc(t('product.duration'))}</div>
          <div class="option-grid">${p.durations.map(m => `
            <label class="option"><input type="radio" name="months" value="${m}" ${m === sel.months ? 'checked' : ''}>
              <span>${esc(monthsLabel(m))}<small>${priceHtml(unitPrice(p, o, m), regularPrice(p, o, m))}</small></span></label>`).join('')}
          </div>` : ''}
        <div class="option-label">${esc(t('product.qty'))}</div>
        <div class="qty"><button type="button" data-qty="-1" aria-label="${esc(t('qty.less'))}">−</button><span aria-live="polite">${sel.qty}</span><button type="button" data-qty="1" aria-label="${esc(t('qty.more'))}">+</button></div>
        <div class="total-row"><span class="muted">${esc(t('product.total'))}</span><strong>${rm2(unit * sel.qty)}</strong></div>
        ${ok ? '' : `<p class="notice">${esc(t('product.outNotice'))}</p>`}
        <div class="actions">
          <button type="button" class="btn btn-ghost" data-add ${ok ? '' : 'disabled'}>${esc(t('product.add'))}</button>
          <button type="button" class="btn btn-primary" data-buy ${ok ? '' : 'disabled'}>${esc(t('product.buy'))}</button>
        </div>`;
    };

    body.onchange = e => {
      if (e.target.name === 'opt') sel.optionKey = e.target.value;
      if (e.target.name === 'months') sel.months = Number(e.target.value);
      render();
      const again = body.querySelector(`input[name="${e.target.name}"][value="${CSS.escape(e.target.value)}"]`);
      if (again) again.focus();
    };
    body.onclick = e => {
      const q = e.target.closest('[data-qty]');
      if (q) { sel.qty = Math.min(10, Math.max(1, sel.qty + Number(q.dataset.qty))); render(); return; }
      if (e.target.closest('[data-add]')) { addToCart(p.id, sel); closeDialog('productModal'); toast(t('product.added', { name: p.short })); return; }
      if (e.target.closest('[data-buy]')) { addToCart(p.id, sel); closeDialog('productModal'); openCart(); }
    };
    state.openProduct = render;
    render();
    openDialog('productModal');
  }

  /* ---------- Troli ---------- */
  function saveCart() {
    writeJSON(KEYS.cart, state.cart);
    const n = state.cart.reduce((s, it) => s + it.qty, 0);
    const el = $('#cartCount');
    el.textContent = n;
    el.hidden = n === 0;
  }

  function addToCart(productId, sel) {
    const existing = state.cart.find(it => it.productId === productId && it.optionKey === sel.optionKey && it.months === sel.months);
    if (existing) existing.qty = Math.min(10, existing.qty + sel.qty);
    else state.cart.push({ productId, optionKey: sel.optionKey, months: sel.months, qty: sel.qty });
    saveCart();
  }

  // Abaikan item yang produknya belum dimuat atau sudah dibuang (elak ralat bila katalog lambat).
  function cartLines() {
    return state.cart.map((it, i) => {
      const p = productById(it.productId);
      const o = p && p.options.find(x => x.key === it.optionKey);
      if (!o) return null;
      const unit = unitPrice(p, o, it.months);
      return { i, p, o, it, unit, subtotal: round2(unit * it.qty) };
    }).filter(Boolean);
  }

  function openCart() {
    state.checkoutDone = null;
    renderCart();
    openDialog('cartDrawer');
  }

  function renderCart() {
    const box = $('#cartContent');
    if (!state.catalogReady && state.cart.length) {
      box.innerHTML = `<div class="state">${esc(t('cart.loading'))}</div>`;
      return;
    }
    const lines = cartLines();
    if (!lines.length) {
      box.innerHTML = `<div class="state">${esc(t('cart.empty'))}<br><br><button type="button" class="btn btn-primary btn-sm" data-goto-catalog>${esc(t('cart.browse'))}</button></div>`;
      return;
    }
    const total = round2(lines.reduce((s, l) => s + l.subtotal, 0));
    const needs = [...new Set(lines.map(l => l.p.needs).filter(Boolean))];
    const form = $('#checkoutForm');
    const saved = form ? Object.fromEntries(new FormData(form)) : readJSON(KEYS.customer, {});
    box.innerHTML = `
      <div class="cart-list">${lines.map(l => `
        <div class="cart-item">
          <img src="${esc(l.p.logo || '/assets/img/favicon-48.png')}" alt="" width="40" height="40">
          <div><div class="n">${esc(l.p.short)} · ${esc(l.o.label)}</div>
            <div class="d">${l.it.months ? `${esc(monthsLabel(l.it.months))} · ` : ''}${l.it.qty} × ${rm2(l.unit)}</div></div>
          <div class="r"><div class="n">${rm2(l.subtotal)}</div><button type="button" data-remove="${l.i}">${esc(t('cart.remove'))}</button></div>
        </div>`).join('')}
      </div>
      <div class="total-row" style="margin:0"><span class="muted">${esc(t('product.total'))}</span><strong>${rm2(total)}</strong></div>
      <form class="form" id="checkoutForm" novalidate>
        <div class="field"><label for="fName">${esc(t('form.name'))}</label><input id="fName" name="name" autocomplete="name" required maxlength="80" value="${esc(saved.name || '')}"></div>
        <div class="field"><label for="fPhone">${esc(t('form.phone'))}</label><input id="fPhone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0123456789" required maxlength="20" value="${esc(saved.phone || '')}"></div>
        ${needs.map(n => {
          const f = NEEDS[n];
          return `<div class="field"><label for="f_${n}">${esc(t(f.label))}</label><input id="f_${n}" name="${n}" type="${f.type}" placeholder="${esc(t(f.ph))}" required maxlength="120" value="${esc(saved[n] || '')}"><div class="hint">${esc(t(f.hint))}</div></div>`;
        }).join('')}
        <p class="notice">${t('form.notice')}</p>
        <button type="submit" class="btn btn-primary btn-block">${esc(t('form.submit'))}</button>
      </form>`;
  }

  function validateCheckout(f) {
    const v = name => (f.elements[name] ? f.elements[name].value.trim() : '');
    const data = { name: v('name'), phone: v('phone').replace(/[^\d+]/g, ''), details: {} };
    if (data.name.length < 2) return { error: t('err.name'), field: 'name' };
    if (/^0\d{8,10}$/.test(data.phone)) data.phone = '6' + data.phone;
    data.phone = data.phone.replace(/^\+/, '');
    if (!/^\d{9,15}$/.test(data.phone)) return { error: t('err.phone'), field: 'phone' };
    for (const n of Object.keys(NEEDS)) {
      if (!f.elements[n]) continue;
      const val = v(n);
      if (!val) return { error: t('err.required', { field: t(NEEDS[n].label) }), field: n };
      if (n === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) return { error: t('err.email'), field: n };
      if (n === 'roblox' && !/^[A-Za-z0-9_]{3,20}$/.test(val)) return { error: t('err.roblox'), field: n };
      data.details[n] = val;
    }
    return { data };
  }

  // Templat mesej WhatsApp kepada admin (format *tebal* WhatsApp).
  function buildWaText(order, data) {
    const date = new Intl.DateTimeFormat(state.lang === 'ms' ? 'ms-MY' : 'en-GB', {
      timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    }).format(order.createdAt ? new Date(order.createdAt) : new Date());
    const items = order.lines.map((l, i) => {
      const plan = [l.optionLabel, l.months ? monthsLabel(l.months) : ''].filter(Boolean).join(' · ');
      return `${i + 1}. ${l.name}: ${plan}${l.qty > 1 ? ` × ${l.qty}` : ''}\n    ${rm2(l.subtotal)}`;
    });
    const d = data.details;
    return [
      `*${t('wa.header')}*`,
      `${t('wa.ref')}: ${order.ref}`,
      `${t('wa.date')}: ${date}`,
      '',
      `*${t('wa.items')}*`,
      ...items,
      '',
      `*${t('wa.total')}: ${rm2(order.total)}*`,
      '',
      `*${t('wa.customer')}*`,
      `${t('wa.name')}: ${data.name}`,
      `${t('wa.phone')}: +${data.phone}`,
      d.device ? `${t('wa.device')}: ${d.device}` : null,
      d.email ? `${t('wa.email')}: ${d.email}` : null,
      d.roblox ? `${t('wa.roblox')}: ${d.roblox}` : null,
      '',
      t('wa.closing')
    ].filter(x => x !== null).join('\n');
  }

  async function submitCheckout(form) {
    const res = validateCheckout(form);
    if (res.error) {
      toast(res.error);
      if (form.elements[res.field]) form.elements[res.field].focus();
      return;
    }
    const data = res.data;
    writeJSON(KEYS.customer, { name: data.name, phone: form.elements.phone.value.trim(), ...data.details });
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    btn.textContent = t('form.sending');

    const items = state.cart.map(it => ({ productId: it.productId, optionKey: it.optionKey, months: it.months, qty: it.qty }));
    let order;
    try {
      const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, items, lang: state.lang }) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 400) {
        toast(j.error || t('err.order'));
        btn.disabled = false;
        btn.textContent = t('form.submit');
        return;
      }
      if (!r.ok || !j.ref) throw new Error('server');
      order = j;
    } catch {
      // Pelayan tidak dapat dihubungi — jangan halang pelanggan, terus ke WhatsApp.
      const local = cartLines();
      order = {
        ref: 'SPY-' + Date.now().toString(36).toUpperCase(),
        lines: local.map(l => ({ name: l.p.short, optionLabel: l.o.label, months: l.it.months, qty: l.it.qty, subtotal: l.subtotal })),
        total: round2(local.reduce((s, l) => s + l.subtotal, 0))
      };
    }

    state.cart = [];
    saveCart();
    state.checkoutDone = { order, data };
    renderDone();
  }

  function renderDone() {
    const { order, data } = state.checkoutDone;
    $('#toast').hidden = true;
    $('#cartContent').innerHTML = `
      <div class="success">
        <div class="ok" aria-hidden="true">✓</div>
        <h3>${esc(t('done.title'))}</h3>
        <p class="muted">${esc(t('done.text'))}</p>
        <p>${esc(t('done.ref'))}: <span class="ref">${esc(order.ref)}</span></p>
        <p><strong>${rm2(order.total)}</strong></p>
        <a class="btn btn-wa btn-block" href="${esc(waLink(buildWaText(order, data)))}" target="_blank" rel="noopener">${esc(t('done.button'))}</a>
      </div>`;
  }

  /* ---------- Carian ---------- */
  function appChip(app) {
    const p = productForApp(app);
    const logo = p ? p.logo : (app.logo || '');
    const label = app.label || (p && p.short) || app.id;
    // Label kecil: "Mungkin" (anggaran Disney+ atau padanan Viu 'medium'), "Disahkan admin" (entri manual).
    const likely = app.estimated ? `<span class="provider-sub" title="${esc(t('watch.likelyHint'))}">${esc(t('watch.likely'))}</span>`
      : app.maybe ? `<span class="provider-sub" title="${esc(t('watch.viuMaybeHint'))}">${esc(t('watch.likely'))}</span>`
      : app.source === 'manual' ? `<span class="provider-sub verified">${esc(t('watch.adminVerified'))}</span>` : '';
    // Pautan terus ke tajuk (sitemap Viu, entri manual, Movie of the Night), jika tidak laman rasmi.
    const direct = /^https:\/\//.test(app.url || '') ? app.url : '';
    const link = direct
      ? `<a class="provider-link" href="${esc(direct)}" target="_blank" rel="noopener">${esc(t('watch.openIn', { app: label }))} ↗</a>`
      : appHome(app) ? `<a class="provider-link" href="${esc(appHome(app))}" target="_blank" rel="noopener">${esc(t('watch.official'))} ↗</a>` : '';
    return `<span class="provider" data-source="${esc(app.source || '')}">
      ${logo ? `<img src="${esc(logo)}" alt="" width="26" height="26">` : textBadge(label, app.color)}
      <span class="provider-text"><span class="provider-name">${esc(label)}</span>${likely}${link}</span>
      ${p && inStock(p) ? `<button type="button" class="btn btn-primary" data-product="${esc(p.id)}">${esc(t('watch.subscribe', { price: rm(minPrice(p)) }))}</button>` : ''}
    </span>`;
  }

  function providersBlock(item) {
    // Sumber yang sama untuk hasil carian dan trending: availableApps dari pelayan.
    const apps = Array.isArray(item.availableApps) ? item.availableApps : [];
    const others = item.otherProviders || [];
    let html = `<div class="watch-label">${esc(t('watch.on'))}</div>`;
    html += apps.length
      ? `<div class="provider-list">${apps.map(appChip).join('')}</div>`
      : `<div class="not-available">${esc(t('watch.notAvailable'))}</div>`;
    if (apps.some(a => a.estimated)) html += `<p class="estimate-note">${esc(t('watch.likelyHint'))}</p>`;
    else if (apps.some(a => a.maybe)) html += `<p class="estimate-note">${esc(t('watch.viuMaybeHint'))}</p>`;
    if (others.length) {
      html += `<div class="watch-label" style="margin-top:12px">${esc(t('watch.also'))}</div><div class="provider-list">${others.map(o =>
        `<span class="provider other">${o.logo ? `<img src="${esc(o.logo)}" alt="" width="26" height="26" loading="lazy">` : ''}<span class="provider-name">${esc(o.name)}</span></span>`).join('')}</div>`;
    }
    return html;
  }

  // Sinopsis & genre ikut bahasa: kedua-dua bahasa sudah ada dalam data API (tiada fetch semasa togol).
  const overviewFor = it => cleanText((state.lang === 'ms' && it.overview_ms) || it.overview || '');
  function genresFor(it, max = 3) {
    const ids = Array.isArray(it.genreIds) ? it.genreIds : [];
    const names = ids.length
      ? ids.map((id, i) => { const k = `genre.${id}`, v = t(k); return v !== k ? v : (it.genres || [])[i]; })
      : (it.genres || []);
    return names.filter(Boolean).slice(0, max);
  }

  function metaLine(it) {
    const parts = [
      it.year && it.year !== '-' ? it.year : '',
      t(it.mediaType === 'SERIES' ? 'type.series' : 'type.movie'),
      it.seasons ? t('title.seasons', { n: it.seasons }) : '',
      it.mediaType !== 'SERIES' && it.runtime ? t('title.minutes', { n: it.runtime }) : '',
      it.rating && it.rating !== 'N/A' ? `★ ${it.rating}` : ''
    ].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('');
    return parts + (it.upcoming ? `<span class="badge-soon">${esc(t('watch.upcoming'))}</span>` : '')
      + (it.inCinemas ? `<span class="badge-soon">${esc(t('badge.cinema'))}</span>` : '');
  }

  async function runSearch(q) {
    q = q.trim();
    if (!q) return;
    state.lastQuery = q;
    const sec = $('#searchResults');
    sec.hidden = false;
    $('#searchTitle').textContent = t('search.resultsFor', { q });
    $('#resultsList').innerHTML = Array.from({ length: 3 }, () =>
      '<div class="result result-skeleton"><div class="poster skeleton"></div><div><div class="skeleton" style="height:18px;width:60%;border-radius:6px"></div></div></div>').join('');
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const d = await getJSON(`/api/search-title?q=${encodeURIComponent(q)}&region=MY`);
      if (q !== state.lastQuery) return;
      state.results = d.items || [];
    } catch {
      state.results = 'error';
    }
    renderResults();
  }

  function renderResults() {
    const box = $('#resultsList');
    $('#searchTitle').textContent = t('search.resultsFor', { q: state.lastQuery });
    if (state.results === 'error') { box.innerHTML = `<div class="state">${esc(t('search.failed'))}</div>`; return; }
    if (!state.results.length) { box.innerHTML = `<div class="state">${esc(t('search.none'))}</div>`; return; }
    box.innerHTML = state.results.map((it, i) => `
      <article class="result">
        ${it.poster ? `<img class="poster" src="${esc(it.poster)}" alt="${esc(it.title)}" loading="lazy" data-result="${i}">` : `<div class="poster" data-result="${i}"></div>`}
        <div>
          <h3 class="result-title" data-result="${i}">${esc(it.title)}</h3>
          <div class="meta">${metaLine(it)}${genresFor(it).map(g => `<span class="genre">${esc(g)}</span>`).join('')}</div>
          ${overviewFor(it) ? `<p class="result-overview">${esc(overviewFor(it))}</p>` : ''}
          ${providersBlock(it)}
          ${reportBlock(it)}
        </div>
      </article>`).join('');
  }

  /* ---------- Butiran tajuk ---------- */
  function openTitle(it) {
    if (!it) return;
    state.titleItem = it;
    renderTitle();
    openDialog('titleModal');
  }

  function renderTitle() {
    const it = state.titleItem;
    if (!it) return;
    const bg = it.backdrop || it.poster;
    $('#titleModalBody').innerHTML = `
      <button type="button" class="icon-btn modal-close" data-close aria-label="${esc(t('close'))}">✕</button>
      <div class="title-hero" style="${bg ? `background-image:url('${esc(bg)}')` : ''}"></div>
      <div class="title-head">
        ${it.poster ? `<img src="${esc(it.poster)}" alt="" width="84">` : ''}
        <div><h2 id="titleModalName" class="modal-title">${esc(it.title)}</h2><div class="meta" style="margin:4px 0 0">${metaLine(it)}${genresFor(it).map(g => `<span class="genre">${esc(g)}</span>`).join('')}</div></div>
      </div>
      <p class="overview">${esc(overviewFor(it) || t('title.noOverview'))}</p>
      ${it.trailer ? `<p><a class="btn btn-ghost btn-sm trailer-link" href="https://www.youtube.com/watch?v=${encodeURIComponent(it.trailer)}" target="_blank" rel="noopener">▶ ${esc(t('title.trailer'))}</a></p>` : ''}
      ${it.releaseMY ? `<p class="muted">${esc(t(it.upcoming ? 'upcoming.date' : 'cinema.date', { date: fmtDate(it.releaseMY) }))}</p>` : ''}
      ${it.upcoming ? `<p class="notice">${esc(t('title.notYet'))}</p>`
        : it.inCinemas && !(it.availableApps || []).length ? `<p class="notice">${esc(t('title.inCinemas'))}</p>`
        : providersBlock(it) + checkBlock(it)}
      ${reportBlock(it)}`;
  }

  // "Semak di": platform tempatan yang tidak dijejak automatik (yang sudah dalam "Tonton di" disembunyikan).
  function checkBlock(it) {
    const have = new Set((it.availableApps || []).map(a => a.id));
    const sites = CHECK_SITES.filter(s => !have.has(s.id));
    if (!sites.length) return '';
    return `<div class="check-sites"><span class="check-label">${esc(t('check.label'))}</span>${sites.map(s =>
      `<a class="check-link" href="${esc(checkUrl(s, it.title || ''))}" target="_blank" rel="noopener">${textBadge(s.label, s.color)}${esc(s.label)}</a>`).join('')}</div>`;
  }

  // "Platform salah atau tiada?": laporan ringkas ke admin (tiada data peribadi).
  function reportBlock(it) {
    if (!it || !it.title) return '';
    return `<details class="report-box">
      <summary>${esc(t('report.toggle'))}</summary>
      <form class="report-form" data-report-key="${esc(keyOf(it))}" data-report-title="${esc(it.title)}">
        <label class="sr-only" for="rn-${esc(keyOf(it))}">${esc(t('report.noteLabel'))}</label>
        <textarea id="rn-${esc(keyOf(it))}" name="note" rows="2" maxlength="500" placeholder="${esc(t('report.note'))}"></textarea>
        <button type="submit" class="btn btn-ghost btn-sm">${esc(t('report.send'))}</button>
        <p class="report-status" role="status" aria-live="polite"></p>
      </form>
    </details>`;
  }

  async function sendReport(form) {
    const btn = form.querySelector('button[type=submit]');
    const status = form.querySelector('.report-status');
    btn.disabled = true;
    try {
      const r = await fetch('/api/report', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: form.dataset.reportTitle, tmdbKey: form.dataset.reportKey, note: form.note.value })
      });
      if (r.status === 429) throw new Error('tooMany');
      if (!r.ok) throw new Error('failed');
      status.textContent = t('report.sent');
      form.note.value = '';
      form.note.hidden = true;
      btn.hidden = true;
    } catch (e) {
      status.textContent = t(e.message === 'tooMany' ? 'report.tooMany' : 'report.failed');
      btn.disabled = false;
    }
  }

  /* ---------- Snapshot muka depan (/api/home) ---------- */
  const itemOf = k => (state.home && state.home.items && state.home.items[k]) || null;
  const itemsOf = keys => (keys || []).map(itemOf).filter(Boolean);
  const platformOf = id => ((state.home && state.home.platforms) || []).find(p => p.id === id);
  function fmtDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return '';
    return new Intl.DateTimeFormat(state.lang === 'ms' ? 'ms-MY' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(`${iso}T00:00:00Z`));
  }
  // Logo platform: logo produk kedai jika ada, jika tidak logo TMDB dari snapshot.
  function appLogo(id) {
    const p = productById(id);
    if (p && p.logo) return { src: p.logo, label: p.short };
    const pl = platformOf(id);
    return pl ? { src: pl.logo || '/assets/img/favicon-48.png', label: pl.label } : null;
  }

  async function loadHome() {
    $('#trendingRow').innerHTML = Array.from({ length: 5 }, () => '<div class="poster-card"><div class="img-wrap skeleton"></div><div class="t"></div><div class="s"></div></div>').join('');
    try { state.home = await getJSON('/api/home'); } catch { state.home = null; }
    renderHero();
    renderTrendTabs();
    renderTrending();
    renderExtraRows();
    renderSuggestions();
  }

  /* ---------- Latar hero: poster trending Malaysia (hiasan sahaja) ---------- */
  // Dimuat SELEPAS tajuk dan kotak carian (LCP kekal teks). Lapisan mutlak: tiada anjakan susun atur.
  function renderHero() {
    const box = $('#heroBg');
    const posters = (state.home && state.home.hero) || [];
    const conn = navigator.connection;
    if (!box || posters.length < 6 || (conn && conn.saveData)) return; // Save-Data: tiada poster langsung
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const rows = 3;
    const per = Math.ceil(posters.length / rows);
    box.classList.toggle('static', reduce);
    box.innerHTML = `<div class="hero-tilt">${Array.from({ length: rows }, (_, r) => {
      const list = posters.slice(r * per, r * per + per);
      // Senarai diulang dua kali supaya gelungan animasi bersambung tanpa jurang.
      const imgs = (reduce ? list : [...list, ...list]).map(src =>
        `<img src="${esc(src)}" alt="" width="185" height="278" decoding="async" fetchpriority="low" draggable="false">`).join('');
      return `<div class="hero-strip${r % 2 ? ' rev' : ''}">${imgs}</div>`;
    }).join('')}</div>`;
    let pending = box.querySelectorAll('img').length;
    const done = () => { if (--pending <= 0) box.classList.add('ready'); };
    box.querySelectorAll('img').forEach(img => { if (img.complete) done(); else { img.onload = done; img.onerror = done; } });
    setTimeout(() => box.classList.add('ready'), 2500);
  }

  /* ---------- Trending ---------- */
  function worldList(catId, app) {
    let list = itemsOf(state.home && state.home.world);
    if (app !== 'all') list = list.filter(it => (it.availableApps || []).some(a => a.id === app));
    if (catId === 'series') list = list.filter(it => it.mediaType === 'SERIES');
    if (catId === 'movies') list = list.filter(it => it.mediaType === 'MOVIE');
    if (catId === 'top') list = list.slice().sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
    return list;
  }

  function trendList(catId, app = state.trendApp, scope = state.trendScope) {
    const h = state.home;
    if (!h || !h.my) return [];
    if (scope === 'world') return worldList(catId, app);
    const c = TREND_CATS.find(x => x.id === catId);
    if (!c) return [];
    if (app === 'all') return itemsOf(h.my.categories && h.my.categories[c.all]);
    return itemsOf(h.my.byApp && h.my.byApp[app] && h.my.byApp[app][c.app]);
  }

  // Tab: platform dengan >= 6 tajuk disahkan (dari pelayan). Mod Sedunia: hanya yang ada tajuk.
  function trendApps() {
    const tabs = (state.home && state.home.tabs) || [];
    return ['all', ...(state.trendScope === 'world' ? tabs.filter(a => worldList('all', a).length) : tabs)];
  }

  // Sub-tajuk trending: platform yang guna sandaran tanpa had masa (usesAllTime dalam snapshot,
  // termasuk Crunchyroll) dapat teks "paling popular sekarang"; lain-lain kekal teks 12 bulan.
  function trendSubText(world) {
    if (world) return t('trending.subWorld');
    const app = state.trendApp;
    const meta = app && app !== 'all' && state.home && state.home.my && state.home.my.byApp[app];
    if (meta && meta.usesAllTime) return t('trending.subAllTime', { platform: meta.label || app });
    return t('trending.sub');
  }

  function renderTrendTabs() {
    const world = state.trendScope === 'world';
    $('#trendTitle').textContent = t(world ? 'trending.titleWorld' : 'trending.title');
    $('#trendSub').textContent = trendSubText(world);
    document.querySelectorAll('#trendScope [data-scope]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scope === state.trendScope)));
    if (!state.home || !state.home.my) { $('#platformTabs').innerHTML = ''; $('#categoryChips').innerHTML = ''; return; }
    const apps = trendApps();
    if (!apps.includes(state.trendApp)) state.trendApp = 'all';
    $('#platformTabs').innerHTML = apps.map(a => {
      const logo = a === 'all' ? null : appLogo(a);
      const label = a === 'all' ? t('trending.all') : (logo ? logo.label : a);
      return `<button type="button" class="tab" role="tab" data-app="${esc(a)}" aria-selected="${a === state.trendApp}">${logo ? `<img src="${esc(logo.src)}" alt="" width="20" height="20">` : ''}${esc(label)}</button>`;
    }).join('');
    const ids = world ? WORLD_CATS : TREND_CATS.map(c => c.id);
    const cats = ids.filter(id => trendList(id).length);
    if (!cats.includes(state.trendCat) && cats.length) state.trendCat = cats[0];
    $('#categoryChips').innerHTML = cats.map(id =>
      `<button type="button" class="chip" data-trend-cat="${id}" aria-pressed="${id === state.trendCat}">${esc(t('cat.' + id))}</button>`).join('');
    const note = $('#trendNote');
    note.hidden = state.trendApp !== 'disney';
    note.textContent = t('trending.disneyNote');
  }

  // Lencana kad: platform tab semasa (jika tajuk ada di situ), atau aplikasi pertama dalam
  // availableApps (susunan tetap dari pelayan) untuk "All platforms".
  function trendBadgeApp(it) {
    const apps = it.availableApps || [];
    if (state.trendApp !== 'all' && apps.some(a => a.id === state.trendApp)) return state.trendApp;
    return apps.length ? apps[0].id : null;
  }

  function badgeImg(it) {
    const id = trendBadgeApp(it);
    if (!id) return '';
    const app = (it.availableApps || []).find(a => a.id === id) || {};
    const logo = appLogo(id) || (app.logo ? { src: app.logo, label: app.label } : null);
    return logo ? `<img class="badge-app" src="${esc(logo.src)}" alt="${esc(logo.label)}">` : '';
  }

  const currentTrend = () => trendList(state.trendCat).slice(0, state.trendScope === 'world' ? 30 : 10);

  function renderTrending() {
    const list = currentTrend();
    const row = $('#trendingRow');
    if (!list.length) {
      row.innerHTML = `<div class="state" style="grid-column:1/-1">${esc(t('trending.empty'))}</div>`;
      return;
    }
    // Sedunia dan Malaysia: semua tajuk sudah boleh ditonton di Malaysia (ada lencana platform).
    row.innerHTML = list.map((it, i) => {
      return `<button type="button" class="poster-card" data-trend="${i}">
        <div class="img-wrap">
          ${it.poster ? `<img src="${esc(it.poster)}" alt="" loading="lazy">` : ''}
          <span class="rank">#${i + 1}</span>
          ${badgeImg(it)}
        </div>
        <div class="t">${esc(it.title)}</div>
        <div class="s">${esc([it.year, t(it.mediaType === 'SERIES' ? 'type.series' : 'type.movie'), genresFor(it, 1)[0]].filter(Boolean).join(' · '))}</div>
      </button>`;
    }).join('');
    row.scrollLeft = 0;
  }

  /* ---------- Di pawagam & akan datang ---------- */
  const upcomingList = () => itemsOf(state.home && state.home.upcoming && state.home.upcoming[state.upType === 'tv' ? 'tv' : 'movies']);
  function rowCards(list, kind) {
    return list.map((it, i) => `<button type="button" class="poster-card" data-row="${kind}" data-i="${i}">
        <div class="img-wrap">
          ${it.poster ? `<img src="${esc(it.poster)}" alt="" loading="lazy">` : ''}
          ${kind === 'cinema' ? `<span class="badge-flag cinema">${esc(t('badge.cinema'))}</span>` : ''}
        </div>
        <div class="t">${esc(it.title)}</div>
        <div class="s">${esc(it.releaseMY ? t(kind === 'cinema' ? 'cinema.date' : 'upcoming.date', { date: fmtDate(it.releaseMY) }) : '')}</div>
      </button>`).join('');
  }
  function renderExtraRows() {
    const h = state.home;
    const cinemas = itemsOf(h && h.cinemas);
    $('#cinemas').hidden = !cinemas.length;
    $('#cinemaRow').innerHTML = rowCards(cinemas, 'cinema');
    const hasUp = h && h.upcoming && ((h.upcoming.movies || []).length || (h.upcoming.tv || []).length);
    $('#upcoming').hidden = !hasUp;
    document.querySelectorAll('#upcomingType [data-up]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.up === state.upType)));
    const up = upcomingList();
    $('#upcomingRow').innerHTML = up.length ? rowCards(up, 'upcoming') : `<div class="state" style="grid-column:1/-1">${esc(t('upcoming.empty'))}</div>`;
    $('#upcomingRow').scrollLeft = 0;
  }

  function renderSuggestions() {
    const picks = [...trendList('series', 'all', 'my').slice(0, 2), ...trendList('movies', 'all', 'my').slice(0, 2)];
    $('#suggestions').innerHTML = picks.length
      ? `<span class="muted suggest-label">${esc(t('search.popular'))}</span>` + picks.map(it => `<button type="button" data-suggest="${esc(it.title)}">${esc(it.title)}</button>`).join('')
      : '';
  }

  /* ---------- Acara ---------- */
  function bindEvents() {
    $('#searchForm').addEventListener('submit', e => { e.preventDefault(); runSearch($('#searchInput').value); });
    $('#clearSearch').addEventListener('click', () => { $('#searchResults').hidden = true; state.results = null; $('#searchInput').value = ''; $('#searchInput').focus(); });
    $('#langToggle').addEventListener('click', () => setLang(state.lang === 'en' ? 'ms' : 'en'));
    $('#themeToggle').addEventListener('click', toggleTheme);

    document.addEventListener('submit', e => {
      const f = e.target.closest('form.report-form');
      if (f) { e.preventDefault(); sendReport(f); }
    });
    document.addEventListener('click', e => {
      const el = e.target;
      const prod = el.closest('[data-product]');
      if (prod) {
        if (el.closest('#titleModal')) closeDialog('titleModal');
        openProduct(prod.dataset.product);
        return;
      }
      const sug = el.closest('[data-suggest]');
      if (sug) { $('#searchInput').value = sug.dataset.suggest; runSearch(sug.dataset.suggest); return; }
      const res = el.closest('[data-result]');
      if (res && Array.isArray(state.results)) { openTitle(state.results[Number(res.dataset.result)]); return; }
      const tr = el.closest('[data-trend]');
      if (tr) { openTitle(currentTrend()[Number(tr.dataset.trend)]); return; }
      const rc = el.closest('[data-row]');
      if (rc) { openTitle((rc.dataset.row === 'cinema' ? itemsOf(state.home && state.home.cinemas) : upcomingList())[Number(rc.dataset.i)]); return; }
      const sc = el.closest('[data-scope]');
      if (sc) {
        state.trendScope = sc.dataset.scope === 'world' ? 'world' : 'my';
        state.trendCat = state.trendScope === 'world' ? 'all' : 'series'; // penapis pertama mod itu
        try { localStorage.setItem(KEYS.trendScope, state.trendScope); } catch { /* abaikan */ }
        renderTrendTabs(); renderTrending(); return;
      }
      const ut = el.closest('[data-up]');
      if (ut) { state.upType = ut.dataset.up === 'tv' ? 'tv' : 'movie'; renderExtraRows(); return; }
      const tab = el.closest('[data-app]');
      if (tab) {
        state.trendApp = tab.dataset.app;
        // Pilih cip pertama yang ada tajuk untuk platform ini (cip kosong disembunyikan).
        const ids = state.trendScope === 'world' ? WORLD_CATS : TREND_CATS.map(c => c.id);
        state.trendCat = ids.find(id => trendList(id).length) || ids[0];
        renderTrendTabs(); renderTrending(); return;
      }
      const tc = el.closest('[data-trend-cat]');
      if (tc) { state.trendCat = tc.dataset.trendCat; renderTrendTabs(); renderTrending(); return; }
      const cf = el.closest('[data-cat]');
      if (cf) { state.catalogFilter = cf.dataset.cat; renderCatalogFilter(); renderCatalog(); return; }
      if (el.closest('[data-open-cart]')) { openCart(); return; }
      const rmBtn = el.closest('[data-remove]');
      if (rmBtn) { state.cart.splice(Number(rmBtn.dataset.remove), 1); saveCart(); renderCart(); return; }
      if (el.closest('[data-goto-catalog]')) { closeDialog('cartDrawer'); location.hash = '#catalog'; return; }
      const close = el.closest('[data-close]');
      if (close) { close.closest('dialog').close(); return; }
      if (el.tagName === 'DIALOG') el.close();
    });

    document.addEventListener('submit', e => {
      if (e.target.id === 'checkoutForm') { e.preventDefault(); submitCheckout(e.target); }
    });
    $('#productModal').addEventListener('close', () => { state.openProduct = null; });
  }

  // Laman lama menyimpan akaun, kata laluan & pesanan dalam pelayar — padam semuanya.
  function cleanupOldStorage() {
    try {
      const keep = new Set(Object.values(KEYS));
      Object.keys(localStorage).forEach(k => { if (/^spystore_/i.test(k) && !keep.has(k)) localStorage.removeItem(k); });
    } catch { /* abaikan */ }
  }

  function init() {
    cleanupOldStorage();
    let saved = null;
    try { saved = localStorage.getItem(KEYS.lang); } catch { /* abaikan */ }
    state.lang = saved === 'ms' || saved === 'my' ? 'ms' : 'en';
    try { state.trendScope = localStorage.getItem(KEYS.trendScope) === 'world' ? 'world' : 'my'; } catch { /* abaikan */ }
    if (state.trendScope === 'world') state.trendCat = 'all';
    $('#year').textContent = new Date().getFullYear();
    applyStatic();
    renderTrendTabs();
    bindEvents();
    saveCart();
    const q = new URLSearchParams(location.search).get('q');
    if (q) $('#searchInput').value = q;
    loadCatalog().then(() => {
      if (q) runSearch(q);
      loadHome();
    });
  }

  init();
})();

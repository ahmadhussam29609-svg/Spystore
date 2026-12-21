/* SPYSTORE — where to watch + katalog langganan */
(() => {
  'use strict';

  const WA_NUMBER = '60189066291';
  const CART_KEY = 'spystore_cart_v2';
  const CUSTOMER_KEY = 'spystore_customer_v2';
  const PLATFORMS = ['netflix', 'disney', 'hbomax', 'primevideo'];
  const CATEGORY_LABELS = { all: 'Semua', streaming: 'Streaming', music: 'Muzik', creative: 'Kreatif', gaming: 'Gaming' };
  const TREND_CATS = [
    { id: 'series', label: 'Siri popular', all: 'tv_my', app: 'series' },
    { id: 'movies', label: 'Filem popular', all: 'movie_my', app: 'movies' },
    { id: 'new', label: 'Baharu', all: 'new_in', app: 'newReleases' },
    { id: 'kdrama', label: 'K-Drama', all: 'kdrama', app: 'kdrama' },
    { id: 'top', label: 'Rating tertinggi', all: 'popcorn', app: 'popcorn' },
    { id: 'exclusive', label: 'Eksklusif', all: 'only_on', app: 'onlyOn' }
  ];
  const NEEDS_FIELDS = {
    device: { label: 'Peranti yang digunakan', placeholder: 'Cth: Smart TV, telefon, laptop', type: 'text', hint: 'Untuk Netflix, Disney+, HBO Max & Prime Video.' },
    email: { label: 'E-mel untuk jemputan', placeholder: 'nama@gmail.com', type: 'email', hint: 'Untuk YouTube Premium & Canva Pro (dijemput ke e-mel ini).' },
    roblox: { label: 'Username Roblox', placeholder: 'Cth: Player_123', type: 'text', hint: 'Username sahaja. Jangan sekali-kali beri kata laluan.' }
  };

  const state = {
    products: [],
    cart: readJSON(CART_KEY, []),
    trending: null,
    trendApp: 'all',
    trendCat: 'series',
    catalogFilter: 'all'
  };

  /* ---------- Utiliti ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rm = n => 'RM' + Number(n || 0).toFixed(2).replace(/\.00$/, '');
  const rm2 = n => 'RM' + Number(n || 0).toFixed(2);
  const round2 = n => Math.round(n * 100) / 100;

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

  function waLink(text) {
    return `https://wa.me/${WA_NUMBER}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
  }

  function openDialog(id) {
    const d = document.getElementById(id);
    if (!d.open) d.showModal();
    return d;
  }
  function closeDialog(id) {
    const d = document.getElementById(id);
    if (d.open) d.close();
  }

  /* ---------- Katalog ---------- */
  const productById = id => state.products.find(p => p.id === id);
  const hasDurations = p => Array.isArray(p.durations) && p.durations.length > 0;
  const inStock = p => p.active !== false && p.options.some(o => o.stock > 0);
  const minPrice = p => Math.min(...p.options.map(o => o.price));
  function unitPrice(p, o, months) {
    if (!hasDurations(p)) return o.price;
    return months === 2 ? (o.price2 || round2(o.price * 2)) : o.price;
  }

  async function loadCatalog() {
    try {
      const d = await getJSON('/api/catalog');
      state.products = d.products;
    } catch {
      const d = await getJSON('/data/catalog.json');
      state.products = d.products;
    }
    state.products = state.products.filter(p => p.active !== false);
    // Buang item troli yang tidak lagi sah
    state.cart = state.cart.filter(it => {
      const p = productById(it.productId);
      return p && p.options.some(o => o.key === it.optionKey);
    });
    saveCart();
    renderCatalogFilter();
    renderCatalog();
  }

  function renderCatalogFilter() {
    const cats = ['all', ...new Set(state.products.map(p => p.category))];
    $('#catalogFilter').innerHTML = cats.map(c =>
      `<button type="button" class="chip" data-cat="${esc(c)}" aria-pressed="${c === state.catalogFilter}">${esc(CATEGORY_LABELS[c] || c)}</button>`).join('');
  }

  function renderCatalog() {
    const list = state.products.filter(p => state.catalogFilter === 'all' || p.category === state.catalogFilter);
    $('#productGrid').innerHTML = list.map(p => {
      const ok = inStock(p);
      return `<button type="button" class="product${ok ? '' : ' disabled'}" data-product="${esc(p.id)}">
        <div class="product-top">
          <img src="${esc(p.logo)}" alt="" width="48" height="48" loading="lazy">
          <div><div class="product-name">${esc(p.name)}</div><span class="tag">${esc(p.type)}</span></div>
        </div>
        <p class="product-desc">${esc(p.desc)}</p>
        <div class="product-foot">
          <span class="price"><small>dari </small>${rm(minPrice(p))}${hasDurations(p) ? '<small> /bulan</small>' : ''}</span>
          <span class="stock${ok ? '' : ' out'}">${ok ? 'Ada stok' : 'Stok habis'}</span>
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
      body.innerHTML = `
        <button type="button" class="icon-btn modal-close" data-close aria-label="Tutup">✕</button>
        <div class="product-top">
          <img src="${esc(p.logo)}" alt="" width="48" height="48">
          <div><h2 id="productModalName" style="margin:0">${esc(p.name)}</h2><span class="tag">${esc(p.type)}</span></div>
        </div>
        <p class="muted" style="margin-top:12px">${esc(p.desc)}</p>
        ${p.options.length > 1 ? `
          <div class="option-label">${hasDurations(p) ? 'Jenis pelan' : 'Pakej'}</div>
          <div class="option-grid">${p.options.map(x => `
            <label class="option"><input type="radio" name="opt" value="${esc(x.key)}" ${x.key === sel.optionKey ? 'checked' : ''} ${x.stock > 0 ? '' : 'disabled'}>
              <span>${esc(x.label)}<small>${x.stock > 0 ? rm(x.price) + (hasDurations(p) ? ' /bulan' : '') : 'Stok habis'}</small></span></label>`).join('')}
          </div>` : ''}
        ${hasDurations(p) ? `
          <div class="option-label">Tempoh</div>
          <div class="option-grid">${p.durations.map(m => `
            <label class="option"><input type="radio" name="months" value="${m}" ${m === sel.months ? 'checked' : ''}>
              <span>${m} bulan<small>${rm(unitPrice(p, o, m))}</small></span></label>`).join('')}
          </div>` : ''}
        <div class="option-label">Kuantiti</div>
        <div class="qty"><button type="button" data-qty="-1" aria-label="Kurang">−</button><span aria-live="polite">${sel.qty}</span><button type="button" data-qty="1" aria-label="Tambah">+</button></div>
        <div class="total-row"><span class="muted">Jumlah</span><strong>${rm2(unit * sel.qty)}</strong></div>
        ${ok ? '' : '<p class="notice">Pilihan ini kehabisan stok. Hubungi admin untuk semak bila stok baharu masuk.</p>'}
        <div class="actions">
          <button type="button" class="btn btn-ghost" data-add ${ok ? '' : 'disabled'}>Tambah ke troli</button>
          <button type="button" class="btn btn-primary" data-buy ${ok ? '' : 'disabled'}>Tempah sekarang</button>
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
      if (e.target.closest('[data-add]')) { addToCart(p.id, sel); closeDialog('productModal'); toast(`${p.short} ditambah ke troli`); return; }
      if (e.target.closest('[data-buy]')) { addToCart(p.id, sel); closeDialog('productModal'); openCart(); }
    };
    render();
    openDialog('productModal');
  }

  /* ---------- Troli ---------- */
  function saveCart() {
    writeJSON(CART_KEY, state.cart);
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

  function cartLines() {
    return state.cart.map((it, i) => {
      const p = productById(it.productId);
      const o = p.options.find(x => x.key === it.optionKey);
      const unit = unitPrice(p, o, it.months);
      return { i, p, o, it, unit, subtotal: round2(unit * it.qty) };
    });
  }

  function openCart() {
    renderCart();
    openDialog('cartDrawer');
  }

  function renderCart() {
    const box = $('#cartContent');
    const lines = cartLines();
    if (!lines.length) {
      box.innerHTML = `<div class="state">Troli anda kosong.<br><br><button type="button" class="btn btn-primary btn-sm" data-goto-catalog>Lihat katalog</button></div>`;
      return;
    }
    const total = round2(lines.reduce((s, l) => s + l.subtotal, 0));
    const needs = [...new Set(lines.map(l => l.p.needs).filter(Boolean))];
    const saved = readJSON(CUSTOMER_KEY, {});
    box.innerHTML = `
      <div>${lines.map(l => `
        <div class="cart-item">
          <img src="${esc(l.p.logo)}" alt="" width="40" height="40">
          <div><div class="n">${esc(l.p.short)} · ${esc(l.o.label)}</div>
            <div class="d">${l.it.months ? `${l.it.months} bulan · ` : ''}${l.it.qty} × ${rm2(l.unit)}</div></div>
          <div class="r"><div class="n">${rm2(l.subtotal)}</div><button type="button" data-remove="${l.i}">Buang</button></div>
        </div>`).join('<hr style="border:0;border-top:1px solid var(--border);margin:12px 0">')}
      </div>
      <div class="total-row" style="margin:0"><span class="muted">Jumlah</span><strong>${rm2(total)}</strong></div>
      <form class="form" id="checkoutForm" novalidate>
        <div class="field"><label for="fName">Nama</label><input id="fName" name="name" autocomplete="name" required maxlength="80" value="${esc(saved.name || '')}"></div>
        <div class="field"><label for="fPhone">Nombor WhatsApp</label><input id="fPhone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0123456789" required maxlength="20" value="${esc(saved.phone || '')}"></div>
        ${needs.map(n => {
          const f = NEEDS_FIELDS[n];
          return `<div class="field"><label for="f_${n}">${esc(f.label)}</label><input id="f_${n}" name="${n}" type="${f.type}" placeholder="${esc(f.placeholder)}" required maxlength="120" value="${esc(saved[n] || '')}"><div class="hint">${esc(f.hint)}</div></div>`;
        }).join('')}
        <p class="notice">Kami <strong>tidak akan</strong> meminta kata laluan anda. Bayaran dibuat selepas admin sahkan stok di WhatsApp.</p>
        <button type="submit" class="btn btn-primary btn-block">Teruskan ke WhatsApp</button>
      </form>`;
  }

  function validateCheckout(f) {
    const v = name => (f.elements[name] ? f.elements[name].value.trim() : '');
    const data = { name: v('name'), phone: v('phone').replace(/[^\d+]/g, ''), details: {} };
    if (data.name.length < 2) return { error: 'Sila isi nama anda.', field: 'name' };
    if (/^0\d{8,10}$/.test(data.phone)) data.phone = '6' + data.phone;
    if (!/^\+?\d{9,15}$/.test(data.phone)) return { error: 'Nombor WhatsApp tidak sah.', field: 'phone' };
    for (const n of ['device', 'email', 'roblox']) {
      if (!f.elements[n]) continue;
      const val = v(n);
      if (!val) return { error: `Sila isi ${NEEDS_FIELDS[n].label.toLowerCase()}.`, field: n };
      if (n === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) return { error: 'E-mel tidak sah.', field: n };
      if (n === 'roblox' && !/^[A-Za-z0-9_]{3,20}$/.test(val)) return { error: 'Username Roblox tidak sah (3–20 huruf, nombor atau _).', field: n };
      data.details[n] = val;
    }
    return { data };
  }

  function buildWaText(ref, lines, total, data) {
    const rows = lines.map(l => `• ${l.name} ${l.optionLabel}${l.months ? ` · ${l.months} bulan` : ''}${l.qty > 1 ? ` × ${l.qty}` : ''} — ${rm2(l.subtotal)}`);
    const d = data.details;
    return [
      'Hai SPYSTORE, saya nak buat tempahan:',
      '',
      ...rows,
      '',
      `Jumlah: ${rm2(total)}`,
      `Rujukan: ${ref}`,
      `Nama: ${data.name}`,
      d.device ? `Peranti: ${d.device}` : null,
      d.email ? `E-mel: ${d.email}` : null,
      d.roblox ? `Username Roblox: ${d.roblox}` : null,
      '',
      'Mohon sahkan stok & maklumat bayaran. Terima kasih!'
    ].filter(x => x !== null).join('\n');
  }

  async function submitCheckout(form) {
    const res = validateCheckout(form);
    if (res.error) {
      toast(res.error);
      form.elements[res.field] && form.elements[res.field].focus();
      return;
    }
    const data = res.data;
    writeJSON(CUSTOMER_KEY, { name: data.name, phone: form.elements.phone.value.trim(), ...data.details });
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    btn.textContent = 'Menghantar…';

    const items = state.cart.map(it => ({ productId: it.productId, optionKey: it.optionKey, months: it.months, qty: it.qty }));
    let ref, lines, total;
    try {
      const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, items }) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 400) {
        toast(j.error || 'Tempahan tidak sah.');
        btn.disabled = false; btn.textContent = 'Teruskan ke WhatsApp';
        return;
      }
      if (!r.ok || !j.ref) throw new Error('server');
      ({ ref, lines, total } = j);
    } catch {
      // Pelayan tidak dapat dihubungi — jangan halang pelanggan, terus ke WhatsApp.
      const local = cartLines();
      ref = 'SPY-' + Date.now().toString(36).toUpperCase();
      lines = local.map(l => ({ name: l.p.short, optionLabel: l.o.label, months: l.it.months, qty: l.it.qty, subtotal: l.subtotal }));
      total = round2(local.reduce((s, l) => s + l.subtotal, 0));
    }

    const link = waLink(buildWaText(ref, lines, total, data));
    state.cart = [];
    saveCart();
    $('#toast').hidden = true;
    $('#cartContent').innerHTML = `
      <div class="success">
        <div class="ok" aria-hidden="true">✓</div>
        <h3>Satu langkah lagi</h3>
        <p class="muted">Tekan butang di bawah untuk hantar tempahan kepada admin di WhatsApp.</p>
        <p>Rujukan: <span class="ref">${esc(ref)}</span></p>
        <p><strong>${rm2(total)}</strong></p>
        <a class="btn btn-wa btn-block" href="${esc(link)}" target="_blank" rel="noopener">Hantar di WhatsApp</a>
      </div>`;
  }

  /* ---------- Carian ---------- */
  function appButton(appId, label) {
    const p = productById(appId);
    const logo = p ? p.logo : '';
    return `<span class="provider">
      ${logo ? `<img src="${esc(logo)}" alt="" width="26" height="26">` : ''}
      <span class="provider-name">${esc(label || (p && p.short) || appId)}</span>
      ${p && inStock(p) ? `<button type="button" class="btn btn-primary" data-product="${esc(p.id)}">Langgan · ${rm(minPrice(p))}</button>` : ''}
    </span>`;
  }

  function providersBlock(item) {
    const apps = item.availableApps || (item.platformId ? [{ id: item.platformId, label: item.platformLabel }] : []);
    const others = item.otherProviders || [];
    let html = '<div class="watch-label">Tonton di</div>';
    if (apps.length) {
      html += `<div class="provider-list">${apps.map(a => appButton(a.id, a.label)).join('')}</div>`;
    } else {
      html += '<div class="not-available">Belum tersedia di platform yang kami jual di Malaysia.</div>';
    }
    if (others.length) {
      html += `<div class="watch-label" style="margin-top:12px">Juga di</div><div class="provider-list">${others.map(o =>
        `<span class="provider other">${o.logo ? `<img src="${esc(o.logo)}" alt="" width="26" height="26" loading="lazy">` : ''}<span class="provider-name">${esc(o.name)}</span></span>`).join('')}</div>`;
    }
    return html;
  }

  const metaLine = it => [it.year && it.year !== '-' ? it.year : '', it.mediaType === 'SERIES' ? 'Siri' : 'Filem', it.rating && it.rating !== 'N/A' ? `★ ${it.rating}` : '']
    .filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('');

  let lastResults = [];
  async function runSearch(q) {
    q = q.trim();
    if (!q) return;
    const sec = $('#searchResults');
    sec.hidden = false;
    $('#searchTitle').textContent = `Hasil untuk “${q}”`;
    $('#resultsList').innerHTML = Array.from({ length: 3 }, () =>
      '<div class="result"><div class="poster skeleton"></div><div><div class="skeleton" style="height:18px;width:60%;border-radius:6px"></div></div></div>').join('');
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const d = await getJSON(`/api/search-title?q=${encodeURIComponent(q)}&region=MY`);
      lastResults = d.items || [];
      renderResults();
    } catch {
      $('#resultsList').innerHTML = '<div class="state">Carian gagal. Sila cuba lagi sebentar.</div>';
    }
  }

  function renderResults() {
    const box = $('#resultsList');
    if (!lastResults.length) {
      box.innerHTML = '<div class="state">Tiada tajuk dijumpai. Cuba ejaan lain atau nama dalam Bahasa Inggeris.</div>';
      return;
    }
    box.innerHTML = lastResults.map((it, i) => `
      <article class="result">
        ${it.poster ? `<img class="poster" src="${esc(it.poster)}" alt="Poster ${esc(it.title)}" loading="lazy" data-result="${i}">` : `<div class="poster" data-result="${i}"></div>`}
        <div>
          <h3 class="result-title" data-result="${i}">${esc(it.title)}</h3>
          <div class="meta">${metaLine(it)}</div>
          ${providersBlock(it)}
        </div>
      </article>`).join('');
  }

  /* ---------- Butiran tajuk ---------- */
  function openTitle(it) {
    const body = $('#titleModalBody');
    const bg = it.backdrop || it.poster;
    body.innerHTML = `
      <button type="button" class="icon-btn modal-close" data-close aria-label="Tutup">✕</button>
      <div class="title-hero" style="${bg ? `background-image:url('${esc(bg)}')` : ''}"></div>
      <div class="title-head">
        ${it.poster ? `<img src="${esc(it.poster)}" alt="" width="84">` : ''}
        <div><h2 id="titleModalName" style="margin:0">${esc(it.title)}</h2><div class="meta" style="margin:4px 0 0">${metaLine(it)}${(it.genres || []).slice(0, 3).map(g => `<span>${esc(g)}</span>`).join('')}</div></div>
      </div>
      <p class="overview" style="margin-top:14px">${esc(it.overview || 'Tiada sinopsis.')}</p>
      ${providersBlock(it)}`;
    openDialog('titleModal');
  }

  /* ---------- Trending ---------- */
  async function loadTrending() {
    renderTrendingSkeleton();
    try {
      state.trending = await getJSON('/api/trending');
    } catch {
      state.trending = null;
    }
    renderTrendTabs();
    renderTrending();
    renderSuggestions();
  }

  function renderTrendingSkeleton() {
    $('#trendingRow').innerHTML = Array.from({ length: 5 }, () => '<div class="poster-card"><div class="img-wrap skeleton"></div></div>').join('');
  }

  function trendList(catId, app = state.trendApp) {
    const t = state.trending;
    if (!t) return [];
    const c = TREND_CATS.find(x => x.id === catId);
    if (app === 'all') return (t.categories && t.categories[c.all]) || [];
    return (t.byApp && t.byApp[app] && t.byApp[app][c.app]) || [];
  }

  function renderTrendTabs() {
    const apps = ['all', ...PLATFORMS.filter(a => state.trending && state.trending.byApp && state.trending.byApp[a])];
    $('#platformTabs').innerHTML = apps.map(a => {
      const p = productById(a);
      const label = a === 'all' ? 'Semua platform' : (p ? p.short : a);
      return `<button type="button" class="tab" role="tab" data-app="${a}" aria-selected="${a === state.trendApp}">${p ? `<img src="${esc(p.logo)}" alt="" width="20" height="20">` : ''}${esc(label)}</button>`;
    }).join('');
    const cats = TREND_CATS.filter(c => trendList(c.id).length);
    if (!cats.some(c => c.id === state.trendCat) && cats.length) state.trendCat = cats[0].id;
    $('#categoryChips').innerHTML = cats.map(c =>
      `<button type="button" class="chip" data-trend-cat="${c.id}" aria-pressed="${c.id === state.trendCat}">${esc(c.label)}</button>`).join('');
  }

  function renderTrending() {
    const list = trendList(state.trendCat).slice(0, 10);
    const row = $('#trendingRow');
    if (!list.length) {
      row.innerHTML = '<div class="state" style="grid-column:1/-1">Senarai trending tidak tersedia buat masa ini.</div>';
      return;
    }
    row.innerHTML = list.map((it, i) => {
      const p = productById(it.platformId);
      return `<button type="button" class="poster-card" data-trend="${i}">
        <div class="img-wrap">
          ${it.poster ? `<img src="${esc(it.poster)}" alt="" loading="lazy">` : ''}
          <span class="rank">#${i + 1}</span>
          ${p ? `<img class="badge-app" src="${esc(p.logo)}" alt="${esc(p.short)}">` : ''}
        </div>
        <div class="t">${esc(it.title)}</div>
        <div class="s">${esc([it.year, it.mediaType === 'SERIES' ? 'Siri' : 'Filem'].filter(Boolean).join(' · '))}</div>
      </button>`;
    }).join('');
    row.scrollLeft = 0;
  }

  function renderSuggestions() {
    const picks = [...trendList('series', 'all').slice(0, 2), ...trendList('movies', 'all').slice(0, 2)];
    $('#suggestions').innerHTML = picks.length
      ? '<span class="muted" style="font-size:.85rem;align-self:center">Popular:</span>' + picks.map(it => `<button type="button" data-suggest="${esc(it.title)}">${esc(it.title)}</button>`).join('')
      : '';
  }

  /* ---------- Acara ---------- */
  function bindEvents() {
    $('#searchForm').addEventListener('submit', e => { e.preventDefault(); runSearch($('#searchInput').value); });
    $('#clearSearch').addEventListener('click', () => { $('#searchResults').hidden = true; $('#searchInput').value = ''; $('#searchInput').focus(); });

    document.addEventListener('click', e => {
      const t = e.target;
      const prod = t.closest('[data-product]');
      if (prod) {
        const inTitle = t.closest('#titleModal');
        if (inTitle) closeDialog('titleModal');
        openProduct(prod.dataset.product);
        return;
      }
      const sug = t.closest('[data-suggest]');
      if (sug) { $('#searchInput').value = sug.dataset.suggest; runSearch(sug.dataset.suggest); return; }
      const res = t.closest('[data-result]');
      if (res) { openTitle(lastResults[Number(res.dataset.result)]); return; }
      const tr = t.closest('[data-trend]');
      if (tr) { openTitle(trendList(state.trendCat).slice(0, 10)[Number(tr.dataset.trend)]); return; }
      const tab = t.closest('[data-app]');
      if (tab) { state.trendApp = tab.dataset.app; renderTrendTabs(); renderTrending(); return; }
      const tc = t.closest('[data-trend-cat]');
      if (tc) { state.trendCat = tc.dataset.trendCat; renderTrendTabs(); renderTrending(); return; }
      const cf = t.closest('[data-cat]');
      if (cf) { state.catalogFilter = cf.dataset.cat; renderCatalogFilter(); renderCatalog(); return; }
      if (t.closest('[data-open-cart]')) { openCart(); return; }
      const rmBtn = t.closest('[data-remove]');
      if (rmBtn) { state.cart.splice(Number(rmBtn.dataset.remove), 1); saveCart(); renderCart(); return; }
      if (t.closest('[data-goto-catalog]')) { closeDialog('cartDrawer'); location.hash = '#katalog'; return; }
      const close = t.closest('[data-close]');
      if (close) { close.closest('dialog').close(); return; }
      // Klik pada latar belakang dialog menutupnya
      if (t.tagName === 'DIALOG') t.close();
    });

    document.addEventListener('submit', e => {
      if (e.target.id === 'checkoutForm') { e.preventDefault(); submitCheckout(e.target); }
    });

    document.querySelectorAll('[data-wa]').forEach(a => {
      a.href = waLink('Hai SPYSTORE, saya ada pertanyaan.');
      a.target = '_blank';
      a.rel = 'noopener';
    });
  }

  // Laman lama menyimpan akaun, kata laluan & pesanan dalam pelayar — padam semuanya.
  function cleanupOldStorage() {
    try {
      Object.keys(localStorage).forEach(k => {
        if (/^spystore_/i.test(k) && k !== CART_KEY && k !== CUSTOMER_KEY) localStorage.removeItem(k);
      });
    } catch { /* abaikan */ }
  }

  function init() {
    $('#year').textContent = new Date().getFullYear();
    bindEvents();
    saveCart();
    cleanupOldStorage();
    // Pautan terus ke carian: /?q=tajuk
    const q = new URLSearchParams(location.search).get('q');
    if (q) $('#searchInput').value = q;
    loadCatalog().then(() => {
      if (q) runSearch(q);
      loadTrending();
    });
  }

  init();
})();

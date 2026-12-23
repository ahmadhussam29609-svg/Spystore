/* Admin SPYSTORE · SW2W — pesanan dan katalog kedai */
(() => {
  'use strict';
  const KEY = 'spystore_admin_key';
  const STATUS = { baru: 'New', dibayar: 'Paid', selesai: 'Completed', batal: 'Cancelled' };
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rm2 = n => 'RM' + Number(n || 0).toFixed(2);
  let orders = [];
  let products = [];
  let filter = 'aktif';

  let tt;
  function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 3000); }

  async function api(url, opts = {}) {
    const r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', 'x-admin-key': sessionStorage.getItem(KEY) || '', ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { logout(); throw new Error('Wrong admin key.'); }
    if (!r.ok) { const err = new Error(j.error || `Error ${r.status}`); err.errors = j.errors; throw err; }
    return j;
  }

  function show(view) {
    $('#loginView').hidden = view !== 'login';
    $('#ordersView').hidden = view !== 'orders';
    $('#catalogView').hidden = view !== 'catalog';
    $('#availabilityView').hidden = view !== 'availability';
    $('#adminNav').hidden = view === 'login';
    $('#logoutBtn').hidden = view === 'login';
    document.querySelectorAll('#adminNav a').forEach(a => {
      if (a.dataset.view === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  function logout() { sessionStorage.removeItem(KEY); show('login'); }

  /* Tempahan */
  async function loadOrders() {
    $('#ordersList').innerHTML = '<div class="state">Loading…</div>';
    try {
      const j = await api('/api/orders');
      orders = j.orders || [];
      if (j.note) toast(j.note);
      renderOrders();
    } catch (e) { $('#ordersList').innerHTML = `<div class="state">${esc(e.message)}</div>`; }
  }

  function renderOrders() {
    const counts = { aktif: orders.filter(o => o.status === 'baru' || o.status === 'dibayar').length, semua: orders.length };
    $('#orderFilters').innerHTML = ['aktif', 'semua', ...Object.keys(STATUS)].map(f =>
      `<button type="button" class="chip" data-filter="${f}" aria-pressed="${f === filter}">${f === 'aktif' ? `Needs action (${counts.aktif})` : f === 'semua' ? `All (${counts.semua})` : STATUS[f]}</button>`).join('');
    const list = orders.filter(o => filter === 'semua' || (filter === 'aktif' ? (o.status === 'baru' || o.status === 'dibayar') : o.status === filter));
    if (!list.length) { $('#ordersList').innerHTML = '<div class="state">No orders.</div>'; return; }
    $('#ordersList').innerHTML = list.map(o => {
      const d = o.details || {};
      const phone = String(o.phone || '').replace(/[^\d]/g, '');
      return `<article class="card order st-${esc(o.status)}">
        <div class="order-head">
          <div><span class="ref">${esc(o.ref)}</span> <span class="muted" style="font-size:.85rem">${esc(new Date(o.createdAt).toLocaleString('en-GB'))}</span>${o.telegram === 'failed' ? ' <span class="badge b-warn" title="This order was not delivered to Telegram">Telegram failed</span>' : ''}</div>
          <select class="status" data-ref="${esc(o.ref)}" aria-label="Status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </div>
        <ul>${(o.lines || []).map(l => `<li>${esc(l.name)} ${esc(l.optionLabel)}${l.months ? ` · ${l.months} mo` : ''} × ${l.qty}: ${rm2(l.subtotal)}</li>`).join('')}</ul>
        <div class="order-head">
          <div><strong>${esc(o.name)}</strong> · <a href="https://wa.me/${esc(phone)}" target="_blank" rel="noopener">${esc(o.phone)}</a>
            ${d.device ? ` · Device: ${esc(d.device)}` : ''}${d.email ? ` · ${esc(d.email)}` : ''}${d.roblox ? ` · Roblox: ${esc(d.roblox)}` : ''}</div>
          <strong>${rm2(o.total)}</strong>
        </div>
      </article>`;
    }).join('');
  }

  async function setStatus(ref, status) {
    try {
      await api('/api/orders', { method: 'PATCH', body: JSON.stringify({ ref, status }) });
      const o = orders.find(x => x.ref === ref); if (o) o.status = status;
      renderOrders();
      toast('Status updated.');
    } catch (e) { toast(e.message); }
  }

  /* Katalog */
  const CATS = { streaming: 'Streaming', music: 'Music', creative: 'Creative', gaming: 'Gaming' };
  const NEEDS = { '': 'Nothing extra', device: 'Device (Netflix-style accounts)', email: 'Email (invite to family plan)', roblox: 'Roblox username' };
  let dirty = false;
  const markDirty = () => { dirty = true; $('#dirtyNote').hidden = false; };
  const clearDirty = () => { dirty = false; $('#dirtyNote').hidden = true; };
  const slug = v => String(v || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const toLocalInput = iso => { if (!iso) return ''; const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const hasDur = p => Array.isArray(p.durations) && p.durations.length > 0;
  function promoState(p) {
    if (!p.options.some(o => o.promo || (o.promos && Object.keys(o.promos).length))) return '';
    if (p.promoEnds && Date.now() >= Date.parse(p.promoEnds)) return 'ended';
    return 'active';
  }

  // Salin produk untuk diedit; tukar format lama (price2/promo2) ke prices/promos.
  const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const monthName = m => m === 12 ? '12 months (1 year)' : `${m} month${m > 1 ? 's' : ''}`;
  function editable(p, extra = {}) {
    return {
      ...p, ...extra,
      durations: Array.isArray(p.durations) ? [...p.durations] : [],
      options: p.options.map(o => {
        const { price2, promo2, ...rest } = o;
        const c = { ...rest, prices: { ...(o.prices || {}) }, promos: { ...(o.promos || {}) } };
        if (price2 && c.prices[2] == null) c.prices[2] = price2;
        if (promo2 && c.promos[2] == null) c.promos[2] = promo2;
        return c;
      })
    };
  }

  async function loadCatalog() {
    const j = await api('/api/catalog');
    products = j.products.map(p => editable(p));
    $('#catalogSource').textContent = j.source === 'custom' ? `Custom catalog · updated ${new Date(j.updatedAt).toLocaleString('en-GB')}` : 'Using default catalog';
    clearDirty();
    $('#catalogErrors').hidden = true;
    renderCatalog();
  }

  const num = (pi, oi, f, v, ph = '', m) =>
    `<input type="number" step="0.1" min="0" inputmode="decimal" data-p="${pi}" data-o="${oi}" data-f="${f}"${m ? ` data-m="${m}"` : ''} value="${v ?? ''}" placeholder="${esc(ph)}">`;

  // Satu plan: nama, stok, dan jadual harga ikut tempoh
  function planBlock(p, pi, o, oi, dur) {
    const rows = dur ? [1, ...p.durations.filter(m => m > 1)] : [1];
    const sold1 = p.durations.includes(1);
    return `<div class="plan">
      <div class="plan-head">
        <div class="plan-name"><label>${dur ? 'Plan name' : 'Package name'}</label><input data-p="${pi}" data-o="${oi}" data-f="label" value="${esc(o.label)}" maxlength="60" placeholder="${dur ? 'e.g. Private' : 'e.g. 500 Robux'}"></div>
        <div class="plan-stock"><label>Stock</label><input type="number" step="1" min="0" inputmode="numeric" data-p="${pi}" data-o="${oi}" data-f="stock" value="${o.stock ?? 0}"></div>
        <button type="button" class="icon-btn danger" data-act="del-option" data-p="${pi}" data-o="${oi}" aria-label="Delete plan" ${p.options.length < 2 ? 'disabled' : ''}>✕</button>
      </div>
      <table class="dur-table">
        <thead><tr>${dur ? '<th>Duration</th>' : ''}<th>Price (RM)</th><th class="promo-col">Promo price</th></tr></thead>
        <tbody>${rows.map(m => m === 1 ? `<tr>
            ${dur ? `<td>${sold1 ? '1 month' : 'Monthly rate <span class="hint">(optional, not sold)</span>'}</td>` : ''}
            <td>${num(pi, oi, 'price', o.price || '')}</td>
            <td class="promo-col">${num(pi, oi, 'promo', o.promo, '-')}</td></tr>` : `<tr>
            <td>${monthName(m)}</td>
            <td>${num(pi, oi, 'prices', o.prices && o.prices[m], o.price ? (o.price * m).toFixed(2) : '', m)}</td>
            <td class="promo-col">${num(pi, oi, 'promos', o.promos && o.promos[m], '-', m)}</td></tr>`).join('')}</tbody>
      </table>
    </div>`;
  }

  function productCard(p, pi) {
    const dur = hasDur(p);
    const ps = promoState(p);
    const out = !p.options.some(o => o.stock > 0);
    const badges = [
      p.active === false ? '<span class="badge b-muted">Hidden</span>' : '',
      out ? '<span class="badge b-warn">Out of stock</span>' : '',
      ps === 'active' ? '<span class="badge b-promo">Promo on</span>' : ps === 'ended' ? '<span class="badge b-muted">Promo ended</span>' : ''
    ].join('');
    return `<details class="card cat-prod" data-pi="${pi}" ${p._open ? 'open' : ''}>
      <summary>
        <img src="${esc(p.logo || '/assets/img/favicon-48.png')}" alt="">
        <span class="sum-main"><span class="sum-name">${esc(p.name || 'New product')}</span>${badges}</span>
        <span class="sum-actions">
          <button type="button" class="icon-btn" data-act="up" data-p="${pi}" aria-label="Move up" ${pi === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="icon-btn" data-act="down" data-p="${pi}" aria-label="Move down" ${pi === products.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="icon-btn danger" data-act="del-product" data-p="${pi}" aria-label="Delete product">🗑</button>
        </span>
      </summary>
      <div class="prod-body">
        <div class="logo-row">
          <img class="logo-preview" src="${esc(p.logo || '/assets/img/favicon-48.png')}" alt="Logo">
          <div>
            <label class="btn btn-ghost btn-sm">Upload logo<input type="file" accept="image/png,image/jpeg,image/webp" data-act="logo" data-p="${pi}" hidden></label>
            <p class="hint">Square image works best. It is resized to 96×96 automatically.</p>
          </div>
          <label class="vis"><input type="checkbox" data-p="${pi}" data-f="active" ${p.active !== false ? 'checked' : ''}> Visible on website</label>
        </div>
        <div class="grid3">
          <div><label>Product name</label><input data-p="${pi}" data-f="name" value="${esc(p.name)}" maxlength="80" placeholder="e.g. Netflix Premium"></div>
          <div><label>Short name</label><input data-p="${pi}" data-f="short" value="${esc(p.short)}" maxlength="40" placeholder="e.g. Netflix"><p class="hint">Used in cart, WhatsApp and Telegram.</p></div>
          <div><label>Type label</label><input data-p="${pi}" data-f="type" value="${esc(p.type)}" maxlength="40" placeholder="e.g. Private, Invite"></div>
          <div><label>Category</label><select data-p="${pi}" data-f="category">${Object.entries(CATS).map(([k, v]) => `<option value="${k}" ${p.category === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div><label>Ask customer for</label><select data-p="${pi}" data-f="needs">${Object.entries(NEEDS).map(([k, v]) => `<option value="${k}" ${(p.needs || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div><label>Pricing</label><select data-p="${pi}" data-f="pricing">
            <option value="monthly" ${dur ? 'selected' : ''}>Subscription (1-12 months)</option>
            <option value="package" ${dur ? '' : 'selected'}>One-off package (e.g. Robux)</option></select></div>
        </div>
        ${p._new ? `<div class="grid3"><div><label>Product ID</label><input data-p="${pi}" data-f="id" value="${esc(p.id)}" maxlength="40"><p class="hint">Permanent. Letters, numbers and dashes.</p></div></div>` : `<p class="hint">Product ID: <code>${esc(p.id)}</code></p>`}
        <div class="desc-grid"><div><label>Description (English)</label><textarea rows="3" maxlength="300" data-p="${pi}" data-f="desc">${esc(p.desc)}</textarea></div><div><label>Description (Malay)</label><textarea rows="3" maxlength="300" data-p="${pi}" data-f="desc_ms">${esc(p.desc_ms || '')}</textarea></div></div>

        ${dur ? `<h4>Durations offered</h4>
        <div class="dur-chips">${MONTHS.map(m => `<label class="dur-chip"><input type="checkbox" data-p="${pi}" data-f="dur" value="${m}" ${p.durations.includes(m) ? 'checked' : ''}><span>${m === 12 ? '1 yr' : m + ' mo'}</span></label>`).join('')}</div>
        <p class="hint">Tick only the lengths you sell. There is no minimum. For example, untick 1 mo and tick 1 yr for a yearly-only product.</p>` : ''}
        <h4>${dur ? 'Plans' : 'Packages'}</h4>
        ${p.options.map((o, oi) => planBlock(p, pi, o, oi, dur)).join('')}
        <button type="button" class="btn btn-ghost btn-sm" data-act="add-option" data-p="${pi}">+ Add ${dur ? 'plan' : 'package'}</button>
        <p class="hint">${dur ? 'Leave a duration price empty to charge monthly rate × months (shown in grey). If 1 month is not sold, you can leave the monthly rate empty and enter each price yourself. ' : ''}Leave promo prices empty for no promotion.</p>

        <div class="promo-box">
          <h4>Promotion ${ps === 'active' ? '<span class="badge b-promo">On</span>' : ps === 'ended' ? '<span class="badge b-muted">Ended</span>' : ''}</h4>
          <p class="hint">Set a promo price on any plan above. The website shows the old price crossed out with a "Promo" badge, and returns to normal price automatically after the end date.</p>
          <div class="grid3">
            <div><label>Badge text (English)</label><input data-p="${pi}" data-f="promoLabel" value="${esc(p.promoLabel || '')}" maxlength="30" placeholder="Promo"></div>
            <div><label>Badge text (Malay)</label><input data-p="${pi}" data-f="promoLabel_ms" value="${esc(p.promoLabel_ms || '')}" maxlength="30" placeholder="Promo"></div>
            <div><label>Ends at (Malaysia time)</label><input type="datetime-local" data-p="${pi}" data-f="promoEnds" value="${esc(toLocalInput(p.promoEnds))}"><p class="hint">Empty = runs until you remove it.</p></div>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-act="clear-promo" data-p="${pi}">Remove promotion</button>
        </div>
      </div>
    </details>`;
  }

  function renderCatalog() {
    $('#catalogEditor').innerHTML = products.map(productCard).join('');
  }

  function onCatalogInput(e) {
    const el = e.target;
    const f = el.dataset.f;
    if (!f || el.dataset.p === undefined) return;
    const p = products[Number(el.dataset.p)];
    if (el.dataset.o !== undefined) {
      const o = p.options[Number(el.dataset.o)];
      if (f === 'label') o.label = el.value;
      else if (f === 'prices' || f === 'promos') {
        const m = el.dataset.m;
        o[f] = o[f] || {};
        if (el.value === '') delete o[f][m]; else o[f][m] = Number(el.value);
      } else if (f === 'promo') { if (el.value === '') delete o.promo; else o.promo = Number(el.value); }
      else {
        o[f] = Number(el.value);
        // kemas kini anggaran harga (kelabu) untuk tempoh lain
        if (f === 'price') el.closest('.plan').querySelectorAll('[data-f="prices"]').forEach(i => { i.placeholder = o.price ? (o.price * Number(i.dataset.m)).toFixed(2) : ''; });
      }
    } else if (f === 'active') p.active = el.checked;
    else if (f === 'needs') p.needs = el.value || null;
    else if (f === 'promoEnds') p.promoEnds = el.value ? new Date(el.value).toISOString() : '';
    else if (f === 'pricing') {
      if (e.type !== 'change') return;
      p.durations = el.value === 'monthly' ? [1, 2] : [];
      if (!p.durations.length) p.options.forEach(o => { o.prices = {}; o.promos = {}; });
      renderCatalog();
    } else if (f === 'dur') {
      if (e.type !== 'change') return;
      const m = Number(el.value);
      if (el.checked) p.durations = [...new Set([...p.durations, m])].sort((a, b) => a - b);
      else if (p.durations.length < 2) { el.checked = true; toast('Keep at least one duration.'); return; }
      else {
        p.durations = p.durations.filter(d => d !== m);
        if (m > 1) p.options.forEach(o => { if (o.prices) delete o.prices[m]; if (o.promos) delete o.promos[m]; });
      }
      renderCatalog();
    } else if (f === 'id') p.id = slug(el.value);
    else {
      p[f] = el.value;
      if (f === 'name' && p._new && !p._idTouched) { p.id = slug(el.value); const idEl = el.closest('.prod-body').querySelector('[data-f="id"]'); if (idEl) idEl.value = p.id; }
      if (f === 'name') { const n = el.closest('details').querySelector('.sum-name'); if (n) n.textContent = el.value || 'New product'; }
    }
    if (f === 'id') p._idTouched = true;
    markDirty();
  }

  // Kecilkan logo ke 96x96 dalam pelayar (CSP tidak membenarkan blob:, jadi guna data URL).
  function resizeLogo(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('Use a PNG, JPG or WebP image.'));
      if (file.size > 5 * 1024 * 1024) return reject(new Error('Image is larger than 5 MB.'));
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('Could not read the image.'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Could not read the image.'));
        img.onload = () => {
          const S = 96, c = document.createElement('canvas');
          c.width = c.height = S;
          const k = Math.max(S / img.width, S / img.height);
          const w = img.width * k, h = img.height * k;
          c.getContext('2d').drawImage(img, (S - w) / 2, (S - h) / 2, w, h);
          let data = c.toDataURL('image/webp', 0.85);
          if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/png');
          resolve(data);
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  async function onCatalogClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b || b.dataset.act === 'logo') return;
    e.preventDefault();
    const pi = Number(b.dataset.p);
    const p = products[pi];
    const act = b.dataset.act;
    if (act === 'up' || act === 'down') {
      const j = act === 'up' ? pi - 1 : pi + 1;
      if (j < 0 || j >= products.length) return;
      [products[pi], products[j]] = [products[j], products[pi]];
    } else if (act === 'del-product') {
      if (!confirm(`Delete "${p.name || 'this product'}"? It will be removed from the website after you save.`)) return;
      products.splice(pi, 1);
    } else if (act === 'add-option') {
      p.options.push({ key: '', label: '', price: 0, stock: 0, prices: {}, promos: {} });
      p._open = true;
    } else if (act === 'del-option') {
      if (p.options.length < 2) return;
      p.options.splice(Number(b.dataset.o), 1);
    } else if (act === 'clear-promo') {
      p.options.forEach(o => { delete o.promo; o.promos = {}; });
      p.promoLabel = ''; p.promoLabel_ms = ''; p.promoEnds = '';
    } else return;
    markDirty();
    renderCatalog();
  }

  async function onLogoChange(e) {
    const el = e.target;
    if (el.dataset.act !== 'logo' || !el.files || !el.files[0]) return;
    try {
      const p = products[Number(el.dataset.p)];
      p.logo = await resizeLogo(el.files[0]);
      markDirty();
      renderCatalog();
      toast('Logo updated. Remember to save.');
    } catch (err) { toast(err.message); }
  }

  function addProduct() {
    products.unshift({
      _new: true, _open: true, id: '', name: '', short: '', category: 'streaming', logo: '', type: 'Private',
      needs: 'device', durations: [1, 2], active: true, desc: '', desc_ms: '',
      options: [{ key: '', label: 'Private', price: 0, stock: 0, prices: {}, promos: {} }]
    });
    markDirty();
    renderCatalog();
    const first = $('#catalogEditor [data-f="name"]');
    if (first) first.focus();
  }

  async function saveCatalog() {
    const box = $('#catalogErrors');
    const payload = products.map(({ _new, _open, _idTouched, ...p }) => p);
    try {
      const j = await api('/api/catalog', { method: 'POST', body: JSON.stringify({ products: payload }) });
      const open = new Set(products.filter(p => p._open).map(p => p.id));
      products = j.products.map(p => editable(p, { _open: open.has(p.id) }));
      box.hidden = true;
      clearDirty();
      renderCatalog();
      $('#catalogSource').textContent = `Custom catalog · updated ${new Date(j.updatedAt).toLocaleString('en-GB')}`;
      toast('Catalog saved.');
    } catch (e) {
      const list = e.errors && e.errors.length ? e.errors : [e.message];
      box.innerHTML = `<strong>Not saved. Please fix:</strong><ul>${list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
      box.hidden = false;
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  async function resetCatalog() {
    if (!confirm('Reset the whole catalog to the original products and prices? Your changes, new products and promotions will be lost.')) return;
    try { await api('/api/catalog', { method: 'POST', body: JSON.stringify({ reset: true }) }); await loadCatalog(); toast('Catalog reset.'); }
    catch (e) { toast(e.message); }
  }

  /* Ketersediaan manual (/api/availability) */
  let avail = { platforms: [], entries: [], picked: null, hits: [] };
  const fmtDay = ms => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
  function pick(p) {
    avail.picked = p;
    $('#availPicked').textContent = p ? `Selected: ${p.title}${p.year ? ` (${p.year})` : ''} · ${p.key}` : 'No title selected.';
    document.querySelectorAll('.avail-hit').forEach(b => b.setAttribute('aria-selected', String(b.dataset.key === (p && p.key))));
  }
  async function availSearch(q) {
    q = String(q || '').trim();
    if (!q) return;
    $('#availResults').innerHTML = '<div class="muted">Searching…</div>';
    try {
      const r = await fetch(`/api/search-title?q=${encodeURIComponent(q)}`);
      const j = await r.json().catch(() => ({}));
      avail.hits = (j.items || []).map(x => ({ key: x.id, title: x.title, year: x.year, poster: x.poster, apps: (x.availableApps || []).map(a => a.label).join(', ') }));
    } catch (e) { avail.hits = []; }
    $('#availResults').innerHTML = avail.hits.length ? avail.hits.map(h => `<button type="button" class="avail-hit" role="option" data-key="${esc(h.key)}" aria-selected="false">
        ${h.poster ? `<img src="${esc(h.poster)}" alt="">` : '<span class="ph"></span>'}
        <span><strong>${esc(h.title)}</strong>${h.year ? ` (${esc(h.year)})` : ''}<br><span class="muted">${esc(h.key)} · ${esc(h.apps || 'no platform')}</span></span></button>`).join('')
      : '<div class="muted">No titles found.</div>';
    if (avail.picked) pick(avail.hits.find(h => h.key === avail.picked.key) || avail.picked);
  }
  function renderAvail() {
    const sel = $('#availPlatform');
    if (!sel.options.length) sel.innerHTML = avail.platforms.map(p => `<option value="${esc(p.id)}">${esc(p.label)}${p.local ? ' (local)' : ''}</option>`).join('');
    const label = id => (avail.platforms.find(p => p.id === id) || { label: id }).label;
    $('#availList').innerHTML = avail.entries.length ? avail.entries.map(e => `<div class="card avail-entry${e.expired ? ' expired' : ''}">
        <div><strong>${esc(e.title || `${e.type}-${e.tmdbId}`)}</strong> <span class="muted">${esc(e.type)}-${esc(e.tmdbId)}</span><br>
          <span class="avail-tag${e.action === 'remove' ? ' remove' : ''}">${e.action === 'remove' ? 'Buang' : 'Tambah'}</span> ${esc(label(e.platformId))}
          ${e.url ? ` · <a href="${esc(e.url)}" target="_blank" rel="noopener">link</a>` : ''}${e.note ? ` · ${esc(e.note)}` : ''}
          <br><span class="muted">Added ${esc(fmtDay(e.addedAt))} · ${e.expired ? 'expired' : 'expires'} ${esc(fmtDay(e.expiresAt))}</span></div>
        <button type="button" class="btn btn-ghost btn-sm" data-avail-del="${esc(e.id)}">Delete</button></div>`).join('')
      : '<div class="state">No manual entries yet.</div>';
  }
  async function loadAvail() {
    const j = await api('/api/availability');
    avail.platforms = j.platforms || [];
    avail.entries = j.entries || [];
    renderAvail();
  }
  // admin.html#availability?key=tv-249110&title=Khunsa (pautan dari laporan Telegram): tajuk dipilih terus.
  function availFromHash() {
    const qs = new URLSearchParams(location.hash.split('?')[1] || '');
    const key = qs.get('key'); const title = qs.get('title') || '';
    if (title) { $('#availQuery').value = title; }
    if (key && /^(movie|tv)-\d+$/.test(key)) pick({ key, title: title || key });
    if (title) availSearch(title);
  }
  async function saveAvail(e) {
    e.preventDefault();
    if (!avail.picked) return toast('Pick a title first.');
    const [type, id] = avail.picked.key.split('-');
    try {
      await api('/api/availability', { method: 'POST', body: JSON.stringify({
        type, tmdbId: Number(id), title: avail.picked.title, platformId: $('#availPlatform').value,
        action: $('#availAction').value, url: $('#availUrl').value.trim(), note: $('#availNote').value.trim()
      }) });
      $('#availUrl').value = ''; $('#availNote').value = '';
      toast('Entry saved.');
      await loadAvail();
    } catch (err) { toast(err.message); }
  }

  function route() {
    if (!sessionStorage.getItem(KEY)) return show('login');
    if (location.hash === '#catalog') { show('catalog'); loadCatalog().catch(e => toast(e.message)); }
    else if (location.hash.startsWith('#availability')) { show('availability'); loadAvail().then(availFromHash).catch(e => toast(e.message)); }
    else { show('orders'); loadOrders(); }
  }

  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    sessionStorage.setItem(KEY, $('#adminKey').value.trim());
    try { await api('/api/orders'); $('#adminKey').value = ''; route(); }
    catch (err) { toast(err.message); }
  });
  $('#logoutBtn').addEventListener('click', logout);
  $('#availForm').addEventListener('submit', saveAvail);
  $('#availSearchBtn').addEventListener('click', () => availSearch($('#availQuery').value));
  $('#availQuery').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); availSearch($('#availQuery').value); } });
  $('#availResults').addEventListener('click', e => { const b = e.target.closest('.avail-hit'); if (b) pick(avail.hits.find(h => h.key === b.dataset.key)); });
  $('#availList').addEventListener('click', async e => {
    const b = e.target.closest('[data-avail-del]');
    if (!b || !confirm('Delete this entry?')) return;
    try { await api(`/api/availability?id=${encodeURIComponent(b.dataset.availDel)}`, { method: 'DELETE' }); toast('Entry deleted.'); await loadAvail(); }
    catch (err) { toast(err.message); }
  });
  $('#refreshOrders').addEventListener('click', loadOrders);
  $('#saveCatalog').addEventListener('click', saveCatalog);
  $('#resetCatalog').addEventListener('click', resetCatalog);
  $('#addProduct').addEventListener('click', addProduct);
  $('#catalogEditor').addEventListener('input', onCatalogInput);
  $('#catalogEditor').addEventListener('change', e => { if (e.target.dataset.act === 'logo') onLogoChange(e); else onCatalogInput(e); });
  $('#catalogEditor').addEventListener('click', onCatalogClick);
  $('#catalogEditor').addEventListener('toggle', e => { const d = e.target.closest('details[data-pi]'); if (d) products[Number(d.dataset.pi)]._open = d.open; }, true);
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('change', e => { if (e.target.matches('select.status')) setStatus(e.target.dataset.ref, e.target.value); });
  document.addEventListener('click', e => { const f = e.target.closest('[data-filter]'); if (f) { filter = f.dataset.filter; renderOrders(); } });
  window.addEventListener('hashchange', route);
  route();
})();

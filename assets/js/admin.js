/* SPYSTORE — halaman admin */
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
          <div><span class="ref">${esc(o.ref)}</span> <span class="muted" style="font-size:.85rem">${esc(new Date(o.createdAt).toLocaleString('en-GB'))}</span></div>
          <select class="status" data-ref="${esc(o.ref)}" aria-label="Status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </div>
        <ul>${(o.lines || []).map(l => `<li>${esc(l.name)} ${esc(l.optionLabel)}${l.months ? ` · ${l.months} mo` : ''} × ${l.qty} — ${rm2(l.subtotal)}</li>`).join('')}</ul>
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
    if (!p.options.some(o => o.promo || o.promo2)) return '';
    if (p.promoEnds && Date.now() >= Date.parse(p.promoEnds)) return 'ended';
    return 'active';
  }

  async function loadCatalog() {
    const j = await api('/api/catalog');
    products = j.products.map(p => ({ ...p, options: p.options.map(o => ({ ...o })) }));
    $('#catalogSource').textContent = j.source === 'custom' ? `Custom catalog · updated ${new Date(j.updatedAt).toLocaleString('en-GB')}` : 'Using default catalog';
    clearDirty();
    $('#catalogErrors').hidden = true;
    renderCatalog();
  }

  const num = (pi, oi, f, v, ph = '') =>
    `<input type="number" step="0.1" min="0" inputmode="decimal" data-p="${pi}" data-o="${oi}" data-f="${f}" value="${v ?? ''}" placeholder="${esc(ph)}">`;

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
        <img src="${esc(p.logo || '/assets/img/favicon.png')}" alt="">
        <span class="sum-main"><span class="sum-name">${esc(p.name || 'New product')}</span>${badges}</span>
        <span class="sum-actions">
          <button type="button" class="icon-btn" data-act="up" data-p="${pi}" aria-label="Move up" ${pi === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="icon-btn" data-act="down" data-p="${pi}" aria-label="Move down" ${pi === products.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="icon-btn danger" data-act="del-product" data-p="${pi}" aria-label="Delete product">🗑</button>
        </span>
      </summary>
      <div class="prod-body">
        <div class="logo-row">
          <img class="logo-preview" src="${esc(p.logo || '/assets/img/favicon.png')}" alt="Logo">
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
            <option value="monthly" ${dur ? 'selected' : ''}>Monthly (1 or 2 months)</option>
            <option value="package" ${dur ? '' : 'selected'}>One-off package (e.g. Robux)</option></select></div>
        </div>
        ${p._new ? `<div class="grid3"><div><label>Product ID</label><input data-p="${pi}" data-f="id" value="${esc(p.id)}" maxlength="40"><p class="hint">Permanent. Letters, numbers and dashes.</p></div></div>` : `<p class="hint">Product ID: <code>${esc(p.id)}</code></p>`}
        <div class="desc-grid"><div><label>Description (English)</label><textarea rows="3" maxlength="300" data-p="${pi}" data-f="desc">${esc(p.desc)}</textarea></div><div><label>Description (Malay)</label><textarea rows="3" maxlength="300" data-p="${pi}" data-f="desc_ms">${esc(p.desc_ms || '')}</textarea></div></div>
        <div class="ai-row"><button type="button" class="btn btn-ghost btn-sm" data-act="ai-desc" data-p="${pi}">✨ Write with AI</button><span class="hint">Writes both descriptions from the name, type and plans. Check them before you save.</span></div>

        <h4>${dur ? 'Plans' : 'Packages'}</h4>
        <div class="table-wrap"><table>
          <thead><tr><th>Name</th><th>Price (RM)</th>${dur ? '<th>2-month price</th>' : ''}<th>Stock</th><th class="promo-col">Promo price</th>${dur ? '<th class="promo-col">Promo 2-month</th>' : ''}<th></th></tr></thead>
          <tbody>${p.options.map((o, oi) => `<tr>
            <td><input class="wide" data-p="${pi}" data-o="${oi}" data-f="label" value="${esc(o.label)}" maxlength="60" placeholder="e.g. Private"></td>
            <td>${num(pi, oi, 'price', o.price)}</td>
            ${dur ? `<td>${num(pi, oi, 'price2', o.price2, o.price ? (o.price * 2).toFixed(2) : '')}</td>` : ''}
            <td><input type="number" step="1" min="0" inputmode="numeric" data-p="${pi}" data-o="${oi}" data-f="stock" value="${o.stock ?? 0}"></td>
            <td class="promo-col">${num(pi, oi, 'promo', o.promo, '—')}</td>
            ${dur ? `<td class="promo-col">${num(pi, oi, 'promo2', o.promo2, '—')}</td>` : ''}
            <td><button type="button" class="icon-btn danger" data-act="del-option" data-p="${pi}" data-o="${oi}" aria-label="Delete plan" ${p.options.length < 2 ? 'disabled' : ''}>✕</button></td>
          </tr>`).join('')}</tbody>
        </table></div>
        <button type="button" class="btn btn-ghost btn-sm" data-act="add-option" data-p="${pi}">+ Add ${dur ? 'plan' : 'package'}</button>
        <p class="hint">Leave "2-month price" empty to charge 2 × monthly price. Leave promo prices empty for no promotion.</p>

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
      else if (['price2', 'promo', 'promo2'].includes(f)) { if (el.value === '') delete o[f]; else o[f] = Number(el.value); }
      else o[f] = Number(el.value);
    } else if (f === 'active') p.active = el.checked;
    else if (f === 'needs') p.needs = el.value || null;
    else if (f === 'promoEnds') p.promoEnds = el.value ? new Date(el.value).toISOString() : '';
    else if (f === 'pricing') {
      if (e.type !== 'change') return;
      p.durations = el.value === 'monthly' ? [1, 2] : [];
      if (!p.durations.length) p.options.forEach(o => { delete o.price2; delete o.promo2; });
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

  // Jana keterangan EN + BM guna AI (api/describe). Kemas kini kotak teks tanpa render semula.
  async function aiDescribe(pi) {
    const p = products[pi];
    const card = document.querySelector(`.cat-prod[data-pi="${pi}"]`);
    const btn = card && card.querySelector('[data-act="ai-desc"]');
    if (!p || (btn && btn.disabled)) return;
    if (!String(p.name || '').trim()) { toast('Enter the product name first.'); return; }
    if (btn) { btn.disabled = true; btn.textContent = 'Writing…'; }
    try {
      const j = await api('/api/describe', { method: 'POST', body: JSON.stringify({ name: p.name, type: p.type, category: p.category, plans: p.options }) });
      p.desc = j.desc; p.desc_ms = j.desc_ms;
      if (card) {
        card.querySelector('[data-f="desc"]').value = j.desc;
        card.querySelector('[data-f="desc_ms"]').value = j.desc_ms;
      }
      markDirty();
      toast('Description written. Check it, then press Save changes.');
    } catch (e) {
      toast(e.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '✨ Write with AI'; }
    }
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
    if (act === 'ai-desc') return aiDescribe(pi);
    if (act === 'up' || act === 'down') {
      const j = act === 'up' ? pi - 1 : pi + 1;
      if (j < 0 || j >= products.length) return;
      [products[pi], products[j]] = [products[j], products[pi]];
    } else if (act === 'del-product') {
      if (!confirm(`Delete "${p.name || 'this product'}"? It will be removed from the website after you save.`)) return;
      products.splice(pi, 1);
    } else if (act === 'add-option') {
      p.options.push({ key: '', label: '', price: 0, stock: 0 });
      p._open = true;
    } else if (act === 'del-option') {
      if (p.options.length < 2) return;
      p.options.splice(Number(b.dataset.o), 1);
    } else if (act === 'clear-promo') {
      p.options.forEach(o => { delete o.promo; delete o.promo2; });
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
      toast('Logo updated — remember to save.');
    } catch (err) { toast(err.message); }
  }

  function addProduct() {
    products.unshift({
      _new: true, _open: true, id: '', name: '', short: '', category: 'streaming', logo: '', type: 'Private',
      needs: 'device', durations: [1, 2], active: true, desc: '', desc_ms: '',
      options: [{ key: '', label: 'Private', price: 0, stock: 0 }]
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
      products = j.products.map(p => ({ ...p, _open: open.has(p.id), options: p.options.map(o => ({ ...o })) }));
      box.hidden = true;
      clearDirty();
      renderCatalog();
      $('#catalogSource').textContent = `Custom catalog · updated ${new Date(j.updatedAt).toLocaleString('en-GB')}`;
      toast('Catalog saved.');
    } catch (e) {
      const list = e.errors && e.errors.length ? e.errors : [e.message];
      box.innerHTML = `<strong>Not saved — please fix:</strong><ul>${list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
      box.hidden = false;
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  async function resetCatalog() {
    if (!confirm('Reset the whole catalog to the original products and prices? Your changes, new products and promotions will be lost.')) return;
    try { await api('/api/catalog', { method: 'POST', body: JSON.stringify({ reset: true }) }); await loadCatalog(); toast('Catalog reset.'); }
    catch (e) { toast(e.message); }
  }

  function route() {
    if (!sessionStorage.getItem(KEY)) return show('login');
    if (location.hash === '#catalog') { show('catalog'); loadCatalog().catch(e => toast(e.message)); }
    else { show('orders'); loadOrders(); }
  }

  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    sessionStorage.setItem(KEY, $('#adminKey').value.trim());
    try { await api('/api/orders'); $('#adminKey').value = ''; route(); }
    catch (err) { toast(err.message); }
  });
  $('#logoutBtn').addEventListener('click', logout);
  $('#refreshOrders').addEventListener('click', loadOrders);
  $('#saveCatalog').addEventListener('click', saveCatalog);
  $('#resetCatalog').addEventListener('click', resetCatalog);
  $('#addProduct').addEventListener('click', addProduct);
  $('#catalogEditor').addEventListener('input', onCatalogInput);
  $('#catalogEditor').addEventListener('change', e => {
    if (e.target.dataset.act === 'logo') return onLogoChange(e);
    onCatalogInput(e);
    // Produk baharu: tulis keterangan automatik selepas nama diisi, jika kedua-dua keterangan masih kosong.
    const el = e.target;
    if (el.dataset.f === 'name' && el.dataset.p !== undefined) {
      const p = products[Number(el.dataset.p)];
      if (p && p._new && el.value.trim() && !String(p.desc || '').trim() && !String(p.desc_ms || '').trim()) aiDescribe(Number(el.dataset.p));
    }
  });
  $('#catalogEditor').addEventListener('click', onCatalogClick);
  $('#catalogEditor').addEventListener('toggle', e => { const d = e.target.closest('details[data-pi]'); if (d) products[Number(d.dataset.pi)]._open = d.open; }, true);
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('change', e => { if (e.target.matches('select.status')) setStatus(e.target.dataset.ref, e.target.value); });
  document.addEventListener('click', e => { const f = e.target.closest('[data-filter]'); if (f) { filter = f.dataset.filter; renderOrders(); } });
  window.addEventListener('hashchange', route);
  route();
})();

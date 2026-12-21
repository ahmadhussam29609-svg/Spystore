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
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
    return j;
  }

  function show(view) {
    $('#loginView').hidden = view !== 'login';
    $('#ordersView').hidden = view !== 'orders';
    $('#catalogView').hidden = view !== 'catalog';
    $('#adminNav').hidden = view === 'login';
    $('#logoutBtn').hidden = view === 'login';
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
  async function loadCatalog() {
    const j = await api('/api/catalog');
    products = j.products;
    $('#catalogSource').textContent = j.source === 'custom' ? `Custom catalog · updated ${new Date(j.updatedAt).toLocaleString('en-GB')}` : 'Using default catalog';
    renderCatalog();
  }

  function renderCatalog() {
    $('#catalogEditor').innerHTML = products.map((p, pi) => `
      <div class="card cat-prod">
        <h3><img src="${esc(p.logo)}" alt="">${esc(p.name)}
          <label style="margin-left:auto;font-size:.88rem;font-weight:600"><input type="checkbox" data-p="${pi}" data-f="active" ${p.active !== false ? 'checked' : ''}> Visible</label></h3>
        <div class="desc-grid"><div><label>Description (English)</label><textarea rows="2" data-p="${pi}" data-f="desc">${esc(p.desc)}</textarea></div><div><label>Description (Malay)</label><textarea rows="2" data-p="${pi}" data-f="desc_ms">${esc(p.desc_ms || '')}</textarea></div></div>
        <table>
          <thead><tr><th>Option</th><th>Price (RM)</th>${p.durations && p.durations.length ? '<th>2-month price</th>' : ''}<th>Stock</th></tr></thead>
          <tbody>${p.options.map((o, oi) => `<tr>
            <td>${esc(o.label)}</td>
            <td><input type="number" step="0.1" min="0" data-p="${pi}" data-o="${oi}" data-f="price" value="${o.price}"></td>
            ${p.durations && p.durations.length ? `<td><input type="number" step="0.1" min="0" data-p="${pi}" data-o="${oi}" data-f="price2" value="${o.price2 || ''}" placeholder="${(o.price * 2).toFixed(2)}"></td>` : ''}
            <td><input type="number" step="1" min="0" data-p="${pi}" data-o="${oi}" data-f="stock" value="${o.stock}"></td>
          </tr>`).join('')}</tbody>
        </table>
      </div>`).join('');
  }

  function onCatalogInput(e) {
    const el = e.target;
    if (!el.dataset.f) return;
    const p = products[Number(el.dataset.p)];
    const f = el.dataset.f;
    if (el.dataset.o !== undefined) {
      const o = p.options[Number(el.dataset.o)];
      if (f === 'price2') { if (el.value === '') delete o.price2; else o.price2 = Number(el.value); }
      else o[f] = Number(el.value);
    } else if (f === 'active') p.active = el.checked;
    else p[f] = el.value;
  }

  async function saveCatalog() {
    try {
      const j = await api('/api/catalog', { method: 'POST', body: JSON.stringify({ products }) });
      products = j.products;
      renderCatalog();
      $('#catalogSource').textContent = `Custom catalog · updated ${new Date(j.updatedAt).toLocaleString('en-GB')}`;
      toast('Catalog saved.');
    } catch (e) { toast(e.message); }
  }

  async function resetCatalog() {
    if (!confirm('Reset the catalog to default prices and stock?')) return;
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
  $('#catalogEditor').addEventListener('input', onCatalogInput);
  $('#catalogEditor').addEventListener('change', onCatalogInput);
  document.addEventListener('change', e => { if (e.target.matches('select.status')) setStatus(e.target.dataset.ref, e.target.value); });
  document.addEventListener('click', e => { const f = e.target.closest('[data-filter]'); if (f) { filter = f.dataset.filter; renderOrders(); } });
  window.addEventListener('hashchange', route);
  route();
})();

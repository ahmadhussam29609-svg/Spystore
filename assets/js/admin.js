/* Admin SW2W: indeks ketersediaan manual (tiada kedai) */
(() => {
  'use strict';
  const KEY = 'spystore_admin_key';
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
    $('#availabilityView').hidden = view !== 'availability';
    $('#adminNav').hidden = view === 'login';
    $('#logoutBtn').hidden = view === 'login';
  }

  function logout() { sessionStorage.removeItem(KEY); show('login'); }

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

  /* Padam data kedai lama (sementara, /api/purge-shop) */
  const purgeText = c => `Pesanan: ${c.orders} · Katalog tersuai: ${c.catalog} · Rekod had kadar pesanan: ${c.ratelimit}`;
  async function purgeCheck() {
    $('#purgeStatus').textContent = 'Menyemak…';
    try {
      const { counts } = await api('/api/purge-shop');
      const total = counts.orders + counts.catalog + counts.ratelimit;
      $('#purgeStatus').textContent = total ? purgeText(counts) : 'Tiada data kedai lama. Semuanya sudah dipadam.';
      $('#purgeRun').disabled = !total;
    } catch (err) { $('#purgeStatus').textContent = err.message; }
  }
  async function purgeRun() {
    const typed = prompt('Taip PADAM untuk memadam semua data kedai lama secara kekal.');
    if (typed !== 'PADAM') { toast('Dibatalkan.'); return; }
    $('#purgeRun').disabled = true;
    $('#purgeStatus').textContent = 'Memadam…';
    try {
      const r = await api('/api/purge-shop', { method: 'POST', body: JSON.stringify({ confirm: 'PADAM' }) });
      const left = r.remaining.orders + r.remaining.catalog + r.remaining.ratelimit;
      $('#purgeStatus').textContent = `Dipadam: ${purgeText(r.deleted)}. ${left ? `Masih tinggal: ${purgeText(r.remaining)}` : 'Tiada lagi data kedai lama.'}`;
      toast('Data kedai lama dipadam.');
    } catch (err) { $('#purgeStatus').textContent = err.message; $('#purgeRun').disabled = false; }
  }

  function route() {
    if (!sessionStorage.getItem(KEY)) return show('login');
    show('availability');
    loadAvail().then(availFromHash).catch(e => toast(e.message));
  }

  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    sessionStorage.setItem(KEY, $('#adminKey').value.trim());
    try { await api('/api/availability'); $('#adminKey').value = ''; route(); }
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
  $('#purgeCheck').addEventListener('click', purgeCheck);
  $('#purgeRun').addEventListener('click', purgeRun);
  window.addEventListener('hashchange', route);
  route();
})();

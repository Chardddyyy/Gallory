'use strict';

(async function () {
  const G = window.Gallory;
  const state = {
    tab: 'sales',
    range: '7d',
    search: '',
    memberSearch: '',
    source: 'all',
    sales: [],
    members: [],
    totalAllTimeSales: 0,
    pendingUsersCount: 0,
    reconciliation: null,
    manualAdjustments: [],
    menu: [],
    editingItem: null
  };

  function getSuperSession() {
    const s = G.getSession();
    return s && s.role === 'superadmin' ? s : null;
  }

  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('[data-satab]').forEach((b) => {
      const active = b.dataset.satab === tab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
      if (active) b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    });
    ['sales', 'reconcile', 'members', 'ledger', 'menu', 'approvals', 'piercing', 'audit'].forEach((id) => {
      document.getElementById(`satab-${id}`).classList.toggle('hidden', tab !== id);
    });
    document.getElementById('sa-range-bar').classList.toggle('hidden', !['sales', 'reconcile', 'ledger'].includes(tab));
    if (tab === 'menu') syncMenu();
    if (tab === 'approvals') syncUsers();
    if (tab === 'audit') renderAuditLog();
    if (tab === 'piercing') syncSuperPiercing();
  }

  async function syncDashboard() {
    if (!getSuperSession()) return;
    const res = await G.fetchSuperAdminDashboard(state.range);
    if (!res.ok) return;
    state.sales = res.sales || [];
    state.members = res.members || [];
    state.totalAllTimeSales = Number(res.totalAllTimeSales) || 0;
    state.pendingUsersCount = Number(res.pendingUsersCount) || 0;
    state.reconciliation = res.reconciliation || null;
    state.manualAdjustments = res.manualAdjustments || [];
    const badge = document.getElementById('sa-approvals-badge');
    badge.textContent = String(state.pendingUsersCount);
    badge.className = `badge ${state.pendingUsersCount > 0 ? 'badge--accent' : 'hidden'}`;
    const aBadge = document.getElementById('sa-audit-badge');
    aBadge.textContent = String(state.manualAdjustments.length);
    aBadge.className = `badge ${state.manualAdjustments.length > 0 ? '' : 'hidden'}`;
    renderDashboard();
    renderAuditLog();
  }

  function renderMeters(containerId, mapObj, totalVal, accent = false) {
    const el = document.getElementById(containerId);
    const entries = Object.entries(mapObj).sort((a, b) => b[1] - a[1]);
    if (entries.length === 0 || totalVal <= 0) {
      el.innerHTML = `<p class="help-note">No data for this range.</p>`;
      return;
    }
    el.innerHTML = entries.map(([label, val]) => {
      const pct = Math.round((val / totalVal) * 100);
      return `
        <div class="meter-row">
          <div class="row-between" style="font-size:0.8125rem;">
            <span>${G.esc(label)}</span>
            <span class="mono">${G.peso(val)} (${pct}%)</span>
          </div>
          <div class="meter-track"><div class="meter-fill ${accent ? 'meter-fill--accent' : ''}" style="width:${pct}%;"></div></div>
        </div>
      `;
    }).join('');
  }

  function renderAuditLog() {
    const rows = state.manualAdjustments || [];
    document.getElementById('sa-audit-count').textContent = `${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}`;
    const tbody = document.getElementById('rec-adj-tbody');
    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="muted" style="text-align:center;padding:1.5rem;">No manual adjustments recorded.</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map((a) => `
      <tr>
        <td style="font-weight:500;">${G.esc(a.customerName)}</td>
        <td>${G.esc(a.label)}</td>
        <td class="mono" style="text-align:right;">${a.qty > 0 ? `+${a.qty}` : '0'}</td>
        <td class="muted">${G.esc(a.by)}</td>
        <td class="mono muted" style="text-align:right;font-size:0.75rem;white-space:nowrap;">${G.formatDateTime(a.createdAt)}</td>
      </tr>
    `).join('');
  }

  function renderDashboard() {
    document.getElementById('sa-empty-banner').classList.toggle('hidden', state.totalAllTimeSales > 0);
    const sales = state.sales;
    const paidSales = sales.filter((s) => s.source !== 'voucher');
    const revenue = sales.reduce((sum, s) => sum + (Number(s.total) || 0), 0);
    const avg = paidSales.length ? Math.round(revenue / paidSales.length) : 0;

    document.getElementById('kpi-revenue').textContent = G.peso(revenue);
    document.getElementById('kpi-avg').textContent = `Avg. order ${G.peso(avg)}`;
    document.getElementById('kpi-orders').textContent = String(paidSales.length);
    document.getElementById('kpi-sources').textContent = `${sales.filter((s) => s.source === 'pos').length} POS · ${sales.filter((s) => s.source === 'preorder').length} pre-order`;
    document.getElementById('kpi-drinks').textContent = String(sales.reduce((sum, s) => sum + (Number(s.drinkCount) || 0), 0));
    document.getElementById('kpi-food').textContent = `${sales.reduce((sum, s) => sum + (Number(s.foodCount) || 0), 0)} food items sold`;
    document.getElementById('kpi-stamps').textContent = String(sales.reduce((sum, s) => sum + (Number(s.stampsAdded) || 0), 0));
    const redeemed = sales.reduce((sum, s) => sum + (Array.isArray(s.vouchersRedeemed) ? s.vouchersRedeemed.length : 0), 0);
    document.getElementById('kpi-redeemed').textContent = `${redeemed} voucher${redeemed === 1 ? '' : 's'} redeemed`;

    // Reconciliation & Stamp Audit (automatic order stamps only)
    const rec = state.reconciliation;
    if (rec) {
      const mb = document.getElementById('rec-match-badge');
      if (rec.isMatched) {
        mb.textContent = `Matched · ${rec.stampsFromSales} + ${rec.walkInDrinksSold} = ${rec.totalDrinksSold}`;
        mb.className = 'badge badge--ok';
      } else {
        mb.textContent = `Variance: ${rec.variance > 0 ? '+' : ''}${rec.variance} stamp${Math.abs(rec.variance) === 1 ? '' : 's'}`;
        mb.className = 'badge badge--accent';
      }
      const fmtPct = (v, d) => d > 0 ? `${Math.round((v / d) * 1000) / 10}%` : '0%';
      document.getElementById('rec-drinks-total').textContent = String(rec.totalDrinksSold);
      document.getElementById('rec-drinks-split').textContent = `${rec.stampsFromSales} stamped · ${rec.walkInDrinksSold} no account`;
      document.getElementById('rec-stamps-sales').textContent = String(rec.stampsFromSales);
      document.getElementById('rec-stamps-expected').textContent = `From ${rec.memberDrinksSold} member drink${rec.memberDrinksSold === 1 ? '' : 's'} (1 = 1)`;
      document.getElementById('rec-drinks-walkin').textContent = String(rec.walkInDrinksSold);
      document.getElementById('rec-redeemed-total').textContent = String(rec.totalRedemptions);
      document.getElementById('rec-redeemed-split').textContent = `${rec.wafflesRedeemed} Free Waffle · ${rec.drinksRedeemed} Free Drink`;

      const denom = Math.max(rec.totalDrinksSold, rec.stampsFromSales + rec.walkInDrinksSold, 1);
      const redDenom = Math.max(rec.wafflesRedeemed, rec.drinksRedeemed, rec.wafflesUnlocked, rec.drinksUnlocked, 1);
      document.getElementById('rec-bars').innerHTML = `
        <div class="meter-row">
          <div class="row-between" style="font-size:0.8125rem;">
            <span>Stamps given (with account)</span>
            <span class="mono">${rec.stampsFromSales} (${fmtPct(rec.stampsFromSales, rec.totalDrinksSold)})</span>
          </div>
          <div class="meter-track"><div class="meter-fill meter-fill--accent" style="width:${Math.round((rec.stampsFromSales / denom) * 100)}%;"></div></div>
        </div>
        <div class="meter-row">
          <div class="row-between" style="font-size:0.8125rem;">
            <span>No stamp (no account)</span>
            <span class="mono">${rec.walkInDrinksSold} (${fmtPct(rec.walkInDrinksSold, rec.totalDrinksSold)})</span>
          </div>
          <div class="meter-track"><div class="meter-fill meter-fill--muted" style="width:${Math.round((rec.walkInDrinksSold / denom) * 100)}%;"></div></div>
        </div>
        <div class="meter-row">
          <div class="row-between" style="font-size:0.8125rem;">
            <span>Free waffles redeemed</span>
            <span class="mono">${rec.wafflesRedeemed}</span>
          </div>
          <div class="meter-track"><div class="meter-fill" style="width:${Math.round((rec.wafflesRedeemed / redDenom) * 100)}%;"></div></div>
        </div>
        <div class="meter-row">
          <div class="row-between" style="font-size:0.8125rem;">
            <span>Free drinks redeemed</span>
            <span class="mono">${rec.drinksRedeemed}</span>
          </div>
          <div class="meter-track"><div class="meter-fill" style="width:${Math.round((rec.drinksRedeemed / redDenom) * 100)}%;"></div></div>
        </div>
      `;
    }

    const dayMap = new Map();
    const daysToShow = state.range === 'today' ? 1 : state.range === '30d' ? 14 : 7;
    for (let i = daysToShow - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 3600 * 1000);
      dayMap.set(d.toISOString().slice(0, 10), { label: G.formatShortDate(d.toISOString()), total: 0 });
    }
    sales.forEach((s) => {
      const key = new Date(s.createdAt).toISOString().slice(0, 10);
      if (dayMap.has(key)) dayMap.get(key).total += Number(s.total) || 0;
      else if (state.range === 'all') dayMap.set(key, { label: G.formatShortDate(s.createdAt), total: Number(s.total) || 0 });
    });
    const bars = Array.from(dayMap.values()).slice(-10);
    const maxVal = Math.max(...bars.map((b) => b.total), 1);
    const chartSum = bars.reduce((s, b) => s + b.total, 0);
    document.getElementById('chart-total-pill').textContent = G.peso(chartSum);
    function compactPeso(v) {
      if (v >= 1000) return `₱${(v / 1000).toFixed(1).replace(/\.0$/, '')}k`;
      return `₱${v}`;
    }
    document.getElementById('sa-bar-chart').innerHTML = `
      <div class="bar-chart__plot">
        ${bars.map((b) => {
          const isPeak = b.total > 0 && b.total === maxVal;
          const h = b.total > 0 ? Math.max(6, Math.round((b.total / maxVal) * 100)) : 2;
          return `
            <div class="bar-col ${isPeak ? 'bar-col--peak' : ''}" title="${G.esc(b.label)}: ${G.peso(b.total)}">
              <span class="bar-col__val">${b.total > 0 ? compactPeso(b.total) : ''}</span>
              <div class="bar-col__fill" style="height:${h}%;"></div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="bar-chart__labels">
        ${bars.map((b) => `<span class="bar-col__label">${G.esc(b.label)}</span>`).join('')}
      </div>
    `;

    const payMap = {}, catMap = {}, itemMap = {};
    sales.forEach((s) => {
      if (s.total > 0) payMap[s.paymentMethod] = (payMap[s.paymentMethod] || 0) + s.total;
      (s.items || []).forEach((it) => {
        if (it.price <= 0) return;
        const line = it.price * it.qty;
        catMap[it.category] = (catMap[it.category] || 0) + line;
        if (!itemMap[it.name]) itemMap[it.name] = { name: it.name, category: it.category, qty: 0, rev: 0 };
        itemMap[it.name].qty += it.qty;
        itemMap[it.name].rev += line;
      });
    });
    renderMeters('sa-payment-meters', payMap, revenue, false);
    renderMeters('sa-category-meters', catMap, revenue, true);

    const top = Object.values(itemMap).sort((a, b) => b.rev - a.rev).slice(0, 8);
    document.getElementById('sa-top-items').innerHTML = top.length
      ? top.map((it, idx) => `<tr><td style="font-weight:500;"><span class="mono muted" style="font-size:0.75rem;margin-right:0.5rem;">${String(idx + 1).padStart(2, '0')}</span>${G.esc(it.name)}</td><td class="muted">${G.esc(it.category)}</td><td class="mono" style="text-align:right;">${it.qty}</td><td class="mono" style="text-align:right;font-weight:600;">${G.peso(it.rev)}</td></tr>`).join('')
      : `<tr><td colspan="4" class="muted" style="text-align:center;padding:1.25rem;">No items sold in this range.</td></tr>`;

    const mq = state.memberSearch.trim().toLowerCase();
    const members = state.members.filter((m) => {
      if (!mq) return true;
      return m.displayName.toLowerCase().includes(mq)
        || (m.memberCode || '').toLowerCase().includes(mq)
        || (m.email || '').toLowerCase().includes(mq);
    });
    document.getElementById('sa-members-count').textContent = `${state.members.length} member${state.members.length === 1 ? '' : 's'}`;
    document.getElementById('sa-members-tbody').innerHTML = members.length
      ? members.map((m) => `
        <tr>
          <td>
            <div style="font-weight:600;">${G.esc(m.displayName)}</div>
            <div class="mono muted" style="font-size:0.72rem;">${G.esc(m.memberCode)} · Card #${m.cardNumber || 1}${m.email ? ` · ${G.esc(m.email)}` : ' · POS-only'}</div>
          </td>
          <td class="mono" style="white-space:nowrap;">
            <div>${m.stamps || 0}/10<span class="mini-bar"><span class="mini-bar__fill" style="width:${Math.min(100, (m.stamps || 0) * 10)}%;"></span></span></div>
            <div class="muted" style="font-size:0.7rem;">${m.lifetimeDrinks || 0} lifetime drinks</div>
          </td>
          <td class="mono" style="font-size:0.75rem;white-space:nowrap;">${m.freeWaffles || 0}W · ${m.freeDrinks || 0}D</td>
          <td style="min-width:200px;">
            ${m.lastPurchaseAt
              ? `<div style="font-size:0.8125rem;font-weight:500;">${G.formatDateTime(m.lastPurchaseAt)} · <span class="mono">${G.peso(m.lastPurchaseTotal)}</span></div>
                 <div class="help-note" style="max-width:300px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${G.esc(m.lastPurchaseSummary)}">${G.esc(m.lastPurchaseSummary)}</div>`
              : `<span class="help-note">No purchases yet</span>`}
          </td>
          <td class="mono" style="text-align:right;">${m.orderCount || 0}</td>
          <td class="mono" style="text-align:right;font-weight:600;">${G.peso(m.totalSpent || 0)}</td>
        </tr>
      `).join('')
      : `<tr><td colspan="6" class="muted" style="text-align:center;padding:1.25rem;">No matching loyalty card holders.</td></tr>`;

    const q = state.search.trim().toLowerCase();
    const filtered = sales.filter((s) => {
      if (state.source !== 'all' && s.source !== state.source) return false;
      if (q && !s.customerName.toLowerCase().includes(q) && !s.id.toLowerCase().includes(q)) return false;
      return true;
    });
    document.getElementById('sa-ledger-tbody').innerHTML = filtered.length
      ? filtered.slice(0, 100).map((s) => `<tr><td class="mono" style="white-space:nowrap;">${G.esc(s.id)}</td><td><span class="badge ${s.source === 'preorder' ? 'badge--teal' : ''}">${G.esc(s.source)}</span></td><td style="font-weight:500;white-space:nowrap;">${G.esc(s.customerName)}</td><td>${G.esc(s.items.map((i) => `${i.qty}x ${i.name}`).join(', '))}</td><td class="mono" style="font-size:0.75rem;">${s.stampsAdded > 0 ? `+${s.stampsAdded}` : '0'}</td><td class="mono" style="font-size:0.75rem;">${G.esc(s.paymentMethod)}</td><td class="mono" style="text-align:right;font-weight:600;">${G.peso(s.total)}</td><td class="mono muted" style="text-align:right;font-size:0.75rem;white-space:nowrap;">${G.formatDateTime(s.createdAt)}</td></tr>`).join('')
      : `<tr><td colspan="8" class="muted" style="text-align:center;padding:1.5rem;">No matching transactions.</td></tr>`;
  }

  // ---- MENU MANAGEMENT ----
  async function syncMenu() {
    const res = await G.fetchSuperAdminMenu();
    if (!res.ok) return;
    state.menu = res.menu || [];
    const tbody = document.getElementById('sa-menu-tbody');
    if (state.menu.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;padding:1.5rem;">No menu items yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = state.menu.map((m) => `
      <tr>
        <td><div class="table-thumb">${G.thumbHtml(m.imageUrl, m.name)}</div></td>
        <td>
          <div style="font-weight:600;">${G.esc(m.name)}</div>
          <div class="help-note">${G.esc(m.desc || '')}</div>
        </td>
        <td><span class="badge">${G.esc(m.category)}</span></td>
        <td>${m.earnsStamp ? `<span class="badge badge--ok">+1 stamp</span>` : `<span class="muted mono" style="font-size:0.75rem;">No</span>`}</td>
        <td class="mono" style="text-align:right;font-weight:600;">${G.peso(m.price)}</td>
        <td style="text-align:right;white-space:nowrap;">
          <button type="button" class="btn btn--ghost btn--ui btn--sm" data-edit-menu="${G.esc(m.id)}">Edit</button>
          <button type="button" class="btn btn--danger btn--ui btn--sm" style="margin-left:0.35rem;" data-del-menu="${G.esc(m.id)}">Delete</button>
        </td>
      </tr>
    `).join('');
  }

  const menuModal = document.getElementById('menu-modal');
  const mfPreview = document.getElementById('mf-preview');
  const mfImage = document.getElementById('mf-image');
  const mfError = document.getElementById('mf-error');

  function openMenuModal(item = null) {
    state.editingItem = item;
    mfError.classList.add('hidden');
    document.getElementById('menu-form').reset();
    document.getElementById('menu-modal-title').textContent = item ? `Edit: ${item.name}` : 'Add menu item';
    document.getElementById('mf-id').value = item ? item.id : '';
    document.getElementById('mf-name').value = item ? item.name : '';
    document.getElementById('mf-category').value = item ? item.category : 'Drinks';
    document.getElementById('mf-price').value = item ? item.price : '';
    document.getElementById('mf-stamp').checked = item ? item.earnsStamp : true;
    document.getElementById('mf-desc').value = item ? (item.desc || '') : '';
    if (item && item.imageUrl) {
      mfPreview.innerHTML = `<img src="${G.esc(item.imageUrl)}" alt="${G.esc(item.name)}" />`;
      document.getElementById('mf-image-note').textContent = 'Upload a new file to replace the current photo.';
    } else {
      mfPreview.textContent = 'Select a JPG, PNG, or WEBP image (required)';
      document.getElementById('mf-image-note').textContent = 'A photo is required before saving.';
    }
    menuModal.classList.remove('hidden');
  }

  document.getElementById('sa-add-menu-btn').addEventListener('click', () => openMenuModal(null));
  document.getElementById('menu-modal-close').addEventListener('click', () => menuModal.classList.add('hidden'));
  document.getElementById('mf-category').addEventListener('change', (e) => {
    document.getElementById('mf-stamp').checked = e.target.value === 'Drinks';
  });
  mfImage.addEventListener('change', () => {
    const file = mfImage.files && mfImage.files[0];
    if (file) {
      const url = URL.createObjectURL(file);
      mfPreview.innerHTML = `<img src="${url}" alt="Preview" />`;
    }
  });

  document.getElementById('menu-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    mfError.classList.add('hidden');
    const id = document.getElementById('mf-id').value;
    const file = mfImage.files && mfImage.files[0];

    if (!file && !(state.editingItem && state.editingItem.imageUrl)) {
      mfError.textContent = 'Please select a photo for this menu item.';
      mfError.classList.remove('hidden');
      return;
    }

    const fd = new FormData();
    fd.append('name', document.getElementById('mf-name').value);
    fd.append('category', document.getElementById('mf-category').value);
    fd.append('price', document.getElementById('mf-price').value);
    fd.append('earnsStamp', String(document.getElementById('mf-stamp').checked));
    fd.append('description', document.getElementById('mf-desc').value);
    if (file) fd.append('image', file);

    const res = id ? await G.updateMenuItem(id, fd) : await G.createMenuItem(fd);
    if (!res.ok) {
      mfError.textContent = res.error;
      mfError.classList.remove('hidden');
      return;
    }
    menuModal.classList.add('hidden');
    G.toast(id ? 'Menu item updated.' : 'Menu item added.', 'ok');
    await syncMenu();
  });

  // ---- APPROVALS ----
  async function syncUsers() {
    const res = await G.fetchUsers();
    if (!res.ok) return;
    const users = res.users || [];
    const tbody = document.getElementById('sa-users-tbody');
    tbody.innerHTML = users.map((u) => {
      const isSuper = u.role === 'superadmin';
      const stCls = u.status === 'pending' ? 'badge--warn' : u.status === 'approved' ? 'badge--ok' : 'badge--accent';
      return `
        <tr>
          <td style="font-weight:500;">${G.esc(u.fullName)}</td>
          <td class="mono" style="font-size:0.8125rem;">${G.esc(u.email)}</td>
          <td><span class="badge ${u.role === 'admin' ? 'badge--teal' : ''}">${G.esc(u.role)}</span></td>
          <td><span class="badge ${stCls}">${G.esc(u.status)}</span></td>
          <td class="mono muted" style="font-size:0.75rem;">${G.formatDateTime(u.createdAt)}</td>
          <td style="text-align:right;white-space:nowrap;">
            ${!isSuper && u.status !== 'approved' ? `<button type="button" class="btn btn--teal btn--ui btn--sm" data-sa-user="${u.id}:approved">Approve</button>` : ''}
            ${!isSuper && u.status !== 'rejected' ? `<button type="button" class="btn btn--danger btn--ui btn--sm" style="margin-left:0.35rem;" data-sa-user="${u.id}:rejected">Decline</button>` : ''}
            ${isSuper ? `<span class="help-note">Owner</span>` : ''}
          </td>
        </tr>
      `;
    }).join('');
  }

  document.querySelectorAll('[data-satab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.satab)));
  document.getElementById('sa-range-tabs').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-range]');
    if (!btn) return;
    state.range = btn.dataset.range;
    document.querySelectorAll('#sa-range-tabs .tab-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
    await syncDashboard();
  });
  document.getElementById('sa-search').addEventListener('input', (e) => { state.search = e.target.value; renderDashboard(); });
  document.getElementById('sa-member-search').addEventListener('input', (e) => { state.memberSearch = e.target.value; renderDashboard(); });
  document.getElementById('sa-source-filter').addEventListener('change', (e) => { state.source = e.target.value; renderDashboard(); });
  document.getElementById('sa-export-btn').addEventListener('click', () => {
    G.exportReportExcel(state.range);
    G.toast('Downloading Excel report (.xlsx)...', 'ok');
  });

  async function doSeed() {
    const res = await G.loadSampleData();
    if (!res.ok) return G.toast(res.error, 'error');
    await syncDashboard();
    G.toast('Loaded sample sales into MySQL.', 'ok');
  }
  document.getElementById('sa-seed-btn').addEventListener('click', doSeed);
  document.getElementById('sa-seed-inline').addEventListener('click', doSeed);
  document.getElementById('sa-clear-btn').addEventListener('click', async () => {
    if (!confirm('Clear all customers, pre-orders, and sales from MySQL?')) return;
    const res = await G.clearAllData();
    if (!res.ok) return G.toast(res.error, 'error');
    await syncDashboard();
    G.toast('All sales data cleared from MySQL.');
  });

  document.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-menu]');
    if (editBtn) {
      const item = state.menu.find((m) => m.id === editBtn.dataset.editMenu);
      if (item) openMenuModal(item);
      return;
    }
    const delBtn = e.target.closest('[data-del-menu]');
    if (delBtn) {
      const item = state.menu.find((m) => m.id === delBtn.dataset.delMenu);
      if (!item || !confirm(`Delete "${item.name}" from the menu?`)) return;
      const res = await G.deleteMenuItem(item.id);
      if (!res.ok) return G.toast(res.error, 'error');
      G.toast('Menu item deleted.', 'ok');
      await syncMenu();
      return;
    }
    const uBtn = e.target.closest('[data-sa-user]');
    if (uBtn) {
      const [id, status] = uBtn.dataset.saUser.split(':');
      const res = await G.updateUserStatus(id, status);
      if (!res.ok) return G.toast(res.error, 'error');
      G.toast(`Account ${status}.`, 'ok');
      await Promise.all([syncUsers(), syncDashboard()]);
    }
  });

  // --- Piercing Calendar & Request Management (Super Admin) ---
  const saPrc = {
    month: (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })(),
    today: '',
    days: [],
    counts: {},
    selectedDate: '',
    filter: '',
    requests: []
  };

  function populateSuperDayForm() {
    document.getElementById('sa-prc-date').value = saPrc.selectedDate;
    const info = saPrc.days.find((d) => d.slotDate === saPrc.selectedDate);
    document.getElementById('sa-prc-status').value = info && ['open', 'closed', 'store_closed'].includes(info.status) ? info.status : 'open';
    document.getElementById('sa-prc-hours').value = info ? (info.hoursLabel || '') : '';
    document.getElementById('sa-prc-note').value = info ? (info.note || '') : '';
  }

  function renderSuperPiercing() {
    document.getElementById('sa-prc-month-label').textContent = `${G.formatCalendarMonth(saPrc.month)} · Click a date to edit`;
    document.getElementById('sa-prc-calendar').innerHTML = G.renderCalendarHtml({
      month: saPrc.month,
      today: saPrc.today,
      days: saPrc.days,
      counts: saPrc.counts,
      selectedDate: saPrc.selectedDate
    });

    const listEl = document.getElementById('sa-prc-list');
    if (saPrc.requests.length === 0) {
      listEl.innerHTML = `<p class="help-note">No piercing requests found for this filter.</p>`;
      return;
    }
    listEl.innerHTML = saPrc.requests.map((r) => {
      const cls = r.status === 'approved' ? 'badge--ok' : r.status === 'pending' ? 'badge--warn' : r.status === 'declined' ? 'badge--accent' : '';
      return `
        <div class="panel panel--alt stack-sm">
          <div class="row-between" style="flex-wrap:wrap;">
            <div class="row-wrap">
              <strong>${G.esc(G.formatIsoDateLabel(r.slotDate))}</strong>
              <span class="mono muted" style="font-size:0.8125rem;">${G.esc(r.preferredTime)}</span>
              <strong>${G.esc(r.customerName)}</strong>
              <span class="mono muted" style="font-size:0.75rem;">${G.esc(r.customerEmail)}</span>
              <span class="badge ${cls}">${G.esc(r.status)}</span>
            </div>
            <span class="mono muted" style="font-size:0.75rem;">${G.esc(r.id)}</span>
          </div>
          <div style="font-size:0.9375rem;">Placement: <strong>${G.esc(r.placement)}</strong></div>
          ${r.note ? `<p class="help-note">Customer note: ${G.esc(r.note)}</p>` : ''}
          ${r.adminNote ? `<p class="help-note" style="color:var(--ink);">Staff note: ${G.esc(r.adminNote)}${r.reviewedBy ? ` (${G.esc(r.reviewedBy)})` : ''}</p>` : ''}
          <div class="row-wrap" style="margin-top:0.3rem;">
            ${r.status !== 'cancelled' ? `
              <input type="text" class="input" data-sa-prc-note="${G.esc(r.id)}" value="${G.esc(r.adminNote)}" placeholder="Optional note for customer..." style="flex:1;min-width:160px;min-height:36px;font-size:0.8125rem;" />
              <button type="button" class="btn btn--teal btn--ui btn--sm" data-sa-prc-act="${G.esc(r.id)}:approved">Approve</button>
              <button type="button" class="btn btn--ghost btn--ui btn--sm" data-sa-prc-act="${G.esc(r.id)}:declined">Decline</button>
            ` : ''}
            <button type="button" class="btn btn--ghost btn--ui btn--sm" data-sa-prc-edit="${G.esc(r.id)}">Edit</button>
            <button type="button" class="btn btn--danger btn--ui btn--sm" data-sa-prc-del="${G.esc(r.id)}">Delete</button>
          </div>
        </div>
      `;
    }).join('');
  }

  async function syncSuperPiercing() {
    if (!getSuperSession()) return;
    const [calRes, reqRes] = await Promise.all([
      G.fetchPiercingCalendar(saPrc.month),
      G.fetchPiercingRequests(saPrc.filter)
    ]);
    if (calRes.ok) {
      saPrc.today = calRes.today || '';
      saPrc.days = calRes.days || [];
      saPrc.counts = calRes.counts || {};
      if (!saPrc.selectedDate && saPrc.today) {
        saPrc.selectedDate = saPrc.today;
        populateSuperDayForm();
      }
    }
    if (reqRes.ok) {
      saPrc.requests = reqRes.requests || [];
      const b = document.getElementById('sa-piercing-badge');
      const cnt = Number(reqRes.pendingCount) || 0;
      b.textContent = String(cnt);
      b.className = `badge ${cnt > 0 ? 'badge--accent' : 'hidden'}`;
    }
    renderSuperPiercing();
  }

  document.getElementById('sa-prc-prev').addEventListener('click', () => {
    saPrc.month = G.shiftCalendarMonth(saPrc.month, -1);
    syncSuperPiercing();
  });
  document.getElementById('sa-prc-next').addEventListener('click', () => {
    saPrc.month = G.shiftCalendarMonth(saPrc.month, 1);
    syncSuperPiercing();
  });
  document.getElementById('sa-prc-calendar').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cal-date]');
    if (!btn) return;
    saPrc.selectedDate = btn.dataset.calDate;
    document.getElementById('sa-prc-date-end').value = '';
    populateSuperDayForm();
    renderSuperPiercing();
  });
  document.getElementById('sa-prc-date').addEventListener('change', (e) => {
    if (e.target.value) {
      saPrc.selectedDate = e.target.value;
      populateSuperDayForm();
      renderSuperPiercing();
    }
  });
  document.getElementById('sa-prc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const startDate = document.getElementById('sa-prc-date').value || saPrc.selectedDate;
    const endDate = document.getElementById('sa-prc-date-end').value || '';
    if (!startDate) return G.toast('Select a start date first.', 'error');
    const res = await G.savePiercingDay(startDate, {
      endDate,
      status: document.getElementById('sa-prc-status').value,
      hoursLabel: document.getElementById('sa-prc-hours').value,
      note: document.getElementById('sa-prc-note').value
    });
    if (!res.ok) return G.toast(res.error || 'Could not save date.', 'error');
    const count = Number(res.updatedCount) || 1;
    G.toast(count > 1 ? `Saved ${count} dates (${startDate} to ${endDate}).` : `Saved ${startDate}.`, 'ok');
    document.getElementById('sa-prc-date-end').value = '';
    await syncSuperPiercing();
  });
  document.getElementById('sa-prc-reset').addEventListener('click', async () => {
    const startDate = document.getElementById('sa-prc-date').value || saPrc.selectedDate;
    const endDate = document.getElementById('sa-prc-date-end').value || '';
    if (!startDate) return G.toast('Select a date first.', 'error');
    const res = await G.resetPiercingDay(startDate, endDate);
    if (!res.ok) return G.toast(res.error || 'Could not reset date.', 'error');
    G.toast(endDate ? `Reset ${startDate} to ${endDate} to open.` : `Reset ${startDate} to default (open).`, 'ok');
    document.getElementById('sa-prc-date-end').value = '';
    await syncSuperPiercing();
    populateSuperDayForm();
  });
  document.getElementById('sa-prc-filter').addEventListener('change', (e) => {
    saPrc.filter = e.target.value;
    syncSuperPiercing();
  });

  const prcModal = document.getElementById('prc-modal');
  function openPrcModal(req = null) {
    document.getElementById('prc-modal-title').textContent = req ? `Edit schedule (${req.id})` : 'Add piercing schedule';
    document.getElementById('pm-id').value = req ? req.id : '';
    document.getElementById('pm-date').value = req ? req.slotDate : (saPrc.selectedDate || saPrc.today || '');
    document.getElementById('pm-time').value = req ? req.preferredTime : '2:00 PM';
    document.getElementById('pm-name').value = req ? req.customerName : '';
    document.getElementById('pm-email').value = req ? (req.customerEmail || '') : '';
    document.getElementById('pm-placement').value = req ? req.placement : '';
    document.getElementById('pm-status').value = req ? req.status : 'approved';
    document.getElementById('pm-note').value = req ? (req.note || '') : '';
    document.getElementById('pm-admin-note').value = req ? (req.adminNote || '') : '';
    prcModal.classList.remove('hidden');
  }
  function closePrcModal() { prcModal.classList.add('hidden'); }
  document.getElementById('prc-modal-close').addEventListener('click', closePrcModal);
  document.getElementById('pm-cancel').addEventListener('click', closePrcModal);
  prcModal.addEventListener('click', (e) => { if (e.target === prcModal) closePrcModal(); });

  document.getElementById('prc-modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('pm-id').value.trim();
    const payload = {
      slotDate: document.getElementById('pm-date').value,
      preferredTime: document.getElementById('pm-time').value,
      customerName: document.getElementById('pm-name').value,
      customerEmail: document.getElementById('pm-email').value,
      placement: document.getElementById('pm-placement').value,
      status: document.getElementById('pm-status').value,
      note: document.getElementById('pm-note').value,
      adminNote: document.getElementById('pm-admin-note').value
    };
    const res = id ? await G.updatePiercingRequest(id, payload) : await G.createPiercingAdmin(payload);
    if (!res.ok) return G.toast(res.error || 'Could not save schedule.', 'error');
    G.toast(id ? `Updated ${id}.` : 'Piercing schedule added.', 'ok');
    closePrcModal();
    await syncSuperPiercing();
  });

  document.getElementById('sa-prc-list').addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-sa-prc-edit]');
    if (editBtn) {
      const item = saPrc.requests.find((r) => r.id === editBtn.dataset.saPrcEdit);
      if (item) openPrcModal(item);
      return;
    }
    const delBtn = e.target.closest('[data-sa-prc-del]');
    if (delBtn) {
      const id = delBtn.dataset.saPrcDel;
      if (!confirm(`Delete piercing schedule ${id}?`)) return;
      const res = await G.deletePiercingRequest(id);
      if (!res.ok) return G.toast(res.error || 'Could not delete schedule.', 'error');
      G.toast(`Deleted ${id}.`, 'ok');
      await syncSuperPiercing();
      return;
    }
    const btn = e.target.closest('[data-sa-prc-act]');
    if (!btn) return;
    const [id, status] = btn.dataset.saPrcAct.split(':');
    const noteEl = document.querySelector(`[data-sa-prc-note="${CSS.escape(id)}"]`);
    const adminNote = noteEl ? noteEl.value.trim() : '';
    const res = await G.updatePiercingRequestStatus(id, status, adminNote);
    if (!res.ok) return G.toast(res.error || 'Could not update request.', 'error');
    G.toast(`Request ${id} marked ${status}.`, 'ok');
    await syncSuperPiercing();
  });

  await G.refreshSession();
  G.initHeader('superadmin');
  const session = getSuperSession();
  document.getElementById('sa-gate').classList.toggle('hidden', Boolean(session));
  document.getElementById('sa-app').classList.toggle('hidden', !session);
  if (session) await Promise.all([syncDashboard(), syncSuperPiercing()]);
})();

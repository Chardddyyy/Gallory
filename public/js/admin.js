'use strict';

(async function () {
  const G = window.Gallory;
  const state = {
    tab: 'checkin',
    category: 'All',
    checkinInput: '',
    activeCustomerName: '',
    attachWaffle: false,
    attachDrink: false,
    activePreOrderId: null,
    cart: new Map(),
    customers: [],
    customerMap: {},
    preorders: [],
    sales: [],
    users: [],
    pendingUsersCount: 0,
    prepLeadMins: Math.max(5, Number(localStorage.getItem('gallory_prep_lead_mins')) || 20),
    soundOn: localStorage.getItem('gallory_prep_sound') !== 'off',
    notifiedPrepIds: new Set(),
    knownOrderIds: new Set(),
    initialLoaded: false,
    baseTitle: document.title,
    pollTick: 0
  };

  function getStaffSession() {
    const s = G.getSession();
    return s && s.role === 'admin' ? s : null;
  }

  function findCustomer(query) {
    const raw = String(query || '').trim();
    if (!raw) return null;
    const k = G.normalizeKey(raw);
    if (k && state.customerMap[k]) return state.customerMap[k];
    const lower = raw.toLowerCase();
    return state.customers.find((c) =>
      String(c.memberCode || '').toLowerCase() === lower ||
      String(c.email || '').toLowerCase() === lower
    ) || null;
  }

  async function syncAdminData() {
    if (!getStaffSession()) return;
    const res = await G.fetchAdminBootstrap();
    if (res.ok) {
      state.customers = res.customers || [];
      state.customerMap = Object.fromEntries(state.customers.map((c) => [c.key, c]));
      const dl = document.getElementById('checkin-customers-list');
      if (dl) {
        dl.innerHTML = state.customers.map((c) =>
          `<option value="${G.esc(c.displayName)}" label="${G.esc(`${c.memberCode}${c.email ? ` · ${c.email}` : ''} · ${c.stamps || 0}/10`)}"></option>`
        ).join('');
      }
      state.preorders = res.preorders || [];
      state.sales = res.sales || [];
      state.pendingUsersCount = Number(res.pendingUsersCount) || 0;
      const ab = document.getElementById('approvals-badge');
      if (ab) {
        ab.textContent = String(state.pendingUsersCount);
        ab.className = `badge ${state.pendingUsersCount > 0 ? 'badge--accent' : 'hidden'}`;
      }
      if (res.stats) {
        const t = res.stats.today;
        const a = res.stats.allTime;
        document.getElementById('adm-drinks-today').textContent = String(t.drinksSold);
        document.getElementById('adm-drinks-split').textContent = `${t.memberDrinks} member · ${t.walkInDrinks} walk-in`;
        document.getElementById('adm-stamps-today').textContent = String(t.totalStampsIssued);
        document.getElementById('adm-stamps-sub').textContent = `${t.stampsFromSales} from completed orders`;
        document.getElementById('adm-redeem-today').textContent = String(t.totalRedemptions);
        document.getElementById('adm-redeem-split').textContent = `${t.wafflesRedeemed} waffle · ${t.drinksRedeemed} drink`;
        document.getElementById('adm-redeem-all').textContent = String(a.totalRedemptions);
        document.getElementById('adm-redeem-all-sub').textContent = `${a.wafflesRedeemed} waffle · ${a.drinksRedeemed} drink`;
      }
      renderCheckinStatus();
      renderPosCustomerBar();
      renderPosRecent();
      renderQueue();
    }
  }

  async function syncUsers() {
    const res = await G.fetchUsers();
    if (!res.ok) return;
    state.users = res.users || [];
    const tbody = document.getElementById('admin-users-tbody');
    if (state.users.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;padding:1.5rem;">No accounts found.</td></tr>`;
      return;
    }
    const session = getStaffSession();
    tbody.innerHTML = state.users.map((u) => {
      const canAct = u.role === 'customer';
      const stCls = u.status === 'pending' ? 'badge--warn' : u.status === 'approved' ? 'badge--ok' : 'badge--accent';
      return `
        <tr>
          <td style="font-weight:500;">${G.esc(u.fullName)}</td>
          <td class="mono" style="font-size:0.8125rem;">${G.esc(u.email)}</td>
          <td><span class="badge">${G.esc(u.role)}</span></td>
          <td><span class="badge ${stCls}">${G.esc(u.status)}</span></td>
          <td class="mono muted" style="font-size:0.75rem;">${G.formatDateTime(u.createdAt)}</td>
          <td style="text-align:right;white-space:nowrap;">
            ${canAct && u.status !== 'approved' ? `<button type="button" class="btn btn--teal btn--ui btn--sm" data-user-act="${u.id}:approved">Approve</button>` : ''}
            ${canAct && u.status !== 'rejected' ? `<button type="button" class="btn btn--danger btn--ui btn--sm" style="margin-left:0.35rem;" data-user-act="${u.id}:rejected">Decline</button>` : ''}
            ${!canAct ? `<span class="help-note">—</span>` : ''}
          </td>
        </tr>
      `;
    }).join('');
  }

  async function renderGateOrApp() {
    G.initHeader('admin');
    const session = getStaffSession();
    document.getElementById('admin-gate').classList.toggle('hidden', Boolean(session));
    document.getElementById('admin-app').classList.toggle('hidden', !session);

    if (session) {
      await syncAdminData();
      renderPosMenu();
      renderPosCart();
    }
  }

  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('[data-atab]').forEach((b) => {
      const active = b.dataset.atab === tab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    document.getElementById('atab-checkin').classList.toggle('hidden', tab !== 'checkin');
    document.getElementById('atab-pos').classList.toggle('hidden', tab !== 'pos');
    document.getElementById('atab-queue').classList.toggle('hidden', tab !== 'queue');
    document.getElementById('atab-approvals').classList.toggle('hidden', tab !== 'approvals');
    document.getElementById('atab-piercing').classList.toggle('hidden', tab !== 'piercing');
    if (tab === 'pos') {
      G.loadMenu(true).then(() => renderPosMenu());
      renderPosCustomerBar();
      renderPosCart();
    }
    if (tab === 'queue') renderQueue();
    if (tab === 'approvals') syncUsers();
    if (tab === 'piercing') syncAdminPiercing();
  }

  function renderCheckinStatus() {
    const raw = state.checkinInput.trim();
    document.getElementById('checkin-clear-btn').classList.toggle('hidden', !raw);
    const statusBox = document.getElementById('checkin-status');
    const notFound = document.getElementById('checkin-not-found');
    const proceedBtn = document.getElementById('proceed-pos-btn');

    if (!raw) {
      statusBox.classList.add('hidden');
      notFound.classList.add('hidden');
      proceedBtn.disabled = false;
      proceedBtn.textContent = 'Continue to POS as Walk-in Guest (No account)';
      return;
    }

    const existing = findCustomer(raw);
    if (!existing) {
      statusBox.classList.add('hidden');
      notFound.textContent = 'No approved customer account found. Leave blank for walk-in.';
      notFound.classList.remove('hidden');
      document.getElementById('cs-attach-waffle').checked = false;
      document.getElementById('cs-attach-drink').checked = false;
      proceedBtn.disabled = true;
      proceedBtn.textContent = 'Select a registered account or clear';
      return;
    }

    notFound.classList.add('hidden');
    statusBox.classList.remove('hidden');
    proceedBtn.disabled = false;
    const name = existing.displayName;
    const stamps = Number(existing.stamps) || 0;
    const waffles = Number(existing.freeWaffles) || 0;
    const drinks = Number(existing.freeDrinks) || 0;

    document.getElementById('cs-name').textContent = name;
    document.getElementById('cs-sub').textContent = `Member ${existing.memberCode}${existing.email ? ` · ${existing.email}` : ''} · ${existing.lifetimeDrinks || 0} lifetime drinks`;
    document.getElementById('cs-stamps').textContent = `${stamps} / 10 stamps`;
    document.getElementById('cs-waffles').textContent = String(waffles);
    document.getElementById('cs-drinks').textContent = String(drinks);
    document.getElementById('cs-redeem-waffle').disabled = waffles < 1;
    document.getElementById('cs-redeem-drink').disabled = drinks < 1;

    const attachBox = document.getElementById('cs-attach-box');
    document.getElementById('cs-attach-w-wrap').classList.toggle('hidden', waffles < 1);
    document.getElementById('cs-attach-d-wrap').classList.toggle('hidden', drinks < 1);
    if (waffles < 1) document.getElementById('cs-attach-waffle').checked = false;
    if (drinks < 1) document.getElementById('cs-attach-drink').checked = false;
    attachBox.classList.toggle('hidden', waffles < 1 && drinks < 1);

    proceedBtn.textContent = `Go to POS with ${name}`;
  }

  function proceedToPos() {
    const raw = state.checkinInput.trim();
    if (raw) {
      const existing = findCustomer(raw);
      if (!existing) return G.toast('No approved customer account found. Leave blank for walk-in.', 'error');
      state.activeCustomerName = existing.displayName;
    } else {
      state.activeCustomerName = '';
    }
    state.attachWaffle = document.getElementById('cs-attach-waffle').checked;
    state.attachDrink = document.getElementById('cs-attach-drink').checked;
    document.getElementById('pv-waffle').checked = state.attachWaffle;
    document.getElementById('pv-drink').checked = state.attachDrink;
    setTab('pos');
  }

  function renderPosCustomerBar() {
    const badge = document.getElementById('pos-cust-badge');
    const info = document.getElementById('pos-cust-info');
    const vBox = document.getElementById('pos-voucher-box');
    const key = G.normalizeKey(state.activeCustomerName);

    if (!key) {
      badge.textContent = 'Walk-in Guest';
      badge.className = 'badge';
      info.textContent = 'No loyalty account attached · 0 stamps will be added';
      vBox.classList.add('hidden');
      document.getElementById('pv-waffle').checked = false;
      document.getElementById('pv-drink').checked = false;
    } else {
      const rec = findCustomer(key);
      const name = rec ? rec.displayName : state.activeCustomerName;
      const stamps = rec ? Number(rec.stamps) || 0 : 0;
      const waffles = rec ? Number(rec.freeWaffles) || 0 : 0;
      const drinks = rec ? Number(rec.freeDrinks) || 0 : 0;
      badge.textContent = name;
      badge.className = 'badge badge--teal';
      info.textContent = rec
        ? `${rec.memberCode} · ${stamps}/10 stamps · ${waffles} waffle, ${drinks} drink voucher(s)`
        : 'New member · card will be created on checkout';

      document.getElementById('pv-w-wrap').classList.toggle('hidden', waffles < 1);
      document.getElementById('pv-d-wrap').classList.toggle('hidden', drinks < 1);
      if (waffles < 1) document.getElementById('pv-waffle').checked = false;
      if (drinks < 1) document.getElementById('pv-drink').checked = false;
      vBox.classList.toggle('hidden', waffles < 1 && drinks < 1);
    }

    const poBanner = document.getElementById('pos-preorder-banner');
    if (state.activePreOrderId) {
      const po = state.preorders.find((o) => o.id === state.activePreOrderId);
      if (po) {
        poBanner.classList.remove('hidden');
        const isDine = po.orderType === 'dinein';
        const seatInfo = isDine ? `Dine-in (${po.reservedChairs || `${po.guestCount} guest(s)`})` : 'Pick-up';
        document.getElementById('pos-po-title').textContent = `Pre-Order ${po.id}`;
        document.getElementById('pos-po-meta').textContent = `${seatInfo} · ${po.pickupTime}${po.note ? ` · Note: ${po.note}` : ''}`;
      } else {
        state.activePreOrderId = null;
        poBanner.classList.add('hidden');
      }
    } else {
      poBanner.classList.add('hidden');
    }
  }

  function renderPosMenu() {
    const grid = document.getElementById('pos-menu-grid');
    const list = state.category === 'All' ? G.MENU : G.MENU.filter((m) => m.category === state.category);
    grid.innerHTML = list.map((m) => `
      <button type="button" class="pad-item" data-pos-add="${m.id}">
        <div class="pad-item__thumb">${G.thumbHtml(m.imageUrl, m.name)}</div>
        <div class="pad-item__body">
          <div class="pad-item__name">${G.esc(m.name)}</div>
          <div class="pad-item__meta">
            <span class="pad-item__price">${G.peso(m.price)}</span>
            ${m.earnsStamp ? `<span class="pad-item__stamp">+1 stamp</span>` : `<span class="muted mono" style="font-size:0.65rem;">${G.esc(m.category)}</span>`}
          </div>
        </div>
      </button>
    `).join('');
  }

  function renderPosCart() {
    const listEl = document.getElementById('pos-cart-list');
    let drinks = 0;
    let food = 0;
    let total = 0;

    if (state.cart.size === 0) {
      listEl.innerHTML = `<p class="help-note" style="padding:1.25rem 0;text-align:center;">Tap menu items to start an order.</p>`;
    } else {
      const rows = [];
      state.cart.forEach((qty, id) => {
        const m = G.MENU_MAP[id];
        if (!m || qty <= 0) return;
        total += m.price * qty;
        if (m.earnsStamp) drinks += qty;
        else food += qty;
        rows.push(`
          <div class="cart-row">
            <div style="min-width:0;">
              <div style="font-size:0.875rem;font-weight:600;">${G.esc(m.name)}</div>
              <div class="mono muted" style="font-size:0.75rem;">${G.peso(m.price)}${m.earnsStamp ? ' · Drink (+1 stamp)' : ' · No stamp'}</div>
            </div>
            <div class="qty-ctrl">
              <button type="button" class="qty-btn" data-pqty-id="${m.id}" data-delta="-1" aria-label="Decrease ${G.esc(m.name)}">−</button>
              <span class="mono" style="min-width:22px;text-align:center;font-weight:600;">${qty}</span>
              <button type="button" class="qty-btn" data-pqty-id="${m.id}" data-delta="1" aria-label="Increase ${G.esc(m.name)}">+</button>
            </div>
          </div>
        `);
      });
      listEl.innerHTML = rows.join('');
    }

    const key = G.normalizeKey(state.activeCustomerName);
    const stampsToAdd = key ? drinks : 0;

    document.getElementById('pos-drinks-qty').textContent = String(drinks);
    document.getElementById('pos-food-qty').textContent = String(food);
    document.getElementById('pos-stamps-add').textContent = key ? `+${stampsToAdd}` : '0 (walk-in)';
    document.getElementById('pos-total').textContent = G.peso(total);

    const mRow = document.getElementById('pos-milestone-row');
    const mText = document.getElementById('pos-milestone-text');
    if (key && drinks > 0) {
      const rec = findCustomer(key);
      const cur = rec ? Number(rec.stamps) || 0 : 0;
      const sim = G.applyStamps(cur, drinks);
      const tags = [];
      if (sim.wafflesEarned > 0) tags.push(`+${sim.wafflesEarned} Waffle`);
      if (sim.drinksEarned > 0) tags.push(`+${sim.drinksEarned} Free Drink`);
      mRow.classList.remove('hidden');
      mText.textContent = tags.length ? `${cur}/10 → ${sim.stamps}/10 (${tags.join(', ')})` : `${cur}/10 → ${sim.stamps}/10`;
    } else {
      mRow.classList.add('hidden');
    }

    const completeBtn = document.getElementById('pos-complete-btn');
    completeBtn.textContent = key && drinks > 0 ? `Complete order & add +${drinks} stamp${drinks === 1 ? '' : 's'}` : 'Complete order & record sale';
  }

  function renderPosRecent() {
    const sales = state.sales.slice(0, 15);
    document.getElementById('pos-recent-count').textContent = `${sales.length} shown`;
    const tbody = document.getElementById('pos-recent-tbody');
    if (sales.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted" style="text-align:center;padding:1.5rem;">No transactions recorded yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = sales.map((s) => `
      <tr>
        <td class="mono" style="white-space:nowrap;">${G.esc(s.id)}</td>
        <td style="font-weight:500;white-space:nowrap;">${G.esc(s.customerName)}</td>
        <td>${G.esc(s.items.map((i) => `${i.qty}x ${i.name}`).join(', '))}</td>
        <td class="mono" style="font-size:0.75rem;color:var(--accent);white-space:nowrap;">${G.esc(s.cardUpdate)}</td>
        <td class="mono" style="font-size:0.75rem;">${G.esc(s.paymentMethod)}</td>
        <td class="mono" style="text-align:right;font-weight:600;">${G.peso(s.total)}</td>
        <td class="mono muted" style="text-align:right;font-size:0.75rem;white-space:nowrap;">${G.formatDateTime(s.createdAt)}</td>
      </tr>
    `).join('');
  }

  function parseDueMs(order) {
    const created = new Date(order.createdAt).getTime() || Date.now();
    const raw = String(order.pickupTime || '').trim();
    const m12 = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (m12) {
      let h = Number(m12[1]) % 12;
      if (m12[3].toUpperCase() === 'PM') h += 12;
      const d = new Date(created);
      d.setHours(h, Number(m12[2]), 0, 0);
      if (d.getTime() < created - 2 * 3600000) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
    const m24 = raw.match(/^(\d{1,2}):(\d{2})$/);
    if (m24) {
      const d = new Date(created);
      d.setHours(Number(m24[1]), Number(m24[2]), 0, 0);
      if (d.getTime() < created - 2 * 3600000) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
    const mMin = raw.match(/in\s+(\d+)\s*min/i);
    if (mMin) return created + Number(mMin[1]) * 60000;
    const mHr = raw.match(/in\s+(\d+(?:\.\d+)?)\s*h(?:ou)?r/i);
    if (mHr) return created + Number(mHr[1]) * 3600000;
    return created + 15 * 60000;
  }

  function getOrderTiming(order) {
    const dueMs = parseDueMs(order);
    const minsLeft = Math.round((dueMs - Date.now()) / 60000);
    const isOverdue = minsLeft < 0;
    const isDueSoon = minsLeft <= state.prepLeadMins;
    let label = '';
    if (minsLeft < 0) label = `Overdue ${Math.abs(minsLeft)}m`;
    else if (minsLeft === 0) label = 'Due now';
    else if (minsLeft < 60) label = `In ${minsLeft}m`;
    else label = `In ${Math.floor(minsLeft / 60)}h ${minsLeft % 60}m`;
    return { dueMs, minsLeft, isOverdue, isDueSoon, label };
  }

  function playAlertChime() {
    if (!state.soundOn) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      [784, 1046.5].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const t = ctx.currentTime + i * 0.16;
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.3);
      });
    } catch { /* autoplay blocked until user gesture */ }
  }

  function sendDesktopNotif(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try { new Notification(title, { body, icon: 'images/icon-192.png' }); } catch {}
  }

  function sortOrdersForQueue(orders) {
    const rank = (o, t) => {
      if (o.status === 'pending' && t.isDueSoon) return 0;
      if (o.status === 'preparing') return 1;
      if (o.status === 'pending') return 2;
      if (o.status === 'ready') return 3;
      return 4;
    };
    return [...orders]
      .map((o) => ({ order: o, timing: getOrderTiming(o) }))
      .sort((a, b) => {
        const ra = rank(a.order, a.timing);
        const rb = rank(b.order, b.timing);
        if (ra !== rb) return ra - rb;
        if (ra <= 3) return a.timing.dueMs - b.timing.dueMs;
        return new Date(b.order.createdAt).getTime() - new Date(a.order.createdAt).getTime();
      });
  }

  function renderPrepControls() {
    const sel = document.getElementById('prep-lead-select');
    if (sel) sel.value = String(state.prepLeadMins);
    const sBtn = document.getElementById('prep-sound-btn');
    if (sBtn) sBtn.textContent = state.soundOn ? 'Sound: On' : 'Sound: Off';
    const nBtn = document.getElementById('prep-notif-btn');
    if (nBtn && 'Notification' in window) {
      nBtn.classList.toggle('hidden', Notification.permission === 'granted' || Notification.permission === 'denied');
    }
  }

  function checkPrepAlerts(sorted) {
    const activeIds = new Set(sorted.filter((x) => ['pending', 'preparing', 'ready'].includes(x.order.status)).map((x) => x.order.id));
    for (const id of [...state.notifiedPrepIds]) {
      const item = sorted.find((x) => x.order.id === id);
      if (!item || item.order.status !== 'pending' || !activeIds.has(id)) state.notifiedPrepIds.delete(id);
    }

    const urgent = sorted.filter((x) => x.order.status === 'pending' && x.timing.isDueSoon);
    document.title = urgent.length > 0 ? `(${urgent.length} PREP) ${state.baseTitle}` : state.baseTitle;

    const banner = document.getElementById('prep-alert-banner');
    if (urgent.length === 0) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
    } else {
      const hasOverdue = urgent.some((x) => x.timing.isOverdue);
      banner.className = `prep-banner${hasOverdue ? ' prep-banner--overdue' : ''}`;
      const top = urgent[0];
      const extra = urgent.length > 1 ? ` (+${urgent.length - 1} more due soon)` : '';
      const canAskNotif = 'Notification' in window && Notification.permission === 'default';
      banner.innerHTML = `
        <div class="row-between" style="flex-wrap:wrap;gap:0.75rem;">
          <div style="min-width:0;">
            <div class="row-wrap" style="align-items:center;gap:0.5rem;">
              <span class="badge ${hasOverdue ? 'badge--accent' : 'badge--warn'}">${hasOverdue ? 'Overdue' : 'Prepare now'}</span>
              <strong style="font-size:0.9375rem;">${G.esc(top.order.customerName)} · ${G.esc(top.order.pickupTime)} (${G.esc(top.timing.label)})${G.esc(extra)}</strong>
            </div>
            <div class="help-note" style="margin-top:0.2rem;">${G.esc(top.order.items.map((i) => `${i.qty}x ${i.name}`).join(', '))}</div>
          </div>
          <div class="row-wrap">
            <button type="button" class="btn btn--teal btn--ui btn--sm" data-po-status="${top.order.id}:preparing">Start preparing</button>
            <button type="button" class="btn btn--ghost btn--ui btn--sm" data-goto-queue="1">View queue</button>
            ${canAskNotif ? `<button type="button" class="btn btn--ghost btn--ui btn--sm" data-enable-notif="1">Enable alerts</button>` : ''}
          </div>
        </div>
      `;
    }

    let shouldChime = false;
    const newlyUrgent = urgent.filter((x) => !state.notifiedPrepIds.has(x.order.id));
    if (newlyUrgent.length > 0) {
      newlyUrgent.forEach((x) => state.notifiedPrepIds.add(x.order.id));
      shouldChime = true;
      const first = newlyUrgent[0];
      const msg = `${first.order.customerName} (${first.order.pickupTime} · ${first.timing.label})${newlyUrgent.length > 1 ? ` and ${newlyUrgent.length - 1} more` : ''}`;
      G.toast(`Prepare now: ${msg}`, 'warn');
      sendDesktopNotif('Gallory Naic · Prepare order', msg);
    }

    if (state.initialLoaded) {
      const brandNew = sorted.filter((x) => x.order.status === 'pending' && !state.knownOrderIds.has(x.order.id) && !newlyUrgent.some((u) => u.order.id === x.order.id));
      if (brandNew.length > 0) {
        shouldChime = true;
        const n = brandNew[0].order;
        G.toast(`New pre-order: ${n.customerName} for ${n.pickupTime}.`, 'ok');
        sendDesktopNotif('Gallory Naic · New pre-order', `${n.customerName} — ${n.pickupTime}`);
      }
    }
    sorted.forEach((x) => state.knownOrderIds.add(x.order.id));
    state.initialLoaded = true;
    if (shouldChime) playAlertChime();
  }

  function renderQueue() {
    const sorted = sortOrdersForQueue(state.preorders);
    const active = sorted.filter((x) => ['pending', 'preparing', 'ready'].includes(x.order.status));
    const urgentCount = active.filter((x) => x.order.status === 'pending' && x.timing.isDueSoon).length;
    const badge = document.getElementById('queue-badge');
    badge.textContent = urgentCount > 0 ? `${urgentCount} due` : String(active.length);
    badge.className = `badge ${urgentCount > 0 ? 'badge--accent' : active.length > 0 ? 'badge--teal' : 'hidden'}`;

    const preview = document.getElementById('checkin-queue-preview');
    if (active.length === 0) {
      preview.innerHTML = `<p class="help-note">No active pre-orders right now.</p>`;
    } else {
      preview.innerHTML = active.slice(0, 3).map(({ order: o, timing: t }) => {
        const urg = o.status === 'pending' && t.isDueSoon;
        const cardCls = urg ? (t.isOverdue ? ' po-card--overdue' : ' po-card--urgent') : '';
        return `
        <div class="panel panel--alt row-between${cardCls}" style="padding:0.7rem;">
          <div style="min-width:0;">
            <div style="font-size:0.875rem;font-weight:600;">${G.esc(o.customerName)} <span class="mono muted" style="font-size:0.75rem;">${G.esc(o.id)}</span></div>
            <div class="help-note">${o.orderType === 'dinein' ? `Dine-in (${G.esc(o.reservedChairs || 'auto')})` : 'Pick-up'} · ${G.esc(o.pickupTime)} (${G.esc(t.label)}) · ${G.peso(o.subtotal)}</div>
          </div>
          <button type="button" class="btn btn--teal btn--ui btn--sm" data-load-po="${o.id}">Load</button>
        </div>
      `;
      }).join('');
    }

    const list = document.getElementById('queue-list');
    if (sorted.length === 0) {
      list.innerHTML = `<p class="help-note" style="padding:1rem 0;">No customer pre-orders have been placed yet.</p>`;
      checkPrepAlerts(sorted);
      return;
    }

    list.innerHTML = sorted.slice(0, 30).map(({ order: o, timing: t }) => {
      const isOpen = ['pending', 'preparing', 'ready'].includes(o.status);
      const needsPrep = o.status === 'pending' && t.isDueSoon;
      const cardCls = needsPrep ? (t.isOverdue ? ' po-card--overdue' : ' po-card--urgent') : '';
      const timeBadge = isOpen && o.status !== 'ready'
        ? `<span class="badge ${t.isOverdue ? 'badge--accent' : needsPrep ? 'badge--warn' : ''}">${G.esc(t.label)}${needsPrep && !t.isOverdue ? ' · Start prep' : ''}</span>`
        : '';
      const vReq = [];
      if (o.requestedVouchers && o.requestedVouchers.waffle) vReq.push('Free Waffle');
      if (o.requestedVouchers && o.requestedVouchers.drink) vReq.push('Free Drink');
      const statusCls = o.status === 'pending' ? 'badge--warn' : o.status === 'preparing' ? 'badge--teal' : o.status === 'ready' ? 'badge--ok' : '';
      const isDine = o.orderType === 'dinein';
      const typeBadge = isDine
        ? `<span class="badge badge--teal">Dine-in${o.reservedChairs ? ` · ${G.esc(o.reservedChairs)}` : ''}</span>`
        : `<span class="badge">Pick-up</span>`;
      const payBadge = o.paymentMethod === 'gcash'
        ? (o.paymentStatus === 'paid'
            ? `<span class="badge badge--ok">GCash · Paid</span>`
            : `<span class="badge badge--warn">GCash · Verify proof</span>`)
        : (o.paymentStatus === 'paid'
            ? `<span class="badge badge--ok">Paid</span>`
            : `<span class="badge">Pay upon pick-up</span>`);
      return `
        <div class="panel panel--alt stack-sm${cardCls}">
          <div class="row-between" style="flex-wrap:wrap;">
            <div class="row-wrap">
              <strong class="mono">${G.esc(o.id)}</strong>
              <strong>${G.esc(o.customerName)}</strong>
              ${timeBadge}
              ${typeBadge}
              ${payBadge}
              <span class="badge ${statusCls}">${G.esc(o.status)}</span>
            </div>
            <strong class="mono">${G.peso(o.subtotal)}</strong>
          </div>
          <div style="font-size:0.9375rem;">${G.esc(o.items.map((i) => `${i.qty}x ${i.name}`).join(', '))}</div>
          <div class="row-wrap mono muted" style="font-size:0.75rem;">
            <span>${isDine ? 'Arrival' : 'Pick-up'}: ${G.esc(o.pickupTime)}</span>
            ${isDine && o.reservedChairs ? `<span>· Chairs: ${G.esc(o.reservedChairs)}</span>` : ''}
            ${o.gcashRef ? `<span>· Ref: ${G.esc(o.gcashRef)}</span>` : ''}
            <span>· ${o.drinkCount} drink(s)</span>
            ${vReq.length ? `<span>· Requested voucher: ${G.esc(vReq.join(', '))}</span>` : ''}
            <span>· ${G.formatDateTime(o.createdAt)}</span>
          </div>
          ${o.paymentProofUrl ? `
            <div class="row-wrap" style="margin-top:0.25rem;">
              <a href="${G.esc(o.paymentProofUrl)}" target="_blank" rel="noopener" class="btn btn--ghost btn--ui btn--sm">View GCash proof</a>
              ${o.paymentStatus !== 'paid' && isOpen ? `<button type="button" class="btn btn--dark btn--ui btn--sm" data-po-pay="${o.id}:paid">Mark GCash paid</button>` : ''}
            </div>
          ` : ''}
          ${o.note ? `<p class="help-note">Note: ${G.esc(o.note)}</p>` : ''}
          ${isOpen ? `
            <div class="row-wrap" style="margin-top:0.35rem;">
              ${o.status === 'pending' ? `<button type="button" class="btn ${needsPrep ? 'btn--teal' : 'btn--ghost'} btn--ui btn--sm" data-po-status="${o.id}:preparing">Mark preparing</button>` : ''}
              ${o.status !== 'ready' ? `<button type="button" class="btn btn--ghost btn--ui btn--sm" data-po-status="${o.id}:ready">Mark ready</button>` : ''}
              <button type="button" class="btn btn--teal btn--ui btn--sm" data-load-po="${o.id}">Open in POS &amp; complete</button>
              <button type="button" class="btn btn--ghost btn--ui btn--sm" data-po-status="${o.id}:cancelled">Cancel</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
    checkPrepAlerts(sorted);
  }

  function loadPreOrderIntoPos(orderId) {
    const po = state.preorders.find((o) => o.id === orderId);
    if (!po) return;
    state.activeCustomerName = po.customerName;
    state.checkinInput = po.customerName;
    document.getElementById('checkin-name').value = po.customerName;
    state.activePreOrderId = po.id;
    state.cart.clear();
    po.items.forEach((i) => state.cart.set(i.id, i.qty));
    document.getElementById('pv-waffle').checked = Boolean(po.requestedVouchers && po.requestedVouchers.waffle);
    document.getElementById('pv-drink').checked = Boolean(po.requestedVouchers && po.requestedVouchers.drink);
    if (po.paymentMethod === 'gcash') {
      document.getElementById('pos-payment').value = 'GCash';
    }
    setTab('pos');
    G.toast(`Loaded ${po.id} for ${po.customerName}.`);
  }

  function showReceipt(sale, customer) {
    document.getElementById('rc-id').textContent = sale.id;
    const lines = sale.items.map((i) => `
      <div class="summary-row" style="font-size:0.875rem;">
        <span>${i.qty}x ${G.esc(i.name)}</span>
        <span class="mono">${i.price > 0 ? G.peso(i.price * i.qty) : 'FREE'}</span>
      </div>
    `).join('');

    document.getElementById('rc-body').innerHTML = `
      <div class="row-between" style="font-size:0.875rem;">
        <span class="muted">Customer</span>
        <strong>${G.esc(sale.customerName)}</strong>
      </div>
      <div class="row-between" style="font-size:0.875rem;">
        <span class="muted">Payment</span>
        <span class="mono">${G.esc(sale.paymentMethod)}</span>
      </div>
      <hr class="divider" />
      ${lines}
      <div class="summary-row summary-row--total">
        <span>Total</span>
        <span class="mono">${G.peso(sale.total)}</span>
      </div>
      <div class="panel panel--alt" style="padding:0.75rem;margin-top:0.75rem;font-size:0.875rem;">
        <strong>Loyalty update:</strong> ${G.esc(sale.cardUpdate)}
        ${customer ? `<div class="mono muted" style="font-size:0.75rem;margin-top:0.25rem;">${customer.memberCode} · ${customer.stamps}/10 stamps · ${customer.freeWaffles} waffle, ${customer.freeDrinks} drink voucher(s)</div>` : ''}
      </div>
    `;
    document.getElementById('receipt-modal').classList.remove('hidden');
  }

  document.querySelectorAll('[data-atab]').forEach((b) => {
    b.addEventListener('click', () => setTab(b.dataset.atab));
  });

  const checkinInput = document.getElementById('checkin-name');
  checkinInput.addEventListener('input', (e) => {
    state.checkinInput = e.target.value;
    renderCheckinStatus();
  });

  document.getElementById('checkin-clear-btn').addEventListener('click', () => {
    state.checkinInput = '';
    checkinInput.value = '';
    renderCheckinStatus();
    checkinInput.focus();
  });

  document.getElementById('cs-redeem-waffle').addEventListener('click', async () => {
    const res = await G.redeemVoucherStandalone(state.checkinInput, 'waffle');
    if (!res.ok) return G.toast(res.error, 'error');
    G.toast(`Redeemed Free Waffle for ${res.customer.displayName}.`, 'ok');
    await syncAdminData();
  });

  document.getElementById('cs-redeem-drink').addEventListener('click', async () => {
    const res = await G.redeemVoucherStandalone(state.checkinInput, 'drink');
    if (!res.ok) return G.toast(res.error, 'error');
    G.toast(`Redeemed Free Drink for ${res.customer.displayName}.`, 'ok');
    await syncAdminData();
  });

  document.getElementById('proceed-pos-btn').addEventListener('click', proceedToPos);
  document.getElementById('open-queue-btn').addEventListener('click', () => setTab('queue'));
  document.getElementById('pos-change-cust-btn').addEventListener('click', () => {
    state.checkinInput = state.activeCustomerName;
    checkinInput.value = state.activeCustomerName;
    renderCheckinStatus();
    setTab('checkin');
  });

  document.getElementById('pos-po-detach').addEventListener('click', () => {
    state.activePreOrderId = null;
    renderPosCustomerBar();
  });

  document.getElementById('pos-cat-filters').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-pcat]');
    if (!chip) return;
    state.category = chip.dataset.pcat;
    document.querySelectorAll('#pos-cat-filters .chip').forEach((c) => c.classList.toggle('is-selected', c === chip));
    renderPosMenu();
  });

  document.getElementById('pos-menu-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pos-add]');
    if (!btn) return;
    const id = btn.dataset.posAdd;
    state.cart.set(id, (state.cart.get(id) || 0) + 1);
    renderPosCart();
  });

  document.getElementById('pos-cart-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pqty-id]');
    if (!btn) return;
    const id = btn.dataset.pqtyId;
    const next = (state.cart.get(id) || 0) + Number(btn.dataset.delta);
    if (next <= 0) state.cart.delete(id);
    else state.cart.set(id, next);
    renderPosCart();
  });

  document.getElementById('pos-clear-cart').addEventListener('click', () => {
    state.cart.clear();
    renderPosCart();
  });

  document.getElementById('pos-complete-btn').addEventListener('click', async () => {
    if (!getStaffSession()) return;
    const items = [];
    state.cart.forEach((qty, id) => { if (qty > 0) items.push({ id, qty }); });
    const res = await G.completeSale({
      customerName: state.activeCustomerName,
      items,
      paymentMethod: document.getElementById('pos-payment').value,
      redeemWaffle: document.getElementById('pv-waffle').checked,
      redeemDrink: document.getElementById('pv-drink').checked,
      preOrderId: state.activePreOrderId
    });
    if (!res.ok) return G.toast(res.error, 'error');

    state.cart.clear();
    state.activePreOrderId = null;
    document.getElementById('pv-waffle').checked = false;
    document.getElementById('pv-drink').checked = false;
    renderPosCart();
    await syncAdminData();
    showReceipt(res.sale, res.customer);
  });

  document.getElementById('rc-new-btn').addEventListener('click', () => {
    document.getElementById('receipt-modal').classList.add('hidden');
    state.activeCustomerName = '';
    state.checkinInput = '';
    checkinInput.value = '';
    document.getElementById('cs-attach-waffle').checked = false;
    document.getElementById('cs-attach-drink').checked = false;
    renderCheckinStatus();
    setTab('checkin');
  });

  document.addEventListener('click', async (e) => {
    const loadBtn = e.target.closest('[data-load-po]');
    if (loadBtn) {
      loadPreOrderIntoPos(loadBtn.dataset.loadPo);
      return;
    }
    const payBtn = e.target.closest('[data-po-pay]');
    if (payBtn) {
      const [id, pStatus] = payBtn.dataset.poPay.split(':');
      const res = await G.updatePreOrderStatus(id, undefined, pStatus);
      if (!res.ok) return G.toast(res.error, 'error');
      await syncAdminData();
      G.toast(`Pre-order ${id} marked GCash paid.`, 'ok');
      return;
    }
    if (e.target.closest('[data-goto-queue]')) {
      setTab('queue');
      return;
    }
    if (e.target.closest('[data-enable-notif]')) {
      requestDesktopNotif();
      return;
    }
    const stBtn = e.target.closest('[data-po-status]');
    if (stBtn) {
      const [id, status] = stBtn.dataset.poStatus.split(':');
      const res = await G.updatePreOrderStatus(id, status);
      if (!res.ok) return G.toast(res.error, 'error');
      await syncAdminData();
      G.toast(`Pre-order ${id} marked ${status}.`, 'ok');
      return;
    }
    const uBtn = e.target.closest('[data-user-act]');
    if (uBtn) {
      const [id, status] = uBtn.dataset.userAct.split(':');
      const res = await G.updateUserStatus(id, status);
      if (!res.ok) return G.toast(res.error, 'error');
      G.toast(`Account ${status}.`, 'ok');
      await Promise.all([syncUsers(), syncAdminData()]);
    }
  });

  async function requestDesktopNotif() {
    if (!('Notification' in window)) return G.toast('Browser notifications are not supported here.', 'error');
    const perm = await Notification.requestPermission();
    renderPrepControls();
    renderQueue();
    if (perm === 'granted') {
      playAlertChime();
      G.toast('Desktop alerts enabled for incoming pre-orders.', 'ok');
    }
  }

  document.getElementById('prep-lead-select').addEventListener('change', (e) => {
    state.prepLeadMins = Math.max(5, Number(e.target.value) || 20);
    localStorage.setItem('gallory_prep_lead_mins', String(state.prepLeadMins));
    state.notifiedPrepIds.clear();
    renderQueue();
  });
  document.getElementById('prep-sound-btn').addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    localStorage.setItem('gallory_prep_sound', state.soundOn ? 'on' : 'off');
    renderPrepControls();
    if (state.soundOn) playAlertChime();
  });
  document.getElementById('prep-notif-btn').addEventListener('click', requestDesktopNotif);
  renderPrepControls();

  // --- Piercing Schedule (Read-only for Admin) ---
  const aPrc = {
    month: (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })(),
    today: '',
    days: [],
    counts: {},
    selectedDate: '',
    requests: []
  };

  function renderAdminPiercing() {
    document.getElementById('a-prc-month-label').textContent = `${G.formatCalendarMonth(aPrc.month)} · View only`;
    document.getElementById('a-prc-calendar').innerHTML = G.renderCalendarHtml({
      month: aPrc.month,
      today: aPrc.today,
      days: aPrc.days,
      counts: aPrc.counts,
      selectedDate: aPrc.selectedDate
    });

    const detail = document.getElementById('a-prc-day-detail');
    if (!aPrc.selectedDate) {
      detail.innerHTML = 'Select a date to view schedule status and appointments.';
    } else {
      const info = aPrc.days.find((d) => d.slotDate === aPrc.selectedDate);
      const st = info ? info.status : 'open';
      const stLabel = st === 'store_closed' ? 'Store closed' : st === 'closed' ? 'No piercing' : 'Open';
      const stCls = st === 'store_closed' ? 'badge--accent' : st === 'closed' ? 'badge--warn' : 'badge--ok';
      const dayReqs = aPrc.requests.filter((r) => r.slotDate === aPrc.selectedDate && r.status !== 'cancelled');
      detail.innerHTML = `
        <div class="stack-sm">
          <div class="row-between">
            <strong style="color:var(--ink);">${G.esc(G.formatIsoDateLabel(aPrc.selectedDate))}</strong>
            <span class="badge ${stCls}">${stLabel}</span>
          </div>
          ${info && info.hoursLabel ? `<div>Hours: <span class="mono">${G.esc(info.hoursLabel)}</span></div>` : ''}
          ${info && info.note ? `<div>Note: ${G.esc(info.note)}</div>` : ''}
          <div style="margin-top:0.35rem;">
            ${dayReqs.length === 0 ? 'No requests on this date.' : dayReqs.map((r) => `
              <div style="padding:0.35rem 0;border-top:1px solid var(--hairline);">
                <strong style="color:var(--ink);">${G.esc(r.preferredTime)}</strong> · ${G.esc(r.customerName)} (${G.esc(r.placement)})
                <span class="badge ${r.status === 'approved' ? 'badge--ok' : r.status === 'pending' ? 'badge--warn' : ''}" style="margin-left:0.25rem;">${G.esc(r.status)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    const tbody = document.getElementById('a-prc-tbody');
    if (aPrc.requests.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="muted" style="text-align:center;padding:1.25rem;">No piercing schedule requests yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = aPrc.requests.map((r) => {
      const cls = r.status === 'approved' ? 'badge--ok' : r.status === 'pending' ? 'badge--warn' : r.status === 'declined' ? 'badge--accent' : '';
      return `
        <tr>
          <td class="mono" style="white-space:nowrap;">${G.esc(G.formatIsoDateLabel(r.slotDate))}<br><span class="muted">${G.esc(r.preferredTime)}</span></td>
          <td><strong>${G.esc(r.customerName)}</strong><br><span class="mono muted" style="font-size:0.72rem;">${G.esc(r.customerEmail)}</span></td>
          <td>${G.esc(r.placement)}</td>
          <td class="muted">${G.esc(r.note || '—')}${r.adminNote ? `<br><span style="color:var(--ink);">Staff: ${G.esc(r.adminNote)}</span>` : ''}</td>
          <td><span class="badge ${cls}">${G.esc(r.status)}</span></td>
        </tr>
      `;
    }).join('');
  }

  async function syncAdminPiercing() {
    if (!getStaffSession()) return;
    const [calRes, reqRes] = await Promise.all([
      G.fetchPiercingCalendar(aPrc.month),
      G.fetchPiercingRequests()
    ]);
    if (calRes.ok) {
      aPrc.today = calRes.today || '';
      aPrc.days = calRes.days || [];
      aPrc.counts = calRes.counts || {};
    }
    if (reqRes.ok) {
      aPrc.requests = reqRes.requests || [];
      const b = document.getElementById('adm-piercing-badge');
      const cnt = Number(reqRes.pendingCount) || 0;
      b.textContent = String(cnt);
      b.className = `badge ${cnt > 0 ? 'badge--warn' : 'hidden'}`;
    }
    renderAdminPiercing();
  }

  document.getElementById('a-prc-prev').addEventListener('click', () => {
    aPrc.month = G.shiftCalendarMonth(aPrc.month, -1);
    syncAdminPiercing();
  });
  document.getElementById('a-prc-next').addEventListener('click', () => {
    aPrc.month = G.shiftCalendarMonth(aPrc.month, 1);
    syncAdminPiercing();
  });
  document.getElementById('a-prc-calendar').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cal-date]');
    if (!btn) return;
    aPrc.selectedDate = btn.dataset.calDate;
    renderAdminPiercing();
  });

  setInterval(() => {
    if (!getStaffSession()) return;
    state.pollTick += 1;
    if (!document.hidden || state.pollTick % 6 === 0) {
      syncAdminData();
      if (!document.hidden && state.tab === 'piercing') syncAdminPiercing();
    } else {
      checkPrepAlerts(sortOrdersForQueue(state.preorders));
    }
  }, 5000);

  await Promise.all([G.refreshSession(), G.loadMenu()]);
  await renderGateOrApp();
  if (getStaffSession()) syncAdminPiercing();
})();

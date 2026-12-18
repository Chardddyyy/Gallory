'use strict';

(async function () {
  const G = window.Gallory;
  const state = {
    tab: 'card',
    category: 'All',
    orderType: 'pickup',
    paymentMethod: 'pickup',
    cart: new Map(),
    customer: null,
    preorders: [],
    archives: []
  };

  function defaultTimeValue() {
    const d = new Date(Date.now() + 20 * 60000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  document.getElementById('order-pickup').value = defaultTimeValue();

  async function syncSeats() {
    const res = await G.fetchSeats();
    const el = document.getElementById('order-seats-avail');
    if (res.ok && el) {
      el.textContent = `${res.availableCount} of ${res.totalChairs} available`;
    }
  }

  function getCustomerSession() {
    const s = G.getSession();
    return s && s.role === 'customer' ? s : null;
  }

  async function syncCustomerData() {
    if (!getCustomerSession()) return;
    const res = await G.fetchCustomerPortal();
    if (res.ok) {
      state.customer = res.customer;
      state.preorders = res.preorders || [];
      state.archives = res.archives || [];
      const closedBanner = document.getElementById('store-closed-banner');
      if (closedBanner && res.storeStatus) {
        if (res.storeStatus.closedToday) {
          closedBanner.textContent = `The store is closed today${res.storeStatus.note ? ` — ${res.storeStatus.note}` : ''}. Advance ordering is unavailable until our next open day.`;
          closedBanner.classList.remove('hidden');
        } else {
          closedBanner.classList.add('hidden');
        }
      }
      renderCard();
      renderMyOrders();
      renderArchives();
    }
  }

  async function renderGateOrApp() {
    G.initHeader('customer');
    const session = getCustomerSession();
    document.getElementById('cust-gate').classList.toggle('hidden', Boolean(session));
    document.getElementById('cust-app').classList.toggle('hidden', !session);
    if (session) {
      document.getElementById('cust-heading').textContent = session.displayName;
      await syncCustomerData();
      renderOrderMenu();
      renderOrderCart();
    }
  }

  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('[data-ctab]').forEach((b) => {
      const active = b.dataset.ctab === tab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    document.getElementById('ctab-card').classList.toggle('hidden', tab !== 'card');
    document.getElementById('ctab-order').classList.toggle('hidden', tab !== 'order');
    document.getElementById('ctab-preorders').classList.toggle('hidden', tab !== 'preorders');
    document.getElementById('ctab-piercing').classList.toggle('hidden', tab !== 'piercing');
    if (tab === 'piercing') syncCustomerPiercing();
  }

  function renderCard() {
    const rec = state.customer;
    if (!rec) return;
    const stamps = Number(rec.stamps) || 0;
    const waffles = Number(rec.freeWaffles) || 0;
    const drinks = Number(rec.freeDrinks) || 0;
    const waffleClaimed = Boolean(rec.waffleClaimed);
    const heldW = Number(rec.heldWaffles) || 0;
    const heldD = Number(rec.heldDrinks) || 0;
    const availW = waffleClaimed ? 0 : Math.max(0, waffles - heldW);
    const availD = Math.max(0, drinks - heldD);
    const cardNum = Number(rec.cardNumber) || 1;

    document.getElementById('card-title').textContent = `Gallory Stamp Card · #${cardNum}`;
    document.getElementById('card-code').textContent = rec.memberCode;
    document.getElementById('card-grid').innerHTML = G.renderStampGridHtml(stamps);
    document.getElementById('card-ratio').textContent = `${stamps} / 10`;
    document.getElementById('card-lifetime').textContent = String(rec.lifetimeDrinks || 0);

    const prog = document.getElementById('card-progress');
    if (stamps >= 10) {
      prog.textContent = 'Card complete. Claim your Free drink to save a picture and start a new card.';
    } else if (stamps < 5) {
      const left = 5 - stamps;
      prog.textContent = `${left} more drink${left === 1 ? '' : 's'} until your Free waffle`;
    } else {
      const left = 10 - stamps;
      prog.textContent = `${left} more drink${left === 1 ? '' : 's'} until your Free drink`;
    }

    const bw = document.getElementById('badge-waffle');
    const btnW = document.getElementById('btn-claim-waffle');
    bw.textContent = waffleClaimed ? '✓' : String(availW);
    bw.className = `badge ${availW > 0 ? 'badge--accent' : waffleClaimed ? 'badge--ok' : heldW > 0 ? 'badge--teal' : ''}`;
    bw.style.cssText = 'width:46px;height:46px;font-size:1.15rem;border-radius:6px;';
    if (waffleClaimed) {
      document.getElementById('sub-waffle').textContent = 'Already claimed on this card';
      btnW.classList.add('hidden');
    } else if (availW > 0) {
      document.getElementById('sub-waffle').textContent = 'Ready · 1-time claim before reset';
      btnW.classList.remove('hidden');
    } else if (heldW > 0) {
      document.getElementById('sub-waffle').textContent = 'Applied to a pending pre-order';
      btnW.classList.add('hidden');
    } else {
      document.getElementById('sub-waffle').textContent = 'Earned on your 5th drink';
      btnW.classList.add('hidden');
    }

    const bd = document.getElementById('badge-drink');
    const btnD = document.getElementById('btn-claim-drink');
    const drinkBanner = document.getElementById('banner-drink');
    bd.textContent = String(availD);
    bd.style.cssText = 'width:46px;height:46px;font-size:1.15rem;border-radius:6px;';
    if (availD > 0) {
      drinkBanner.classList.add('panel--teal');
      bd.className = 'badge badge--accent';
      document.getElementById('sub-drink').textContent = 'Ready · claiming resets card to 0/10';
      btnD.classList.remove('hidden');
    } else if (heldD > 0) {
      drinkBanner.classList.remove('panel--teal');
      bd.className = 'badge badge--teal';
      document.getElementById('sub-drink').textContent = 'Applied to a pending pre-order';
      btnD.classList.add('hidden');
    } else {
      drinkBanner.classList.remove('panel--teal');
      bd.className = 'badge';
      document.getElementById('sub-drink').textContent = 'Earned on your 10th drink';
      btnD.classList.add('hidden');
    }

    const histEl = document.getElementById('card-history');
    const hist = Array.isArray(rec.history) ? [...rec.history].reverse().slice(0, 15) : [];
    if (hist.length === 0) {
      histEl.innerHTML = `<p class="help-note" style="padding:1rem 0;">No activity yet. Order ahead or give your name at the counter to earn stamps on drinks.</p>`;
    } else {
      histEl.innerHTML = hist.map((h) => {
        const isRedeem = h.type && h.type.startsWith('redeem');
        const badgeText = isRedeem ? 'Redeemed' : h.qty > 0 ? `+${h.qty} stamp${h.qty === 1 ? '' : 's'}` : 'Recorded';
        const badgeCls = isRedeem ? 'badge badge--teal' : h.qty > 0 ? 'badge badge--ok' : 'badge';
        return `
          <div class="cart-row">
            <div style="min-width:0;">
              <div style="font-size:0.875rem;font-weight:500;">${G.esc(h.label)}</div>
              <div class="mono muted" style="font-size:0.75rem;">${G.formatDateTime(h.timestamp)}</div>
            </div>
            <span class="${badgeCls}" style="flex-shrink:0;">${badgeText}</span>
          </div>
        `;
      }).join('');
    }

    const vBox = document.getElementById('order-voucher-box');
    document.getElementById('req-waffle-avail').textContent = String(availW);
    document.getElementById('req-drink-avail').textContent = String(availD);
    document.getElementById('req-waffle-wrap').classList.toggle('hidden', availW < 1);
    document.getElementById('req-drink-wrap').classList.toggle('hidden', availD < 1);
    if (availW < 1) document.getElementById('req-waffle').checked = false;
    if (availD < 1) document.getElementById('req-drink').checked = false;
    vBox.classList.toggle('hidden', availW < 1 && availD < 1);
  }

  function renderOrderMenu() {
    const grid = document.getElementById('order-menu-grid');
    const list = state.category === 'All'
      ? G.MENU
      : G.MENU.filter((m) => m.category === state.category);

    grid.innerHTML = list.map((m) => `
      <button type="button" class="pad-item" data-add-id="${m.id}">
        <div class="pad-item__thumb">${G.thumbHtml(m.imageUrl, m.name)}</div>
        <div class="pad-item__body">
          <div>
            <div class="pad-item__name">${G.esc(m.name)}</div>
            <div class="muted" style="font-size:0.75rem;margin-top:0.15rem;">${G.esc(m.desc || '')}</div>
          </div>
          <div class="pad-item__meta">
            <span class="pad-item__price">${G.peso(m.price)}</span>
            ${m.earnsStamp ? `<span class="pad-item__stamp">+1 stamp</span>` : `<span class="muted mono" style="font-size:0.65rem;">Food</span>`}
          </div>
        </div>
      </button>
    `).join('');
  }

  function renderOrderCart() {
    const listEl = document.getElementById('order-cart-list');
    let drinks = 0;
    let food = 0;
    let total = 0;
    let count = 0;

    if (state.cart.size === 0) {
      listEl.innerHTML = `<p class="help-note" style="padding:1.25rem 0;text-align:center;">Your tray is empty. Tap items on the left to add them.</p>`;
    } else {
      const rows = [];
      state.cart.forEach((qty, id) => {
        const m = G.MENU_MAP[id];
        if (!m || qty <= 0) return;
        count += qty;
        total += m.price * qty;
        if (m.earnsStamp) drinks += qty;
        else food += qty;
        rows.push(`
          <div class="cart-row">
            <div style="min-width:0;">
              <div style="font-size:0.875rem;font-weight:600;">${G.esc(m.name)}</div>
              <div class="mono muted" style="font-size:0.75rem;">${G.peso(m.price)}${m.earnsStamp ? ' · +1 stamp' : ''}</div>
            </div>
            <div class="qty-ctrl">
              <button type="button" class="qty-btn" data-qty-id="${m.id}" data-delta="-1" aria-label="Decrease ${G.esc(m.name)}">−</button>
              <span class="mono" style="min-width:22px;text-align:center;font-weight:600;">${qty}</span>
              <button type="button" class="qty-btn" data-qty-id="${m.id}" data-delta="1" aria-label="Increase ${G.esc(m.name)}">+</button>
            </div>
          </div>
        `);
      });
      listEl.innerHTML = rows.join('');
    }

    document.getElementById('order-drink-count').textContent = String(drinks);
    document.getElementById('order-food-count').textContent = String(food);
    document.getElementById('order-stamps-est').textContent = `+${drinks}`;
    document.getElementById('order-total').textContent = G.peso(total);

    const tabBadge = document.getElementById('order-tab-count');
    tabBadge.textContent = String(count);
    tabBadge.classList.toggle('hidden', count === 0);
  }

  function statusBadge(status) {
    if (status === 'pending') return '<span class="badge badge--warn">Pending</span>';
    if (status === 'preparing') return '<span class="badge badge--teal">Preparing</span>';
    if (status === 'ready') return '<span class="badge badge--ok">Ready for pickup</span>';
    if (status === 'completed') return '<span class="badge">Completed</span>';
    return '<span class="badge">Cancelled</span>';
  }

  function renderMyOrders() {
    const all = state.preorders || [];
    const activeCount = all.filter((o) => ['pending', 'preparing', 'ready'].includes(o.status)).length;
    const badge = document.getElementById('my-orders-count');
    badge.textContent = String(activeCount);
    badge.classList.toggle('hidden', activeCount === 0);

    const wrap = document.getElementById('my-orders-list');
    if (all.length === 0) {
      wrap.innerHTML = `<p class="help-note" style="padding:1rem 0;">You have not placed any pre-orders yet.</p>`;
      return;
    }

    wrap.innerHTML = all.map((o) => {
      const itemsStr = o.items.map((i) => `${i.qty}x ${i.name}`).join(', ');
      const vReq = [];
      if (o.requestedVouchers && o.requestedVouchers.waffle) vReq.push('Free Waffle');
      if (o.requestedVouchers && o.requestedVouchers.drink) vReq.push('Free Drink');
      const isDine = o.orderType === 'dinein';
      const typeBadge = isDine
        ? `<span class="badge badge--teal">Dine-in${o.reservedChairs ? ` · ${G.esc(o.reservedChairs)}` : ''}</span>`
        : `<span class="badge">Pick-up</span>`;
      const payBadge = o.paymentMethod === 'gcash'
        ? (o.paymentStatus === 'paid'
            ? `<span class="badge badge--ok">GCash · Verified</span>`
            : `<span class="badge badge--warn">GCash · Pending check</span>`)
        : (o.paymentStatus === 'paid'
            ? `<span class="badge badge--ok">Paid</span>`
            : `<span class="badge">Pay upon pick-up</span>`);
      return `
        <div class="panel panel--alt stack-sm">
          <div class="row-between">
            <div class="row-wrap">
              <strong class="mono">${G.esc(o.id)}</strong>
              ${typeBadge}
              ${payBadge}
              ${statusBadge(o.status)}
            </div>
            <strong class="mono">${G.peso(o.subtotal)}</strong>
          </div>
          <div style="font-size:0.9375rem;">${G.esc(itemsStr)}</div>
          <div class="row-wrap muted mono" style="font-size:0.75rem;">
            <span>${isDine ? 'Arrival' : 'Pick-up'}: ${G.esc(o.pickupTime)}</span>
            ${isDine && o.reservedChairs ? `<span>· Reserved: ${G.esc(o.reservedChairs)}</span>` : ''}
            ${o.gcashRef ? `<span>· Ref: ${G.esc(o.gcashRef)}</span>` : ''}
            <span>· ${o.drinkCount} drink stamp${o.drinkCount === 1 ? '' : 's'}</span>
            ${vReq.length ? `<span>· Voucher: ${G.esc(vReq.join(', '))}</span>` : ''}
            <span>· ${G.formatDateTime(o.createdAt)}</span>
          </div>
          ${o.paymentProofUrl ? `<div style="margin-top:0.25rem;"><a href="${G.esc(o.paymentProofUrl)}" target="_blank" rel="noopener" style="font-size:0.8125rem;text-decoration:underline;">View uploaded GCash receipt</a></div>` : ''}
          ${o.note ? `<p class="help-note">Note: ${G.esc(o.note)}</p>` : ''}
        </div>
      `;
    }).join('');
  }

  function renderArchives() {
    const panel = document.getElementById('card-archives-panel');
    const grid = document.getElementById('card-archives-grid');
    const list = state.archives || [];
    panel.classList.toggle('hidden', list.length === 0);
    if (list.length === 0) return;
    grid.innerHTML = list.map((a) => `
      <div class="panel panel--alt stack-sm" style="padding:0.8rem;">
        ${a.imageUrl ? `<a href="${G.esc(a.imageUrl)}" target="_blank" rel="noopener"><img src="${G.esc(a.imageUrl)}" alt="Card #${a.cardNumber} snapshot" style="width:100%;border-radius:4px;border:1px solid var(--hairline);" /></a>` : ''}
        <div class="row-between" style="font-size:0.8125rem;">
          <strong>Card #${a.cardNumber} · ${G.esc(a.rewardClaimed)}</strong>
          <span class="mono muted">${G.esc(a.claimCode)}</span>
        </div>
        <div class="row-between help-note">
          <span>${a.stampsFilled}/10 · ${G.formatShortDate(a.createdAt)}</span>
          ${a.imageUrl ? `<a href="${G.esc(a.imageUrl)}" download="gallory-card-${a.cardNumber}-${G.esc(a.claimCode)}.png" style="text-decoration:underline;color:var(--ink);">Download</a>` : ''}
        </div>
      </div>
    `).join('');
  }

  // Generate a crisp 900x520 PNG snapshot of the current stamp card
  function generateCardSnapshot(rec, rewardLabel) {
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 520;
    const ctx = c.getContext('2d');

    // Background
    ctx.fillStyle = '#F6F2EB';
    ctx.fillRect(0, 0, 900, 520);
    ctx.strokeStyle = '#C2B6A6';
    ctx.lineWidth = 4;
    ctx.strokeRect(20, 20, 860, 480);

    // Header
    ctx.fillStyle = '#1A1411';
    ctx.font = '700 34px Georgia, serif';
    ctx.fillText('Gallory Stamp Card', 56, 82);
    ctx.fillStyle = '#4A3F38';
    ctx.font = '500 18px sans-serif';
    ctx.fillText(`${rec.displayName}  ·  Card #${rec.cardNumber || 1}  ·  ${rec.memberCode}`, 56, 114);

    // Badge
    ctx.fillStyle = '#0D3A3F';
    ctx.fillRect(640, 48, 204, 48);
    ctx.fillStyle = '#F3F6A4';
    ctx.font = '600 16px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(rewardLabel.toUpperCase(), 742, 78);
    ctx.textAlign = 'left';

    // Divider
    ctx.strokeStyle = '#DED5C7';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(56, 138); ctx.lineTo(844, 138); ctx.stroke();

    // 5x2 stamp grid
    const stamps = Number(rec.stamps) || 0;
    const startX = 56, startY = 166, gap = 18, w = 143, h = 112;
    for (let i = 1; i <= 10; i++) {
      const col = (i - 1) % 5;
      const row = Math.floor((i - 1) / 5);
      const x = startX + col * (w + gap);
      const y = startY + row * (h + gap);
      const filled = i <= stamps;
      const isMilestone = i === 5 || i === 10;

      if (filled) {
        ctx.fillStyle = isMilestone ? '#0D3A3F' : '#B02B20';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = isMilestone ? '#F3F6A4' : '#FFFFFF';
        ctx.font = '700 28px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(i === 5 ? 'WAFFLE' : i === 10 ? 'DRINK' : `#${i}`, x + w / 2, y + 60);
        ctx.font = '600 13px sans-serif';
        ctx.fillText('STAMPED', x + w / 2, y + 84);
      } else {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = '#C2B6A6';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = '#5C5048';
        ctx.font = '600 20px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(i === 5 ? '5th' : i === 10 ? '10th' : String(i), x + w / 2, y + 64);
      }
    }
    ctx.textAlign = 'left';

    // Footer
    ctx.fillStyle = '#4A3F38';
    ctx.font = '500 16px monospace';
    const nowStr = new Date().toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
    ctx.fillText(`${stamps}/10 stamps  ·  Claimed ${nowStr}`, 56, 456);
    ctx.textAlign = 'right';
    ctx.fillText('Gallory Naic  ·  1-time claim', 844, 456);
    ctx.textAlign = 'left';

    return c.toDataURL('image/png');
  }

  async function handleSelfRedeem(type) {
    const rec = state.customer;
    if (!rec) return;
    const isDrink = type === 'drink';
    const label = isDrink ? 'Free Drink' : 'Free Waffle';
    const warnUnclaimed = isDrink && Number(rec.freeWaffles) > 0 && !rec.waffleClaimed
      ? '\n\nNote: Your unclaimed Free Waffle on this card will expire once it resets.'
      : '';
    const msg = isDrink
      ? `Claim your 1-time ${label} now? A picture of your completed 10/10 card will be saved automatically, and your card will reset to 0/10.${warnUnclaimed}`
      : `Claim your 1-time ${label} now? A picture of your stamp card will be saved automatically. Show the claim code at the counter.`;
    if (!confirm(msg)) return;

    const dataUrl = generateCardSnapshot(rec, label);
    const res = await G.redeemCustomerReward(type, dataUrl);
    if (!res.ok) return G.toast(res.error, 'error');

    document.getElementById('claim-title').textContent = res.label;
    document.getElementById('claim-code').textContent = res.claimCode;
    document.getElementById('claim-note').textContent = res.cardReset
      ? `Card #${res.cardNumber} has been saved and reset to 0/10 (Card #${res.customer.cardNumber}). Show this 1-time claim code at the counter.`
      : `Saved Card #${res.cardNumber} snapshot. Show this 1-time claim code at the counter.`;
    const imgSrc = res.imageUrl || dataUrl;
    document.getElementById('claim-img-wrap').innerHTML = `<img src="${G.esc(imgSrc)}" alt="Saved stamp card snapshot" style="width:100%;display:block;" />`;
    const dl = document.getElementById('claim-download');
    dl.href = imgSrc;
    dl.download = `gallory-card-${res.cardNumber}-${res.claimCode}.png`;
    document.getElementById('claim-modal').classList.remove('hidden');

    await syncCustomerData();
    G.toast(res.cardReset ? `${res.label} claimed. New card started!` : `${res.label} claimed!`, 'ok');
  }

  document.getElementById('btn-claim-waffle').addEventListener('click', () => handleSelfRedeem('waffle'));
  document.getElementById('btn-claim-drink').addEventListener('click', () => handleSelfRedeem('drink'));
  document.getElementById('claim-close').addEventListener('click', () => {
    document.getElementById('claim-modal').classList.add('hidden');
  });

  document.querySelectorAll('[data-ctab]').forEach((b) => {
    b.addEventListener('click', () => setTab(b.dataset.ctab));
  });

  document.getElementById('order-cat-filters').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-cat]');
    if (!chip) return;
    state.category = chip.dataset.cat;
    document.querySelectorAll('#order-cat-filters .chip').forEach((c) => c.classList.toggle('is-selected', c === chip));
    renderOrderMenu();
  });

  document.getElementById('order-menu-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add-id]');
    if (!btn) return;
    const id = btn.dataset.addId;
    state.cart.set(id, (state.cart.get(id) || 0) + 1);
    renderOrderCart();
  });

  document.getElementById('order-cart-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-qty-id]');
    if (!btn) return;
    const id = btn.dataset.qtyId;
    const next = (state.cart.get(id) || 0) + Number(btn.dataset.delta);
    if (next <= 0) state.cart.delete(id);
    else state.cart.set(id, next);
    renderOrderCart();
  });

  document.getElementById('order-clear-btn').addEventListener('click', () => {
    state.cart.clear();
    renderOrderCart();
  });

  document.getElementById('order-type-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-otype]');
    if (!btn) return;
    state.orderType = btn.dataset.otype;
    const isDine = state.orderType === 'dinein';
    document.querySelectorAll('#order-type-tabs .tab-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-checked', String(active));
    });
    document.getElementById('order-guests-wrap').classList.toggle('hidden', !isDine);
    document.getElementById('order-pickup-label').textContent = isDine ? 'Preferred arrival time' : 'Preferred pick-up time';
    if (isDine) syncSeats();
  });

  document.getElementById('order-pay-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-opay]');
    if (!btn) return;
    state.paymentMethod = btn.dataset.opay;
    const isGcash = state.paymentMethod === 'gcash';
    document.querySelectorAll('#order-pay-tabs .tab-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-checked', String(active));
    });
    document.getElementById('order-gcash-box').classList.toggle('hidden', !isGcash);
    document.getElementById('order-pay-hint').textContent = isGcash
      ? 'Your GCash screenshot will be verified by staff. Stamps are added once your order is completed.'
      : 'Pay at the counter when you arrive. Stamps are added once the cashier completes your order.';
  });

  document.getElementById('order-gcash-proof').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    const prev = document.getElementById('order-proof-preview');
    if (file) {
      prev.innerHTML = `<img src="${URL.createObjectURL(file)}" alt="GCash proof preview" style="width:100%;max-height:180px;object-fit:contain;display:block;background:var(--bg);" />`;
      prev.classList.remove('hidden');
    } else {
      prev.classList.add('hidden');
      prev.innerHTML = '';
    }
  });

  document.getElementById('order-submit-btn').addEventListener('click', async () => {
    if (!getCustomerSession()) return;
    const items = [];
    state.cart.forEach((qty, id) => { if (qty > 0) items.push({ id, qty }); });
    if (items.length === 0) return G.toast('Add at least one item to your order.', 'error');
    const timeVal = document.getElementById('order-pickup').value;
    if (!timeVal) {
      G.toast('Please pick a preferred time.', 'error');
      document.getElementById('order-pickup').focus();
      return;
    }
    const proofInput = document.getElementById('order-gcash-proof');
    const proofFile = proofInput.files && proofInput.files[0];
    if (state.paymentMethod === 'gcash' && !proofFile) {
      G.toast('Please upload your GCash payment screenshot.', 'error');
      proofInput.focus();
      return;
    }

    const fd = new FormData();
    fd.append('items', JSON.stringify(items));
    fd.append('pickupTime', timeVal);
    fd.append('orderType', state.orderType);
    fd.append('guestCount', String(state.orderType === 'dinein' ? Number(document.getElementById('order-guests').value) : 1));
    fd.append('paymentMethod', state.paymentMethod);
    fd.append('gcashRef', document.getElementById('order-gcash-ref').value.trim());
    fd.append('note', document.getElementById('order-note').value);
    fd.append('requestWaffle', String(document.getElementById('req-waffle').checked));
    fd.append('requestDrink', String(document.getElementById('req-drink').checked));
    if (proofFile) fd.append('paymentProof', proofFile);

    const res = await G.createPreOrder(fd);
    if (!res.ok) return G.toast(res.error, 'error');
    state.cart.clear();
    document.getElementById('order-note').value = '';
    document.getElementById('order-gcash-ref').value = '';
    proofInput.value = '';
    document.getElementById('order-proof-preview').classList.add('hidden');
    document.getElementById('order-pickup').value = defaultTimeValue();
    document.getElementById('req-waffle').checked = false;
    document.getElementById('req-drink').checked = false;
    renderOrderCart();
    await Promise.all([syncCustomerData(), syncSeats()]);
    const chairMsg = res.order.reservedChairs ? ` Reserved: ${res.order.reservedChairs}.` : '';
    G.toast(`Pre-order ${res.order.id} sent to the counter.${chairMsg}`, 'ok');
    setTab('preorders');
  });

  // --- Piercing Schedule (Read-only calendar + Request form) ---
  const prc = {
    month: (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })(),
    today: '',
    days: [],
    myDates: {},
    selectedDate: '',
    requests: []
  };

  function renderCustomerPiercing() {
    document.getElementById('c-prc-month-label').textContent = G.formatCalendarMonth(prc.month);
    document.getElementById('c-prc-calendar').innerHTML = G.renderCalendarHtml({
      month: prc.month,
      today: prc.today,
      days: prc.days,
      myDates: prc.myDates,
      selectedDate: prc.selectedDate,
      disablePast: true
    });
    const infoEl = document.getElementById('c-prc-day-info');
    if (!prc.selectedDate) {
      infoEl.textContent = 'Select a date on the calendar to see schedule hours and request a slot.';
      document.getElementById('c-prc-date').value = '';
    } else {
      const day = prc.days.find((d) => d.slotDate === prc.selectedDate);
      document.getElementById('c-prc-date').value = prc.selectedDate;
      const hours = day && day.hoursLabel ? ` · Hours: ${day.hoursLabel}` : '';
      const note = day && day.note ? ` · ${day.note}` : '';
      infoEl.textContent = `${G.formatIsoDateLabel(prc.selectedDate)} — Open${hours}${note}`;
    }

    const activeCnt = prc.requests.filter((r) => r.status === 'pending' || r.status === 'approved').length;
    const badge = document.getElementById('cust-piercing-count');
    badge.textContent = String(activeCnt);
    badge.className = `badge ${activeCnt > 0 ? 'badge--teal' : 'hidden'}`;

    const listEl = document.getElementById('c-prc-list');
    if (prc.requests.length === 0) {
      listEl.innerHTML = `<p class="help-note">No piercing schedule requests yet.</p>`;
      return;
    }
    listEl.innerHTML = prc.requests.map((r) => {
      const cls = r.status === 'approved' ? 'badge--ok' : r.status === 'pending' ? 'badge--warn' : r.status === 'declined' ? 'badge--accent' : '';
      return `
        <div class="panel panel--alt stack-sm">
          <div class="row-between" style="flex-wrap:wrap;">
            <div class="row-wrap">
              <strong>${G.esc(G.formatIsoDateLabel(r.slotDate))}</strong>
              <span class="mono muted" style="font-size:0.8125rem;">${G.esc(r.preferredTime)}</span>
              <span class="badge ${cls}">${G.esc(r.status)}</span>
            </div>
            <span class="mono muted" style="font-size:0.75rem;">${G.esc(r.id)}</span>
          </div>
          <div style="font-size:0.9375rem;">Placement: <strong>${G.esc(r.placement)}</strong></div>
          ${r.note ? `<p class="help-note">Your note: ${G.esc(r.note)}</p>` : ''}
          ${r.adminNote ? `<p class="help-note" style="color:var(--ink);">Store note: ${G.esc(r.adminNote)}</p>` : ''}
          ${r.status === 'pending' ? `<div><button type="button" class="btn btn--ghost btn--ui btn--sm" data-c-prc-cancel="${G.esc(r.id)}">Cancel request</button></div>` : ''}
        </div>
      `;
    }).join('');
  }

  async function syncCustomerPiercing() {
    if (!getCustomerSession()) return;
    const [calRes, reqRes] = await Promise.all([
      G.fetchPiercingCalendar(prc.month),
      G.fetchPiercingRequests()
    ]);
    if (calRes.ok) {
      prc.today = calRes.today || '';
      prc.days = calRes.days || [];
      prc.myDates = calRes.myDates || {};
      const selInfo = prc.days.find((d) => d.slotDate === prc.selectedDate);
      if (prc.selectedDate && ((selInfo && (selInfo.status === 'closed' || selInfo.status === 'store_closed')) || (prc.today && prc.selectedDate < prc.today))) {
        prc.selectedDate = '';
      }
    }
    if (reqRes.ok) prc.requests = reqRes.requests || [];
    renderCustomerPiercing();
  }

  document.getElementById('c-prc-prev').addEventListener('click', () => {
    prc.month = G.shiftCalendarMonth(prc.month, -1);
    syncCustomerPiercing();
  });
  document.getElementById('c-prc-next').addEventListener('click', () => {
    prc.month = G.shiftCalendarMonth(prc.month, 1);
    syncCustomerPiercing();
  });
  document.getElementById('c-prc-calendar').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cal-date]');
    if (!btn || btn.disabled) return;
    prc.selectedDate = btn.dataset.calDate;
    renderCustomerPiercing();
  });
  document.getElementById('c-prc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!prc.selectedDate) return G.toast('Please select an open date on the calendar.', 'error');
    const btn = document.getElementById('c-prc-submit');
    btn.disabled = true;
    try {
      const res = await G.createPiercingRequest({
        slotDate: prc.selectedDate,
        preferredTime: document.getElementById('c-prc-time').value,
        placement: document.getElementById('c-prc-placement').value,
        note: document.getElementById('c-prc-note').value
      });
      if (!res.ok) return G.toast(res.error || 'Could not submit request.', 'error');
      document.getElementById('c-prc-note').value = '';
      G.toast('Piercing schedule request sent to Super Admin.', 'ok');
      await syncCustomerPiercing();
    } finally {
      btn.disabled = false;
    }
  });
  document.getElementById('c-prc-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-c-prc-cancel]');
    if (!btn) return;
    const res = await G.cancelPiercingRequest(btn.dataset.cPrcCancel);
    if (!res.ok) return G.toast(res.error || 'Could not cancel request.', 'error');
    G.toast('Request cancelled.', 'ok');
    await syncCustomerPiercing();
  });

  // Poll MySQL every 5s when tab is active so stamps & order status update live
  setInterval(() => {
    if (!document.hidden && getCustomerSession()) {
      syncCustomerData();
      if (state.tab === 'piercing') syncCustomerPiercing();
    }
  }, 5000);

  await Promise.all([G.refreshSession(), G.loadMenu()]);
  await renderGateOrApp();
  if (getCustomerSession()) syncCustomerPiercing();
  if (window.location.hash === '#order' && getCustomerSession()) setTab('order');
  if (window.location.hash === '#piercing' && getCustomerSession()) setTab('piercing');
})();

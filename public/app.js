/* ==========================================================================
   Gallory Naic — Shared Frontend API Client, Theme & UI Helpers
   ========================================================================== */

(function (global) {
  'use strict';

  const THEME_KEY = 'gallory_theme_v2';
  const state = {
    session: null,
    menu: [],
    menuMap: {}
  };

  // Apply saved theme immediately (default: dark)
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    const theme = saved === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    return theme;
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(THEME_KEY, next);
    updateThemeButtons();
  }

  const ICON_SUN = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
  const ICON_MOON = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;
  const ICON_CAMERA = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>`;

  function updateThemeButtons() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.innerHTML = isDark ? ICON_SUN : ICON_MOON;
      btn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
      btn.setAttribute('title', isDark ? 'Light mode' : 'Dark mode');
    });
    const label = document.getElementById('footer-theme-label');
    if (label) label.textContent = isDark ? 'Dark' : 'Light';
  }

  initTheme();

  // Register PWA service worker when served over http(s)
  if ('serviceWorker' in navigator && /^https?:/.test(window.location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  // --------------------------------------------------------------------------
  // HTTP Helper
  // --------------------------------------------------------------------------
  async function api(url, options = {}) {
    const opts = { credentials: 'same-origin', ...options };
    const isFormData = typeof FormData !== 'undefined' && opts.body instanceof FormData;
    opts.headers = isFormData
      ? { ...(options.headers || {}) }
      : { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (opts.body && !isFormData && typeof opts.body !== 'string') {
      opts.body = JSON.stringify(opts.body);
    }
    let res;
    try {
      res = await fetch(url, opts);
    } catch {
      return { ok: false, status: 0, error: 'Cannot reach the server. Please make sure localhost:3000 is running and try again.' };
    }
    let data = {};
    try { data = await res.json(); } catch { data = { ok: false, error: 'Invalid server response.' }; }
    if (!res.ok) {
      return { ok: false, status: res.status, error: data.error || `Request failed (${res.status})` };
    }
    return data;
  }

  // --------------------------------------------------------------------------
  // Pure Loyalty Math
  // --------------------------------------------------------------------------
  function applyStamps(currentStamps, addedDrinks) {
    let stamps = Math.max(0, Math.min(10, Math.floor(Number(currentStamps) || 0)));
    const count = Math.max(0, Math.floor(Number(addedDrinks) || 0));
    let wafflesEarned = 0;
    let drinksEarned = 0;
    let didReset = false;
    for (let i = 0; i < count; i++) {
      if (stamps === 10) {
        stamps = 0;
        didReset = true;
      }
      stamps += 1;
      if (stamps === 5) wafflesEarned += 1;
      else if (stamps === 10) drinksEarned += 1;
    }
    return { stamps, wafflesEarned, drinksEarned, didReset };
  }

  function normalizeKey(name) {
    return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, '-');
  }

  function peso(amount) {
    return `₱${Number(amount || 0).toLocaleString('en-PH')}`;
  }

  function formatDateTime(iso) {
    try {
      return new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch { return ''; }
  }

  function formatShortDate(iso) {
    try {
      return new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
    } catch { return ''; }
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function thumbHtml(imageUrl, alt) {
    if (!imageUrl) return ICON_CAMERA;
    const raw = String(imageUrl).trim();
    const src = /^(https?:|data:|blob:|\/)/i.test(raw) ? raw : `/${raw}`;
    return `<img src="${esc(src)}" alt="${esc(alt)}" decoding="async" />`;
  }

  // --------------------------------------------------------------------------
  // Menu, Gallery, Telemetry & Auth
  // --------------------------------------------------------------------------
  async function loadMenu(force = false) {
    if (!force && state.menu.length > 0) return state.menu;
    const res = await api('/api/menu');
    if (res.ok && Array.isArray(res.menu)) {
      state.menu = res.menu;
      state.menuMap = Object.fromEntries(res.menu.map((m) => [m.id, m]));
    }
    return state.menu;
  }

  const fetchGallery = () => api('/api/gallery');
  const fetchTelemetry = () => api('/api/telemetry');
  const fetchSeats = () => api('/api/seats');
  const fetchBestSellers = () => api('/api/bestsellers');

  async function refreshSession() {
    const res = await api('/api/auth/me');
    state.session = res.ok ? res.session : null;
    return state.session;
  }

  function getSession() { return state.session; }

  async function login(email, password) {
    const res = await api('/api/auth/login', { method: 'POST', body: { email, password } });
    if (res.ok) state.session = res.session;
    return res;
  }

  async function register(payload) {
    return api('/api/auth/register', { method: 'POST', body: payload });
  }

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' });
    state.session = null;
  }

  // Portal API wrappers
  const fetchCustomerPortal = () => api('/api/customer/me');
  const redeemCustomerReward = (type, snapshotDataUrl) => api('/api/customer/redeem', { method: 'POST', body: { type, snapshotDataUrl } });
  const createPreOrder = (payload) => api('/api/preorders', { method: 'POST', body: payload });

  const fetchAdminBootstrap = () => api('/api/admin/bootstrap');
  const fetchUsers = () => api('/api/admin/users');
  const updateUserStatus = (id, status) => api(`/api/admin/users/${id}/status`, { method: 'PATCH', body: { status } });
  const adjustCustomerLoyalty = (payload) => api('/api/admin/customers/adjust', { method: 'POST', body: payload });
  const redeemVoucherStandalone = (name, type) => api('/api/admin/customers/redeem', { method: 'POST', body: { name, type } });
  const updatePreOrderStatus = (id, status, paymentStatus) => api(`/api/admin/preorders/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status, paymentStatus } });
  const completeSale = (payload) => api('/api/admin/sales', { method: 'POST', body: payload });

  const fetchSuperAdminMenu = () => api('/api/superadmin/menu');
  const createMenuItem = (formData) => api('/api/superadmin/menu', { method: 'POST', body: formData });
  const updateMenuItem = (id, formData) => api(`/api/superadmin/menu/${encodeURIComponent(id)}`, { method: 'PUT', body: formData });
  const deleteMenuItem = (id) => api(`/api/superadmin/menu/${encodeURIComponent(id)}`, { method: 'DELETE' });

  const fetchSuperAdminDashboard = (range = '7d') => api(`/api/superadmin/dashboard?range=${encodeURIComponent(range)}`);
  const loadSampleData = () => api('/api/superadmin/seed', { method: 'POST' });
  const clearAllData = () => api('/api/superadmin/data', { method: 'DELETE' });

  // --------------------------------------------------------------------------
  // Stamp Grid SVG
  // --------------------------------------------------------------------------
  const ICON_CUP = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/></svg>`;
  const ICON_WAFFLE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/></svg>`;

  function renderStampGridHtml(stamps) {
    let html = '';
    for (let i = 1; i <= 10; i++) {
      const filled = i <= stamps;
      const isWaffle = i === 5;
      const isDrink = i === 10;
      if (filled) {
        const cls = isWaffle || isDrink ? 'stamp-slot stamp-slot--milestone-filled' : 'stamp-slot stamp-slot--filled';
        html += `<div class="${cls}" role="listitem" aria-label="Stamp ${i} earned">${isWaffle ? ICON_WAFFLE : ICON_CUP}<span class="stamp-slot__num">${isWaffle ? 'Waffle' : isDrink ? 'Drink' : `#${i}`}</span></div>`;
      } else if (isWaffle) {
        html += `<div class="stamp-slot stamp-slot--waffle" role="listitem" aria-label="5th stamp: Free waffle"><span class="stamp-slot__num">5th</span><span class="stamp-slot__label">Free waffle</span></div>`;
      } else if (isDrink) {
        html += `<div class="stamp-slot stamp-slot--drink" role="listitem" aria-label="10th stamp: Free drink"><span class="stamp-slot__num">10th</span><span class="stamp-slot__label">Free drink</span></div>`;
      } else {
        html += `<div class="stamp-slot" role="listitem" aria-label="Stamp ${i} empty">${i}</div>`;
      }
    }
    return html;
  }

  function toast(message, variant = 'default') {
    let stack = document.getElementById('toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'toast-stack';
      stack.className = 'toast-stack';
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    const el = document.createElement('div');
    el.className = `toast ${variant === 'error' ? 'toast--error' : variant === 'ok' ? 'toast--ok' : ''}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  // --------------------------------------------------------------------------
  // Shared Header & Theme Toggle
  // --------------------------------------------------------------------------
  let chromeBound = false;
  function initHeader(activePage) {
    if (!chromeBound) {
      chromeBound = true;
      document.addEventListener('click', (e) => {
        if (e.target.closest('[data-theme-toggle]')) toggleTheme();
      });
      const toggle = document.getElementById('nav-toggle');
      const drawer = document.getElementById('mobile-nav');
      if (toggle && drawer) {
        toggle.addEventListener('click', () => {
          const open = drawer.classList.toggle('is-open');
          toggle.setAttribute('aria-expanded', String(open));
        });
      }
    }

    updateThemeButtons();
    startDeviceHeartbeat();

    document.querySelectorAll('[data-nav]').forEach((el) => {
      if (el.dataset.nav === activePage) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });

    const session = getSession();
    const slot = document.getElementById('nav-session-slot');
    if (slot) {
      if (!session) {
        slot.innerHTML = `<a href="login.html" class="btn btn--ghost btn--sm">Sign in</a>`;
      } else {
        const dash = session.role === 'superadmin' ? 'superadmin.html' : session.role === 'admin' ? 'admin.html' : 'customer.html';
        const pillCls = session.role === 'superadmin' ? 'role-pill role-pill--super' : session.role === 'admin' ? 'role-pill role-pill--admin' : 'role-pill';
        const label = session.role === 'superadmin' ? 'Super Admin' : session.role === 'admin' ? 'Admin' : session.displayName;
        slot.innerHTML = `
          <a href="${dash}" class="${pillCls}" title="${esc(session.email || '')}">${esc(label)}</a>
          <button type="button" id="nav-logout-btn" class="btn btn--ghost btn--sm">Sign out</button>
        `;
        document.getElementById('nav-logout-btn').addEventListener('click', async () => {
          await logout();
          window.location.href = 'index.html';
        });
      }
    }

    const mSlot = document.getElementById('mobile-session-slot');
    if (mSlot) {
      if (!session) {
        mSlot.innerHTML = `<a href="login.html" class="btn btn--ghost btn--full">Sign in</a>`;
      } else {
        const dash = session.role === 'superadmin' ? 'superadmin.html' : session.role === 'admin' ? 'admin.html' : 'customer.html';
        mSlot.innerHTML = `
          <a href="${dash}" class="btn btn--dark btn--full">Open my portal</a>
          <button type="button" id="mobile-logout-btn" class="btn btn--ghost btn--full" style="margin-top:0.5rem;">Sign out (${esc(session.displayName)})</button>
        `;
        document.getElementById('mobile-logout-btn').addEventListener('click', async () => {
          await logout();
          window.location.href = 'index.html';
        });
      }
    }
  }

  // Live Footer Telemetry (Local time, Active visitors, Total visitors)
  // Server deduplicates by HttpOnly device cookie + device fingerprint hash (IP + UA + lang)
  let telemetryPingStarted = false;
  function startDeviceHeartbeat() {
    if (telemetryPingStarted) return;
    telemetryPingStarted = true;
    const ping = async () => {
      const res = await api('/api/telemetry');
      if (res.ok) {
        const activeEl = document.getElementById('tel-active');
        const totalEl = document.getElementById('tel-total');
        if (activeEl) activeEl.textContent = Number(res.activeVisitors).toLocaleString('en-PH');
        if (totalEl) totalEl.textContent = Number(res.totalVisitors).toLocaleString('en-PH');
        const statusEl = document.getElementById('hero-store-status');
        const noteEl = document.getElementById('hero-store-note');
        if (statusEl && res.storeStatus) {
          const st = res.storeStatus;
          if (st.isClosed) {
            statusEl.className = 'store-status store-status--closed';
            statusEl.textContent = 'Closed today';
          } else {
            statusEl.className = 'store-status store-status--open';
            statusEl.textContent = `Open today${st.hoursLabel ? ` · ${st.hoursLabel}` : ''}`;
          }
          if (noteEl) {
            if (st.isClosed && st.note) {
              noteEl.textContent = `Notice: ${st.note}`;
              noteEl.classList.remove('hidden');
            } else {
              noteEl.classList.add('hidden');
            }
          }
        }
      }
    };
    ping();
    setInterval(() => { if (!document.hidden) ping(); }, 15000);
  }

  async function initTelemetry() {
    const clockEl = document.getElementById('tel-clock');
    if (clockEl) {
      const tickClock = () => {
        clockEl.textContent = new Date().toLocaleTimeString('en-PH', {
          timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', second: '2-digit'
        }) + ' PHT';
      };
      tickClock();
      setInterval(tickClock, 1000);
    }
    startDeviceHeartbeat();
  }

  function exportReportExcel(range = 'all') {
    window.location.href = `/api/superadmin/export?range=${encodeURIComponent(range)}`;
  }

  // Piercing Calendar & Requests API
  function fetchPiercingCalendar(month) {
    return api(`/api/piercing/calendar?month=${encodeURIComponent(month)}`);
  }
  function savePiercingDay(date, payload) {
    return api(`/api/piercing/calendar/${encodeURIComponent(date)}`, { method: 'PUT', body: payload });
  }
  function resetPiercingDay(date, endDate = '') {
    const qs = endDate ? `?end=${encodeURIComponent(endDate)}` : '';
    return api(`/api/piercing/calendar/${encodeURIComponent(date)}${qs}`, { method: 'DELETE' });
  }
  function fetchPiercingRequests(status = '') {
    return api(`/api/piercing/requests${status ? `?status=${encodeURIComponent(status)}` : ''}`);
  }
  function createPiercingRequest(payload) {
    return api('/api/piercing/requests', { method: 'POST', body: payload });
  }
  function cancelPiercingRequest(id) {
    return api(`/api/piercing/requests/${encodeURIComponent(id)}/cancel`, { method: 'PATCH' });
  }
  function updatePiercingRequestStatus(id, status, adminNote = '') {
    return api(`/api/piercing/requests/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { status, adminNote } });
  }
  function createPiercingAdmin(payload) {
    return api('/api/piercing/requests/admin', { method: 'POST', body: payload });
  }
  function updatePiercingRequest(id, payload) {
    return api(`/api/piercing/requests/${encodeURIComponent(id)}`, { method: 'PUT', body: payload });
  }
  function deletePiercingRequest(id) {
    return api(`/api/piercing/requests/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  function formatCalendarMonth(monthStr) {
    const [y, m] = String(monthStr || '').split('-').map(Number);
    if (!y || !m) return monthStr;
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  function shiftCalendarMonth(monthStr, delta) {
    const [y, m] = String(monthStr || '').split('-').map(Number);
    const d = new Date(y, (m - 1) + delta, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function formatIsoDateLabel(iso) {
    const [y, m, d] = String(iso || '').split('-').map(Number);
    if (!y || !m || !d) return iso || '';
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  }

  function renderCalendarHtml({ month, today, days = [], counts = {}, myDates = {}, selectedDate = '', disablePast = false }) {
    const [y, m] = String(month).split('-').map(Number);
    const firstDow = new Date(y, m - 1, 1).getDay();
    const totalDays = new Date(y, m, 0).getDate();
    const dayMap = Object.fromEntries(days.map((d) => [d.slotDate, d]));
    const headers = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      .map((w) => `<div class="cal-dow">${w}</div>`).join('');
    const blanks = Array.from({ length: firstDow }, () => `<div class="cal-cell cal-cell--blank" aria-hidden="true"></div>`).join('');
    const cells = [];
    for (let d = 1; d <= totalDays; d++) {
      const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const info = dayMap[iso];
      const isStoreClosed = info && info.status === 'store_closed';
      const isClosed = info && info.status === 'closed';
      const isToday = iso === today;
      const isPast = today && iso < today;
      const isSelected = iso === selectedDate;
      const cnt = counts[iso];
      const mySt = myDates[iso];
      const cls = ['cal-cell'];
      if (isStoreClosed) cls.push('cal-cell--store-closed');
      else if (isClosed) cls.push('cal-cell--closed');
      if (isToday) cls.push('cal-cell--today');
      if (isPast) cls.push('cal-cell--past');
      if (isSelected) cls.push('cal-cell--selected');
      if (info && info.hoursLabel && !isClosed && !isStoreClosed) cls.push('cal-cell--custom');

      let meta = '';
      if (isStoreClosed) {
        meta = `<span class="cal-tag cal-tag--store-closed">Store closed</span>`;
      } else if (isClosed) {
        meta = `<span class="cal-tag cal-tag--closed">No piercing</span>`;
      } else if (cnt && (cnt.pending || cnt.approved)) {
        const parts = [];
        if (cnt.pending) parts.push(`${cnt.pending} req`);
        if (cnt.approved) parts.push(`${cnt.approved} ok`);
        meta = `<span class="cal-tag ${cnt.pending ? 'cal-tag--warn' : 'cal-tag--ok'}">${parts.join(' · ')}</span>`;
      } else if (mySt) {
        meta = `<span class="cal-tag ${mySt === 'approved' ? 'cal-tag--ok' : 'cal-tag--warn'}">${mySt === 'approved' ? 'Booked' : 'Pending'}</span>`;
      } else if (info && info.hoursLabel) {
        meta = `<span class="cal-tag">${esc(info.hoursLabel.slice(0, 12))}</span>`;
      }

      const disabled = disablePast && (isPast || isClosed || isStoreClosed);
      cells.push(`
        <button type="button" class="${cls.join(' ')}" data-cal-date="${iso}"${disabled ? ' disabled' : ''} aria-pressed="${isSelected ? 'true' : 'false'}">
          <span class="cal-num">${d}</span>
          ${meta}
        </button>
      `);
    }
    return `<div class="cal-grid">${headers}${blanks}${cells.join('')}</div>`;
  }

  global.Gallory = {
    get MENU() { return state.menu; },
    get MENU_MAP() { return state.menuMap; },
    ICON_CAMERA,
    thumbHtml,
    api,
    loadMenu,
    fetchGallery,
    fetchTelemetry,
    fetchSeats,
    fetchBestSellers,
    initTelemetry,
    refreshSession,
    getSession,
    login,
    register,
    logout,
    fetchCustomerPortal,
    redeemCustomerReward,
    createPreOrder,
    fetchAdminBootstrap,
    fetchUsers,
    updateUserStatus,
    adjustCustomerLoyalty,
    redeemVoucherStandalone,
    updatePreOrderStatus,
    completeSale,
    fetchSuperAdminMenu,
    createMenuItem,
    updateMenuItem,
    deleteMenuItem,
    fetchSuperAdminDashboard,
    loadSampleData,
    clearAllData,
    fetchPiercingCalendar,
    savePiercingDay,
    resetPiercingDay,
    fetchPiercingRequests,
    createPiercingRequest,
    cancelPiercingRequest,
    updatePiercingRequestStatus,
    createPiercingAdmin,
    updatePiercingRequest,
    deletePiercingRequest,
    formatCalendarMonth,
    shiftCalendarMonth,
    formatIsoDateLabel,
    renderCalendarHtml,
    applyStamps,
    normalizeKey,
    peso,
    formatDateTime,
    formatShortDate,
    esc,
    renderStampGridHtml,
    toast,
    initHeader,
    toggleTheme,
    exportReportExcel
  };

  // Basic client-side deterrent against casual View Source / DevTools inspection
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('keydown', (e) => {
    const k = String(e.key || '').toUpperCase();
    const mod = e.ctrlKey || e.metaKey;
    if (
      k === 'F12' ||
      (mod && e.shiftKey && (k === 'I' || k === 'J' || k === 'C')) ||
      (mod && e.altKey && (k === 'I' || k === 'J' || k === 'C' || k === 'U')) ||
      (mod && (k === 'U' || k === 'S'))
    ) {
      e.preventDefault();
    }
  });
})(window);

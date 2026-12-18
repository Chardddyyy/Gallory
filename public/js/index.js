'use strict';

(async function () {
  const G = window.Gallory;
  await Promise.all([G.refreshSession(), G.loadMenu(true)]);
  G.initHeader('home');
  G.initTelemetry();

  document.getElementById('landing-preview-grid').innerHTML = G.renderStampGridHtml(4);

  // Carousel excludes the 4 photos already shown in Hero + Visit so no photo repeats
  const USED = new Set([
    'images/carousel/01-storefront.jpg',
    'images/carousel/04-coffee-art-corner.jpg',
    'images/carousel/07-iced-coasters.jpg',
    'images/carousel/10-lasagna-drinks.jpg'
  ]);
  const gal = await G.fetchGallery();
  const slides = (gal.ok && Array.isArray(gal.carousel) ? gal.carousel : []).filter((s) => !USED.has(s));

  const track = document.getElementById('carousel-track');
  const dotsEl = document.getElementById('carousel-dots');
  const counterEl = document.getElementById('carousel-counter');
  const bar = document.getElementById('carousel-bar');

  if (slides.length > 0) {
    track.innerHTML = slides.map((src, i) => `
      <div class="carousel__slide">
        <img src="${G.esc(src)}" alt="Gallory Naic photo ${i + 1}" width="414" height="414" decoding="async" />
      </div>
    `).join('');

    let index = 0;
    function perView() {
      if (window.innerWidth <= 820) return 1;
      if (window.innerWidth <= 980) return 2;
      return 3;
    }
    function maxIndex() {
      return Math.max(0, slides.length - perView());
    }
    function renderDots() {
      const pages = maxIndex() + 1;
      dotsEl.innerHTML = Array.from({ length: pages }, (_, i) => `
        <button type="button" class="carousel__dot ${i === index ? 'is-active' : ''}" data-slide="${i}" aria-label="View slide ${i + 1}" aria-selected="${i === index}"></button>
      `).join('');
      bar.classList.toggle('hidden', pages <= 1);
    }
    function go(next) {
      const max = maxIndex();
      index = Math.max(0, Math.min(max, next));
      const slideEl = track.children[0];
      const gap = parseFloat(getComputedStyle(track).gap) || 16;
      const step = slideEl ? slideEl.getBoundingClientRect().width + gap : 0;
      track.style.transform = `translateX(-${index * step}px)`;
      counterEl.textContent = `${String(index + 1).padStart(2, '0')} / ${String(max + 1).padStart(2, '0')}`;
      renderDots();
    }

    document.getElementById('carousel-prev').addEventListener('click', () => go(index === 0 ? maxIndex() : index - 1));
    document.getElementById('carousel-next').addEventListener('click', () => go(index >= maxIndex() ? 0 : index + 1));
    dotsEl.addEventListener('click', (e) => {
      const d = e.target.closest('[data-slide]');
      if (d) go(Number(d.dataset.slide));
    });
    window.addEventListener('resize', () => go(index));

    let startX = 0;
    track.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
    track.addEventListener('touchend', (e) => {
      const dx = e.changedTouches[0].clientX - startX;
      if (Math.abs(dx) > 45) go(dx < 0 ? index + 1 : index - 1);
    }, { passive: true });

    requestAnimationFrame(() => go(0));
  } else {
    bar.classList.add('hidden');
  }

  // Best sellers (live top 6 from MySQL)
  async function renderBestSellers() {
    const bs = await G.fetchBestSellers();
    const bsGrid = document.getElementById('landing-bestsellers-grid');
    if (bs.ok && Array.isArray(bs.items) && bs.items.length > 0) {
      bsGrid.innerHTML = bs.items.map((m, idx) => `
        <a href="customer.html#order" class="bestseller-card">
          <div class="bestseller-card__img">
            ${m.imageUrl ? `<img src="${G.esc(m.imageUrl.startsWith('/') ? m.imageUrl : '/' + m.imageUrl)}" alt="${G.esc(m.name)}" width="414" height="414" decoding="async" />` : `<div class="photo-empty">${G.ICON_CAMERA}</div>`}
          </div>
          <div class="bestseller-card__body">
            <div class="row-between">
              <span class="mono muted" style="font-size:0.75rem;">${String(idx + 1).padStart(2, '0')} · ${G.esc(m.category)}</span>
              <span class="mono" style="font-size:0.9375rem;font-weight:600;color:var(--accent);" data-assumed>${G.peso(m.price)}</span>
            </div>
            <p class="menu-line__name" style="margin:0.15rem 0 0;">${G.esc(m.name)}</p>
            ${bs.hasSalesData && m.totalSold > 0 ? `<p class="help-note mono" style="font-size:0.72rem;">${m.totalSold} ordered</p>` : ''}
          </div>
        </a>
      `).join('');
    }
  }
  await renderBestSellers();

  // 2-column editorial menu list
  let activeCat = 'Drinks';
  function renderLandingMenu() {
    const items = G.MENU.filter((m) => m.category === activeCat);
    document.getElementById('landing-menu-note').textContent = activeCat === 'Drinks'
      ? 'Every drink earns 1 stamp once your order is completed at the counter.'
      : 'Prepared fresh to order. Kitchen items do not add drink stamps.';

    const grid = document.getElementById('landing-menu-grid');
    grid.innerHTML = items.map((m) => `
      <div class="menu-line">
        <div class="menu-line__img">
          ${m.imageUrl ? `<img src="${G.esc(m.imageUrl.startsWith('/') ? m.imageUrl : '/' + m.imageUrl)}" alt="${G.esc(m.name)}" width="76" height="76" decoding="async" />` : G.ICON_CAMERA}
        </div>
        <div style="min-width:0;">
          <p class="menu-line__name">${G.esc(m.name)}</p>
          <p class="menu-line__desc">${G.esc(m.desc || '')}</p>
        </div>
        <span class="menu-line__price" data-assumed>${G.peso(m.price)}</span>
      </div>
    `).join('');
  }

  document.getElementById('landing-menu-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-lcat]');
    if (!btn) return;
    activeCat = btn.dataset.lcat;
    document.querySelectorAll('#landing-menu-tabs .tab-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    renderLandingMenu();
  });

  renderLandingMenu();

  // Keep landing menu & best sellers synced after Super Admin edits
  document.addEventListener('visibilitychange', async () => {
    if (!document.hidden) {
      await G.loadMenu(true);
      renderLandingMenu();
      renderBestSellers();
    }
  });
})();

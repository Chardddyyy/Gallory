'use strict';

const CACHE_NAME = 'gallory-naic-v47';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/login.html',
  '/styles.css',
  '/app.js',
  '/js/index.js',
  '/js/login.js',
  '/manifest.json',
  '/images/gallory-logo.png',
  '/images/icon-192.png',
  '/images/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => { })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Only handle same-origin GET requests; never intercept API calls or cross-origin assets (e.g. Google Fonts)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }
  // Network-first for HTML/JS/CSS so updates always show when online
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const cc = (res.headers.get('cache-control') || '').toLowerCase();
        if (res && res.status === 200 && res.type === 'basic' && !cc.includes('no-store')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy)).catch(() => { });
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || new Response('Offline', { status: 503, statusText: 'Offline' })))
  );
});

const CACHE_NAME = 'tradetrack-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // Pass-through network first so live trading data stays fresh
  event.respondWith(fetch(event.request));
});

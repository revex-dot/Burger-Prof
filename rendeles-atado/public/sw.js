'use strict';
// Service worker: csak a push értesítéshez kell. Nincs offline gyorsítótár.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// iOS-en minden push-nak látható értesítést kell mutatnia, különben a rendszer leiratkoztat.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* nem JSON: általános szöveg */ }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Burgerprof', {
      body: data.body || '',
      tag: data.tag,
      icon: '/icons/icon-192.png',
      data: { url: data.url || '/futar' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (new URL(c.url).pathname === '/futar' && 'focus' in c) return c.focus();
      }
      return self.clients.openWindow('/futar');
    }),
  );
});

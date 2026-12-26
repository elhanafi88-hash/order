/* METAPLEX STEEL: shows the system's notifications on the device. It caches nothing, so the page is always the newest version. */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (w) { return w.length ? w[0].focus() : self.clients.openWindow('./'); }));
});

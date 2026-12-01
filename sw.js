/* Service worker: lets the phone add the app to the home screen and shows task alerts. Always uses the network. */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function () { /* network only */ });

/* A task alert from the JR Team server (see backend/Push.gs). */
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'JR Team', {
    body: d.body || 'You have a new task.', tag: d.tag || undefined, icon: 'icon-192.png', badge: 'icon-192.png',
    data: { url: d.url || 'index.html' }
  }));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || '/captions.html';
  var page = url.replace(/^.*\//, '').replace(/\.html.*$/, '') || 'index';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var u = list[i].url, isIt = page === 'index' ? /\/(index\.html)?([?#].*)?$/.test(u) : u.indexOf(page) > -1;
      if (isIt && 'focus' in list[i]) return list[i].focus();
    }
    return self.clients.openWindow(url);
  }));
});

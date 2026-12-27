/* Service worker: home-screen app, task alerts, and offline opening.
   Pages always come fresh from the network; the last copy is kept so the app still opens with no signal. */
var CACHE = 'jr-pages-v8';   // v8: Gem Weight entries saved by SKU. v7: Gem Weight page added.   // v6: Auction Archive shows won lots by year. v5: Unvault Bags page + alerts that stay until dismissed or replaced   // v4: refresh after the find/move/undo task update. v3: always ask the site for the newest page (no 10-minute browser copy); W&W Sale page added
var PAGES = ['index.html', 'petty.html', 'calls.html', 'captions.html', 'bins.html', 'melt.html', 'pearl.html', 'gem.html',
  'auction.html', 'auction-new.html', 'sale.html', 'unvault.html', 'jr.js', 'bins-ns.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) { return Promise.all(PAGES.map(function (u) { return c.add(u).catch(function () {}); })); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return /^jr-pages-/.test(k) && k !== CACHE; }).map(function (k) { return caches.delete(k); })); })
    .then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var r = e.request;
  if (r.method !== 'GET') return;
  var u = new URL(r.url);
  if (u.origin !== self.location.origin) return;               // server calls and other sites: untouched
  // cache: 'no-cache' = always check with the site, so a new version shows on the next open (GitHub otherwise lets phones reuse a page for 10 minutes)
  e.respondWith(fetch(u.href, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
    if (res && res.ok) { var cp = res.clone(); caches.open(CACHE).then(function (c) { c.put(u.origin + u.pathname, cp); }); }
    return res;
  }).catch(function () {
    return caches.match(u.origin + u.pathname).then(function (m) {
      return m || (r.mode === 'navigate' ? caches.match(u.origin + '/index.html') : undefined) || new Response('Offline', { status: 503 });
    });
  }));
});

/* A task alert from the JR Team server (see backend/Push.gs). */
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'JR Team', {
    body: d.body || 'You have a new task.', tag: d.tag || undefined, icon: 'icon-192.png', badge: 'icon-192.png',
    requireInteraction: !!d.sticky, renotify: !!d.tag,   // sticky: stays on screen until tapped or replaced (Unvault: out to review until scanned back)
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
      if (isIt && 'focus' in list[i]) {   // a #section link (e.g. index.html#ship) also switches the open page to it
        var c = list[i];
        if (url.indexOf('#') > -1 && c.navigate) return c.navigate(new URL(url, self.registration.scope).href).then(function (w) { return (w || c).focus(); }, function () { return c.focus(); });
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
  }));
});

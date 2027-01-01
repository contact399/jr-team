/* Service worker: home-screen app, task alerts, and offline opening.
   Pages always come fresh from the network; the last copy is kept so the app still opens with no signal. */
var CACHE = 'jr-pages-v11';   // v11: Unvault photos on or off per all-pieces link. v10: all pieces or custom list per client. v9: only the app's own pages are kept, client catalog page included (never its pieces); alerts only for the person signed in. v8: Gem Weight entries saved by SKU.
/* Page files only. What is in them (tasks, pieces, prices) comes from the server after sign-in and is never kept here.
   catalog.html and client.html open with no signal but show "needs a connection": their pieces are private and need a fresh yes from the server.
   On hold or retired, so not kept: finder.html, calls.html. */
var PAGES = ['index.html', 'petty.html', 'captions.html', 'bins.html', 'melt.html', 'pearl.html', 'gem.html', 'auction.html', 'auction-new.html',
  'sale.html', 'unvault.html', 'catalog.html', 'client.html', 'jr.js', 'bins-ns.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
var BASE = new URL('./', self.location.href).href;
var KEEP = PAGES.map(function (p) { return BASE + p; });
self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) { return Promise.all(KEEP.map(function (u) { return fetch(u, { cache: 'reload' }).then(function (r) { if (r.ok) return c.put(u, r); }).catch(function () {}); })); }));
});
/* Old page copies and old copies of client pieces go. Nothing else is touched: unsent work is not in these caches. */
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return (/^jr-pages-/.test(k) && k !== CACHE) || /^ww(2|-ph)?$/.test(k); }).map(function (k) { return caches.delete(k); })); })
    .then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var r = e.request;
  if (r.method !== 'GET') return;
  var u = new URL(r.url);
  if (u.origin !== self.location.origin) return;               // server calls and other sites: untouched
  var at = u.origin + u.pathname; if (at === BASE) at = BASE + 'index.html';
  // cache: 'no-cache' = always check with the site, so a new version shows on the next open (GitHub otherwise lets phones reuse a page for 10 minutes)
  e.respondWith(fetch(u.href, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
    if (res && res.ok && KEEP.indexOf(at) >= 0) { var cp = res.clone(); e.waitUntil(caches.open(CACHE).then(function (c) { return c.put(at, cp); }).catch(function () {})); }
    return res;
  }).catch(function () {
    return caches.open(CACHE).then(function (c) { return c.match(at).then(function (m) { return m || (r.mode === 'navigate' ? c.match(BASE + 'index.html') : undefined); }); })
      .then(function (m) { return m || new Response('Offline', { status: 503 }); });
  }));
});

/* A task alert from the JR Team server (see backend/Push.gs). */
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  /* Private text shows only if the person it is for is the one signed in here (jr.js keeps that name in jr-state). Otherwise a plain line:
     phones switch alerts off for apps that receive one and show nothing. */
  e.waitUntil(caches.open('jr-state').then(function (c) { return c.match('/jr-alert-owner'); }).then(function (m) { return m ? m.json() : null; }).catch(function () { return null; }).then(function (o) {
    if (o && (!o.who || (d.to ? d.to !== o.who : o.sub !== o.who))) d = { title: 'JR Team', body: 'Sign in to see your alerts.', tag: 'jr-signed-out', quiet: true };
    return self.registration.showNotification(d.title || 'JR Team', {
    body: d.body || 'You have a new task.', tag: d.tag || undefined, icon: 'icon-192.png', badge: 'icon-192.png',
    requireInteraction: !!d.sticky, renotify: !!d.tag && !d.quiet, silent: !!d.quiet,   // sticky: stays on screen until tapped or replaced (Unvault: out to review until scanned back)
    data: { url: d.url || 'index.html' }
    });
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

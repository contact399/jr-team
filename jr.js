/* JR Team app — shared sign-in, menu and server bridge for every page.
 * Pages were built for Google's "google.script.run"; this file provides the same
 * thing, but talks to the JR Team API over the normal web, so links open on any phone. */
(function () {
  var API = 'https://script.google.com/macros/s/AKfycbxOzbHurdAYRDZyKhhbwucdx2fFdLX2hLass8LcaIbxJeYs9rIwNgJMqJIfPhRh2y8C/exec';
  var MOD = window.JR_MOD || 'tasks';
  /* g: apps with the same g share one drop-down in the top menu (Karan, Dec 27). Someone who can open only one of them sees it as a plain link. */
  var APPS = [
    { id: 'tasks', label: 'Tasks', href: 'index.html' },
    { id: 'captions', label: 'Instagram', href: 'captions.html' },
    { id: 'auction', label: 'Auction', href: 'auction.html' },
    { id: 'bins', label: 'Bins', href: 'bins.html' },
    { id: 'melt', label: 'Melt', href: 'melt.html' },
    { id: 'pearl', label: 'Pearl Chau', href: 'pearl.html', g: 'Pearls & Gems' },
    { id: 'gem', label: 'Gem Weight', href: 'gem.html', names: ['Karan', 'Leo', 'DD', 'Maggie'], g: 'Pearls & Gems' },   // weights from backend/Gem.gs; only these four (Karan, Dec 27); the server checks too
    { id: 'sale', label: 'W&W Sale', href: 'sale.html', g: 'W&W' },   // Worth and Weight Sale (Karan + Leo; backend/Sale.gs)
    { id: 'uvbags', label: 'Unvault Bags', href: 'unvault.html' },   // Unvault night bags (Karan, DD, Leo; backend/UnvaultBags.gs)
    { id: 'client', label: 'Client site', href: 'client.html', only: 'Karan', g: 'W&W' },   // opens the W&W client catalog (link + passcode come from the server)
    // { id: 'inv', label: 'SKU finder', href: 'finder.html' },   // on hold (Karan, Nov 30) — page + server kept
    { id: 'regapp', label: 'Register ↗', href: 'https://register.jupiterrain.com/', only: 'Karan', ext: true, g: 'Money' },   // Karan's Register website (own password)
    // { id: 'calls', label: 'Requests', href: 'calls.html' },   // retired (Karan, Dec 3): new requests live on his Tasks page; page + data kept
    { id: 'petty', label: 'Petty cash', href: 'petty.html', g: 'Money' }
  ];
  /* ================= who this page belongs to, and everything kept on the phone =================
     A page belongs to the person who was signed in when it opened (ME) and never changes hands. If someone else signs in
     on this phone in another tab, this page locks itself: it sends nothing, shows nothing and writes nothing. */
  var PENDING = ['jr_outbox', 'jr_outbox_failed', 'jr_bag_draft', 'jr_prescan_sess', 'jr_p2_draft', 'jr_recheck', 'jr_gem_draft', 'jr_gem_saved', 'jr_gem_out', 'jr_ship_req'];   // unsaved work
  function isDraft(k) { return PENDING.indexOf(k) >= 0 || /^iicount-/.test(k); }   // iicount-: a half-finished daily count (bins.html)
  function isShared(k) { return !/^(jr_|iicount-)/.test(k) || /^jr_(look|auc_look)$/.test(k) || /^jr_q_/.test(k); }   // not tied to the signed-in person, or already filed under its owner
  var NO = '~nobody', LS = null; try { LS = window.localStorage; } catch (e) {}
  var SP = window.Storage && Storage.prototype, SET = SP && SP.setItem, DEL = SP && SP.removeItem;
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function rawSet(k, v) { try { v == null ? DEL.call(LS, k) : SET.call(LS, k, v); return true; } catch (e) { return false; } }
  function keys() { try { return Object.keys(localStorage); } catch (e) { return []; } }
  function rid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }
  function typed(msg, code) { var e = new Error(msg); e.code = code; return e; }

  var ME = null, STALE = false;
  function stored() { return { owner: get('jr_name') || '', token: get('jr_token') || '', gen: get('jr_gen') || '' }; }
  function bind() { var s = stored(); ME = s.token ? s : null; }
  function live() { if (!ME || STALE) return false; var s = stored(); return s.token === ME.token && s.owner === ME.owner && s.gen === ME.gen; }
  /* Anything this page tries to keep for its person is refused once that person is no longer the one signed in. */
  if (SET) {
    SP.setItem = function (k, v) { if (this === LS && !isShared(String(k)) && !live()) { check(); throw typed('Not kept: this page is signed out.', 'SESSION'); } return SET.call(this, k, v); };
    SP.removeItem = function (k) { if (this === LS && !isShared(String(k)) && !live()) { check(); return; } return DEL.call(this, k); };
  }
  function set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  /* ---- drafts put aside under their owner: jr_q_<person>_<key>, then jr_q_<person>_<key>~2, ~3 ... ---- */
  function parse(v) { try { return JSON.parse(v); } catch (e) { return undefined; } }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function empty(k, v) {
    if (v == null || v === '' || v === 'null') return true;
    var o = parse(v); if (o === undefined) return false; if (o === null) return true;
    if (Array.isArray(o)) return !o.length;
    if (typeof o !== 'object') return false;
    if (/^iicount-/.test(k)) return !Object.keys(o.ok || {}).length && !(o.extras || []).length;
    if (k === 'jr_gem_draft') return !(o.rows || []).length && !o.ref;
    if (Array.isArray(o.skus)) return !o.skus.length;
    if (Array.isArray(o.scans)) return !o.scans.length;
    return !Object.keys(o).length;
  }
  function union(a, b) { var seen = {}; a.forEach(function (x) { seen[JSON.stringify(x)] = 1; }); return b.filter(function (x) { return !seen[JSON.stringify(x)]; }).concat(a); }
  /* Joins two copies of the same draft. Returns the joined text, or null when they are different pieces of work and both must stay. */
  function merge(k, now, old) {
    if (empty(k, now)) return old; if (empty(k, old) || now === old) return now;
    var a = parse(now), b = parse(old); if (a === undefined || b === undefined) return null;
    if (Array.isArray(a) && Array.isArray(b)) return JSON.stringify(union(a, b));
    if (/^iicount-/.test(k)) return JSON.stringify({ ok: Object.assign({}, b.ok, a.ok), extras: union(a.extras || [], b.extras || []) });
    if (k === 'jr_ship_req') return JSON.stringify(Object.assign({}, b, a));
    if (k === 'jr_gem_out') {
      var o = Object.assign({}, b);   // the same SKU saved twice by the same person: the later save is the one to send
      Object.keys(a).forEach(function (s) { if (!has(b, s) || parseInt(String(a[s].nonce).slice(0, 8), 36) >= parseInt(String(b[s].nonce).slice(0, 8), 36)) o[s] = a[s]; });
      return JSON.stringify(o);
    }
    var f = Array.isArray(a.skus) ? 'skus' : Array.isArray(a.scans) ? 'scans' : '';
    if (f && Array.isArray(b[f]) && (!a.id || !b.id || a.id === b.id)) {
      var m = Object.assign({}, b, a); m.id = a.id || b.id || ''; m[f] = b[f].concat(a[f].filter(function (x) { return b[f].indexOf(x) < 0; }));
      if (a.kg || b.kg) m.kg = Object.assign({}, b.kg, a.kg);
      return JSON.stringify(m);
    }
    return null;
  }
  function slots(owner, k) { var q = 'jr_q_' + owner + '_' + k, l = keys().filter(function (x) { return x === q || (x.indexOf(q + '~') === 0 && /^\d+$/.test(x.slice(q.length + 1))); }); return l.sort(function (a, b) { return (Number(a.split('~').pop()) || 1) - (Number(b.split('~').pop()) || 1); }); }
  function putAside(owner, k, v) {
    var q = 'jr_q_' + owner + '_' + k, l = slots(owner, k), i, m;
    for (i = 0; i < l.length; i++) { m = merge(k, v, get(l[i])); if (m != null) return rawSet(l[i], m) && get(l[i]) === m; }
    for (i = 1; get(i < 2 ? q : q + '~' + i) != null; i++) {}
    q = i < 2 ? q : q + '~' + i; return rawSet(q, v) && get(q) === v;
  }
  function bringBack() {
    if (!live()) return;
    var me = ME.owner, pre = 'jr_q_' + me + '_', ks = PENDING.slice();
    keys().forEach(function (x) { if (x.indexOf(pre + 'iicount-') === 0) { var k = x.slice(pre.length).replace(/~\d+$/, ''); if (ks.indexOf(k) < 0) ks.push(k); } });
    ks.forEach(function (k) { slots(me, k).forEach(function (q) {
      var m = merge(k, get(k), get(q)); if (m == null) return;   // different work is open now: this one waits its turn
      if (set(k, m) && get(k) === m) rawSet(q, null);
    }); });
  }
  function freeSpace() { keys().forEach(function (k) { if (/^jr_(rc2?|bin|nsph)_/.test(k)) rawSet(k, null); }); }   // only copies of what the server has

  /* ---- a list of saves not yet on the server: one entry on the phone per save, filed under its owner ----
     Separate entries mean two tabs can add and remove at the same moment without undoing each other. */
  function JR_ops(ns) {
    var pre = function (o) { return 'jr_q_' + o + '_' + ns + '_'; }, n = 0;
    function read(k) { var o = parse(get(k)); if (o && typeof o === 'object') { o._key = k; return o; } return null; }
    var by = function (a, b) { return (a.t - b.t) || ((a.n || 0) - (b.n || 0)) || (a.id < b.id ? -1 : 1); };
    var self = {
      all: function (owner) { var p = pre(owner || (ME && ME.owner) || NO); return keys().filter(function (k) { return k.indexOf(p) === 0; }).map(read).filter(Boolean).sort(by); },
      others: function () { var r = new RegExp('^jr_q_(.+)_' + ns + '_[^_]+$'), me = ME && ME.owner; return keys().map(function (k) { var m = r.exec(k); if (!m || m[1] === me) return null; var o = read(k); if (o) o.owner = m[1]; return o; }).filter(Boolean); },
      /* false = this phone could not keep it, so it must not be shown as saved */
      add: function (o) {
        if (!live()) return null;
        o = Object.assign({ id: rid(), t: Date.now(), n: ++n }, o); var v = JSON.stringify(o), k = pre(ME.owner) + o.id;
        if (!rawSet(k, v) || get(k) !== v) { rawSet(k, null); freeSpace(); if (!rawSet(k, v) || get(k) !== v) { rawSet(k, null); return null; } }
        return o;
      },
      put: function (o) { var k = pre(ME ? ME.owner : NO) + o.id; if (!live() || get(k) == null) return false; var c = Object.assign({}, o); delete c._key; return rawSet(k, JSON.stringify(c)); },
      get: function (id) { return read(pre(ME ? ME.owner : NO) + id); },
      drop: function (id) { if (ME) rawSet(pre(ME.owner) + id, null); }   // ME, not live(): an answer already in hand may still clear its own entry
    };
    return self;
  }

  /* One tab at a time. The browser's own lock where there is one; else a 30-second lease in the phone's database, renewed while working. */
  function lease(name) {
    return new Promise(function (ok, no) { var r = indexedDB.open('jr-lease', 1); r.onupgradeneeded = function () { r.result.createObjectStore('l', { keyPath: 'n' }); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; }).then(function (db) {
      var tab = rid();
      function tx(fn) { return new Promise(function (ok, no) { var t = db.transaction('l', 'readwrite'), s = t.objectStore('l'), q = s.get(name), out; q.onsuccess = function () { out = fn(s, q.result); }; t.oncomplete = function () { ok(out); }; t.onerror = function () { no(t.error); }; }); }
      return { take: function () { return tx(function (s, x) { if (x && x.tab !== tab && x.until > Date.now()) return false; s.put({ n: name, tab: tab, until: Date.now() + 30000 }); return true; }); },
        free: function () { return tx(function (s, x) { if (x && x.tab === tab) s.delete(name); }).then(function () { db.close(); }, function () { db.close(); }); }, close: function () { db.close(); } };
    });
  }
  function lock(name, fn, now) {   // now: don't wait; resolves to undefined when another tab has it
    name = 'jr-' + name;
    if (navigator.locks && navigator.locks.request) return navigator.locks.request(name, now ? { ifAvailable: true } : {}, function (l) { return l ? fn() : undefined; });
    if (!window.indexedDB) return Promise.resolve().then(fn);
    return lease(name).then(function (L) {
      return (function go() { return L.take().then(function (got) {
        if (!got) { if (now) { L.close(); return undefined; } return new Promise(function (r) { setTimeout(r, 700); }).then(go); }
        var beat = setInterval(function () { L.take().catch(function () {}); }, 8000), end = function () { clearInterval(beat); return L.free(); };
        return Promise.resolve().then(fn).then(function (v) { return end().then(function () { return v; }); }, function (e) { return end().then(function () { throw e; }); });
      }); })();
    });
  }

  /* ---- offline copies: reads only, one per person + module + action + the full request ---- */
  var READS = /^(boot|getAll|docs|yearRows|II_bootstrap|II_countList|BT_binContents|taskChats|meta|list)$/;   // readNotes and uploadStatus were here: they are uploads, and an old answer could make a new upload look done
  var CACHE_DAYS = 14;
  keys().forEach(function (k) { if (/^jr_rc_/.test(k)) rawSet(k, null); });   // old copies: their keys were cut short, so two requests could share one
  try { sessionStorage.removeItem('jr_regu'); } catch (e) {}
  function hash(s) { var a = 0xdeadbeef, b = 0x41c6ce57; for (var i = 0, c; i < s.length; i++) { c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36); }
  function argText(args) { var t = ME && ME.token; return JSON.stringify((args || []).map(function (x) { return t && x === t ? '<signed in>' : x; })); }
  function cacheKey(mod, fn, a) { return 'jr_rc2_' + ME.owner + '_' + mod + '_' + fn + '_' + a.length + '_' + hash(a); }
  function cacheRead(mod, fn, args) {
    if (!READS.test(fn) || !live()) return null;
    var a = argText(args), c = parse(get(cacheKey(mod, fn, a)) || 'null');
    return c && c.v === 2 && c.o === ME.owner && c.m === mod && c.f === fn && c.a === a && Date.now() - c.t < CACHE_DAYS * 864e5 && c.r !== undefined ? c : null;   // the full request is compared, not just its short key
  }
  function cacheWrite(mod, fn, args, r) { if (READS.test(fn) && live() && r !== undefined) { var a = argText(args); set(cacheKey(mod, fn, a), JSON.stringify({ v: 2, o: ME.owner, m: mod, f: fn, a: a, t: Date.now(), r: r })); } }

  function offlineBar(on) {
    try {
      var b = document.getElementById('jr-offline');
      if (!on) { if (b) b.remove(); return; }
      if (b) return;
      b = document.createElement('div'); b.id = 'jr-offline';
      b.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:9999;background:#7a5b12;color:#fff;font:600 13px system-ui,sans-serif;padding:9px 12px calc(9px + env(safe-area-inset-bottom,0px));text-align:center';
      b.textContent = 'No signal · showing what was last loaded. Changes won’t save until you’re back online.';
      document.body.appendChild(b);
    } catch (e) {}
  }
  window.addEventListener('online', function () { offlineBar(false); });
  window.addEventListener('offline', function () { offlineBar(true); });
  if (navigator.onLine === false) setTimeout(function () { offlineBar(true); }, 0);

  /* ---- the page's person is no longer signed in here ---- */
  function check() { if (ME && !STALE && !live()) goStale(); return !STALE; }
  function goStale() {
    STALE = true; var was = ME.owner;
    var cover = function () {
      if (document.getElementById('jr-stale')) return;
      var st = document.createElement('style'); st.textContent = 'body>*:not(#jr-stale){display:none!important}'; document.head.appendChild(st);   // the last person's data is out of sight at once
      var d = document.createElement('div'); d.id = 'jr-stale'; d.setAttribute('role', 'alert');
      d.style.cssText = 'max-width:420px;margin:18vh auto 0;padding:24px 20px;text-align:center;font:16px/1.5 system-ui,-apple-system,sans-serif;color:#1C2420';
      var p = document.createElement('p'), n = get('jr_name'), b = document.createElement('a');
      p.textContent = n && n !== was ? 'This page was open for ' + was + '. ' + n + ' is signed in on this device now.' : n ? 'You signed in again in another tab.' : was + ' signed out on this device.';
      b.href = 'index.html'; b.textContent = 'Continue'; b.style.cssText = 'display:inline-block;margin-top:12px;padding:12px 22px;border-radius:8px;background:#1F3D33;color:#fff;text-decoration:none;font-weight:600';
      d.appendChild(p); d.appendChild(b); document.body.appendChild(d); document.title = 'JR Team';
    };
    if (document.body) cover(); else document.addEventListener('DOMContentLoaded', cover);
    try { window.dispatchEvent(new Event('jr-stale')); } catch (e) {}
  }
  var BC = null; try { BC = new BroadcastChannel('jr-session'); BC.onmessage = check; } catch (e) {}
  function tell() { try { BC && BC.postMessage(1); } catch (e) {} }
  window.addEventListener('storage', function (e) { if (!e.key || /^jr_(token|name|gen)$/.test(e.key)) check(); });
  window.addEventListener('pageshow', check); window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);

  /* ---- alerts: which person this device may show private alerts for (sw.js reads it) ---- */
  function alertOwner(who, sub) {
    try { if (!window.caches) return Promise.resolve(); return caches.open('jr-state').then(function (c) { return c.put('/jr-alert-owner', new Response(JSON.stringify({ who: who || null, sub: sub || null }))); }).catch(function () {}); } catch (e) { return Promise.resolve(); }
  }
  function within(ms, p) { return Promise.race([Promise.resolve(p).catch(function () {}), new Promise(function (r) { setTimeout(r, ms); })]); }
  /* Takes this device (only this one) off the person's alerts. Anything that can't be told to the server now is kept in jr_q__unsub and told later;
     the alert address itself is the proof, so no sign-in is stored for it. */
  function dropAlerts(who, token) {
    alertOwner(null, null);
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.getRegistration) return Promise.resolve();
    return navigator.serviceWorker.getRegistration().then(function (reg) {
      if (!reg) return;
      if (reg.getNotifications) reg.getNotifications().then(function (l) { l.forEach(function (n) { n.close(); }); }).catch(function () {});
      return reg.pushManager && reg.pushManager.getSubscription().then(function (sub) {
        if (!sub) return;
        var l = parse(get('jr_q__unsub') || '[]') || []; l.push({ ep: sub.endpoint, who: who }); rawSet('jr_q__unsub', JSON.stringify(l));
        return Promise.all([sub.unsubscribe().catch(function () {}), forgetAlerts(token)]);
      });
    }).catch(function () {});
  }
  function forgetAlerts(token) {
    var l = parse(get('jr_q__unsub') || '[]') || [];
    return Promise.all(l.map(function (x) {
      return post({ m: 'push', f: 'forget', a: [x.ep, x.who], t: '' }).catch(function (e) { if (!token || e.code === 'NET') throw e; return post({ m: 'push', f: 'unsubscribe', a: [x.ep], t: token }); })   // second try: a server without "forget" yet
        .then(function () { rawSet('jr_q__unsub', JSON.stringify((parse(get('jr_q__unsub') || '[]') || []).filter(function (y) { return y.ep !== x.ep || y.who !== x.who; }))); }, function () {});
    }));
  }

  /* ---- server calls ---- */
  /* Every way the server has of saying "not signed in", old and new, ends up as one error with code 'AUTH'. */
  var AUTH = /^(Error: )?AUTH$|SESSION_EXPIRED|PIN: Please sign in/;
  function authFail(j) {
    if (!j || typeof j !== 'object') return false;
    if (j.__auth === true || (!j.ok && AUTH.test(String(j.e || j.error || '')))) return true;
    var r = j.r; return !!(r && typeof r === 'object' && (r.__auth === true || r.signedOut === true || (typeof r.error === 'string' && AUTH.test(r.error))));
  }
  function post(q) {
    return fetch(API, { method: 'POST', body: JSON.stringify(q), redirect: 'follow', credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=utf-8' } }).then(function (r) {
      if (!r.ok) throw typed('Server error (' + r.status + '). Try again.', 'NET');
      return r.json().catch(function () { throw typed('Server error (unreadable answer). Try again.', 'NET'); });
    }, function () { throw typed('No connection. Check your internet and try again.', 'OFF'); }).then(function (j) {
      if (authFail(j)) throw typed('Please sign in again.', 'AUTH');
      if (!j || typeof j !== 'object' || j.ok !== true) { if (j && typeof j === 'object' && j.ok && !j.e) return j.r; throw typed((j && j.e) || 'Something went wrong.', 'APP'); }
      return j.r;
    }).catch(function (e) { if (e.code === 'OFF') { e.off = true; e.code = 'NET'; } throw e; });
  }
  var GONE = 'This page is signed out. Sign in again.';

  var JR = window.JR = {
    token: function () { return live() ? ME.token : ''; },
    name: function () { return ME && !STALE ? ME.owner : ''; },
    live: live, lock: lock, ops: JR_ops, freeSpace: freeSpace, newId: rid,
    /* Called by the Tasks page after the PIN was accepted. */
    startSession: function (name, token) {
      var was = get('jr_name') || '';
      if (was && was !== name) aside(was);                  // someone else was still signed in here: file their work under their name first
      else if (!was) aside('');
      rawSet('jr_name', name); rawSet('jr_gen', rid()); rawSet('jr_token', token); STALE = false; bind(); tell();
      bringBack(); alertOwner(name, get('jr_push_on') === name ? name : null);
    },
    /* Remove everything private this phone keeps for the signed-in person. Work not yet saved is kept under its owner's name,
       so the next person never sees it and it comes back when its owner does. */
    clearLocal: function () {
      if (ME ? !live() : get('jr_token')) return;           // someone else is signed in now: nothing here is this page's to clear
      aside(get('jr_name') || ''); ME = null; tell();
      try { sessionStorage.clear(); } catch (e) {}
      try { if (window.caches) caches.delete('jr-ph'); } catch (e) {}   // small W&W photos kept by sale.html
    },
    signOut: function () {                                  // at once, without waiting for the server
      if (STALE) return;
      var who = ME && ME.owner, tok = ME && ME.token;
      if (ME && !live()) { check(); return; }
      if (who) dropAlerts(who, tok);
      JR.clearLocal();
      if (MOD !== 'tasks') location.replace('index.html'); else location.reload();
    },
    /* The normal way out: finish saving, take this phone off the person's alerts while they are still signed in, then sign out. */
    endSession: function (then) {
      var who = ME && ME.owner, tok = ME && ME.token;
      return within(21000, JR.pending ? JR.pending() : null)
        .then(function () { if (who && live()) return within(5000, dropAlerts(who, tok)); })
        .then(function () { if (tok && live()) return within(5000, post({ m: 'tasks', f: 'logout', a: [tok], t: tok })); })
        .then(function () { if (then) then(); else JR.signOut(); });
    },
    dropAlerts: dropAlerts,
    /* opts.op: this save's own number, so a server that knows it never does the same save twice */
    rpc: function (mod, fn, args, opts) {
      var login = mod === 'tasks' && (fn === 'login' || fn === 'logout'), me = ME;
      if (!login && (STALE || (me && !live()))) { check(); return Promise.reject(typed(GONE, 'SESSION')); }
      var q = { m: mod, f: fn, a: args || [], t: login && !live() ? '' : JR.token() }; if (opts && opts.op) q.op = opts.op;
      return post(q).then(function (r) {
        if (!login && (ME !== me || (me && !live()))) { check(); throw typed(GONE, 'SESSION'); }   // the answer belongs to someone who has left
        offlineBar(false); if (me) cacheWrite(mod, fn, args, r);
        return r;
      }, function (e) {
        if (!login && (ME !== me || (me && !live()))) { check(); throw typed(GONE, 'SESSION'); }
        if (e.off) {                                        // no signal: show the last copy we have
          offlineBar(true); var c = me && cacheRead(mod, fn, args);
          if (c) { var o = c.r; try { if (o && typeof o === 'object') o._offline = true; } catch (x) {} return o; }
        }
        if (e.code === 'AUTH' && !login && me) {            // once per sign-in; the drafts are put aside, not lost
          if (!me.over) { me.over = true; if (JR.onAuthLost) setTimeout(function () { if (ME === me) JR.onAuthLost(); }, 0); else setTimeout(JR.signOut, 0); }
        }
        throw e;
      });
    },
    /* Work on this phone that has no owner on file (from before owners were kept). Karan can download it from Admin. */
    unowned: function () { return keys().filter(function (k) { return k.indexOf('jr_q_' + NO + '_') === 0; }).map(function (k) { return { key: k.slice(('jr_q_' + NO + '_').length), value: get(k) }; }); },
    /* Everything of this person's that has not reached the server, as one file to keep or send. */
    exportUnsent: function () {
      if (!live()) return;
      var pre = 'jr_q_' + ME.owner + '_', o = { person: ME.owner, at: new Date().toISOString(), unsent: {} };
      keys().forEach(function (k) { if (k.indexOf(pre) === 0) o.unsent[k.slice(pre.length)] = get(k); else if (isDraft(k)) o.unsent[k] = get(k); });
      if (ME.owner === 'Karan') o.noOwner = JR.unowned();
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(o, null, 1)], { type: 'application/json' })); a.download = 'JR-unsent-' + ME.owner + '-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
    }
  };
  function aside(owner) {
    var l = keys().filter(function (k) { return !isShared(k); });
    l.forEach(function (k) { if (!isDraft(k)) rawSet(k, null); });      // copies and the sign-in first: that also makes room for the drafts
    l.filter(isDraft).forEach(function (k) {
      var v = get(k); if (empty(k, v)) { rawSet(k, null); return; }
      if (putAside(owner || NO, k, v)) { rawSet(k, null); return; }
      rawSet(k, null); if (!putAside(owner || NO, k, v)) { rawSet(k, v); try { console.warn('JR: could not put aside ' + k); } catch (e) {} }   // no room for two copies: free the first, then try again
    });
  }
  bind(); bringBack();
  if (ME) { alertOwner(ME.owner, get('jr_push_on') === ME.owner ? ME.owner : null); }
  setTimeout(function () { forgetAlerts(ME && ME.token); }, 3000); window.addEventListener('online', function () { forgetAlerts(ME && ME.token); });

  JR.apps = APPS;   // the app list, for Karan's Admin page

  /* google.script.run look-alike */
  function runner(h) {
    return new Proxy({}, {
      get: function (_, k) {
        if (k === 'withSuccessHandler') return function (f) { return runner({ ok: f, fail: h.fail, uo: h.uo }); };
        if (k === 'withFailureHandler') return function (f) { return runner({ ok: h.ok, fail: f, uo: h.uo }); };
        if (k === 'withUserObject') return function (o) { return runner({ ok: h.ok, fail: h.fail, uo: o }); };
        return function () {
          var args = [].slice.call(arguments);
          if (MOD === 'captions' && k === 'setupStatus') {   // nothing to check: sign-in is shared
            setTimeout(function () { if (h.ok) h.ok({ needsSetup: false }, h.uo); }, 0);
            return;
          }
          JR.rpc(MOD, String(k), args).then(function (r) {
            if (h.ok) h.ok(r, h.uo);
          }, function (e) { if (h.fail) h.fail(e, h.uo); });
        };
      }
    });
  }
  window.google = window.google || {};
  window.google.script = window.google.script || {};
  Object.defineProperty(window.google.script, 'run', { get: function () { return runner({}); }, configurable: true });

  /* other pages need a sign-in from the Tasks page first */
  if (MOD !== 'tasks') {
    var t = JR.token();
    if (!t) { location.replace('index.html'); return; }
    rawSet('jr_pin', t);                                 // Auction page reads this
    try { sessionStorage.setItem('jr_token', t); } catch (e) {}
  }

  /* top menu bar on the other pages (Tasks has its own side menu) */
  /* ---- Luxury jeweller look (ivory, deep green, gold). Turn off: ?look=classic ---- */
  (function () {
    var q = /[?&]look=(classic|lux)/.exec(location.search);
    if (q) set('jr_look', q[1]);
  })();
  var LUX = get('jr_look') !== 'classic';
  function theme() {
    if (!LUX || document.getElementById('jrtheme')) return;
    var f = document.createElement('link'); f.rel = 'stylesheet';
    f.href = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Public+Sans:wght@400;500;600;700&display=swap';
    document.head.appendChild(f);
    var SERIF = '"Cormorant Garamond",Georgia,serif', SANS = '"Public Sans",system-ui,-apple-system,"Segoe UI",sans-serif';
    var v = {
      bg: '#F7F3EA', surface: '#FFFDF8', card: '#FFFDF8', sunk: '#F1EBDD', input: '#FFFDF8', soft: '#F1EBDD',
      ink: '#1C2420', fg: '#1C2420', muted: '#5B6660', mute: '#5B6660',
      line: '#E2D9C6', 'input-line': '#D6CBB3',
      accent: '#1F3D33', acc: '#1F3D33', navy: '#1F3D33', 'accent-ink': '#FFFFFF',
      'accent-soft': '#E6EDE8', 'acc-soft': '#E6EDE8', 'blue-soft': '#E6EDE8',
      gold: '#A8823F', brass: '#A8823F', 'gold-soft': '#F3EAD6', 'brass-soft': '#F3EAD6',
      display: SERIF, 'f-display': SERIF, body: SANS, 'f-body': SANS
    };
    var c = 'html:root,html:root body{color-scheme:light;';
    for (var k in v) c += '--' + k + ':' + v[k] + '!important;';
    c += '}'
      + 'html body{background:#F7F3EA!important;color:#1C2420;font-family:' + SANS + '}'
      + 'h1,h2,h3,.title,.brand{font-family:' + SERIF + '!important;letter-spacing:.01em;color:#1C2420}'
      + 'h1{font-weight:600!important}'
      + 'button.primary,.btn.primary,.btn-primary,button[type=submit]{background:#1F3D33!important;border-color:#1F3D33!important;color:#fff!important}'
      + 'input:focus,select:focus,textarea:focus{outline-color:#A8823F!important}'
      + '::selection{background:#E9DDBF}'
      /* phones (iPhone): no zoom-in when typing, no sideways wobble, even headings */
      + 'html{-webkit-text-size-adjust:100%;text-size-adjust:100%}html,body{overflow-x:clip}'
      + 'input[type=date],input[type=time],input[type=datetime-local]{min-width:0;max-width:100%;box-sizing:border-box}'   /* iPhone date boxes no longer spill over */
      + '@media (max-width:700px){input,select,textarea{font-size:16px!important}h1{font-size:clamp(24px,7vw,30px)!important;line-height:1.15!important}}';
    if (MOD === 'tasks') c +=
        '#rail .railhd,#rail .raildiv,#rail #apps a.appbtn,header #out{display:none!important}'
      + '#tabs a[data-p]:not([data-p="Karan"]){display:none!important}'
      + '.wrap.wide{padding-left:max(16px,env(safe-area-inset-left,0px))!important}'
      + '.shell.hasrail{flex-direction:column!important;gap:14px!important}'
      + '.shell.hasrail .rail{position:static!important;width:auto!important;height:auto!important;flex-direction:row!important;flex-wrap:wrap;gap:6px!important;border:0!important;padding:0!important;background:none!important;box-shadow:none!important}'
      + '.rail nav,.rail .apps{flex-direction:row!important;flex-wrap:wrap!important;gap:6px!important}'
      + '.rail nav a,.rail .appbtn{border:1px solid #E2D9C6!important;border-radius:999px!important;background:#FFFDF8!important;padding:7px 14px!important;width:auto!important}'
      + '.rail nav a .sh,.rail .appbtn .sh{display:none!important}.rail nav a .lb,.rail .appbtn .lb{display:inline!important}'
      + '.rail nav a[aria-current=page],.rail .appbtn[aria-current=page]{background:#1F3D33!important;color:#fff!important;border-color:#1F3D33!important}'
      + '.rail nav a[aria-current=page] .n{color:#D9BE85!important}'
      + '.rail nav a,.rail .appbtn{flex-direction:row!important;align-items:center!important;gap:6px!important;min-height:40px!important;font-size:14px!important;position:relative}'
      + '.rail .ic,.rail .ic svg{width:16px!important;height:16px!important}.rail .ic:empty{display:none!important}'
      + '.rail nav a .n{position:static!important;margin:0 0 0 2px!important;font-size:12px!important;opacity:1!important}';
    var st = document.createElement('style'); st.id = 'jrtheme'; st.textContent = c;
    document.head.appendChild(st);
  }

  /* drop-down panel: sits outside the bar, because the bar scrolls sideways on a phone and would cut it off */
  function closeDrop() {
    var p = document.getElementById('jrdrop'); if (p) p.remove();
    document.querySelectorAll('#jrbar .dd[aria-expanded=true]').forEach(function (x) { x.setAttribute('aria-expanded', 'false'); });
  }
  function openDrop(btn, links) {
    var p = document.createElement('div'), r = btn.getBoundingClientRect(), bar = document.getElementById('jrbar').getBoundingClientRect(); p.id = 'jrdrop'; p.setAttribute('aria-label', btn.textContent); p.setAttribute('role', 'group');
    links.forEach(function (x) { p.appendChild(x); });
    document.getElementById('jrbar').insertAdjacentElement('afterend', p);
    p.style.top = bar.bottom + 'px'; p.style.left = Math.max(8, Math.min(r.left, document.documentElement.clientWidth - p.offsetWidth - 8)) + 'px';
    btn.setAttribute('aria-expanded', 'true');
  }
  document.addEventListener('click', function (e) { if (!(e.target.closest && e.target.closest('#jrdrop'))) closeDrop(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { var o = document.querySelector('#jrbar .dd[aria-expanded=true]'); closeDrop(); if (o) o.focus(); } });
  window.addEventListener('resize', closeDrop);
  document.addEventListener('scroll', function (e) { if (e.target && e.target.id === 'jrbar') closeDrop(); }, true);

  function bar() {
    theme(); closeDrop();
    if (MOD === 'tasks' && !LUX) return;
    var allowed = null;
    try { allowed = JSON.parse(get('jr_apps') || 'null'); } catch (e) {}
    if (!allowed) allowed = ['tasks'];                     // until the server says otherwise, show only Tasks
    var css = document.getElementById('jrbarcss') || document.createElement('style'); css.id = 'jrbarcss';
    css.textContent = LUX
      ? '#jrbar{position:fixed;top:0;left:0;right:0;z-index:50;height:52px;display:flex;align-items:center;gap:2px;'
      + 'padding:0 10px;padding-top:env(safe-area-inset-top,0px);box-sizing:content-box;background:#1F3D33;color:#F7F3EA;font:500 14px "Public Sans",system-ui,sans-serif;overflow-x:auto;white-space:nowrap;box-shadow:0 1px 0 #A8823F}'
      + '#jrbar .br{font:600 19px "Cormorant Garamond",Georgia,serif;color:#D9BE85;padding:0 14px 0 4px;letter-spacing:.03em}'
      + '#jrbar a{color:#E6E1D3;text-decoration:none;padding:0 11px;min-height:40px;display:inline-flex;align-items:center;border-bottom:2px solid transparent}'
      + '#jrbar a[aria-current=page]{color:#fff;border-bottom-color:#D9BE85;font-weight:600}'
      + '#jrbar .sp{flex:1}#jrbar .so{color:#B9C4BC;font-size:13px}'
      + '#jrbar{scrollbar-width:none;-webkit-overflow-scrolling:touch}#jrbar::-webkit-scrollbar{display:none}'
      + '@media (max-width:700px){#jrbar .br{font-size:16px;padding:0 8px 0 4px;position:sticky;left:0;background:#1F3D33;z-index:1}#jrbar{padding-left:4px;padding-right:4px}#jrbar a{padding:0 10px;font-size:14px}}'
      + 'html body{padding-top:calc(52px + env(safe-area-inset-top,0px))!important}'
      + 'nav[aria-label=Sections]{top:calc(52px + env(safe-area-inset-top,0px))!important}'
      : '#jrbar{position:fixed;top:0;left:0;right:0;z-index:50;height:46px;display:flex;align-items:center;gap:4px;'
      + 'padding:0 8px;padding-top:env(safe-area-inset-top,0px);box-sizing:content-box;background:#1b2130;color:#fff;font:600 14px system-ui,-apple-system,"Segoe UI",sans-serif;overflow-x:auto;white-space:nowrap}'
      + '#jrbar a{color:#dfe6f3;text-decoration:none;padding:0 12px;min-height:36px;display:inline-flex;align-items:center;border-radius:8px}'
      + '#jrbar a[aria-current=page]{background:#fff;color:#1b2130}'
      + '#jrbar .sp{flex:1}'
      + 'html body{padding-top:calc(46px + env(safe-area-inset-top,0px))!important}'
      + 'nav[aria-label=Sections]{top:calc(46px + env(safe-area-inset-top,0px))!important}';
    css.textContent += (LUX
      ? '#jrbar .dd{color:#E6E1D3;border-bottom:2px solid transparent}#jrbar .dd[aria-current]{color:#fff;border-bottom-color:#D9BE85;font-weight:600}'
      + '#jrdrop{background:#1F3D33;border:1px solid #A8823F}#jrdrop a{color:#F7F3EA}#jrdrop a[aria-current=page]{color:#D9BE85;font-weight:600}#jrdrop a:hover{background:#2B4F43}'
      : '#jrbar .dd{color:#dfe6f3}#jrbar .dd[aria-current]{background:#fff;color:#1b2130;border-radius:8px}'
      + '#jrdrop{background:#1b2130;border:1px solid #3a4359}#jrdrop a{color:#dfe6f3}#jrdrop a[aria-current=page]{font-weight:700;color:#fff}#jrdrop a:hover{background:#2a3247}')
      + '#jrbar .dd{font:inherit;background:none;border-width:0 0 2px;border-radius:0;margin:0;padding:0 10px;min-height:40px;min-width:0;width:auto;display:inline-flex;align-items:center;gap:6px;cursor:pointer;white-space:nowrap;box-shadow:none;flex:none}'
      + '#jrbar .dd::after{content:"";width:6px;height:6px;border:solid currentColor;border-width:0 2px 2px 0;transform:translateY(-2px) rotate(45deg)}#jrbar .dd[aria-expanded=true]::after{transform:translateY(2px) rotate(225deg)}'
      + '#jrbar a{flex:none}#jrbar :focus-visible,#jrdrop :focus-visible{outline:2px solid #D9BE85;outline-offset:-3px}'
      + '#jrdrop{position:fixed;z-index:60;min-width:190px;border-radius:0 0 10px 10px;border-top:0;padding:6px;box-shadow:0 10px 24px rgba(0,0,0,.28);font:500 15px "Public Sans",system-ui,sans-serif}'
      + '#jrdrop a{display:flex;align-items:center;min-height:46px;padding:0 14px;border-radius:7px;text-decoration:none}';
    document.head.appendChild(css);
    var b = document.createElement('div'); b.id = 'jrbar'; b.setAttribute('role', 'navigation'); b.setAttribute('aria-label', 'Apps');
    if (LUX) { var br = document.createElement('span'); br.className = 'br'; br.textContent = 'Jupiter Rain'; b.appendChild(br); }
    var mine = APPS.filter(function (a) { return a.only ? JR.name() === a.only : a.names ? a.names.indexOf(JR.name()) >= 0 : allowed.indexOf(a.id) >= 0; }), done = {};
    function link(a, inMenu) {
      var x = document.createElement('a'); x.href = a.href; x.textContent = a.label;
      if (a.ext) { x.target = '_blank'; x.rel = 'noopener'; }
      if (a.id === MOD) x.setAttribute('aria-current', 'page');
      if (inMenu) x.addEventListener('click', closeDrop);
      return x;
    }
    mine.forEach(function (a) {
      var set = a.g ? mine.filter(function (o) { return o.g === a.g; }) : [a];
      if (set.length < 2) { b.appendChild(link(a)); return; }
      if (done[a.g]) return; done[a.g] = 1;
      var d = document.createElement('button'); d.type = 'button'; d.className = 'dd'; d.textContent = a.g;
      d.setAttribute('aria-expanded', 'false'); d.setAttribute('aria-haspopup', 'true');
      if (set.some(function (o) { return o.id === MOD; })) d.setAttribute('aria-current', 'true');
      d.addEventListener('click', function (e) { e.stopPropagation(); var was = d.getAttribute('aria-expanded') === 'true'; closeDrop(); if (!was) openDrop(d, set.map(function (o) { return link(o, true); })); });
      b.appendChild(d);
    });
    var sp = document.createElement('span'); sp.className = 'sp'; b.appendChild(sp);
    var so = document.createElement('a'); so.href = '#'; so.className = 'so'; so.textContent = 'Sign out';
    so.onclick = function (e) { e.preventDefault(); so.textContent = 'Signing out…'; JR.endSession(); };   // a page still saving finishes first, then this phone's alerts are turned off for this person
    b.appendChild(so);
    document.body.insertBefore(b, document.body.firstChild);
    var cur = b.querySelector('[aria-current]');                      // keep the open app in view on a phone
    if (cur) { var bw = b.querySelector('.br'); b.scrollLeft = Math.max(0, cur.offsetLeft - (bw ? bw.offsetWidth : 0) - 12); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bar); else bar();

  /* remember which parts this person may open (for the menu) */
  JR.refreshMenu = function () {
    if (!JR.token()) return Promise.resolve();
    return JR.rpc('auth', 'me', []).then(function (r) {
      if (!r || !r.apps) return;
      var was = get('jr_apps'), now = JSON.stringify(r.apps);
      set('jr_apps', now);
      if (was !== now) { var old = document.getElementById('jrbar'); if (old) { old.remove(); bar(); } }   // redraw the menu
    }).catch(function () {}).then(function () { if (typeof pushOnce === 'function') pushOnce(); });
  };
  if (JR.token()) setTimeout(JR.refreshMenu, get('jr_apps') ? 4000 : 0);   // after the page's own loading

  /* ---- Unvault Bags: banner on every page while any order is out of its bag to review (Karan, DD, Leo) ---- */
  function uvbBanner() {
    if (!JR.token() || ['Karan', 'DD', 'Leo'].indexOf(JR.name()) < 0) return;
    JR.rpc('uvbags', 'outs', []).then(function (r) {
      var old = document.getElementById('jr-uvb-out'), list = (r && r.out) || [];
      if (!list.length) { if (old) old.remove(); document.body.style.removeProperty('--uvb-h'); return; }
      var b = old || document.createElement('a'); b.id = 'jr-uvb-out'; b.href = 'unvault.html#review';
      b.setAttribute('role', 'status');
      b.style.cssText = 'display:block;position:sticky;top:calc(52px + env(safe-area-inset-top,0px));z-index:49;background:#b3261e;color:#fff;text-decoration:none;' +
        'font:600 14px "Public Sans",system-ui,sans-serif;padding:10px 14px;text-align:center;line-height:1.35';
      b.textContent = list.length + ' Unvault order' + (list.length === 1 ? ' is' : 's are') + ' out of the bag: ' +
        list.slice(0, 4).map(function (x) { return x.id + ' (' + x.by + ', since ' + String(x.at).slice(11) + ')'; }).join(' \u00b7 ') +
        (list.length > 4 ? ' \u2026' : '') + '. Tap to scan back in.';
      if (!old) { var bar = document.getElementById('jrbar'); document.body.insertBefore(b, bar ? bar.nextSibling : document.body.firstChild); }
    }).catch(function () {});
  }
  JR.uvbBanner = uvbBanner;
  if (JR.token()) { setTimeout(uvbBanner, 1500); setInterval(function () { if (!document.hidden) uvbBanner(); }, 120000); }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) uvbBanner(); });

  /* ---- Phone alerts: Leo, Shivansh and DD get a notification when a task is given to them (backend/Push.gs) ---- */
  function u8(b64) {
    var s = atob(String(b64).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(b64).length + 3) % 4));
    var a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a;
  }
  var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  var canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && location.protocol === 'https:';
  function pushCard(text, buttons) {
    var old = document.getElementById('jrpush'); if (old) old.remove();
    if (!text) return;
    var c = document.createElement('div'); c.id = 'jrpush'; c.setAttribute('role', 'region'); c.setAttribute('aria-label', 'Phone alerts');
    c.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:9999;max-width:460px;margin:0 auto;' +
      'background:var(--surface,#fff);color:var(--ink,#1b2130);border:1px solid var(--line,#dfe2e9);border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.18);padding:14px 16px;font:15px/1.4 -apple-system,system-ui,sans-serif';
    var p = document.createElement('div'); p.textContent = text; p.style.marginBottom = buttons.length ? '10px' : '0'; c.appendChild(p);
    var row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end';
    buttons.forEach(function (b) {
      var x = document.createElement('button'); x.type = 'button'; x.textContent = b[0];
      x.style.cssText = 'min-height:44px;padding:0 16px;border-radius:8px;font:inherit;cursor:pointer;' +
        (b[2] ? 'background:var(--accent,#24508f);color:var(--bg,#fff);border:1px solid var(--accent,#24508f);font-weight:600' : 'background:var(--surface,#fff);color:var(--accent,#24508f);border:1px solid var(--line,#dfe2e9)');
      x.onclick = b[1]; row.appendChild(x);
    });
    c.appendChild(row); document.body.appendChild(c);
  }
  function later(days) { set('jr_push_later', String(Date.now() + days * 864e5)); pushCard(''); }
  function subInfo(sub) { var j = sub.toJSON(); return { endpoint: j.endpoint, keys: j.keys, ua: (isIOS ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Computer') }; }
  JR.pushTurnOn = function (key) {
    pushCard('Turning alerts on…', []);
    Notification.requestPermission().then(function (perm) {   // must be the first thing after the tap (iPhone)
      if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Alerts are blocked for this app. Allow them in the phone\'s Settings, then try again.' : 'Alerts were not allowed.');
      return navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; });
    }).then(function (reg) {
      return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(key) }); });
    }).then(function (sub) {
      return JR.rpc('push', 'subscribe', [subInfo(sub)]);
    }).then(function () {
      set('jr_push_on', JR.name()); alertOwner(JR.name(), JR.name());
      return JR.rpc('push', 'test', []).then(function () {
        pushCard('Alerts are on. A test alert was just sent to this phone.', [['OK', function () { pushCard(''); }, true]]);
      }, function () {
        pushCard('Alerts are on for this phone.', [['OK', function () { pushCard(''); }, true]]);
      });
    }).catch(function (e) {
      pushCard(String(e && e.message || 'Could not turn alerts on.'), [['Close', function () { pushCard(''); }]]);
    });
  };
  JR.pushTurnOff = function () {
    if (!canPush) return Promise.resolve();
    return navigator.serviceWorker.getRegistration().then(function (reg) { return reg && reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return;
      var ep = sub.endpoint; return sub.unsubscribe().then(function () { return JR.rpc('push', 'unsubscribe', [ep]); });
    }).then(function () { set('jr_push_on', null); alertOwner(JR.name(), null); });
  };
  JR.pushCheck = function () {
    if (MOD !== 'tasks' || !JR.token() || !canPush && !isIOS) return;
    if (Number(get('jr_push_later') || 0) > Date.now()) return;
    JR.rpc('push', 'key', []).then(function (k) {
      if (!k || !k.team) return;                                   // only Leo, Shivansh and DD
      if (isIOS && !standalone) {
        pushCard('To get task alerts on this iPhone: tap the Share button, then "Add to Home Screen". Open JR Team from your home screen and turn alerts on.',
          [['Not now', function () { later(3); }]]);
        return;
      }
      if (!canPush) return;
      if (Notification.permission === 'denied') return;
      return navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
        return reg.pushManager.getSubscription();
      }).then(function (sub) {
        if (sub && get('jr_push_on') !== JR.name()) return sub.unsubscribe().then(function () { return null; }, function () { return null; });   // left over from someone else: this person chooses for themselves
        return sub;
      }).then(function (sub) {
        if (sub && Notification.permission === 'granted') {         // already on: make sure the server still has this phone
          if (!k.phones) return JR.rpc('push', 'subscribe', [subInfo(sub)]).then(function () { set('jr_push_on', JR.name()); });
          return;
        }
        pushCard('Get an alert on this phone when a task is given to you.',
          [['Not now', function () { later(3); }], ['Turn on alerts', function () { JR.pushTurnOn(k.key); }, true]]);
      });
    }).catch(function () {});
  };
  var pushChecked = false;
  function pushOnce() { if (!pushChecked && JR.token()) { pushChecked = true; JR.pushCheck(); } }
  if (JR.token()) setTimeout(pushOnce, 2500);

  /* lets the phone add it to the home screen */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
})();

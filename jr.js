/* JR Team app — shared sign-in, menu and server bridge for every page.
 * Pages were built for Google's "google.script.run"; this file provides the same
 * thing, but talks to the JR Team API over the normal web, so links open on any phone. */
(function () {
  var API = 'https://script.google.com/macros/s/AKfycbxOzbHurdAYRDZyKhhbwucdx2fFdLX2hLass8LcaIbxJeYs9rIwNgJMqJIfPhRh2y8C/exec';
  var MOD = window.JR_MOD || 'tasks';
  var APPS = [
    { id: 'tasks', label: 'Tasks', href: 'index.html' },
    { id: 'captions', label: 'Instagram', href: 'captions.html' },
    { id: 'auction', label: 'Auction', href: 'auction.html' },
    { id: 'bins', label: 'Bins', href: 'bins.html' },
    { id: 'melt', label: 'Melt', href: 'melt.html' },
    { id: 'pearl', label: 'Pearl Chau', href: 'pearl.html' },
    // { id: 'inv', label: 'SKU finder', href: 'finder.html' },   // on hold (Karan, Nov 30) — page + server kept
    { id: 'reg', label: 'Register', href: 'register.html' },
    // { id: 'calls', label: 'Requests', href: 'calls.html' },   // retired (Karan, Dec 3): new requests live on his Tasks page; page + data kept
    { id: 'petty', label: 'Petty cash', href: 'petty.html', sub: 'reg' },
    { id: 'payroll', label: 'Payroll', href: 'payroll.html', sub: 'reg' }   // shown on its own only to people without Register
  ];
  var PENDING = ['jr_outbox', 'jr_outbox_failed', 'jr_bag_draft', 'jr_prescan_sess', 'jr_p2_draft'];   // unsaved work
  /* Offline: read calls keep their last answer on this phone (cleared at sign-out) */
  var READS = /^(boot|getAll|docs|uploadStatus|readNotes|yearRows|II_bootstrap|II_countList|BT_binContents|taskChats|meta|list)$/;
  var LOCKED_MODS = ['reg', 'payroll'];   // money pages: need the register passcode on top of the sign-in, and are never kept offline
  try { Object.keys(localStorage).forEach(function (k) { if (/^jr_rc_(reg|payroll)_/.test(k)) localStorage.removeItem(k); }); } catch (e) {}
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { return null; } }
  var unlocking = null;
  function regPrompt() {             // ask for the register passcode (or create one the first time); resolves when unlocked
    if (unlocking) return unlocking;
    unlocking = JR.rpc('reglock', 'status', []).then(function (st) {
      return new Promise(function (ok, no) {
        var setup = !st.set, d = document.createElement('div');
        d.id = 'jr-lock'; d.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px';
        d.innerHTML = '<form style="background:#fff;color:#1b1d21;border-radius:14px;padding:18px;max-width:360px;width:100%;font:15px system-ui,sans-serif">' +
          '<h3 style="margin:0 0 6px">' + (setup ? 'Create a register passcode' : 'Register passcode') + '</h3>' +
          '<div style="font-size:13px;color:#555;margin-bottom:10px">' + (setup ? 'A second lock on the Register and Payroll, on top of your sign-in PIN. At least 6 characters, not your PIN. It stays open for 4 hours on this tab.' : 'Stays open for 4 hours on this tab.') + '</div>' +
          (st.locked ? '<div style="background:#fbe6e4;color:#b3261e;padding:8px 10px;border-radius:8px;font-size:13px;margin-bottom:8px"></div>' : '') +
          '<label style="font-size:12px;color:#555">' + (setup ? 'New passcode' : 'Passcode') + '<input id="jr-lp" type="password" autocomplete="' + (setup ? 'new-password' : 'current-password') + '" style="display:block;width:100%;box-sizing:border-box;font-size:16px;padding:10px;border:1px solid #ccc;border-radius:10px;margin-top:3px"></label>' +
          (setup ? '<label style="font-size:12px;color:#555;display:block;margin-top:8px">Type it again<input id="jr-lp2" type="password" autocomplete="new-password" style="display:block;width:100%;box-sizing:border-box;font-size:16px;padding:10px;border:1px solid #ccc;border-radius:10px;margin-top:3px"></label>' : '') +
          '<div id="jr-le" style="color:#b3261e;font-size:13px;min-height:18px;margin-top:6px"></div>' +
          '<div style="display:flex;gap:8px;margin-top:6px"><button type="submit" style="flex:1;border:0;border-radius:10px;background:#1f3864;color:#fff;font-weight:700;padding:11px">' + (setup ? 'Save passcode' : 'Open') + '</button><button type="button" id="jr-lc" style="border:1px solid #ccc;border-radius:10px;background:#fff;padding:11px">Cancel</button></div></form>';
        document.body.appendChild(d);
        if (st.locked) d.querySelector('div[style*="fbe6e4"]').textContent = st.locked;
        var f = d.querySelector('form'), e = d.querySelector('#jr-le'); d.querySelector('#jr-lp').focus();
        d.querySelector('#jr-lc').onclick = function () { d.remove(); no(new Error('The register is locked.')); };
        f.onsubmit = function (ev) {
          ev.preventDefault(); var p = d.querySelector('#jr-lp').value;
          if (setup && p !== d.querySelector('#jr-lp2').value) { e.textContent = 'The two don’t match.'; return; }
          e.textContent = ''; f.querySelector('button[type=submit]').disabled = true;
          JR.rpc('reglock', setup ? 'setup' : 'unlock', [p]).then(function (r) {
            if (r && r.setup) { d.remove(); unlocking = null; return regPrompt().then(ok, no); }
            ss('jr_regu', r.u); d.remove(); ok();
          }, function (x) { f.querySelector('button[type=submit]').disabled = false; e.textContent = x.message; });
        };
      });
    }).then(function () { unlocking = null; }, function (x) { unlocking = null; throw x; });
    return unlocking;
  }
  function cacheKey(mod, fn, args) { return 'jr_rc_' + mod + '_' + fn + '_' + JSON.stringify(args || []).slice(0, 200); }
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
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} }

  var JR = window.JR = {
    token: function () { return get('jr_token'); },
    name: function () { return get('jr_name'); },
    /* Remove everything private this phone keeps for the signed-in person. Work not yet saved
       (Auction outbox, Melt drafts) is kept but tagged with its owner, so the next person never sees it. */
    clearLocal: function () {
      var owner = get('jr_name') || '';
      try {
        Object.keys(localStorage).forEach(function (k) {
          if (!/^jr_/.test(k) || /^jr_(look|auc_look)$/.test(k) || /^jr_q_/.test(k)) return;
          if (PENDING.indexOf(k) >= 0) { var v = get(k); if (v && v !== '[]' && v !== 'null' && owner) set('jr_q_' + owner + '_' + k, v); }
          set(k, null);
        });
      } catch (e) {}
      try { sessionStorage.clear(); } catch (e) {}
    },
    signOut: function () {
      try { var u = ss('jr_regu'); if (u) JR.rpc('reglock', 'lock', [u]); } catch (e) {}
      JR.clearLocal();
      if (MOD !== 'tasks') location.replace('index.html'); else location.reload();
    },
    regLock: function () { var u = ss('jr_regu'); ss('jr_regu', null); return JR.rpc('reglock', 'lock', [u || '']).catch(function () {}); },
    rpc: function (mod, fn, args, _retried) {
      var locked = LOCKED_MODS.indexOf(mod) >= 0;
      var body = JSON.stringify({ m: mod, f: fn, a: args || [], t: JR.token() || '', u: locked ? (ss('jr_regu') || '') : '' });
      return fetch(API, {
        method: 'POST', body: body, redirect: 'follow', credentials: 'omit',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }
      }).then(function (r) {
        if (!r.ok) throw new Error('Server error (' + r.status + '). Try again.');
        return r.json();
      }, function () {
        var c = READS.test(fn) && !locked ? get(cacheKey(mod, fn, args)) : null;   // no signal: show the last copy we have
        if (c) { offlineBar(true); try { var o = JSON.parse(c); o._offline = true; return { ok: true, r: o }; } catch (e) {} }
        offlineBar(true);
        throw new Error('No connection. Check your internet and try again.');
      }).then(function (j) {
        if (j.ok && !(j.r && j.r._offline)) { offlineBar(false); if (READS.test(fn) && !locked) set(cacheKey(mod, fn, args), JSON.stringify(j.r)); }
        if (!j.ok && j.e === 'REG_LOCKED' && !_retried) { ss('jr_regu', null); return regPrompt().then(function () { return JR.rpc(mod, fn, args, true); }); }
        if (j.ok) return j.r;
        if (j.e === 'AUTH' || /SESSION_EXPIRED|PIN: Please sign in/.test(j.e || '')) { JR.signOut(); throw new Error('Please sign in again.'); }
        throw new Error(j.e || 'Something went wrong.');
      });
    }
  };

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
            if (MOD === 'tasks' && k === 'login' && r && r.token) { set('jr_name', r.name); }
          }, function (e) { if (h.fail) h.fail(e, h.uo); });
        };
      }
    });
  }
  window.google = window.google || {};
  window.google.script = window.google.script || {};
  Object.defineProperty(window.google.script, 'run', { get: function () { return runner({}); }, configurable: true });

  /* bring back this person's own unsaved work that was put aside at sign-out */
  (function () {
    var me = get('jr_name'); if (!me || !get('jr_token')) return;
    PENDING.forEach(function (k) { var q = 'jr_q_' + me + '_' + k, v = get(q); if (v && !get(k)) set(k, v); if (v) set(q, null); });
  })();

  /* other pages need a sign-in from the Tasks page first */
  if (MOD !== 'tasks') {
    var t = JR.token();
    if (!t) { location.replace('index.html'); return; }
    set('jr_pin', t);                                    // Auction page reads this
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

  function bar() {
    theme();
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
    document.head.appendChild(css);
    var b = document.createElement('div'); b.id = 'jrbar'; b.setAttribute('role', 'navigation'); b.setAttribute('aria-label', 'Apps');
    if (LUX) { var br = document.createElement('span'); br.className = 'br'; br.textContent = 'Jupiter Rain'; b.appendChild(br); }
    APPS.forEach(function (a) {
      if (allowed && allowed.indexOf(a.id) < 0) return;
      if (a.sub && (!allowed || allowed.indexOf(a.sub) >= 0)) return;
      var x = document.createElement('a'); x.href = a.href; x.textContent = a.label;
      if (a.id === MOD || (a.id === 'reg' && (MOD === 'petty' || MOD === 'payroll'))) x.setAttribute('aria-current', 'page');
      b.appendChild(x);
    });
    var sp = document.createElement('span'); sp.className = 'sp'; b.appendChild(sp);
    var so = document.createElement('a'); so.href = '#'; so.className = 'so'; so.textContent = 'Sign out';
    so.onclick = function (e) { e.preventDefault(); JR.rpc('tasks', 'logout', [JR.token()]).catch(function () {}).then(JR.signOut); };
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
      set('jr_push_on', JR.name());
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
    }).then(function () { set('jr_push_on', null); });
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
        if (sub && Notification.permission === 'granted') {         // already on: make sure the server still has this phone
          if (!k.phones || get('jr_push_on') !== JR.name()) return JR.rpc('push', 'subscribe', [subInfo(sub)]).then(function () { set('jr_push_on', JR.name()); });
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

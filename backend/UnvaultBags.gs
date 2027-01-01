/* ======================= MOD_UVB — Unvault night bags (Karan, DD, Leo) =======================
 * Add as a NEW FILE named "zzUnvaultBags" in the "JR Team App - API" project, at the BOTTOM.
 * Nothing in Code.gs changes: this file plugs itself into the router as module "uvbags".
 * Setup: run uvbSetup() once from the editor (creates the private sheet and the 7 PM check),
 *        then Deploy > Manage deployments > edit > New version.
 *
 * The day, as Karan set it (Dec 2026):
 *  1. Each team (1-4 a day) uploads its order sheet in the morning; those orders are that team's night bag.
 *  2. A team files an order only once it is finished. NA items go in their own identical order bag (same order #)
 *     in the NA folder, which stays out of the safe. An order can be part NA. NA items always go back.
 *  3. Any order, or some of its items, can be pulled from any bag (any day, open or closed, team or NA bag) to review;
 *     it must be scanned back in. The 7 PM alert also lists anything still out.
 *  4. A team bag closes when nothing of it is out to review. Unopened boxes carry over to the next day.
 *  5. The day closes when every team bag is closed, nothing is out, and the night check matches: every place a bag
 *     should be (each date folder, NA folders, Saturday bin, unopened boxes...) across ALL days is counted blind.
 *     Days can be open side by side. 7 PM: Karan gets a phone alert if one is still open. Karan can reopen a closed day.
 *  6. Customer decides: accepted / declined / partial. Returns go to the Saturday bin (urgent: ship today),
 *     only from a closed bag. Kept items must be scanned out of the folder before they can go to Sort.
 * Data: Google Sheet "Unvault Night Bags (private)", created on first run; id in Script Property uvb.SHEET.
 */
var MOD_UVB = (function () {
  var TZ = 'America/New_York', P = PropertiesService.getScriptProperties();
  var WHO = ['Karan', 'DD', 'Leo'], TEAMS = ['A', 'B', 'C', 'D'];
  var T = {
    Orders: ['id', 'day', 'team', 'status', 'items', 'na', 'outWhy', 'outBy', 'outAt', 'decision', 'keep', 'ret', 'urgent',
             'retState', 'retAt', 'retBy', 'tracking', 'sortState', 'sortAt', 'sortBy', 'filedAt', 'filedBy', 'added', 'note',
             'customer', 'kit', 'expItems', 'pkgNote',   // from Unvault's daily package list (PDF)
             'code',                                     // the bag's barcode (Unvault's long ID), linked on first scan
             'diff', 'diffNote', 'diffState', 'diffBy', 'diffAt', 'diffFix'],   // items missing (-) or extra (+) vs Unvault's list, and how it was settled
    Bags: ['day', 'team', 'status', 'closedAt', 'closedBy', 'noOrders'],
    Days: ['day', 'status', 'closedAt', 'closedBy', 'boxes', 'naBags'],
    Log: ['at', 'who', 'order', 'action', 'detail'],
    Reviews: ['order', 'day', 'team', 'what', 'why', 'pulledBy', 'pulledLogin', 'pulledAt', 'backBy', 'backLogin', 'backAt', 'minutesOut'],
    Waiting: ['order', 'count', 'date', 'tracking', 'at', 'why'],   // Unvault says it went back, but the order isn't filed yet (or is out): marked returned as soon as it can be
    Codes: ['code', 'order', 'source', 'at']            // Unvault long ID -> order #, read from Unvault's export (decodes bag barcodes)
  };
  var me_ = function () { return typeof JR__name !== 'undefined' ? JR__name : ''; };

  /* ---------- sheet plumbing ---------- */
  var _ss = null, _cache = {};
  function ss_() {
    if (_ss) return _ss;
    var id = P.getProperty('uvb.SHEET');
    // A sheet that can't be opened right now is a Google hiccup: try again, then stop. Never start a new, empty one in its place.
    for (var k = 0; id && !_ss; k++) {
      try { _ss = SpreadsheetApp.openById(id); }
      catch (e) { if (k >= 2) throw new Error('Google Sheets isn\u2019t answering right now. Nothing was changed. Try again in a minute.'); Utilities.sleep(700 * (k + 1)); }
    }
    if (!_ss) {
      _ss = SpreadsheetApp.create('Unvault Night Bags (private)'); P.setProperty('uvb.SHEET', _ss.getId());
      var first = _ss.getSheets()[0];
      Object.keys(T).forEach(function (n, i) {
        var sh = i === 0 ? first : _ss.insertSheet(n); sh.setName(n); wide_(sh, T[n].length);
        sh.getRange(1, 1, 1, T[n].length).setValues([T[n]]); sh.setFrozenRows(1);
        sh.getRange(1, 1, sh.getMaxRows(), T[n].length).setNumberFormat('@');   // keep order #s and dates as text
      });
    }
    return _ss;
  }
  function wide_(sh, n) { var c = sh.getMaxColumns(); if (c < n) sh.insertColumnsAfter(c, n - c); }   // a new tab starts with 26 columns
  var _headOk = {};
  function sh_(n) {
    var sh = ss_().getSheetByName(n);
    if (sh && !_headOk[n]) {                           // columns added after the sheet was made: extend the header row
      _headOk[n] = 1;
      if (sh.getLastColumn() < T[n].length) { wide_(sh, T[n].length); sh.getRange(1, 1, 1, T[n].length).setValues([T[n]]); sh.getRange(1, 1, sh.getMaxRows(), T[n].length).setNumberFormat('@'); }
    }
    if (!sh) {                                         // tabs added after the sheet was first made (Reviews)
      sh = ss_().insertSheet(n); wide_(sh, T[n].length); sh.getRange(1, 1, 1, T[n].length).setValues([T[n]]); sh.setFrozenRows(1);
      sh.getRange(1, 1, sh.getMaxRows(), T[n].length).setNumberFormat('@');
    }
    return sh;
  }
  function read_(n) {
    if (_cache[n]) return _cache[n];
    var sh = sh_(n), last = sh.getLastRow(), cols = T[n];
    var rows = last < 2 ? [] : sh.getRange(2, 1, last - 1, cols.length).getValues().map(function (r, i) {
      var o = { _row: i + 2 }; cols.forEach(function (c, j) { o[c] = r[j] instanceof Date ? Utilities.formatDate(r[j], TZ, 'yyyy-MM-dd HH:mm') : String(r[j]); }); return o;
    });
    return (_cache[n] = rows);
  }
  function put_(n, o) {
    var cols = T[n], vals = [cols.map(function (c) { var v = o[c] == null ? '' : String(o[c]); return v.charAt(0) === '=' ? ' ' + v : v; })];   // typed text is never a formula
    if (o._row) sh_(n).getRange(o._row, 1, 1, cols.length).setValues(vals);
    else { var sh = sh_(n); o._row = sh.getLastRow() + 1; room_(sh, 1, cols.length); sh.getRange(o._row, 1, 1, cols.length).setValues(vals); if (_cache[n]) _cache[n].push(o); }
    return o;
  }
  /** A tab never grows by itself: add rows (as text, like the rest) before writing past its last one. */
  function room_(sh, k, cols) {
    var max = sh.getMaxRows(), need = sh.getLastRow() + k; if (need <= max) return;
    var add = Math.max(need - max, 500); sh.insertRowsAfter(max, add); sh.getRange(max + 1, 1, add, cols).setNumberFormat('@');
  }
  function log_(order, action, detail) {
    var sh = sh_('Log'); sh.appendRow([stamp_(), me_(), order || '', action, String(detail || '').replace(/^=/, ' =')]);
  }
  function lock_(fn) {
    var l = LockService.getScriptLock();
    if (!l.tryLock(20000)) throw new Error('Busy saving another change. Try again in a few seconds.');
    try { _cache = {}; _codes = null; return fn(); }
    finally { try { SpreadsheetApp.flush(); } finally { l.releaseLock(); } }   // written for real before the next person's save starts
  }
  function stamp_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
  function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
  function karan_() { return me_() === 'Karan'; }

  /* ---------- order numbers ---------- */
  /** "NNCV3L", "#nncv3l", "New note added for order NNCV3L" -> "NNCV3L" */
  function norm_(v) {
    var s = String(v == null ? '' : v).toUpperCase().replace(/[#"']/g, ' ').trim();
    if (!s) return '';
    var m = /\bORDER\s*(?:NO\b\.?|NUMBER\b|#)?\s*:?\s*([A-Z0-9][A-Z0-9-]{2,24})\b/.exec(s);
    if (m) return m[1];
    var toks = s.split(/[\s,;|]+/).filter(function (t) { return /^[A-Z0-9][A-Z0-9-]{2,24}$/.test(t); });
    return toks.length ? toks[toks.length - 1] : '';
  }
  function team_(t) { t = String(t || '').replace(/^TEAM\s*/i, '').trim().toUpperCase(); if (t === 'LATE') t = 'L'; if (TEAMS.indexOf(t) < 0 && t !== 'L') throw new Error('Pick a team (A-D).'); return t; }
  /** 'L' is the day's Late bag: packages FedEx delivers after the team split (Karan, Dec 17). */
  function tn_(t) { return t === 'L' ? 'Late' : 'Team ' + t; }
  /** A count someone typed: whole numbers only. A bag barcode scanned into the box ("1923fd29-...") is refused, not read as 1923. */
  function count_(v, d) {
    var s = String(v == null ? '' : v).trim(); if (!s) return d;
    if (!/^\d+$/.test(s)) throw new Error((isCode_(s) ? 'That\u2019s a bag barcode, not a count.' : '\u201c' + s.slice(0, 20) + '\u201d isn\u2019t a count.') + ' Type a number.');
    if (s.length > 4 || Number(s) > 999) throw new Error(s.slice(0, 20) + ' items is too many. Check the count.');
    return Number(s);
  }
  function num_(v, d) { var n = parseInt(v, 10); return isNaN(n) ? d : n; }

  /* ---------- the day ---------- */
  function bag_(day, team) { return read_('Bags').filter(function (b) { return b.day === day && b.team === team; })[0] || null; }
  function dayRow_(day) { return read_('Days').filter(function (d) { return d.day === day; })[0] || null; }
  /** Days can stay open side by side (Karan, Dec 17: a new day's sheets can go up before the last day is closed).
   *  The page says which open day it's working on (_pick); otherwise the newest open day that has bags, else today. */
  var _pick = '';
  function openDays_() {
    var bags = read_('Bags');
    return read_('Days').filter(function (d) { return d.status !== 'closed' && bags.some(function (b) { return b.day === d.day; }); })
      .map(function (d) { return d.day; }).sort();
  }
  function workDay_() {
    var open = openDays_();
    if (_pick && (dayRow_(_pick) || _pick === today_())) return _pick;   // today can be picked before its sheets are in
    return open.length ? open[open.length - 1] : today_();
  }
  /** For saves: the date the page is on, never another one. A date whose sheets aren't in yet can start up to 3 days back (a save that was sent late). */
  function saveDay_(start) {
    var day = workDay_(); if (!_pick || day === _pick) return day;
    var ago = Math.round((new Date(today_() + 'T12:00:00Z') - new Date(_pick + 'T12:00:00Z')) / 864e5);
    if (start && ago >= 0 && ago <= 3) return _pick;
    throw new Error(md_(_pick) + ' isn\u2019t in the app any more. Pick the date at the top again.');
  }
  function pickDay(day) { _pick = /^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) ? String(day) : ''; }
  function ensureDay_(day) { var d = dayRow_(day); if (!d) d = put_('Days', { day: day, status: 'open' }); return d; }
  function bagClosed_(o) { var b = bag_(o.day, o.team); return !!(b && b.status === 'closed'); }
  function find_(id) { return read_('Orders').filter(function (o) { return o.id === id; })[0] || null; }
  /** A scanned bag barcode (e.g. 1923fd29-2090-4eaf-930b-d43e6f112562) -> its order, once linked. */
  function code_(v) { return String(v == null ? '' : v).trim().toLowerCase().replace(/^.*[\/=]/, '').slice(0, 64); }
  function isCode_(v) { var c = code_(v); return c.length >= 12 && /^[0-9a-f-]+$/.test(c) && /-/.test(c); }
  var _codes = null;
  function codes_() {                                  // long ID -> order #, from the Codes tab (Unvault export)
    if (_codes) return _codes; _codes = {};
    read_('Codes').forEach(function (r) { if (r.code) _codes[r.code] = r.order; });
    return _codes;
  }
  function byCode_(v) {
    var c = code_(v); if (!c) return null;
    var o = read_('Orders').filter(function (x) { return x.code === c; })[0];
    if (o) return o;
    var id = codes_()[c]; return id ? find_(id) : null;  // decoded from Unvault's export
  }
  function resolve_(id) {
    if (isCode_(id)) return byCode_(id);
    var k = norm_(id); return k ? find_(k) : null;
  }
  function need_(id) {
    if (isCode_(id)) {
      var c = byCode_(id); if (c) return c;
      var dec = codes_()[code_(id)];
      throw new Error(dec ? 'That barcode is order ' + dec + ', which isn\u2019t on any team sheet.' : 'Can\u2019t decode that barcode: it isn\u2019t in the Unvault export yet. Load a newer export on Team sheets, or type the order #.');
    }
    var k = norm_(id); if (!k) throw new Error('Scan or type an order #.');
    var o = find_(k); if (!o) throw new Error(k + ' isn\u2019t on any team sheet. Set it aside and check with intake.');
    return o;
  }
  /** First scan of a bag: tie its barcode to the order # on the sheet. */
  function linkCode(code, id) {
    if (!isCode_(code)) throw new Error('That doesn\u2019t look like a bag barcode.');
    return lock_(function () {
      var c = code_(code), o = need_(id), other = byCode_(c);
      if (other && other.id !== o.id) throw new Error('This barcode is already linked to ' + other.id + (other.customer ? ' (' + other.customer + ')' : '') + '. Karan can fix it in the sheet.');
      if (o.code && o.code !== c) throw new Error(o.id + ' already has a different barcode linked. Karan can fix it in the sheet.');
      o.code = c; put_('Orders', o); log_(o.id, 'Barcode linked', c);
      return after_(o.id + (o.customer ? ' (' + o.customer + ')' : '') + ' linked to this bag\u2019s barcode.', { linked: o.id });
    });
  }
  function n_(o, k) { return num_(o[k], 0); }
  function base_(o) { return n_(o, 'items') - n_(o, 'na'); }                 // items in the safe bag
  function retNeed_(o) { return n_(o, 'na') > 0 || n_(o, 'ret') > 0; }
  function decided_(o) { return !!o.decision || (o.status === 'filed' && base_(o) === 0); }
  function done_(o) {
    if (o.status !== 'filed' || o.outWhy || !decided_(o)) return false;
    if (retNeed_(o) && o.retState !== 'shipped') return false;
    if (n_(o, 'keep') > 0 && o.sortState !== 'sorted') return false;
    return true;
  }
  function lite_(o) { var x = {}; T.Orders.forEach(function (c) { x[c] = o[c]; }); x.bagClosed = bagClosed_(o); x.done = done_(o); return x; }

  /* ---------- read ---------- */
  function boot() {
    var day = workDay_(), today = today_(), orders = read_('Orders');
    var list = orders.filter(function (o) { return o.day === day || !done_(o); }).map(lite_);
    var bags = read_('Bags').filter(function (b) { return b.day === day; }).map(function (b) { return { team: b.team, status: b.status, closedAt: b.closedAt, closedBy: b.closedBy, noOrders: b.noOrders === 'yes' }; });
    var d = dayRow_(day);
    var od = openDays_().map(function (x) { var bs = read_('Bags').filter(function (b) { return b.day === x; }); return { day: x, bags: bs.length, open: bs.filter(function (b) { return b.status !== 'closed'; }).length }; });
    var allBags = read_('Bags'), days = read_('Days').filter(function (x) { return allBags.some(function (b) { return b.day === x.day; }); })
      .map(function (x) { var bs = allBags.filter(function (b) { return b.day === x.day; }); return { day: x.day, status: x.status === 'closed' ? 'closed' : 'open', open: bs.filter(function (b) { return b.status !== 'closed'; }).length }; })
      .sort(function (p, q) { return (p.status === q.status ? 0 : p.status === 'open' ? -1 : 1) || (p.day < q.day ? 1 : -1); }).slice(0, 30);
    var cm = {}, have = {}; list.forEach(function (o) { if (!o.code) have[o.id] = 1; });   // known barcodes for this page's orders: decoded on the phone, no server trip
    var allc = codes_(); Object.keys(allc).forEach(function (c) { if (have[allc[c]]) cm[c] = allc[c]; });
    var rm = null, sm = null; try { rm = JSON.parse(PropertiesService.getScriptProperties().getProperty('uvb.retMailLast') || 'null'); sm = JSON.parse(PropertiesService.getScriptProperties().getProperty('uvb.splitLast') || 'null'); } catch (e) {}
    return { me: me_(), karan: karan_(), today: today, day: day, v: 2, waits: waits_(), blocked: false, openDays: od, days: days, diffOpen: [], retMail: rm, splitMail: sm, codeMap: cm, dayStatus: d ? d.status : 'open',
             dayClosedAt: d ? d.closedAt : '', bags: bags, orders: list, teams: TEAMS,
             night: nightRows_().map(function (r) { return { key: r.key, label: r.label }; }) };   // places to count tonight (no numbers: a blind count)
  }
  function find(id) {
    var o = resolve_(id), k = o ? o.id : norm_(id);
    if (!o) return { id: k || String(id || ''), missing: true };
    var hist = read_('Log').filter(function (l) { return l.order === k; }).slice(-40).reverse();
    return { order: lite_(o), history: hist };
  }
  /** Several orders at once (Find order tab): ids are order #s or bag barcodes. Unknown ones come back as missing. */
  function findMany(ids) {
    var seen = {}, out = [];
    (ids || []).slice(0, 200).forEach(function (v) {
      var o = resolve_(v), k = o ? o.id : (isCode_(v) ? (codes_()[code_(v)] || '') : norm_(v));
      var key = k || String(v || '').trim(); if (!key || seen[key]) return; seen[key] = 1;
      if (!o && k) o = find_(k);
      out.push(o ? lite_(o) : { id: key, missing: true, decoded: isCode_(v) && !!k });
    });
    return { rows: out };
  }
  function after_(msg, extra) { _cache = {}; _codes = null; var b = boot(); b.msg = msg; if (extra) Object.keys(extra).forEach(function (k) { b[k] = extra[k]; }); return b; }

  /* ---------- morning: team sheets ---------- */
  /** "No orders today" is only a mark: when orders turn up after all, it goes away. */
  function dropNone_(day, team) {
    var b = bag_(day, team); if (!b || b.noOrders !== 'yes') return b;
    sh_('Bags').deleteRow(b._row); delete _cache.Bags; log_('', 'Bag reopened', md_(day) + ' ' + tn_(team) + ' (was no orders)'); return null;
  }
  /** One team's orders onto today's sheet. Called inside the lock. list: [{id, items, customer, kit, note}] */
  function addTeam_(team, list, today) {
    var b = (list || []).length ? dropNone_(today, team) : bag_(today, team), shut = !!(b && b.status === 'closed');
    if (!b) put_('Bags', { day: today, team: team, status: 'open' });
    var added = 0, carried = [], conflicts = [], seen = {};
    (list || []).forEach(function (r) {
      var id = norm_(r && r.id), exp = num_(r && r.items, ''), cust = String(r && r.customer || '').trim().slice(0, 60);
      var kit = r && r.kit ? 'yes' : '', pn = String(r && r.note || '').trim().slice(0, 120), cd = r && isCode_(r.code) ? code_(r.code) : '';   // bag barcode (long ID) from the team list
      if (!id || seen[id]) return; seen[id] = 1;
      var o = find_(id);
      if (!o && shut) { conflicts.push(id + ': ' + tn_(team) + '\u2019s bag is already closed. Add it as a late package'); return; }   // the other teams still load
      if (!o) {
        put_('Orders', { id: id, day: today, team: team, status: 'unopened', items: exp > 0 ? exp : '', expItems: exp === '' ? '' : exp, na: 0, sortState: 'folder', added: stamp_(),
                         customer: cust, kit: kit, pkgNote: pn, code: cd && !byCodeRaw_(cd) ? cd : codeFor_(id) });
        added++; return;
      }
      if (o.day === today && o.team === team) { if (cd && !o.code && !byCodeRaw_(cd)) { o.code = cd; put_('Orders', o); } return; }
      if (o.day === today) { conflicts.push(id + ' is already on ' + tn_(o.team) + '\u2019s sheet'); return; }
      // The day/team split is final (Karan, Dec 17): an order never moves to another day or team.
      conflicts.push(id + ' is already on the ' + md_(o.day) + ' ' + tn_(o.team) + ' list' + (o.status === 'unopened' ? ' (unopened): it stays there' : ' (filed)'));
    });
    log_('', 'Sheet uploaded', tn_(team) + ': ' + added + ' new, ' + carried.length + ' carried over, ' + conflicts.length + ' not added');
    return { team: team, added: added, carried: carried.length, conflicts: conflicts };
  }
  function codeFor_(id) {                              // a new order's barcode, if the export already has it
    var m = codes_(), hit = '';
    Object.keys(m).forEach(function (c) { if (m[c] === id && !byCodeRaw_(c)) hit = c; });
    return hit;
  }
  function byCodeRaw_(c) { return read_('Orders').some(function (x) { return x.code === c; }); }
  /** Unvault's export -> Codes tab. pairs: [[longId, orderNo]], already cleaned on the page. Fills the barcode on orders that
   *  don't have one, and checks the bags already linked by hand against the export. */
  function importCodes(pairs, source) {
    return lock_(function () {
      var m = codes_(), add = [], now = stamp_(), src = String(source || '').slice(0, 80), changed = 0;
      (pairs || []).forEach(function (p) {
        var c = code_(p && p[0]), id = norm_(p && p[1]);
        if (!isCode_(c) || !id) return;
        if (m[c] === id) return;
        if (m[c]) { changed++; }
        m[c] = id; add.push([c, id, src, now]);
      });
      if (add.length) { var sh = sh_('Codes'); room_(sh, add.length, 4); sh.getRange(sh.getLastRow() + 1, 1, add.length, 4).setNumberFormat('@').setValues(add); }
      var byId = {}; Object.keys(m).forEach(function (c) { (byId[m[c]] = byId[m[c]] || []).push(c); });
      var filled = 0, ok = 0, bad = [];
      read_('Orders').forEach(function (o) {
        var cs = byId[o.id]; if (!cs) return;
        if (o.code) { if (cs.indexOf(o.code) >= 0) ok++; else bad.push(o.id); return; }
        o.code = cs[cs.length - 1]; put_('Orders', o); filled++;
      });
      if (add.length || filled) log_('', 'Barcodes loaded', add.length + ' new IDs from ' + (src || 'Unvault export') + '; ' + filled + ' orders decoded');
      return { added: add.length, changed: changed, total: Object.keys(m).length, filled: filled, checkedOk: ok, checkedBad: bad,
               orders: Object.keys(byId).length };
    });
  }
  /** The folder date is the ORDER date on the bag / Unvault's daily list (Karan, Dec 17), not the upload day. */
  function openDay_(day) {
    var today = today_(), d0 = String(day || '').trim() || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d0)) throw new Error('Pick the order date (the date on the bags).');
    if (d0 > today) throw new Error(md_(d0) + ' is in the future. Check the order date.');
    var d = ensureDay_(d0); if (d.status === 'closed') throw new Error(md_(d0) + ' is already closed.');
    _pick = d0;                                          // show the day just loaded
    return d0;
  }
  function sumMsg_(r) { return tn_(r.team) + ': ' + r.added + ' order' + (r.added === 1 ? '' : 's') + ' added' + (r.carried ? ', ' + r.carried + ' carried over from earlier' : ''); }
  /** list: [{id, items, customer, kit, note}] from the team's sheet (or pasted). */
  function upload(team, list, day) {
    team = team_(team);
    return lock_(function () { var d = openDay_(day), r = addTeam_(team, list, d); return after_(md_(d) + ' \u00b7 ' + sumMsg_(r) + '.', { conflicts: r.conflicts }); });
  }
  /** The whole daily package-list PDF at once: [{team, list}] */
  function uploadAll(teams, day) {
    if (!Array.isArray(teams) || !teams.length) throw new Error('No teams found in the file.');
    teams.forEach(function (t) { t.team = team_(t.team); });
    return lock_(function () {
      var d = openDay_(day), res = teams.map(function (t) { return addTeam_(t.team, t.list, d); });
      return after_(md_(d) + ' \u00b7 ' + res.map(sumMsg_).join(' \u00b7 ') + '.', { conflicts: [].concat.apply([], res.map(function (r) { return r.conflicts; })) });
    });
  }
  /** Add a package that arrived after the split to the picked day's Late bag. A scanned bag barcode works when the export decodes it. */
  function addLate(v, customer, items, team) {
    var tm = team ? team_(team) : 'L';
    return lock_(function () {
      var day = saveDay_(true), d = ensureDay_(day);
      if (d.status === 'closed') throw new Error(md_(day) + ' is closed. Pick an open date at the top.');
      var id = norm_(v);
      if (isCode_(v)) { var dec = codes_()[code_(v)]; if (!dec) throw new Error('Can\u2019t decode that barcode yet. Type the order # instead.'); id = dec; }
      if (!id) throw new Error('Scan or type the order #.');
      var o = find_(id);
      if (o) return after_('', { already: true, late: id, team: o.team, at: o.day, warn: id + ' is already on the ' + md_(o.day) + ' ' + tn_(o.team) + ' list' + (o.retState === 'shipped' ? ' and was returned' : o.status === 'filed' ? ' and is filed' : '') + '.' + (o.status === 'unopened' ? ' File it there.' : ' Check it in Find order.') });
      var b = dropNone_(day, tm);
      if (b && b.status === 'closed') { b.status = 'open'; b.closedAt = ''; b.closedBy = ''; put_('Bags', b); log_('', 'Bag reopened', md_(day) + ' ' + tn_(tm) + ': late package ' + id); }
      var r = addTeam_(tm, [{ id: id, customer: customer, items: items }], day);
      if (isCode_(v)) { var no = find_(id); if (no && !no.code) { no.code = code_(v); put_('Orders', no); } }
      log_(id, 'Late package', 'Added to ' + md_(day) + ' ' + tn_(tm));
      return after_(id + ' (late package) added to ' + md_(day) + ' ' + tn_(tm) + (tm === 'L' ? ' bag' : '') + '. File it there when it\u2019s done.', { late: id, team: tm, added: r.added });
    });
  }
  /** Customer and items for a late package, typed in after scanning (only while it's still unopened). */
  function lateInfo(id, customer, items) {
    return lock_(function () {
      var o = need_(id);
      if (o.status !== 'unopened') throw new Error(o.id + ' is already filed. Its count was recorded at filing.');
      if (customer != null) o.customer = String(customer).trim().slice(0, 60);
      if (items != null && String(items).trim() !== '') { var x = count_(items, ''); o.expItems = x; o.items = x; }
      put_('Orders', o);
      return { ok: true, id: o.id };
    });
  }
  /** A late package waiting in the Late bag goes to a team bag of the same day (only Late-bag orders that aren't filed yet). */
  function lateToTeam(id, team) {
    var tm = team_(team); if (tm === 'L') throw new Error('Pick Team A to D.');
    return lock_(function () {
      var o = need_(id);
      if (o.team !== 'L') throw new Error(o.id + ' is on ' + tn_(o.team) + '\u2019s list. Only late packages in the Late bag can be assigned.');
      if (o.status !== 'unopened') throw new Error(o.id + ' is already filed in the Late bag.');
      var b = dropNone_(o.day, tm);
      if (!b) put_('Bags', { day: o.day, team: tm, status: 'open' });
      else if (b.status === 'closed') { b.status = 'open'; b.closedAt = ''; b.closedBy = ''; put_('Bags', b); log_('', 'Bag reopened', md_(o.day) + ' ' + tn_(tm) + ': late package ' + o.id); }
      o.team = tm; put_('Orders', o); log_(o.id, 'Late package assigned', md_(o.day) + ' Late \u2192 ' + tn_(tm));
      var left = read_('Orders').filter(function (x) { return x.day === o.day && x.team === 'L'; }).length, lb = bag_(o.day, 'L');
      if (!left && lb) sh_('Bags').deleteRow(lb._row);                        // empty Late bag goes away
      return after_(o.id + ' assigned to ' + md_(o.day) + ' ' + tn_(tm) + '.', { team: tm });
    });
  }
  function removeOrder(id) {
    return lock_(function () {
      var o = need_(id);
      if (o.status !== 'unopened') throw new Error(o.id + ' is already filed. Only unopened orders can be taken off a sheet.');
      if (bagClosed_(o)) throw new Error(tn_(o.team) + '\u2019s bag is closed.');
      sh_('Orders').deleteRow(o._row); log_(o.id, 'Removed from sheet', o.day + ' ' + tn_(o.team));
      return after_(o.id + ' taken off ' + tn_(o.team) + '\u2019s sheet.');
    });
  }
  /** Put a carried-over unopened box on a team for today. */
  function assignCarry(id, team) {
    throw new Error('The day split is final: orders stay on their own day and team.');
    return lock_(function () {
      var o = need_(id), today = workDay_();                          // the open folder date
      var dd = dayRow_(today); if (dd && dd.status === 'closed') throw new Error(md_(today) + ' is already closed.');
      if (o.status !== 'unopened') throw new Error(o.id + ' is already filed.');
      var b = bag_(today, team); if (b && b.status === 'closed') throw new Error(tn_(team) + '\u2019s bag is already closed.');
      ensureDay_(today); if (!b) put_('Bags', { day: today, team: team, status: 'open' });
      var from = o.day + ' ' + tn_(o.team); o.day = today; o.team = team; put_('Orders', o);
      log_(o.id, 'Carried over', 'From ' + from + ' to ' + today + ', ' + tn_(team));
      return after_(o.id + ' moved to ' + tn_(team) + ' for ' + md_(today) + '.');
    });
  }

  /* ---------- night bags ---------- */
  function fileOrder(id, team, items, na, diffNote) {
    team = team_(team);
    return lock_(function () {
      var o = need_(id), day = saveDay_();
      if (o.day !== day || o.team !== team) throw new Error(o.id + (o.day === day ? ' belongs in ' + tn_(o.team) + '\u2019s bag, not ' + tn_(team) + '\u2019s. Hand it to ' + tn_(o.team) + '.' : ' is on the ' + md_(o.day) + ' ' + tn_(o.team) + ' sheet. Switch to ' + md_(o.day) + ' at the top of the page to file it.'));
      if (o.status === 'filed') throw new Error(o.id + ' is already filed (' + n_(o, 'items') + ' items, ' + n_(o, 'na') + ' NA, by ' + o.filedBy + ').');
      if (bagClosed_(o)) throw new Error(tn_(team) + '\u2019s bag is closed.');
      var it = count_(items, 0), n = na === 'all' ? it : count_(na, 0);   // exact count, typed at filing (the list is only a guide)
      if (it < 1) throw new Error('Count the items in ' + o.id + ' and type the exact number.');
      if (n < 0 || n > it) throw new Error(o.id + ' has ' + it + ' items, so it can\u2019t have ' + n + ' NA items.');
      var exp = num_(o.expItems, 0), dn = exp > 0 ? it - exp : 0, why = String(diffNote || '').trim().slice(0, 200);
      // A count different from Unvault's list is only noted (Karan, Dec 18): the note is optional, no alert, nothing to settle.
      o.items = it; o.na = n; o.status = 'filed'; o.filedAt = stamp_(); o.filedBy = me_();
      if (dn) { o.diff = dn; o.diffNote = why; o.diffState = ''; o.diffBy = me_(); o.diffAt = o.filedAt; o.diffFix = ''; }
      else { o.diff = ''; o.diffNote = ''; o.diffState = ''; o.diffBy = ''; o.diffAt = ''; o.diffFix = ''; }
      put_('Orders', o);
      var diff = dn ? ' \u00b7 ' + diffWord_(dn) + ' vs Unvault\u2019s list of ' + exp : '';
      if (dn) { log_(o.id, dn < 0 ? 'Items missing' : 'Extra items', 'Unvault list ' + exp + ', counted ' + it + (why ? ': ' + why : '')); }
      var where = n === 0 ? it + ' items in the team bag' : n === it ? 'whole order (' + it + ') NA, in the NA folder' : (it - n) + ' in the team bag, ' + n + ' NA in its own bag in the NA folder';
      log_(o.id, 'Filed', tn_(team) + ': ' + where + diff);
      var w = applyWait_(o, true), msg = o.id + ' filed: ' + where + diff + '.' + w.text;
      return after_(msg, { printNa: n > 0 ? o.id : '', warn: w.check ? msg : '' });
    });
  }
  function unfile(id) {
    return lock_(function () {
      var o = need_(id);
      if (o.status !== 'filed') throw new Error(o.id + ' isn\u2019t filed.');
      if (o.outWhy) throw new Error(o.id + ' is out for ' + o.outWhy + '. Scan it back in first.');
      var w = undoable_(o);
      if (!w && (o.retState || o.sortState !== 'folder')) throw new Error(o.id + ' already left its folder (' + (o.retState === 'shipped' ? 'returned' : o.retState ? 'in the return bin' : 'at Sort') + '), so its filing can\u2019t be undone.');
      if (bagClosed_(o)) throw new Error(tn_(o.team) + '\u2019s bag is closed. Karan can reopen it.');
      if (w) { w.why = 'not filed' + w.why.slice(DONE.length); put_('Waiting', w); o.retState = ''; o.retAt = ''; o.retBy = ''; o.tracking = ''; o.ret = ''; o.keep = ''; o.decision = ''; }   // the return waits for the new count
      o.status = 'unopened'; o.na = 0; o.filedAt = ''; o.filedBy = ''; o.diff = ''; o.diffNote = ''; o.diffState = ''; o.diffBy = ''; o.diffAt = ''; o.diffFix = ''; put_('Orders', o);
      log_(o.id, 'Unfiled', 'Back to unopened'); return after_(o.id + ' is back to unopened.');
    });
  }
  /** Pull an order (or some of its items) out of ANY bag, any day, open or closed, to review.
   *  count: items pulled (blank = the whole bag); bag: 'safe' | 'na' when the order has both. */
  function takeOut(id, why, count, bag, person) {
    var got = null;
    var res = lock_(function () {
      var o = need_(id);
      if (o.status !== 'filed') throw new Error(o.id + ' isn\u2019t filed yet. It\u2019s still an unopened box.');
      if (o.outWhy) throw new Error(o.id + ' is already out (' + o.outWhy + ', ' + o.outBy + ' since ' + o.outAt + ').');
      var na = o.retState ? 0 : n_(o, 'na'), safe = inSafe_(o);         // what is still here: after a part return, the rest waits in the folder
      if (!na && !safe) throw new Error(o.id + (o.retState ? ' was already pulled for return.' : ' already went to Sort; it isn\u2019t in a bag any more.'));
      var b = bag === 'na' ? 'na' : bag === 'safe' ? 'safe' : (safe === 0 ? 'na' : 'safe');
      if (b === 'na' && !na) throw new Error(o.id + ' has no NA bag.');
      if (b === 'safe' && !safe) throw new Error(o.id + ' has nothing in the team bag; pull it from the NA bag.');
      var inBag = b === 'na' ? na : safe, c = String(count == null ? '' : count).trim() === '' ? inBag : count_(count, -1);
      if (c < 1 || c > inBag) throw new Error('The ' + (b === 'na' ? 'NA' : 'team') + ' bag of ' + o.id + ' holds ' + inBag + ' item' + (inBag === 1 ? '' : 's') + '. Pull 1 to ' + inBag + '.');
      var what = (b === 'na' ? 'NA bag' : (na ? 'team bag' : 'bag')) + (c === inBag ? '' : ', ' + c + ' of ' + inBag + ' items');
      var who = String(person || '').trim().slice(0, 40) || me_();
      o.outWhy = (String(why || 'review').trim().slice(0, 60) || 'review') + ' (' + what + ')'; o.outBy = who; o.outAt = stamp_(); put_('Orders', o);
      put_('Reviews', { order: o.id, day: o.day, team: o.team, what: what, why: String(why || 'review').trim().slice(0, 60) || 'review',
                        pulledBy: who, pulledLogin: me_(), pulledAt: o.outAt });
      log_(o.id, 'Taken out', o.outWhy + (who !== me_() ? ' \u00b7 by ' + who + ' on ' + me_() + '\u2019s login' : '')); got = { id: o.id, team: o.team, day: o.day, why: o.outWhy, by: o.outBy, at: o.outAt, login: me_() };
      return after_(o.id + ' taken out for ' + o.outWhy + '. Scan it back in when done.');
    });
    if (got) outAlert_(got, false);
    return res;
  }
  function backIn(id, person) {
    var got = null;
    var res = lock_(function () {
      var o = need_(id); if (!o.outWhy) throw new Error(o.id + ' isn\u2019t out.');
      var was = o.outWhy + ' (' + o.outBy + ' since ' + o.outAt + ')', who = String(person || '').trim().slice(0, 40) || me_();
      var rv = read_('Reviews').filter(function (r) { return r.order === o.id && !r.backAt; }).pop();
      if (rv) {
        rv.backBy = who; rv.backLogin = me_(); rv.backAt = stamp_();
        var t0 = new Date(rv.pulledAt.replace(' ', 'T')), t1 = new Date(rv.backAt.replace(' ', 'T'));
        rv.minutesOut = isNaN(t0) || isNaN(t1) ? '' : String(Math.max(0, Math.round((t1 - t0) / 60000)));
        put_('Reviews', rv);
      }
      if (who !== me_()) was += ' \u00b7 back by ' + who + ' on ' + me_() + '\u2019s login';
      got = { id: o.id, team: o.team, day: o.day, why: o.outWhy, by: o.outBy, at: o.outAt, login: rv ? rv.pulledLogin : '' };   // replace the alert on the pull login too
      o.outWhy = ''; o.outBy = ''; o.outAt = ''; put_('Orders', o);
      log_(o.id, 'Back in folder', was); return after_(o.id + ' is back in its folder.' + applyWait_(o).text);
    });
    if (got) outAlert_(got, true);
    return res;
  }
  /** Phone alert that stays up while an order is out; scanning it back in replaces it (same tag).
   *  Goes to whoever pulled it, and to Karan. */
  function diffWord_(d) { d = Number(d) || 0; return d < 0 ? (-d) + ' missing' : d + ' extra'; }
  function diffAlert_(o, exp) {
    if (typeof MOD_PUSH === 'undefined') return;
    var msg = { title: 'Unvault ' + o.id + ': ' + diffWord_(o.diff), body: md_(o.day) + ' ' + tn_(o.team) + (o.customer ? ' \u00b7 ' + o.customer : '') + ' \u00b7 list ' + exp + ', counted ' + o.items + ' \u00b7 ' + o.diffNote + ' (' + me_() + ')', tag: 'uvb-diff-' + o.id, url: 'unvault.html#day' };
    try { MOD_PUSH._notify('Karan', [msg]); } catch (e) {}
  }
  /** Every order whose count didn't match Unvault's list: open ones first, then the last 60 settled. */
  function diffs() {
    var all = read_('Orders').filter(function (o) { return num_(o.diff, 0) !== 0; });
    var open = all.filter(function (o) { return o.diffState !== 'resolved'; }), done = all.filter(function (o) { return o.diffState === 'resolved'; });
    done.sort(function (a, b) { return String(b.diffAt) < String(a.diffAt) ? -1 : 1; });
    return { open: open, done: done.slice(0, 60) };
  }
  /** Settle a missing/extra count: what happened (found it, customer confirmed, Unvault told). */
  function resolveDiff(id, how) {
    var t = String(how || '').trim().slice(0, 200); if (!t) throw new Error('Write how it was settled.');
    return lock_(function () {
      var o = need_(id); if (!num_(o.diff, 0)) throw new Error(o.id + ' has no missing or extra items.');
      o.diffState = 'resolved'; o.diffFix = t + ' (' + me_() + ' ' + stamp_().slice(5, 16) + ')'; put_('Orders', o);
      log_(o.id, 'Count settled', diffWord_(o.diff) + ': ' + t);
      return after_(o.id + ': ' + diffWord_(o.diff) + ' settled.', { diffs: diffs() });
    });
  }
  function outAlert_(x, back) {
    if (typeof MOD_PUSH === 'undefined') return;
    var to = [x.by, x.login, me_(), 'Karan'].filter(function (w, i, arr) { return w && arr.indexOf(w) === i; });   // whoever has it, the login used, Karan
    var msg = back
      ? { title: 'Back in its bag: ' + x.id, body: 'Scanned back in by ' + me_() + ' at ' + stamp_().slice(11) + '. (Was out for ' + x.why + ', ' + x.by + ' since ' + x.at.slice(11) + '.)', tag: 'uvb-out-' + x.id, url: 'unvault.html#review' }
      : { title: 'Out to review: ' + x.id, body: x.day.slice(5) + ' ' + tn_(x.team) + ' \u00b7 ' + x.why + ' \u00b7 ' + x.by + ' at ' + x.at.slice(11) + '. Scan it back in on Unvault Bags.', tag: 'uvb-out-' + x.id, url: 'unvault.html#review', sticky: true };
    to.forEach(function (w) { try { MOD_PUSH._notify(w, [msg]); } catch (e) {} });
  }
  /** Every pull to review and its return, newest first. */
  function reviewLog(limit) {
    var n = Math.min(Math.max(num_(limit, 200), 1), 2000);
    var cust = {}; read_('Orders').forEach(function (o) { cust[o.id] = o.customer; });
    return { me: me_(), rows: read_('Reviews').slice(-n).reverse().map(function (r) { var x = { customer: cust[r.order] || '' }; T.Reviews.forEach(function (c) { x[c] = r[c]; }); return x; }) };
  }
  /** Everything out of a bag right now (for the banner on every page). */
  function outs() {
    return { me: me_(), out: read_('Orders').filter(function (o) { return o.outWhy; }).map(function (o) { return { id: o.id, customer: o.customer, team: o.team, day: o.day, why: o.outWhy, by: o.outBy, at: o.outAt }; }) };
  }
  function closeBag(team) {
    team = team_(team);
    return lock_(function () {
      var day = saveDay_(), b = bag_(day, team);
      if (!b) throw new Error(tn_(team) + ' has no sheet for ' + day + '.');
      if (b.status === 'closed') throw new Error(tn_(team) + '\u2019s bag is already closed.');
      var mine = read_('Orders').filter(function (o) { return o.day === day && o.team === team; });
      var out = mine.filter(function (o) { return o.outWhy; });
      if (out.length) throw new Error('Scan back in first: ' + out.map(function (o) { return o.id; }).join(', ') + '.');
      var filed = mine.filter(function (o) { return o.status === 'filed'; }).length, boxes = mine.length - filed;
      if (boxes) { var un = mine.filter(function (o) { return o.status !== 'filed'; }).map(function (o) { return o.id; });
        throw new Error(tn_(team) + '\u2019s ' + md_(day) + ' bag stays open until every order on its list is filed. Still unopened (' + boxes + '): ' + un.join(', ') + '. If a box never came, take it off the sheet.'); }
      b.status = 'closed'; b.closedAt = stamp_(); b.closedBy = me_(); put_('Bags', b);
      log_('', 'Bag closed', day + ' ' + tn_(team) + ': ' + filed + ' filed, ' + boxes + ' unopened');
      return after_(tn_(team) + '\u2019s ' + md_(day) + ' bag closed: all ' + filed + ' orders filed.');
    });
  }
  function noOrders(team) {
    team = team_(team);
    return lock_(function () {
      var day = saveDay_(true); ensureDay_(day);
      if (bag_(day, team)) throw new Error(tn_(team) + ' already has a sheet for ' + day + '.');
      put_('Bags', { day: day, team: team, status: 'closed', closedAt: stamp_(), closedBy: me_(), noOrders: 'yes' });
      log_('', 'No orders', day + ' ' + tn_(team)); return after_(tn_(team) + ' marked as no orders.');
    });
  }
  function reopenBag(team) {
    team = team_(team);
    if (!karan_()) throw new Error('Only Karan can reopen a bag.');
    return lock_(function () {
      var day = saveDay_(), b = bag_(day, team);
      if (!b || b.status !== 'closed') throw new Error(tn_(team) + '\u2019s bag isn\u2019t closed.');
      var dr = dayRow_(day); if (dr && dr.status === 'closed') throw new Error(md_(day) + ' is closed. Reopen the day first.');
      if (b.noOrders === 'yes') { sh_('Bags').deleteRow(b._row); log_('', 'Bag reopened', day + ' ' + tn_(team) + ' (was no orders)'); return after_(tn_(team) + ' reopened.'); }
      b.status = 'open'; b.closedAt = ''; b.closedBy = ''; put_('Bags', b);
      log_('', 'Bag reopened', day + ' ' + tn_(team)); return after_(tn_(team) + '\u2019s bag is open again.');
    });
  }
  /** A day closed too early (a sheet or late package still came): Karan opens it again; its bags stay closed. */
  function reopenDay(day) {
    if (!karan_()) throw new Error('Only Karan can reopen a day.');
    return lock_(function () {
      var d = dayRow_(String(day || '') || workDay_()); if (!d || d.status !== 'closed') throw new Error('That day isn\u2019t closed.');
      d.status = 'open'; d.closedAt = ''; d.closedBy = ''; put_('Days', d); _pick = d.day;
      log_('', 'Day reopened', d.day); return after_(md_(d.day) + ' is open again.');
    });
  }
  /** boxes / naBags: what the person counted on the shelf and in the NA folder. */
  /** Items still in an order's team bag (safe): not yet scanned out to Sort or pulled for return. */
  function inSafe_(o) {
    if (o.status !== 'filed') return 0;
    var left = base_(o);
    if (o.sortState !== 'folder') left -= n_(o, 'keep');
    if (o.retState) left -= n_(o, 'ret');
    return Math.max(0, left);
  }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function md_(day) { var p = String(day).split('-'); return MON[num_(p[1], 1) - 1] + ' ' + num_(p[2], 0); }
  /** Night check: every place a bag should be tonight, across ALL days, with the orders the tracker expects there. */
  function nightRows_() {
    var rows = {}, add = function (key, label, sortKey, o) { (rows[key] = rows[key] || { key: key, label: label, s: sortKey, ids: [] }).ids.push(o.id); };
    rows.box = { key: 'box', label: 'Unopened boxes on the shelf', s: '0', ids: [] };
    rows.bin = { key: 'bin', label: 'Saturday returns bin', s: '8', ids: [] };
    read_('Orders').forEach(function (o) {
      if (o.status === 'unopened') { rows.box.ids.push(o.id); return; }
      if (o.status !== 'filed' || o.outWhy) return;                       // out to review blocks the close on its own
      if (inSafe_(o) > 0) add('f:' + o.day + ':' + o.team, md_(o.day) + ' \u00b7 ' + tn_(o.team) + ' folder (safe)', '1' + o.day + o.team, o);
      if (n_(o, 'na') > 0 && !o.retState) add('na:' + o.day, md_(o.day) + ' \u00b7 NA folder (not in safe)', '2' + o.day, o);
      if (o.sortState === 'out') add('sortout', 'Scanned out, waiting to go to Sort', '7', o);
      if (o.retState === 'bin') rows.bin.ids.push(o.id);
      if (o.retState === 'urgent') add('urg', 'Urgent returns pulled, not shipped yet', '9', o);
    });
    return Object.keys(rows).map(function (k) { return rows[k]; }).sort(function (a, b) { return a.s < b.s ? -1 : a.s > b.s ? 1 : 0; });
  }
  /** counts: { <row key>: number counted } for every row of the night check. */
  function closeDay(counts) {
    if (!counts || typeof counts !== 'object') throw new Error('Refresh the page: the night check changed.');
    return lock_(function () {
      var day = saveDay_(), bags = read_('Bags').filter(function (b) { return b.day === day; });
      var dr = dayRow_(day); if (dr && dr.status === 'closed') throw new Error(day + ' is already closed.');
      if (!bags.length) throw new Error('No team sheets for ' + day + ' yet.');
      var open = bags.filter(function (b) { return b.status !== 'closed'; });
      if (open.length) throw new Error('Close these bags first: ' + open.map(function (b) { return tn_(b.team); }).join(', ') + '.');
      var out = read_('Orders').filter(function (o) { return o.outWhy; });
      if (out.length) throw new Error('Every bag must be back before the night check. Still out: ' + out.map(function (o) { return o.id + ' (' + o.outBy + ')'; }).join(', ') + '.');
      var rows = nightRows_(), bad = [], missing = [];
      rows.forEach(function (r) {
        var c = String(counts[r.key] == null ? '' : counts[r.key]).trim();
        if (c === '') { missing.push(r.label); return; }
        if (!/^\d+$/.test(c) || Number(c) !== r.ids.length) bad.push(r.label + ': you counted ' + c + ', the tracker has ' + r.ids.length + (r.ids.length ? ' (' + r.ids.join(', ') + ')' : '') + '.');
      });
      Object.keys(counts).forEach(function (k) {                          // a place that emptied while it was being counted (a returns email came in)
        if (rows.some(function (r) { return r.key === k; }) || !(num_(counts[k], 0) > 0)) return;
        var p = k.split(':'), nm = p[0] === 'f' ? md_(p[1]) + ' \u00b7 ' + tn_(p[2]) + ' folder' : p[0] === 'na' ? md_(p[1]) + ' \u00b7 NA folder' : k === 'urg' ? 'Urgent returns' : 'Waiting for Sort';
        bad.push(nm + ': you counted ' + num_(counts[k], 0) + ', the tracker now has none there. It changed while you were counting.');
      });
      if (missing.length) throw new Error('Count these first: ' + missing.join('; ') + '.');
      if (bad.length) { log_('', 'Night count mismatch', day + ': ' + bad.join(' ')); throw new Error(bad.join('\n') + '\nFind the difference, then count again.'); }
      var mine = read_('Orders').filter(function (o) { return o.day === day; });
      var box = rows.filter(function (r) { return r.key === 'box'; })[0].ids.length, naB = mine.filter(function (o) { return o.status === 'filed' && n_(o, 'na') > 0; }).length;
      var total = rows.reduce(function (t, r) { return t + r.ids.length; }, 0);
      var d = ensureDay_(day); d.status = 'closed'; d.closedAt = stamp_(); d.closedBy = me_(); d.boxes = box; d.naBags = naB; put_('Days', d);
      log_('', 'Day closed', day + ': night check matched ' + rows.length + ' places, ' + total + ' bags/boxes (' + rows.map(function (r) { return r.label + ' ' + r.ids.length; }).join('; ') + ')');
      try { if (typeof MOD_PUSH !== 'undefined' && me_() !== 'Karan') MOD_PUSH._notify('Karan', [{ title: 'Unvault: ' + day + ' closed', body: 'Night check matched: ' + total + ' bags/boxes in ' + rows.length + ' places, nothing out. Closed by ' + me_() + '.', tag: 'uvb-day', url: 'unvault.html' }]); } catch (e) {}
      return after_(day + ' is closed. Every bag is accounted for (' + total + ' in ' + rows.length + ' places).');
    });
  }

  /* ---------- customer decision ---------- */
  /** decision: accepted | declined | partial (keep = items kept, of the safe-bag items) */
  function decide(id, decision, keep, urgent) {
    return lock_(function () {
      var o = need_(id);
      if (o.status !== 'filed') throw new Error(o.id + ' isn\u2019t filed yet.');
      if (o.retState || o.sortState !== 'folder') throw new Error(o.id + ' has already moved (return or Sort). Karan can fix it in the sheet.');
      var b = base_(o), k;
      if (decision === 'accepted') k = b; else if (decision === 'declined') k = 0;
      else if (decision === 'partial') { k = count_(keep, -1); if (k < 1 || k >= b) throw new Error('Partial: how many of the ' + b + ' items does the customer keep? (1 to ' + (b - 1) + ')'); }
      else throw new Error('Pick accepted, declined or partial.');
      o.decision = decision; o.keep = k; o.ret = b - k; o.urgent = urgent ? 'yes' : ''; put_('Orders', o);
      log_(o.id, 'Customer decision', decision + (decision === 'partial' ? ': keeps ' + k + ', returns ' + (b - k) : '') + (urgent ? ' · URGENT return' : ''));
      return after_(o.id + ': ' + decision + (decision === 'partial' ? ' (keeps ' + k + ', ' + (b - k) + ' back)' : '') + '.');
    });
  }
  function setUrgent(id, on) {
    return lock_(function () {
      var o = need_(id); o.urgent = on ? 'yes' : ''; put_('Orders', o);
      log_(o.id, on ? 'Marked urgent' : 'Urgent removed', ''); return after_(o.id + (on ? ' marked urgent.' : ' no longer urgent.'));
    });
  }

  /* ---------- returns ---------- */
  function pullReturn(id) {
    return lock_(function () {
      var o = need_(id);
      if (o.status !== 'filed' || !retNeed_(o)) throw new Error(o.id + ' has nothing to return.');
      if (!decided_(o)) throw new Error(o.id + ': waiting on the customer\u2019s decision.');
      if (!bagClosed_(o)) throw new Error('Locked: ' + tn_(o.team) + '\u2019s ' + o.day + ' bag isn\u2019t closed yet.');
      if (o.outWhy) throw new Error(o.id + ' is out for ' + o.outWhy + '. Scan it back in first.');
      if (o.retState) throw new Error(o.id + ' was already pulled.');
      if (n_(o, 'keep') > 0 && o.sortState === 'folder') throw new Error(o.id + ': scan the kept items out to Sort first.');
      o.retState = o.urgent === 'yes' ? 'urgent' : 'bin'; o.retAt = stamp_(); o.retBy = me_(); put_('Orders', o);
      log_(o.id, 'Pulled for return', o.retState === 'urgent' ? 'Urgent: ships today' : 'Saturday bin');
      return after_(o.id + (o.retState === 'urgent' ? ' pulled. Urgent: ship it today.' : ' pulled into the Saturday bin.'));
    });
  }
  function shipped(id, tracking) {
    return lock_(function () {
      var o = need_(id);
      if (o.retState !== 'bin' && o.retState !== 'urgent') throw new Error(o.id + ' isn\u2019t pulled for return.');
      o.retState = 'shipped'; o.tracking = String(tracking || '').trim().slice(0, 60); o.retAt = stamp_(); o.retBy = me_(); put_('Orders', o);
      log_(o.id, 'Return shipped', o.tracking ? 'Tracking ' + o.tracking : ''); return after_(o.id + ' marked shipped.');
    });
  }

  /** Karan's list of completed returns (Dec 17): mark every order on it returned, so returns are kept in one place.
   *  rows: [{id, tracking, date}]. apply=false only previews. strict: the ids came from an order column, so unknown ones are reported. */
  function day_(v) {
    var t = String(v || '').trim(), m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t))) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(t))) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2);
    if ((m = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? (\d{1,2})(?:,? (\d{4}))?/i.exec(t))) {   // Unvault's "Dec 17, 10:33 AM"
      var mo = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) / 3 + 1, now = today_(), y = m[3] ? +m[3] : +now.slice(0, 4);
      if (!m[3] && mo > +now.slice(5, 7) + 1) y--;                         // a December date read in January
      return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + m[2]).slice(-2);
    }
    return '';
  }
  function newRes_() { return { ok: [], ship: [], already: [], sorted: [], blocked: [], missing: [] }; }
  /** One order that Unvault says went back. r: {tracking, date, count}. */
  function markOne_(o, r, res, apply) {
    var label = o.id + (o.customer ? ' (' + o.customer + ')' : '') + ' \u00b7 ' + md_(o.day) + ' ' + tn_(o.team);
    if (o.retState === 'shipped') {
      res.already.push(label);
      if (o.sortState === 'folder' && n_(o, 'keep') > 0 && !sameRet_(r, { tracking: o.tracking, date: o.retAt })) {   // a second return? Not guessed: Karan looks
        var more = label + ': another return of ' + (num_(r.count, 0) || '?') + ' is listed (' + (day_(r.date) || 'no date') + '). The app still has ' + n_(o, 'keep') + ' in the folder';
        (res.odd = res.odd || []).push(more); if (apply) log_(o.id, 'Second return listed', more);
      }
      if (apply) unwait_(o.id); return;
    }
    if (o.outWhy) { res.blocked.push(label + ': out for ' + o.outWhy + '. Marked returned once it\u2019s scanned back in'); if (apply) wait_(o.id, r, 'out to review'); return; }
    if (o.status !== 'filed') { res.blocked.push(label + ': not filed yet (unopened box). Marked returned once it\u2019s filed'); if (apply) wait_(o.id, r, 'not filed'); return; }
    if (_reread) { res.blocked.push(label + ': in an older returns email, but the app has it ' + (o.retState ? 'in the return bin' : o.sortState === 'folder' ? 'in its folder' : 'at Sort') + '. Not changed'); return; }   // may have been put right by hand
    if (!o.retState && o.sortState === 'sorted' && !n_(o, 'na')) { res.sorted.push(label + ': went to Sort in the app'); if (apply) unwait_(o.id); return; }
    var trk = String(r.tracking || '').trim().slice(0, 60), d = day_(r.date), cnt = num_(r.count, 0), fresh = !o.retState && o.sortState === 'folder';
    var b = base_(o), na = n_(o, 'na'), back = fresh ? (cnt > 0 ? Math.max(0, Math.min(cnt - na, b)) : b) : n_(o, 'ret'), keep = fresh ? b - back : n_(o, 'keep');
    // the returns list counts every item that went back (NA ones too); the rest of the order was accepted and goes to Sort
    var split = keep > 0 && fresh ? ' \u00b7 ' + (back + na) + ' returned, ' + keep + ' stay in the folder until taken out to Sort' : keep > 0 ? ' \u00b7 ' + (back + na) + ' returned, ' + keep + ' to Sort' : '';
    var odd = fresh && cnt > b + na ? ' \u00b7 list says ' + cnt + ' back, bag has ' + (b + na) : fresh && cnt > 0 && cnt < na ? ' \u00b7 list says ' + cnt + ' back, but it has ' + na + ' NA' : '';
    (o.retState === 'bin' || o.retState === 'urgent' ? res.ship : res.ok).push(label + split + (trk ? ' \u00b7 ' + trk : '') + odd);
    if (odd) (res.odd = res.odd || []).push(label + odd);
    if (!apply) return;
    var at = d ? d + ' 00:00' : stamp_();
    if (fresh) { o.ret = back; o.keep = keep; o.decision = keep === 0 ? 'declined' : (back + na) === 0 ? 'accepted' : 'partial'; }   // the rest waits in the folder for Karan's take-out to Sort
    o.retState = 'shipped'; o.retAt = at; o.retBy = me_(); if (trk) o.tracking = trk;
    put_('Orders', o); log_(o.id, 'Return shipped', 'From returns list' + split + (trk ? ' \u00b7 ' + trk : '') + (d ? ' \u00b7 ' + d : '') + odd); unwait_(o.id);
  }
  /* Returns that came in before the order could be marked: kept on the Waiting tab, done when the order is filed or scanned back in. */
  var DONE = 'marked at filing', _reread = false;             // a second return listed for the order stays behind it: 'marked at filing; also …'
  function done_(w) { return String(w.why).indexOf(DONE) === 0; }
  function waiting_(id) { return read_('Waiting').filter(function (w) { return w.order === id && !done_(w); })[0] || null; }
  /** The same return listed again (same tracking #, or the same day when one has none)? */
  function sameRet_(a, b) {
    var x = String(a.tracking || '').trim(), y = String(b.tracking || '').trim(); if (x && y) return x === y;
    var p = day_(a.date), q = day_(b.date); return !p || !q || p === q;
  }
  function wait_(id, r, why) {
    var w = waiting_(id), c = num_(r.count, 0), d = day_(r.date), trk = String(r.tracking || '').trim().slice(0, 60);
    if (w) {
      if (w.why === 'not on a sheet' && why !== w.why) { w.why = why; put_('Waiting', w); }
      if (sameRet_(r, w)) return;
      var more = '; also ' + (c || '?') + ' on ' + (d || '?') + (trk ? ' ' + trk : ''); if (w.why.indexOf(more) >= 0) return;
      w.why += more; put_('Waiting', w); log_(id, 'Second return waiting', more.slice(2)); return;
    }
    put_('Waiting', { order: id, count: c || '', date: d || today_(), tracking: trk, at: stamp_(), why: why });
    if (why !== 'not on a sheet') log_(id, 'Return waiting', 'Unvault says ' + (c || 'it') + ' went back' + (d ? ' ' + d : '') + '; ' + why);
  }
  function unwait_(id) {
    read_('Waiting').filter(function (w) { return w.order === id; }).map(function (w) { return w._row; }).sort(function (a, b) { return b - a; })
      .forEach(function (k) { sh_('Waiting').deleteRow(k); delete _cache.Waiting; });
  }
  /** Called inside the lock once an order is filed or back in. text: what was marked, or ''; check: someone should look.
   *  keep: the row stays, so a filing with the wrong count can still be undone. */
  function applyWait_(o, keep) {
    var w = waiting_(o.id); if (!w || o.status !== 'filed' || o.outWhy) return { text: '' };
    var res = newRes_(), re = _reread; _reread = false; markOne_(o, w, res, true); _reread = re;
    if (o.retState !== 'shipped') return { text: '' };
    var also = /; also (.*)$/.exec(w.why);
    if (keep) put_('Waiting', { order: w.order, count: w.count, date: w.date, tracking: w.tracking, at: w.at, why: DONE + (also ? also[0] : '') });
    var odd = (res.odd || []).map(function (x) { return x.split(' \u00b7 ').pop(); }).join('; ');
    return { check: !!(also || odd), text: ' Unvault already returned ' + (n_(o, 'ret') + n_(o, 'na')) + ' (' + md_(w.date) + '), so it\u2019s marked returned' + (n_(o, 'keep') ? '; ' + n_(o, 'keep') + ' stay in the folder' : '') + '.' +
      (odd ? ' Check the count: ' + odd + '.' : '') + (also ? ' Another return is listed too: ' + also[1] + '. Tell Karan.' : '') };
  }
  /** Filed and marked returned in one go from the Waiting tab, and nothing happened since: the filing can still be undone. */
  function undoable_(o) {
    if (o.status !== 'filed' || o.retState !== 'shipped' || o.sortState !== 'folder' || o.outWhy) return null;
    return read_('Waiting').filter(function (w) { return w.order === o.id && done_(w); })[0] || null;
  }
  function waits_() {
    var m = {}, on = {}; if (!ss_().getSheetByName('Waiting')) return m;
    read_('Orders').forEach(function (o) { on[o.id] = o; });
    read_('Waiting').forEach(function (w) { var o = on[w.order]; if (!o) return; if (!done_(w)) m[w.order] = { count: num_(w.count, 0), date: w.date }; else if (undoable_(o)) m[w.order] = { undo: true }; });
    return m;
  }
  function markReturned(rows, apply, strict) {
    var run = function () {
      var seen = {}, res = newRes_();
      (rows || []).forEach(function (r) {
        var raw = r && r.id, id = isCode_(raw) ? ((byCode_(raw) || {}).id || '') : norm_(raw);
        if (!id) return;
        if (seen[id]) {
          var p = seen[id]; if (String(p.count) !== String(r.count) || !sameRet_(p, r)) (res.odd = res.odd || []).push(id + ' is listed twice (' + (p.count || '?') + ' and ' + (r.count || '?') + '). Only the first was used');
          return;
        }
        seen[id] = r;
        var o = find_(id);
        if (!o) { if (strict) { res.missing.push(String(raw).slice(0, 40)); if (apply && !_reread) wait_(id, r, 'not on a sheet'); } return; }   // marked when it turns up and is filed
        markOne_(o, r, res, apply);
      });
      return res;
    };
    if (!apply) return { preview: run() };
    return lock_(function () {
      var res = run(), nOk = res.ok.length + res.ship.length;
      return after_(nOk + ' order' + (nOk === 1 ? '' : 's') + ' marked returned from your list.', { returnsList: res });
    });
  }
  /** Unvault's evening "Returns Completed" email (to contact@): every order on it marked returned, the rest of the order to Sort.
   *  Each email is read once (its id is remembered). Runs on a timer (uvbReturnsEmail) or from the Take out tab. */
  function returnsEmailRows_(html) {
    var dec = function (t) { return String(t).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim(); };
    var rows = [], head = null, oc = -1, dc = -1, cc = -1, tc = -1;
    (String(html).match(/<tr[\s\S]*?<\/tr>/gi) || []).forEach(function (tr) {
      var cells = (tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(function (c) {
        var m = /tracking(?:numbers?)?(?:=|%3D)([0-9A-Za-z]{8,40})/i.exec(c.replace(/&amp;/g, '&')); return m ? m[1] : dec(c); });
      if (!head) { var l = cells.map(function (x) { return x.toLowerCase(); }); oc = l.findIndex(function (x) { return /order/.test(x); });
        if (oc >= 0) { head = l; dc = l.findIndex(function (x) { return /complet/.test(x); }); cc = l.findIndex(function (x) { return /count/.test(x); }); tc = l.findIndex(function (x) { return /track/.test(x); }); } return; }
      var id = norm_(cells[oc]); if (!id) return;
      var trk = tc >= 0 ? cells[tc] : ''; if (/^track$/i.test(trk)) trk = '';
      rows.push({ id: id, date: dc >= 0 ? cells[dc] : '', count: cc >= 0 ? cells[cc] : '', tracking: trk });
    });
    return rows;
  }
  function returnsEmail(force) {
    if (typeof GmailApp === 'undefined') throw new Error('Gmail isn\u2019t connected to the app yet.');
    var P = PropertiesService.getScriptProperties(), seen = JSON.parse(P.getProperty('uvb.retMail') || '[]'), out = [];
    // Once after the Dec 31 update: go back over the older emails too, for returns that were skipped because the order wasn't filed.
    var again = !P.getProperty('uvb.retAgain'), msgs = [];
    GmailApp.search('from:jupiterrain@unvault.co subject:"Returns Completed" newer_than:' + (again ? '45d' : '4d')).forEach(function (th) { th.getMessages().forEach(function (m) { msgs.push(m); }); });
    msgs.sort(function (a, b) { return a.getDate() - b.getDate(); });        // oldest first
    var tell = function (title, body) { try { if (typeof MOD_PUSH !== 'undefined') MOD_PUSH._notify('Karan', [{ title: title, body: body.slice(0, 400), tag: 'uvb-retmail', url: 'unvault.html#returns' }]); } catch (e) {} };
    msgs.forEach(function (m) {
        if (!/Returns Completed/i.test(m.getSubject()) || !fromUnvault_(m) || (!force && !again && seen.indexOf(m.getId()) >= 0)) return;
        var old = seen.indexOf(m.getId()) >= 0, rows = returnsEmailRows_(m.getBody()), r;
        _reread = old && !force; try { r = markReturned(rows, true, true); } finally { _reread = false; }
        var x = r.returnsList || {}, nOk = (x.ok || []).length + (x.ship || []).length;
        var o = { subject: m.getSubject(), orders: rows.length, marked: nOk, old: old, already: (x.already || []).length, check: (x.sorted || []).concat(x.blocked || [], x.odd || []), missing: x.missing || [] };
        out.push(o);
        log_('', old ? 'Returns email read again' : 'Returns email read', o.subject + ': ' + nOk + ' marked returned, ' + o.missing.length + ' not on any team sheet' + (o.missing.length ? ' (' + o.missing.slice(0, 60).join(', ') + ')' : '') + (rows.length ? '' : '. No orders could be read in it'));
        if (!old) seen.push(m.getId());
        P.setProperty('uvb.retMail', JSON.stringify(seen.slice(-60)));
        if (old) return;
        P.setProperty('uvb.retMailLast', JSON.stringify({ at: stamp_(), subject: o.subject, orders: o.orders, marked: o.marked, missing: o.missing.length, check: o.check.length }));
        tell('Unvault returns: ' + o.marked + ' of ' + o.orders, !rows.length ? 'No orders could be read in this email. Look at it and mark the returns by hand.' : o.marked + ' marked returned' + (o.already ? ', ' + o.already + ' already' : '') + (o.check.length ? '. Check: ' + o.check.join('; ') : '') + (o.missing.length ? '. Not on any team sheet: ' + o.missing.join(', ') : '') + '.');
    });
    if (again) {
      P.setProperty('uvb.retAgain', stamp_());
      var chk = []; out.forEach(function (o) { if (o.old) o.check.forEach(function (c) { if (chk.indexOf(c) < 0) chk.push(c); }); });
      var wt = chk.filter(function (c) { return /Marked returned once/.test(c); }).length, look = chk.filter(function (c) { return !/Marked returned once/.test(c); });
      if (chk.length) tell('Unvault: older returns checked again', (wt ? wt + ' returned order' + (wt === 1 ? ' isn' : 's aren') + '\u2019t filed yet; marked returned once filed. ' : '') + (look.length ? 'Look at: ' + look.join('; ') : ''));
    }
    return out;
  }
  /** Replies in the same thread quote old lists: only Unvault's own messages count. */
  function fromUnvault_(m) { return /@unvault\.co\b/i.test(String(m.getFrom() || '')); }
  function checkReturnsEmail() {
    if (!karan_()) throw new Error('Only Karan can run this.');
    var r = returnsEmail(false);
    return after_(r.length ? r.map(function (o) { return o.subject + ': ' + o.marked + ' marked returned' + (o.missing.length ? ', ' + o.missing.length + ' not on any team sheet' : ''); }).join(' \u00b7 ') : 'No new Returns Completed email.');
  }
  /* ---------- Unvault's "Package split" email (to contact@, after the packages are scanned in): the day's team lists, with
     each bag's long order ID. Read on a timer and from the "Check the split email" button (Karan, Dec 18). The newest email wins
     for orders not filed yet; filed orders and other days never move. */
  function splitDay_(subject, when) {
    var m = /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b/i.exec(String(subject || '').replace(/^.*?split/i, ''));
    if (!m) return '';
    var mo = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].slice(0, 3).toLowerCase()) / 3 + 1, d = when || new Date();
    var ymd = Utilities.formatDate(d, TZ, 'yyyy-MM-dd').split('-'), y = Number(ymd[0]), cm = Number(ymd[1]);
    if (mo > cm + 6) y--;                                  // a December list read in January
    if (mo < cm - 6) y++;                                  // a January list sent in December
    return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + m[2]).slice(-2);
  }
  function splitRows_(html) {
    var dec = function (t) { return String(t).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&ndash;|&#8211;/g, '\u2013').replace(/\s+/g, ' ').trim(); };
    var src = String(html || ''), rows = [], team = '', head = null, c = {}, re = /<tr[\s\S]*?<\/tr>|Team\s+([A-D])\s*(?:[\u2013\-:\u00b7]|&ndash;|&#8211;)/gi, m, first = -1;
    while ((m = re.exec(src))) {
      if (m[1]) { team = m[1].toUpperCase(); head = null; if (first < 0) first = m.index; continue; }
      var cells = (m[0].match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(dec);
      var l = cells.map(function (x) { return x.toLowerCase(); });
      var oc = l.findIndex(function (x) { return /order\s*(#|no|number)/.test(x) && !/long/.test(x); });
      if (oc >= 0) { head = l; c = { o: oc, l: l.findIndex(function (x) { return /long|barcode/.test(x); }), c: l.findIndex(function (x) { return /customer|name/.test(x); }),
                                    i: l.findIndex(function (x) { return /^(items?|pcs|pieces|qty)\b/.test(x); }) }; continue; }
      if (!head || !team) continue;
      var id = norm_(cells[c.o]); if (!id || !/^[A-Z0-9]{4,10}$/.test(id)) continue;
      var code = c.l >= 0 ? cells[c.l] : (cells.filter(function (x) { return isCode_(x); })[0] || '');
      rows.push({ id: id, team: team, code: isCode_(code) ? code_(code) : '', customer: c.c >= 0 ? cells[c.c] : '', items: c.i >= 0 ? cells[c.i] : '' });
    }
    var intro = first > 0 ? src.slice(0, first).replace(/<\/(div|p|tr|h\d)>|<br\s*\/?>/gi, '\u0001').split('\u0001').map(dec).filter(function (x) { return x; }) : [];
    if (intro.length && /package split/i.test(intro[0])) intro.shift();          // the title line
    intro = intro.join('\n');
    return { rows: rows, notes: intro };
  }
  /** One split email onto its day. Called inside the lock. */
  function applySplit_(day, rows) {
    var r = { day: day, added: 0, moved: 0, same: 0, codes: 0, kept: [], notOn: [] };
    var d = dayRow_(day);
    if (d && d.status === 'closed') { r.kept.push(md_(day) + ' is already closed, so nothing was changed.'); return r; }
    ensureDay_(day);
    var seen = {}, codeOwner = {}; read_('Orders').forEach(function (o) { if (o.code) codeOwner[o.code] = o.id; });
    rows.forEach(function (x) {
      if (seen[x.id]) return; seen[x.id] = 1;
      var o = find_(x.id), b = bag_(day, x.team);
      if (!o) {
        if (b && b.status === 'closed' && b.noOrders !== 'yes') { r.kept.push(x.id + ' not added: ' + tn_(x.team) + '\u2019s bag is closed. Add it as a late package'); return; }
        addTeam_(x.team, [{ id: x.id, customer: x.customer, items: x.items }], day); r.added++; o = find_(x.id);
      } else if (o.day !== day) { r.kept.push(x.id + ' is on the ' + md_(o.day) + ' ' + tn_(o.team) + ' list: it stays there'); }
      else if (o.team === x.team) r.same++;
      else if (o.status === 'unopened' && !o.outWhy && !(b && b.status === 'closed' && b.noOrders !== 'yes')) {
        b = dropNone_(day, x.team); if (!b) put_('Bags', { day: day, team: x.team, status: 'open' });
        log_(o.id, 'Moved by split email', md_(day) + ' ' + tn_(o.team) + ' \u2192 ' + tn_(x.team)); o.team = x.team; put_('Orders', o); r.moved++;
      } else r.kept.push(x.id + ' stays on ' + tn_(o.team) + ' (' + (o.status === 'filed' ? 'already filed' : o.outWhy ? 'out to review' : 'bag closed') + '); the email says ' + tn_(x.team));
      if (!o || o.day !== day) return;
      var ch = false;
      if (x.code && !o.code) { if (codeOwner[x.code] && codeOwner[x.code] !== o.id) r.kept.push(o.id + ': its bag barcode is already on ' + codeOwner[x.code]); else { o.code = x.code; codeOwner[x.code] = o.id; r.codes++; ch = true; } }
      if (o.status === 'unopened') {
        if (x.customer && !o.customer) { o.customer = String(x.customer).slice(0, 60); ch = true; }
        var it = num_(x.items, ''); if (it !== '' && it > 0 && !num_(o.expItems, 0)) { o.expItems = it; o.items = it; ch = true; }
      }
      if (ch) put_('Orders', o);
    });
    read_('Orders').forEach(function (o) { if (o.day === day && o.team !== 'L' && !seen[o.id] && o.status === 'unopened') r.notOn.push(o.id); });
    log_('', 'Split email read', md_(day) + ': ' + r.added + ' added, ' + r.moved + ' moved, ' + r.same + ' already there, ' + r.kept.length + ' to check');
    return r;
  }
  function splitEmail(force) {
    if (typeof GmailApp === 'undefined') throw new Error('Gmail isn\u2019t connected to the app yet.');
    var P = PropertiesService.getScriptProperties(), seen = JSON.parse(P.getProperty('uvb.splitMail') || '[]'), msgs = [], out = [];
    GmailApp.search('from:jupiterrain@unvault.co subject:"Package split" newer_than:3d').forEach(function (th) {
      th.getMessages().forEach(function (m) { if (/Package split/i.test(m.getSubject()) && fromUnvault_(m) && (force || seen.indexOf(m.getId()) < 0)) msgs.push(m); });
    });
    msgs.sort(function (a, b) { return a.getDate() - b.getDate(); });       // oldest first, so the newest email wins
    msgs.forEach(function (m) {
      var day = splitDay_(m.getSubject(), m.getDate()), p = splitRows_(m.getBody()), r;
      if (!day || !p.rows.length) r = { day: day, added: 0, moved: 0, same: 0, codes: 0, kept: ['Couldn\u2019t read a team list in this email.'], notOn: [] };
      else r = lock_(function () { return applySplit_(day, p.rows); });
      r.subject = m.getSubject(); r.at = stamp_(); r.rows = p.rows.length; r.notes = String(p.notes || '').trim().slice(0, 600);
      out.push(r); if (seen.indexOf(m.getId()) < 0) seen.push(m.getId());
    });
    P.setProperty('uvb.splitMail', JSON.stringify(seen.slice(-60)));
    if (out.length) {                                      // a stored note holds about 9 KB: long lists are cut there, not in the answer
      var z = JSON.parse(JSON.stringify(out[out.length - 1])), cut = function (l, k) { return l.length > k ? l.slice(0, k).concat(['and ' + (l.length - k) + ' more']) : l; };
      z.kept = cut(z.kept.map(function (x) { return x.slice(0, 120); }), 25); z.notOn = cut(z.notOn, 60); P.setProperty('uvb.splitLast', JSON.stringify(z));
    }
    return out;
  }
  /** "Check the split email" button (Karan, DD, Leo). */
  function checkSplitEmail() {
    var r = splitEmail(false);
    if (r.length) _pick = r[r.length - 1].day;
    return after_(r.length ? r.map(function (o) { return md_(o.day) + ' split: ' + o.added + ' added, ' + o.moved + ' moved to another team, ' + o.same + ' already on the list' + (o.kept.length ? ', ' + o.kept.length + ' to check' : ''); }).join(' \u00b7 ') + '.' : 'No new split email from Unvault.');
  }
  /** Saturday: every order in the bin marked shipped at once. */
  /** Take a bag out of its closed folder and record where it went (Karan, Dec 17: no customer-decision tracking here).
   *  dest: 'return' (all back), 'sort' (all to Sort) or 'split' (nBack go back, the rest to Sort). NA items always go back. */
  function takeOut2_(o, dest, nBack, urgent) {
    if ((dest === 'sort' || dest === 'split') && !karan_()) throw new Error('Only Karan takes orders out to Sort. Leave ' + o.id + ' in its folder.');
    if (o.status !== 'filed') throw new Error(o.id + ' isn\u2019t filed in a folder yet.');
    if (!bagClosed_(o)) throw new Error('Locked: ' + tn_(o.team) + '\u2019s ' + md_(o.day) + ' bag isn\u2019t closed yet. Close the bag first.');
    if (o.outWhy) throw new Error(o.id + ' is out for ' + o.outWhy + '. Scan it back in first (Pull to review).');
    if (o.retState && o.sortState === 'folder' && n_(o, 'keep') > 0) {      // returned already (returns email); the rest is still in the folder
      if (dest !== 'sort') throw new Error(o.id + ': ' + n_(o, 'ret') + ' already went back. The other ' + n_(o, 'keep') + ' can only go to Sort.');
      o.sortState = 'sorted'; o.sortAt = stamp_(); o.sortBy = me_(); put_('Orders', o);
      log_(o.id, 'Taken out of folder', 'Rest to Sort: ' + n_(o, 'keep') + ' (the return went earlier)');
      return [n_(o, 'keep') + ' to Sort'];
    }
    if (o.retState || o.sortState !== 'folder') throw new Error(o.id + ' was already taken out: ' + (o.retState === 'shipped' ? 'returned' : o.retState ? 'in the return bin' : 'at Sort') + '.');
    var b = base_(o), back;
    if (dest === 'return') back = b; else if (dest === 'sort') back = 0;
    else if (dest === 'split') { back = count_(nBack, -1); if (back < 1 || back >= b) throw new Error('How many of the ' + b + ' items go back to the customer? (1 to ' + (b - 1) + ')'); }
    else throw new Error('Pick Return, Sort or Split.');
    if (dest === 'sort' && b === 0) throw new Error(o.id + ' is all NA: it can only go back to the customer.');
    var keep = b - back, na = n_(o, 'na'), now = stamp_();
    o.decision = back === 0 ? 'accepted' : keep === 0 ? 'declined' : 'partial'; o.keep = keep; o.ret = back;
    o.urgent = urgent ? 'yes' : '';
    if (keep > 0) { o.sortState = 'sorted'; o.sortAt = now; o.sortBy = me_(); }
    if (back + na > 0) { o.retState = urgent ? 'urgent' : 'bin'; o.retAt = now; o.retBy = me_(); }
    put_('Orders', o);
    var parts = []; if (back) parts.push(back + ' to return'); if (keep) parts.push(keep + ' to Sort'); if (na) parts.push(na + ' NA to return');
    log_(o.id, 'Taken out of folder', parts.join(', ') + (urgent && back + na ? ' \u00b7 URGENT' : ''));
    return parts;
  }
  function takeFor(id, dest, nBack, urgent) {
    return lock_(function () {
      var o = need_(id), parts = takeOut2_(o, String(dest || ''), nBack, !!urgent), na = n_(o, 'na');
      var where = o.retState === 'urgent' ? ' Return: ship it today.' : o.retState === 'bin' ? (n_(o, 'keep') ? ' Return part' : ' It') + ' goes in the Saturday bin.' : '';
      return after_(o.id + (o.customer ? ' (' + o.customer + ')' : '') + ' taken out: ' + parts.join(', ') + '.' + where + (na ? ' Take its NA bag from the NA folder too.' : ''), { took: o.id });
    });
  }
  /** Undo a take-out that hasn't shipped (wrong button). */
  function undoTake(id) {
    return lock_(function () {
      var o = need_(id);
      if (o.retState === 'shipped') throw new Error(o.id + ' already shipped back. Karan can fix it in the sheet.');
      if (o.sortState !== 'folder' && !karan_()) throw new Error('Only Karan can bring ' + o.id + ' back from Sort.');
      if (!o.retState && o.sortState === 'folder') throw new Error(o.id + ' is still in its folder.');
      o.retState = ''; o.retAt = ''; o.retBy = ''; o.sortState = 'folder'; o.sortAt = ''; o.sortBy = ''; o.decision = ''; o.keep = ''; o.ret = ''; o.urgent = '';
      put_('Orders', o); log_(o.id, 'Take-out undone', 'Back in its folder');
      return after_(o.id + ' is back in its ' + md_(o.day) + ' ' + tn_(o.team) + ' folder.');
    });
  }
  function shipAll() {
    return lock_(function () {
      var list = read_('Orders').filter(function (o) { return o.retState === 'bin'; });
      if (!list.length) throw new Error('The Saturday bin is empty.');
      list.forEach(function (o) { o.retState = 'shipped'; o.retAt = stamp_(); o.retBy = me_(); put_('Orders', o); log_(o.id, 'Return shipped', 'Saturday batch'); });
      return after_(list.length + ' return' + (list.length === 1 ? '' : 's') + ' marked shipped.');
    });
  }
  /** Every date/team folder with where its orders are now (kept up to date as returns and Sort happen). */
  function folders() {
    var map = {};
    read_('Orders').forEach(function (o) {
      if (o.status !== 'filed') return;
      var k = o.day + '|' + o.team, f = map[k] = map[k] || { day: o.day, team: o.team, total: 0, inFolder: 0, out: 0, bin: 0, returned: 0, sort: 0, naIn: 0 };
      f.total++;
      if (o.outWhy) f.out++;
      else if (inSafe_(o) > 0) f.inFolder++;
      if (o.retState === 'bin' || o.retState === 'urgent') f.bin++;
      if (o.retState === 'shipped') f.returned++;
      if (o.sortState !== 'folder') f.sort++;
      if (n_(o, 'na') > 0 && !o.retState) f.naIn++;
    });
    return { me: me_(), folders: Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return a.day < b.day ? 1 : a.day > b.day ? -1 : a.team < b.team ? -1 : 1; }) };
  }
  /** One folder's orders, including the ones already returned or at Sort. */
  function folder(day, team) {
    team = team_(team);
    return { day: day, team: team, orders: read_('Orders').filter(function (o) { return o.day === day && o.team === team && o.status === 'filed'; }).map(lite_) };
  }

  /* ---------- sort ---------- */
  function scanOut(id) {
    return lock_(function () {
      var o = need_(id);
      if (!(n_(o, 'keep') > 0)) throw new Error(o.id + ' has nothing kept for Sort.');
      if (!bagClosed_(o)) throw new Error('Locked: ' + tn_(o.team) + '\u2019s ' + o.day + ' bag isn\u2019t closed yet.');
      if (o.outWhy) throw new Error(o.id + ' is out for ' + o.outWhy + '. Scan it back in first.');
      if (o.sortState !== 'folder') throw new Error(o.id + ' was already scanned out.');
      o.sortState = 'out'; o.sortAt = stamp_(); o.sortBy = me_(); put_('Orders', o);
      log_(o.id, 'Scanned out for Sort', o.keep + ' kept items'); return after_(o.id + ': ' + o.keep + ' kept items scanned out. Sort is open for it.');
    });
  }
  function toSort(id) {
    return lock_(function () {
      var o = need_(id); if (o.sortState !== 'out') throw new Error(o.id + ' must be scanned out of its folder first.');
      o.sortState = 'sorted'; o.sortAt = stamp_(); o.sortBy = me_(); put_('Orders', o);
      log_(o.id, 'Sent to Sort', ''); return after_(o.id + ' sent to Sort.');
    });
  }

  /** Re-date a whole day (orders, bags, day row, review rows), e.g. a list loaded under the wrong date. Karan only. */
  function moveDay(from, to) {
    if (!karan_()) throw new Error('Only Karan can change a day\u2019s date.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(to))) throw new Error('Dates as YYYY-MM-DD.');
    return lock_(function () {
      if (dayRow_(to) && read_('Bags').some(function (b) { return b.day === to; })) throw new Error(to + ' already has bags.');
      var n = 0;
      read_('Orders').forEach(function (o) { if (o.day === from) { o.day = to; put_('Orders', o); n++; } });
      read_('Bags').forEach(function (b) { if (b.day === from) { b.day = to; put_('Bags', b); } });
      read_('Reviews').forEach(function (r) { if (r.day === from) { r.day = to; put_('Reviews', r); } });
      var dt = dayRow_(to), df = dayRow_(from);
      if (df) { if (dt) sh_('Days').deleteRow(df._row); else { df.day = to; put_('Days', df); } }
      log_('', 'Day re-dated', from + ' \u2192 ' + to + ': ' + n + ' orders');
      return after_(n + ' orders moved from ' + md_(from) + ' to ' + md_(to) + '.');
    });
  }

  /** Remove a trial day completely (its orders, bags, day row and review rows). Karan only; the page asks him to type the date. */
  function clearDay(day) {
    if (!karan_()) throw new Error('Only Karan can remove a day.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw new Error('Date as YYYY-MM-DD.');
    return lock_(function () {
      var gone = 0;
      [['Orders', 'day'], ['Bags', 'day'], ['Days', 'day'], ['Reviews', 'day']].forEach(function (t) {
        var rows = read_(t[0]).filter(function (r) { return r[t[1]] === day; }).map(function (r) { return r._row; }).sort(function (a, b) { return b - a; });
        if (t[0] === 'Orders') gone = rows.length;
        rows.forEach(function (r) { sh_(t[0]).deleteRow(r); });
      });
      _cache = {}; _pick = '';
      log_('', 'Trial day removed', md_(day) + ': ' + gone + ' orders removed by Karan');
      return after_(md_(day) + ' removed (' + gone + ' orders). It was a trial.');
    });
  }

  /* ---------- 7 PM check ---------- */
  function nightCheck() {
    _cache = {}; _pick = '';
    var days = openDays_(), parts = [];
    days.forEach(function (day) {
      var open = read_('Bags').filter(function (b) { return b.day === day && b.status !== 'closed'; }).map(function (b) { return tn_(b.team); });
      parts.push(md_(day) + ': ' + (open.length ? 'open bags ' + open.join(', ') : 'all bags closed, counts not done'));
    });
    var dayOpen = days.length > 0;
    var out = read_('Orders').filter(function (o) { return o.outWhy; }).map(function (o) { return o.id + ' (' + o.outBy + ')'; });
    if (!dayOpen && !out.length) return null;
    var body = (dayOpen ? parts.join('. ') + '. ' : '') + (out.length ? 'Still out to review: ' + out.join(', ') + '.' : '');
    var title = dayOpen ? 'Unvault: ' + days.map(md_).join(', ') + ' not closed' : 'Unvault: items still out to review';
    try { if (typeof MOD_PUSH !== 'undefined') MOD_PUSH._notify('Karan', [{ title: title, body: body, tag: 'uvb-night', url: 'unvault.html' }]); } catch (e) {}
    return body;
  }

  return { boot: boot, find: find, checkReturnsEmail: checkReturnsEmail, _returnsEmail: returnsEmail, checkSplitEmail: checkSplitEmail, _splitEmail: splitEmail, _splitRows: splitRows_, _retRows: returnsEmailRows_, diffs: diffs, resolveDiff: resolveDiff, markReturned: markReturned, addLate: addLate, lateInfo: lateInfo, lateToTeam: lateToTeam, findMany: findMany, clearDay: clearDay, _pickDay: pickDay, linkCode: linkCode, importCodes: importCodes, takeFor: takeFor, undoTake: undoTake, moveDay: moveDay, shipAll: shipAll, folders: folders, folder: folder, outs: outs, reviewLog: reviewLog, upload: upload, uploadAll: uploadAll, removeOrder: removeOrder, assignCarry: assignCarry, fileOrder: fileOrder, unfile: unfile,
           takeOut: takeOut, backIn: backIn, closeBag: closeBag, noOrders: noOrders, reopenBag: reopenBag, reopenDay: reopenDay, closeDay: closeDay,
           decide: decide, setUrgent: setUrgent, pullReturn: pullReturn, shipped: shipped, scanOut: scanOut, toSort: toSort,
           _norm: norm_, _night: nightCheck, _ss: ss_, _who: WHO };
})();

/* ---- plug into the router (no edits to Code.gs needed). Keep this file at the BOTTOM. ---- */
var JR_UVB_MOD_ = { who: MOD_UVB._who,
  pub: ['boot', 'find', 'checkReturnsEmail', 'checkSplitEmail', 'diffs', 'resolveDiff', 'markReturned', 'addLate', 'lateInfo', 'lateToTeam', 'findMany', 'clearDay', 'linkCode', 'importCodes', 'takeFor', 'undoTake', 'moveDay', 'shipAll', 'folders', 'folder', 'outs', 'reviewLog', 'upload', 'uploadAll', 'removeOrder', 'fileOrder', 'unfile', 'takeOut', 'backIn', 'closeBag', 'noOrders', 'reopenBag', 'reopenDay',
        'closeDay', 'shipped'] };   // decide, setUrgent, pullReturn, scanOut, toSort: the page doesn't use them, and they went around 'only Karan sends to Sort'
JR_MODS.uvbags = JR_UVB_MOD_;
var JR_route_before_uvb_ = JR_route_;
JR_route_ = function (q) {
  JR_MODS.uvbags = JR_UVB_MOD_;
  if (q && String(q.m || '') === 'uvbags') {
    var f = String(q.f || ''), a = Array.isArray(q.a) ? q.a : [];
    MOD_UVB._pickDay('');
    if (f === 'withDay') { MOD_UVB._pickDay(a[0]); f = String(a[1] || ''); a = Array.isArray(a[2]) ? a[2] : []; }   // the open day the page is working on
    if (JR_UVB_MOD_.pub.indexOf(f) < 0) throw new Error('Unknown action.');
    var name = q.t ? MOD_TASKS._who(String(q.t)) : null;
    if (!name) return { __auth: true };
    if (JR_UVB_MOD_.who.indexOf(name) < 0) throw new Error('Unvault Bags is only open to Karan, DD and Leo.');
    JR__name = name;
    return MOD_UVB[f].apply(null, a);
  }
  return JR_route_before_uvb_(q);
};

/* ---- "Unvault Bags" button in the Tasks app menu, for Karan, DD and Leo ---- */
var JR_tasks_api_before_uvb_ = MOD_TASKS.api;
MOD_TASKS.api = function () {
  var r = JR_tasks_api_before_uvb_.apply(null, arguments);
  if (r && r.me && Array.isArray(r.links) && JR_UVB_MOD_.who.indexOf(r.me) >= 0 &&
      !r.links.some(function (l) { return l.url === 'unvault.html'; })) r.links.push({ name: 'Unvault Bags', url: 'unvault.html' });
  return r;
};

/** One-off (Dec 17 2026): the Dec 16 list was loaded under Dec 17. Run once from the editor. */
function uvbFixDec16() { JR__name = 'Karan'; Logger.log(MOD_UVB.moveDay('2026-12-17', '2026-12-16').msg); }

/** 7 PM daily: phone alert to Karan if the day isn't closed. */
function uvbNightCheck() { try { MOD_UVB._night(); } catch (e) { Logger.log('Unvault Bags 7 PM check: ' + e.message); } }

/** Evening timer: read Unvault's Returns Completed email (to contact@) and mark those orders returned. */
function uvbReturnsEmail() { JR__name = 'Returns email'; try { MOD_UVB._returnsEmail(false); } catch (e) { Logger.log('Unvault returns email: ' + e.message); } }
/** Run once from the editor: asks Google for Gmail access, reads tonight's email, then checks at 8 PM and 11 PM New York time daily. */
function uvbSetupReturns() {
  JR__name = 'Returns email';
  var r = MOD_UVB._returnsEmail(false);
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'uvbReturnsEmail') ScriptApp.deleteTrigger(t); });
  [20, 23].forEach(function (h) { ScriptApp.newTrigger('uvbReturnsEmail').timeBased().atHour(h).nearMinute(5).everyDays(1).inTimezone('America/New_York').create(); });
  Logger.log('Returns email: ' + JSON.stringify(r));
}
/** Every 15 minutes, 7 AM to 10 PM New York time: read Unvault's "Package split" email and build the day's team lists. */
function uvbSplitEmail() {
  var h = Number(Utilities.formatDate(new Date(), 'America/New_York', 'H')); if (h < 7 || h >= 22) return;
  JR__name = 'Split email'; try { MOD_UVB._splitEmail(false); } catch (e) { Logger.log('Unvault split email: ' + e.message); }
}
/** Run once from the editor: split emails already in the inbox are skipped (their lists are in already); new ones are read every 15 minutes. */
function uvbSetupSplit() {
  var ids = []; GmailApp.search('from:jupiterrain@unvault.co subject:"Package split" newer_than:3d').forEach(function (th) { th.getMessages().forEach(function (m) { ids.push(m.getId()); }); });
  var P = PropertiesService.getScriptProperties(), seen = JSON.parse(P.getProperty('uvb.splitMail') || '[]');
  ids.forEach(function (i) { if (seen.indexOf(i) < 0) seen.push(i); }); P.setProperty('uvb.splitMail', JSON.stringify(seen.slice(-60)));
  var r = ids.length + ' earlier split emails skipped';
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'uvbSplitEmail') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('uvbSplitEmail').timeBased().everyMinutes(15).create();
  Logger.log('Split email: ' + JSON.stringify(r));
}
/** Run once from the editor after adding this file. */
function uvbSetup() {
  JR__name = 'Karan';
  var ss = MOD_UVB._ss(); try { ss.addEditor('karan@jupiterrain.com'); } catch (e) {}
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'uvbNightCheck') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('uvbNightCheck').timeBased().atHour(19).nearMinute(0).everyDays(1).inTimezone('America/New_York').create();
  Logger.log('Unvault Bags ready. Sheet: ' + ss.getUrl());
}

/* ======================= MOD_SALE — Worth and Weight Sale (Unvault pieces, sold at Item Value + 25%) =======================
 * Add as a NEW FILE named "zzSale" in the "JR Team App - API" project, at the BOTTOM (below Push, Ship).
 * Nothing in Code.gs changes: this file plugs itself into the router as module "sale".
 *
 * Flow:  Unvault emails its sorted-items CSV (from jupiterrain@unvault.co)  ->  "Get Unvault list" imports it
 *        ->  Leo ticks the pieces worth selling  ->  Shoot & Post: 2-3 photos, Claude writes the post from the
 *        test results, price = Item Value x 1.25  ->  Leo shares to the Worth and Weight channel (one tap)
 *        ->  every piece posted today goes out in one "Worth and Weight – Today's Sale" email (5 PM, or "Send now").
 *        A piece still unsold 3 days after posting shows "Unsold – decide". Nothing here touches melt lists,
 *        the melt tracker, Uploadify or Zoho.
 *
 * Privacy: the Unvault seller's name and email in the CSV are never stored. Posts never mention melt, cost or Item Value.
 * Data: Google Sheet "JR Worth and Weight Sale (private)" + Drive folder "JR Worth and Weight Sale photos",
 *       created on first run in the deploying account. Ids in Script Properties sale.SHEET / sale.FOLDER.
 * Claude key: sale.ANTHROPIC_API_KEY, else calls./auction. key (already set). Without a key a plain template is used.
 * Setup: run saleSetup() once from the editor (creates sheet + folder, the 5 PM email trigger, asks for Gmail/Drive
 *        permission), then Deploy > Manage deployments > edit > New version.
 */
var MOD_SALE = (function () {
  var TZ = 'America/New_York', P = PropertiesService.getScriptProperties();
  var MARKUP = 1.10, DAYS = 3,   // Dec 10 2026: Karan: price = Actual Unvault Offer + 10% (was Item Value + 25%); Item Value only when there is no offer
 FROM = 'jupiterrain@unvault.co';
  var COLS = ['id', 'order', 'added', 'source', 'name', 'metal', 'karat', 'gross', 'net', 'stones', 'itemValue', 'offer', 'price',
              'status', 'title', 'post', 'photos', 'postedAt', 'postedBy', 'emailedAt', 'soldAt', 'soldTo', 'soldPrice', 'note', 'updated',
              'link', 'path', 'category', 'thumb', 'photo', 'slug', 'videos', 'desc', 'gallery', 'sortAt', 'po', 'dealer', 'photoReq', 'photoReqAt', 'selPath', 'orderBy', 'orderAt', 'orderNote'];
  // status: hold (new, waiting for Karan) | new (Master, team only) | pick (Selected, on the client site) | live (posted, on the client site) | sold | pass   ("Unsold – decide" = live and past the 3-day mark)

  // Own lock (user lock = this API's account), so W&W Sale never waits behind Tasks, Bins, Melt etc.
  function lock_(fn) {
    var l = LockService.getUserLock();
    if (!l.tryLock(15000)) throw new Error('Busy saving another change. Try again in a few seconds.');
    try { return fn(); } finally { l.releaseLock(); bump_(); }
  }
  /* ---- Speed: ready-made copies of the big lists, kept in the script cache until anything changes ---- */
  var CV = CacheService.getScriptCache();
  function ver_() { return CV.get('sale_ver') || '0'; }
  function bump_() { try { CV.put('sale_ver', String(Date.now()), 21600); } catch (e) {} }   // any change: the next read rebuilds the copies
  function bigGet_(k) {
    try {
      var n = Number(CV.get(k + '_n') || 0); if (!n) return null;
      var keys = []; for (var i = 0; i < n; i++) keys.push(k + '_' + i);
      var m = CV.getAll(keys), out = '';
      for (var j = 0; j < n; j++) { if (m[keys[j]] == null) return null; out += m[keys[j]]; }
      return out;
    } catch (e) { return null; }
  }
  function bigPut_(k, str, ttl) {
    try {
      var size = 45000, o = {}, n = Math.ceil(str.length / size);
      for (var i = 0; i < n; i++) o[k + '_' + i] = str.slice(i * size, (i + 1) * size);
      CV.putAll(o, ttl || 21600); CV.put(k + '_n', String(n), ttl || 21600);   // count last: a half-written copy is never read
    } catch (e) {}
  }
  function now_() { return new Date(); }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmt_(d, f) {
    if (!(d instanceof Date)) return String(d || '');
    if (f === 'MMM d') return MON[d.getMonth()] + ' ' + d.getDate();          // fast path (script time zone is New York); used for thousands of rows
    return Utilities.formatDate(d, TZ, f || 'MMM d, h:mm a');
  }
  function txt_(s, n) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n || 200); }
  function num_(v) { var n = parseFloat(String(v == null ? '' : v).replace(/[$,\s]/g, '')); return isFinite(n) ? n : 0; }
  function folder_() {
    var id = P.getProperty('sale.FOLDER');
    if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
    var f = DriveApp.createFolder('JR Worth and Weight Sale photos'); P.setProperty('sale.FOLDER', f.getId()); return f;
  }
  function ss_() {
    var id = P.getProperty('sale.SHEET'), ss = null;
    if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) {} }
    if (!ss) {
      ss = SpreadsheetApp.create('JR Worth and Weight Sale (private)'); P.setProperty('sale.SHEET', ss.getId());
      var it = ss.getSheets()[0]; it.setName('Items'); it.appendRow(COLS); it.setFrozenRows(1);
      var st = ss.insertSheet('Settings'); st.appendRow(['key', 'value']);
      st.appendRow(['dealers', '']); st.appendRow(['imported', '[]']);
      try { DriveApp.getFileById(ss.getId()).moveTo(folder_()); } catch (e) {}
    }
    return ss;
  }
  function items_() {
    var sh = ss_().getSheetByName('Items');
    if (sh.getRange(1, COLS.length).getValue() !== COLS[COLS.length - 1]) sh.getRange(1, 1, 1, COLS.length).setValues([COLS]);   // new columns
    return sh;
  }
  function rows_() {
    var sh = items_(), last = sh.getLastRow();
    if (last < 2) return [];
    return sh.getRange(2, 1, last - 1, COLS.length).getValues().map(function (r, i) {
      var o = { _row: i + 2 }; COLS.forEach(function (c, j) { o[c] = r[j]; });
      o.name = labFix_(o.name); o.title = labFix_(o.title); o.stones = labFix_(o.stones); return o;
    });
  }
  /* Karan's rule: Unvault marks many coloured stones "Lab-Created" by mistake; only diamonds keep a lab-created/lab-grown label. */
  function labFix_(v) { return typeof v === 'string' && /lab/i.test(v) ? v.replace(/\blab[- ]?(?:created|grown)\s+(?!diamond)/gi, '').replace(/^\s+/, '') : v; }
  /** Small version of an Uploadify photo for list cards. */
  function icon_(u) { u = String(u || ''); return /uploadify-media\.s3\.amazonaws\.com/.test(u) && !/_icon\./.test(u) ? u.replace(/(\.[a-z]+)$/i, '_icon$1') : u; }
  function find_(id) {
    try {
      var sh = items_(), last = sh.getLastRow();
      if (last >= 2) {
        var hit = sh.getRange(2, 1, last - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
        if (hit) {
          var v = sh.getRange(hit.getRow(), 1, 1, COLS.length).getValues()[0], o = { _row: hit.getRow() };
          COLS.forEach(function (c, j) { o[c] = v[j]; });
          if (String(o.id) === String(id)) { o.name = labFix_(o.name); o.title = labFix_(o.title); o.stones = labFix_(o.stones); return o; }
        }
      }
    } catch (e) { /* fall back to the full read */ }
    return findSlow_(id);
  }
  function findSlow_(id) { var r = rows_().filter(function (x) { return String(x.id) === String(id); })[0]; if (!r) throw new Error('That piece was not found. Refresh and try again.'); return r; }
  function write_(r) { r.updated = now_(); items_().getRange(r._row, 1, 1, COLS.length).setValues([COLS.map(function (c) { return r[c] == null ? '' : r[c]; })]); bump_(); }
  function setting_(k, v) {
    var sh = ss_().getSheetByName('Settings'), vals = sh.getRange(1, 1, sh.getLastRow(), 2).getValues();
    for (var i = 0; i < vals.length; i++) if (vals[i][0] === k) { if (v === undefined) return String(vals[i][1]); sh.getRange(i + 1, 2).setValue(v); return v; }
    if (v === undefined) return ''; sh.appendRow([k, v]); return v;
  }
  function dealers_() {
    return setting_('dealers').split(/[\s,;]+/).map(function (e) { return e.trim().toLowerCase(); })
      .filter(function (e, i, a) { return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e) && a.indexOf(e) === i; });
  }
  function karan_() { return JR__name === 'Karan'; }
  /** Emails left today, or null while the app has no permission to send email yet. */
  function quota_() { try { return MailApp.getRemainingDailyQuota(); } catch (e) { return null; } }
  function canMail_() { var q = quota_(); if (q == null) throw new Error('Email sending is not switched on yet: the app still needs Google\'s permission to send email.'); return q; }
  function deadline_(r) { return r.postedAt instanceof Date ? new Date(r.postedAt.getTime() + DAYS * 864e5) : null; }
  function pub_(r, lite) {
    var dl = deadline_(r), st = String(r.status || 'new'), left = dl ? dl.getTime() - Date.now() : null;
    return {
      id: String(r.id), order: String(r.order), added: fmt_(r.added, 'MMM d'), name: r.name, metal: r.metal, karat: r.karat,
      gross: r.gross, net: r.net, stones: r.stones, itemValue: num_(r.itemValue), offer: num_(r.offer), price: num_(r.price),
      status: st, decide: st === 'live' && left != null && left <= 0, hoursLeft: left == null ? null : Math.max(0, Math.round(left / 36e5)),
      title: r.title, post: r.post, photos: String(r.photos || '').split(',').filter(String).length,
      postedAt: lite ? '' : fmt_(r.postedAt), postedBy: r.postedBy, emailed: !!r.emailedAt, emailedAt: lite ? '' : fmt_(r.emailedAt),
      soldAt: fmt_(r.soldAt, 'MMM d'), soldTo: r.soldTo, soldPrice: num_(r.soldPrice), note: r.note,
      link: String(r.link || ''), path: String(r.path || ''), category: String(r.category || ''), thumb: String(r.thumb || ''), photo: String(r.photo || ''), slug: String(r.slug || ''), videos: String(r.videos || '').split(',').filter(String).length,
      desc: String(r.desc || ''), gallery: String(r.gallery || '').split(' ').filter(String),
      sortAt: fmt_(r.sortAt, 'MMM d, yyyy') || String(r.sortAt || ''), po: String(r.po || ''), dealer: num_(r.dealer),
      selPath: String(r.selPath || ''), photoReq: String(r.photoReq || ''), photoReqAt: fmt_(r.photoReqAt, 'MMM d, h:mm a'),
      orderBy: String(r.orderBy || ''), orderAt: fmt_(r.orderAt, 'MMM d, h:mm a'), orderNote: String(r.orderNote || '')
    };
  }
  /** Small version of a piece for the list (keeps the page fast with thousands of pieces). */
  function lite_(r) {
    var o = pub_(r, true); o.hasPhoto = !!o.photo; delete o.photo; delete o.post; delete o.desc; delete o.gallery; delete o.postedAt; delete o.emailedAt; if (!o.order) delete o.order; if (!o.sortAt) delete o.sortAt; if (!o.photoReq) { delete o.photoReq; delete o.photoReqAt; } if (!o.selPath) delete o.selPath; if (!o.orderBy) { delete o.orderBy; delete o.orderAt; delete o.orderNote; } if (!o.po) delete o.po; if (!o.net) delete o.net;
    if (!o.thumb) delete o.thumb; if (!o.link) delete o.link; if (!o.note) delete o.note; if (!o.stones) delete o.stones;
    return o;
  }
  function item(id) { return pub_(find_(id)); }
  /** Live bid prices (USD per troy ounce) read from kitco.com, kept for 10 minutes. */
  function rates_(force) {
    var cache = CacheService.getScriptCache(), hit = !force && cache.get('sale_rates');
    if (hit) return JSON.parse(hit);
    var out = { at: Date.now() }, ok = 0;
    [['au', 'gold', 'AU'], ['ag', 'silver', 'AG'], ['pt', 'platinum', 'PT']].forEach(function (m) {
      try {
        var h = UrlFetchApp.fetch('https://www.kitco.com/charts/' + m[1], { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0' } }).getContentText();
        var x = h.replace(/\\"/g, '"').match(new RegExp('"symbol":"' + m[2] + '","currency":"USD"[\\s\\S]{0,300}?"bid":([\\d.]+)'));
        if (x) { out[m[0]] = Number(x[1]); ok++; }
      } catch (e) {}
    });
    if (ok) { out.src = 'Kitco bid'; P.setProperty('sale.RATES', JSON.stringify(out)); cache.put('sale_rates', JSON.stringify(out), 600); return out; }
    var last = JSON.parse(P.getProperty('sale.RATES') || 'null');   // Kitco not reachable: last known rates, marked as old
    if (last) { last.stale = true; return last; }
    return { at: 0, src: 'not available' };
  }
  function rates() { return rates_(true); }
  /** Photos for the cards on screen: our own saved copy first, else the original link while it still works. */
  function photoUrls(ids) {
    ids = (Array.isArray(ids) ? ids : []).slice(0, 200).map(String);
    var out = smalls_(ids), want = {}, left = 0; ids.forEach(function (i) { if (!out[i]) { want[i] = 1; left++; } });
    if (left) rows_().forEach(function (r) { if (want[String(r.id)] && live_(r.photo)) out[String(r.id)] = icon_(r.photo); });
    return out;
  }

  /** Sharper pictures (about 720 px) for the big cards on screen, as data links. ownIds = pieces with team photos (their first photo is used). */
  function photoMids(ids, ownIds) {
    ids = (Array.isArray(ids) ? ids : []).slice(0, 12).map(String); if (!ids.length) return {};
    var all = keep_(), own = {}, fid = {}, out = {}, tok = ScriptApp.getOAuthToken(), auth = { Authorization: 'Bearer ' + tok };
    (Array.isArray(ownIds) ? ownIds : []).forEach(function (i) { own[String(i)] = 1; });
    if (Object.keys(own).length) rows_().forEach(function (r) { var i = String(r.id); if (own[i]) { var f = String(r.photos || '').split(',').filter(String)[0]; if (f) fid[i] = f; } });
    ids.forEach(function (i) { if (!fid[i] && all[i]) fid[i] = all[i][0]; });
    var list = ids.filter(function (i) { return fid[i]; }); if (!list.length) return out;
    var links = {};
    UrlFetchApp.fetchAll(list.map(function (i) { return { url: 'https://www.googleapis.com/drive/v3/files/' + fid[i] + '?fields=thumbnailLink', headers: auth, muteHttpExceptions: true }; }))
      .forEach(function (r, n) { if (r.getResponseCode() !== 200) return; var l = JSON.parse(r.getContentText()).thumbnailLink; if (l) links[list[n]] = l.replace(/=s\d+[^=]*$/, '=s720'); });
    list = list.filter(function (i) { return links[i]; }); if (!list.length) return out;
    UrlFetchApp.fetchAll(list.map(function (i) { return { url: links[i], headers: auth, muteHttpExceptions: true }; }))
      .forEach(function (r, n) { var b = r.getBlob(), t = b.getContentType() || ''; if (r.getResponseCode() === 200 && /^image\//.test(t)) out[list[n]] = 'data:' + t + ';base64,' + Utilities.base64Encode(b.getBytes()); });
    return out;
  }

  /* ---- our own copy of every Unvault photo ----
     Unvault's photo links stop working 7 days after each export, so the W&W Sale page downloads every photo while its
     link works, makes it smaller and sends it here. Kept in a private Drive folder ("Unvault photos"); clients only get
     them through this server, after the same link + PIN check as before.
     Tab "Photos" of the sale sheet: id, big (Drive file), pack (Drive file with the small card pictures of that batch), src, at. */
  var PCOLS = ['id', 'big', 'pack', 'src', 'at'];
  /** When a signed link stops working (ms), or 0 when it has no end date. */
  function exp_(u) {
    var m = /[?&]token=[^.&]+\.([^.&]+)\./.exec(String(u || '')); if (!m) return 0;
    try { return Number(JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(m[1] + '==='.slice((m[1].length + 3) % 4))).getDataAsString()).exp) * 1000 || 0; } catch (e) { return 0; }
  }
  function live_(u) { u = String(u || ''); if (!/^https:\/\//.test(u)) return false; var x = exp_(u); return !x || x > Date.now() + 60000; }
  /** The photo itself, whatever link it came with (each export gives the same photo a new link). */
  function src_(u) { return String(u || '').split('?')[0].slice(-300); }
  function keepSheet_() {
    var ss = ss_(), sh = ss.getSheetByName('Photos');
    if (!sh) { sh = ss.insertSheet('Photos'); sh.appendRow(PCOLS); sh.setFrozenRows(1); }
    return sh;
  }
  /** Saved copies by piece id: { id: [big, pack, src] }. A later row for the same piece wins. */
  function keep_() {
    var k = 'sale_keep_' + (CV.get('sale_kver') || '0'), hit = bigGet_(k); if (hit) return JSON.parse(hit);
    var sh = keepSheet_(), n = sh.getLastRow() - 1, out = {};
    if (n > 0) sh.getRange(2, 1, n, 4).getValues().forEach(function (r) { out[String(r[0])] = [String(r[1]), String(r[2]), String(r[3])]; });
    bigPut_(k, JSON.stringify(out), 21600); return out;
  }
  function keepFolder_() {
    var id = P.getProperty('sale.PHFOLDER'); if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
    var f = folder_().createFolder('Unvault photos'); P.setProperty('sale.PHFOLDER', f.getId()); return f;
  }
  /** Small card pictures of these pieces, as data links. */
  function smalls_(ids) {
    var all = keep_(), packs = {}, want = {}, out = {};
    ids.forEach(function (i) { i = String(i); if (all[i]) { want[i] = all[i][1]; packs[all[i][1]] = 1; } });
    var list = Object.keys(packs); if (!list.length) return out;
    var tok = ScriptApp.getOAuthToken(), res = [];
    try {
      res = UrlFetchApp.fetchAll(list.map(function (f) {
        return { url: 'https://www.googleapis.com/drive/v3/files/' + f + '?alt=media', headers: { Authorization: 'Bearer ' + tok }, muteHttpExceptions: true };
      }));
    } catch (e) {}
    list.forEach(function (f, n) {
      var t = '';
      if (res[n] && res[n].getResponseCode() === 200) t = res[n].getContentText();
      else { try { t = DriveApp.getFileById(f).getBlob().getDataAsString(); } catch (e) {} }
      t.split('\n').forEach(function (l) { var c = l.indexOf('\t'), i = l.slice(0, c); if (c > 0 && want[i] === f) out[i] = 'data:image/jpeg;base64,' + l.slice(c + 1); });
    });
    return out;
  }
  function big_(id) { var k = keep_()[String(id)]; if (!k) return null; return { b64: Utilities.base64Encode(DriveApp.getFileById(k[0]).getBlob().getBytes()), mime: 'image/jpeg' }; }
  function kept_(r, all) { var k = all[String(r.id)]; return !!k && k[2] === src_(r.photo); }
  /** How many photos are saved, can be saved now, or have a link that already stopped working. */
  function photoStatus() {
    var ck = 'sale_phst_' + ver_() + '_' + (CV.get('sale_kver') || '0'), hit = CV.get(ck); if (hit) return JSON.parse(hit);
    var all = keep_(), o = { total: 0, saved: 0, ready: 0, expired: 0 };
    rows_().forEach(function (r) { if (!r.photo) return; o.total++; if (kept_(r, all)) o.saved++; else if (live_(r.photo)) o.ready++; else if (all[String(r.id)]) o.saved++; else o.expired++; });
    CV.put(ck, JSON.stringify(o), 3600); return o;
  }
  /** The next photos to save, newest pieces first. skip = pieces that failed in this run. */
  function photoTodo(skip) {
    var all = keep_(), no = {}, out = []; (Array.isArray(skip) ? skip : []).forEach(function (i) { no[String(i)] = 1; });
    var rows = rows_();
    for (var i = rows.length - 1; i >= 0 && out.length < 400; i--) { var r = rows[i]; if (r.photo && !no[String(r.id)] && !kept_(r, all) && live_(r.photo)) out.push({ id: String(r.id), u: String(r.photo), s: src_(r.photo) }); }
    var room = null; try { room = DriveApp.getStorageLimit() - DriveApp.getStorageUsed(); } catch (e) {}
    if (out.length && room != null && room > -1 && room < 500 * 1024 * 1024) throw new Error('Google Drive is almost full. Free some space, then save the photos again.');
    return out;
  }
  /** The original photo, for when the browser is not allowed to read it straight from Unvault. */
  function photoPull(id) {
    var r = find_(id); if (!live_(r.photo)) throw new Error('That photo link has expired.');
    var res = UrlFetchApp.fetch(String(r.photo), { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new Error('Photo not available (' + res.getResponseCode() + ').');
    var b = res.getBlob(); return { b64: Utilities.base64Encode(b.getBytes()), mime: b.getContentType() || 'image/jpeg' };
  }
  /** Saves up to 10 photos: list of { id, s: source, b: big jpeg, t: small jpeg } (base64). Returns the ids that were saved. */
  function photoKeep(list) {
    var ok = /^[A-Za-z0-9+\/]+=*$/;
    list = (Array.isArray(list) ? list : []).slice(0, 10).filter(function (x) {
      return x && /^[^\t\r\n]{1,80}$/.test(String(x.id)) && ok.test(String(x.b)) && ok.test(String(x.t)) && x.b.length < 6e6 && x.t.length < 1e5; });
    if (!list.length) throw new Error('No photo to save.');
    var fol = keepFolder_().getId(), tok = ScriptApp.getOAuthToken(), stamp = Date.now();
    function req(name, mime, b64) {
      return { url: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', method: 'post', muteHttpExceptions: true,
        contentType: 'multipart/related; boundary=jrph', headers: { Authorization: 'Bearer ' + tok },
        payload: '--jrph\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify({ name: name, parents: [fol] }) +
          '\r\n--jrph\r\nContent-Type: ' + mime + '\r\nContent-Transfer-Encoding: base64\r\n\r\n' + b64 + '\r\n--jrph--' };
    }
    var reqs = [req('cards-' + stamp + '.txt', 'text/plain', Utilities.base64Encode(list.map(function (x) { return x.id + '\t' + x.t; }).join('\n')))]
      .concat(list.map(function (x) { return req(x.id + '.jpg', 'image/jpeg', x.b); }));
    var ids = reqs.map(function () { return ''; });
    for (var go = 0; go < 3 && ids.indexOf('') >= 0; go++) {          // Drive sometimes asks to slow down: try those again
      if (go) Utilities.sleep(go * 2000);
      var idx = []; ids.forEach(function (v, n) { if (!v) idx.push(n); });
      UrlFetchApp.fetchAll(idx.map(function (n) { return reqs[n]; })).forEach(function (r, j) { if (r.getResponseCode() === 200) ids[idx[j]] = JSON.parse(r.getContentText()).id; });
    }
    if (!ids[0]) throw new Error('Google Drive did not take the photos. Try again in a minute.');
    var add = []; list.forEach(function (x, n) { if (ids[n + 1]) add.push([String(x.id), ids[n + 1], ids[0], String(x.s || '').slice(-300), now_()]); });
    if (add.length) {
      var l = LockService.getUserLock(); if (!l.tryLock(30000)) throw new Error('Busy saving another change. Try again in a few seconds.');
      try {
        var sh = keepSheet_(), at = sh.getLastRow() + 1;
        if (at + add.length > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 500);
        sh.getRange(at, 1, add.length, 1).setNumberFormat('@'); sh.getRange(at, 1, add.length, PCOLS.length).setValues(add); SpreadsheetApp.flush();
        CV.put('sale_kver', String(Date.now()), 21600);
      } finally { l.releaseLock(); }
    }
    return add.map(function (a) { return a[0]; });
  }
  /** Photos-only upload: takes fresh photo links from an Unvault export for pieces already on the list.
   *  Changes nothing else: no prices, no offers, no paths, and no new pieces. */
  function photoLinks(text) {
    var t = parseCsv_(text), H = (t[0] || []).map(function (h) { return String(h).trim().toLowerCase(); });
    function at(n) { return H.indexOf(n); }
    var cs = at('slug'), co = at('order short id'), cn = at('item name'), cp = at('item photo');
    if (cp < 0 || (cs < 0 && (co < 0 || cn < 0))) throw new Error('That file has no photos in it. It needs the Item Photo column, and Slug or Order Short ID + Item Name.');
    function val(r, i) { return i < 0 ? '' : String(r[i] == null ? '' : r[i]).trim(); }
    var out = { matched: 0, dead: 0 };
    lock_(function () {
      var rows = rows_(), bySlug = {}, byKey = {}, used = {};
      rows.forEach(function (r) {
        if (r.slug) bySlug[String(r.slug)] = r; else { var k = String(r.order).toUpperCase() + '|' + String(r.name).trim().toLowerCase(); (byKey[k] = byKey[k] || []).push(r); }
        if (!bySlug[String(r.id)]) bySlug[String(r.id)] = r;
      });
      t.slice(1).forEach(function (r) {
        var u = val(r, cp).slice(0, 1500); if (!/^https:\/\//.test(u)) return;
        var x = bySlug[val(r, cs)];
        if (!x) x = (byKey[val(r, co).toUpperCase() + '|' + String(labFix_(val(r, cn))).toLowerCase()] || []).filter(function (c) { return !used[c.id]; })[0];
        if (!x) return;
        if (!live_(u)) { out.dead++; return; }
        used[x.id] = 1; x.photo = u; out.matched++;
      });
      if (out.matched) items_().getRange(2, COLS.indexOf('photo') + 1, rows.length, 1).setValues(rows.map(function (r) { return [r.photo || '']; }));
    });
    out.status = photoStatus();
    return out;
  }
  /** When the markup changes, re-price every piece whose price still follows the old rule (hand-typed prices are kept). */
  /** Unvault timestamps ("2026-11-02T15:50:05+00:00" or "8/14/2026") → a Date (empty if none). */
  function when_(v) { v = String(v || '').trim(); if (!v) return ''; var d = new Date(v.replace(/\.\d+/, '')); return isNaN(d.getTime()) ? v : d; }
  /** Unvault distribution stage → list name on the page ("To Sort" pieces are not yet in sort). */
  function stagePath_(st) { return /to sort/i.test(String(st || '')) ? 'To sort' : 'Distribution'; }
  /** Trade price: Actual Unvault Offer + 10%; Item Value + 10% only when Unvault made no offer. */
  function priceOf_(o) {
    if (num_(o.dealer) > 0) return Math.round(num_(o.dealer));          // P4 (Jupiter Rain stock): Uploadify dealer price
    var b = num_(o.offer) || num_(o.itemValue); return b > 0 ? Math.round(b * MARKUP) : '';
  }
  var RULE = 'offer+10';
  function reprice_() {
    if (P.getProperty('sale.PRICE_RULE') === RULE) return;
    lock_(function () {
      var rows = rows_(), n = 0;
      rows.forEach(function (r) { if (r.status === 'sold' || r.status === 'live') return; var p = priceOf_(r); if (p !== '' && p !== num_(r.price)) { r.price = p; n++; } });
      if (n) items_().getRange(2, 1, rows.length, COLS.length).setValues(rows.map(function (r) { return COLS.map(function (c) { return r[c] == null ? '' : r[c]; }); }));
      P.setProperty('sale.PRICE_RULE', RULE);
    });
  }
  function boot() {
    reprice_();
    var k = 'sale_boot_' + ver_() + '_' + Math.floor(Date.now() / 300000), hit = bigGet_(k), c;   // 5-minute buckets keep the "hours left" counters fresh
    if (hit) c = JSON.parse(hit);
    else {
      var rows = rows_();
      c = { all: rows.map(lite_).reverse(), waiting: rows.filter(function (r) { return r.status === 'live' && !r.emailedAt; }).length };
      bigPut_(k, JSON.stringify(c), 600);
    }
    var all = c.all, waiting = c.waiting, today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    return { me: JR__name, rates: rates_(), items: all, karan: karan_(), dealers: karan_() ? dealers_().length : null,
             dealerList: karan_() ? setting_('dealers') : '', emailWaiting: waiting, markup: MARKUP, days: DAYS,
             today: today, quota: karan_() ? quota_() : null };
  }

  /* ---- Unvault CSV ---- */
  function parseCsv_(text) {
    text = String(text || '').replace(/^﻿/, '');
    var out = [], row = [], cur = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; continue; }
      if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur); out.push(row); }
    return out.filter(function (r) { return r.some(function (c) { return String(c).trim(); }); });
  }
  var lastEnriched_ = 0, lastPathMsg_ = '';
  /** Unvault path export (Path, Sell Order, Sorted Date, Item Name): sets each listed piece's path, matched by order + item name.
   *  Pieces not in the file keep whatever path they have. Only the path changes. */
  function pathRows_(t, col) {
    var ex = rows_(), byOrd = {}, used = {}, set = 0, same = 0, miss = 0;
    function nz(v) { return String(v || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
    function nl(v) { return nz(v).replace(/lab(created|grown)/g, ''); }
    ex.forEach(function (r) { var o = String(r.order || '').toUpperCase(); if (o) (byOrd[o] = byOrd[o] || []).push(r); });
    t.slice(1).forEach(function (row) {
      var p = col(row, 'Path').toUpperCase(), o = col(row, 'Sell Order').toUpperCase(), k = nz(col(row, 'Item Name')), k2 = nl(col(row, 'Item Name'));
      if (!/^P[1-4]$/.test(p) || !o || !k) return;
      var c = (byOrd[o] || []).filter(function (x) { return !used[x.id] && (nz(x.name).indexOf(k) === 0 || nl(x.name).indexOf(k2) === 0 || (x.title && nz(x.title).indexOf(k) === 0)); })[0];
      if (!c) { miss++; return; }
      used[c.id] = 1;
      if (c.selPath === p) { same++; return; }
      c.selPath = p; c._dirty = 1; set++;
    });
    if (set) { var vals = ex.map(function (r) { return COLS.map(function (c) { return r[c] == null ? '' : r[c]; }); }); items_().getRange(2, 1, vals.length, COLS.length).setValues(vals); }
    lastPathMsg_ = 'Paths: ' + set + ' piece' + (set === 1 ? '' : 's') + ' updated' + (same ? ', ' + same + ' already right' : '') + (miss ? ', ' + miss + ' not found on the sale list' : '') + '.';
    return 0;
  }
  function cat_(name) {
    var n = String(name || '').toLowerCase();
    if (/earring|stud|hoop|huggie/.test(n)) return 'Earrings';
    if (/bracelet|bangle/.test(n)) return 'Bracelet';
    if (/necklace|pendant|chain|choker|locket/.test(n)) return 'Necklace';
    if (/watch/.test(n)) return 'Watch';
    if (/brooch|pin\b/.test(n)) return 'Brooch';
    if (/ring|band|bridal|wedding set|engagement|solitaire/.test(n)) return 'Ring';
    return 'Other';
  }
  function addCsv_(text, source) {
    var t = parseCsv_(text); if (t.length < 2) return 0;
    return lock_(function () { return addRows_(t, source); });
  }
  function addRows_(t, source) {
    var H = t[0].map(function (h) { return String(h).trim().toLowerCase(); });
    function col(r, name) { var i = H.indexOf(name.toLowerCase()); return i < 0 ? '' : String(r[i] || '').trim(); }
    var sortFile = H.indexOf('auth value (usd)') >= 0 && H.indexOf('photos (app link)') >= 0;   // "Orders Sort In Progress – All Items" export
    var uplFile = H.indexOf('uploadify sku') >= 0;
    if (H.indexOf('path') >= 0 && H.indexOf('sell order') >= 0 && H.indexOf('item name') >= 0 && H.indexOf('slug') < 0) return pathRows_(t, col);   // Unvault "Sort In Progress Items P1–P4" export
    var offerFile = !uplFile && H.indexOf('slug') >= 0 && (H.indexOf('actual unvault offer') >= 0 || H.indexOf('uploadify dealer price') >= 0) && H.indexOf('item name') < 0;   // Slug + offer / order / sort / dealer price                                               // P4 pieces taken from Uploadify (Jupiter Rain stock)
    if (!sortFile && !uplFile && !offerFile && (H.indexOf('slug') < 0 || H.indexOf('item value') < 0)) throw new Error('That file is not an Unvault item list (needs Slug + Item Value, or Auth Value + Photos link).');
    var existing = rows_(), have = {}; existing.forEach(function (r) { have[String(r.id)] = 1; });
    var distFile = H.indexOf('distribution stage') >= 0;   // big "distribution in progress" export: only adds photos/refs to pieces already listed
    var byKey = {}; existing.forEach(function (r) { var k = String(r.order).toUpperCase() + '|' + String(r.name).trim().toLowerCase(); (byKey[k] = byKey[k] || []).push(r); });
    var enriched = 0, slugHave = {}; existing.forEach(function (r) { if (r.slug) slugHave[String(r.slug)] = 1; });
    var add = [];
    var bySlug = {}; existing.forEach(function (r) { if (r.slug) bySlug[String(r.slug)] = r; bySlug[String(r.id)] = bySlug[String(r.id)] || r; });
    t.slice(1).forEach(function (r) {
      if (offerFile) {
        var os = col(r, 'Slug'), ov = num_(col(r, 'Actual Unvault Offer')), ox = bySlug[os];
        if (!ox) return;
        if (ov > 0) { ox.offer = ov; if (ox.status !== 'sold' && ox.status !== 'live') ox.price = priceOf_(ox); }
        if (col(r, 'Order Short ID')) ox.order = col(r, 'Order Short ID');
        if (col(r, 'Sort In Progress At')) ox.sortAt = when_(col(r, 'Sort In Progress At'));
        if (col(r, 'JR PO Number')) ox.po = col(r, 'JR PO Number');
        var dp = num_(col(r, 'Uploadify Dealer Price')); if (dp > 0) { ox.dealer = dp; if (ox.status !== 'sold' && ox.status !== 'live') ox.price = priceOf_(ox); }
        if (/^(sold|on memo)$/i.test(col(r, 'Uploadify Status')) && ox.status !== 'sold' && ox.status !== 'live') { ox.status = 'pass'; ox.note = 'Uploadify: ' + col(r, 'Uploadify Status'); }
        ox._dirty = 1; enriched++; return;
      }
      if (uplFile) {
        var sku = col(r, 'Uploadify SKU'); if (!sku) return;
        var f = { name: col(r, 'Title'), title: col(r, 'Title'), metal: col(r, 'Metal'), karat: col(r, 'Karat'), gross: num_(col(r, 'Gross Weight')) || '', stones: col(r, 'Stones'),
                  itemValue: num_(col(r, 'Item Value')), offer: num_(col(r, 'Actual Unvault Offer')), category: col(r, 'Category'), path: col(r, 'Path') || 'P4',
                  photo: col(r, 'Photo').slice(0, 1500), gallery: col(r, 'Gallery').slice(0, 45000), desc: col(r, 'Description').slice(0, 5000) };
        f.price = priceOf_(f); if (!f.offer) delete f.offer;
        var old = bySlug[sku];
        if (old) { Object.keys(f).forEach(function (k) { if (f[k] !== '' && f[k] != null) old[k] = f[k]; }); old._dirty = 1; enriched++; return; }
        if (have[sku]) return; have[sku] = 1;
        f.id = sku; f.slug = sku; f.order = ''; f.added = now_(); f.source = source; f.status = 'new'; f.updated = now_(); f.offer = '';
        add.push(COLS.map(function (c) { return f[c] == null ? '' : f[c]; }));
        return;
      }
      if (sortFile) {
        var link = col(r, 'Photos (app link)'), u = (link.match(/jewelry\/([0-9a-f]{4,})/i) || [])[1] || '';
        var sid = (col(r, 'Order') + '-' + u.slice(0, 4)).toUpperCase(); if (!u || have[sid]) return; have[sid] = 1;
        var av = num_(col(r, 'Auth Value (USD)')) || num_(col(r, 'Offer (USD)')), kt = col(r, 'Karat'), mt = col(r, 'Metal');
        if (/^(unknown|other)$/i.test(kt)) kt = ''; if (/^(unknown|other)$/i.test(mt)) mt = '';
        // Customer column is deliberately NOT read.
        add.push(COLS.map(function (c) {
          return ({ id: sid, order: col(r, 'Order'), added: now_(), source: source, name: col(r, 'Item'), metal: mt.replace(/-/g, ' ').toLowerCase(),
                    karat: kt, gross: num_(col(r, 'Weight (g)')) || '', net: '', stones: '', itemValue: av, offer: num_(col(r, 'Offer (USD)')),
                    price: priceOf_({ offer: num_(col(r, 'Offer (USD)')), itemValue: av }), status: 'new', updated: now_(), link: link, path: col(r, 'Path'), category: col(r, 'Category') })[c];
        }).map(function (v) { return v == null ? '' : v; }));
        return;
      }
      var id = col(r, 'Slug'), cands = byKey[col(r, 'Order Short ID').toUpperCase() + '|' + col(r, 'Item Name').toLowerCase()] || [];
      var ex = cands.filter(function (c) { return c.slug === id; })[0] || cands.filter(function (c) { return !c._dirty && !c.slug; })[0] || cands.filter(function (c) { return !c._dirty; })[0];
      if (ex) {                                    // same piece already on the list (e.g. from the sort master): add photo, Unvault ref, stones
        var ph = col(r, 'Item Photo'); if (/^https:\/\//.test(ph)) ex.photo = ph.slice(0, 1500);
        if (id) ex.slug = id;
        if (col(r, 'Net Weight')) ex.net = col(r, 'Net Weight');
        if (col(r, 'Sort In Progress At')) ex.sortAt = when_(col(r, 'Sort In Progress At'));
        if (distFile && col(r, 'Distribution Stage') && (ex.path === 'Distribution' || ex.path === 'To sort')) ex.path = stagePath_(col(r, 'Distribution Stage'));
        var of0 = num_(col(r, 'Actual Unvault Offer')); if (of0 > 0) { ex.offer = of0; if (ex.status !== 'sold' && ex.status !== 'live') ex.price = priceOf_(ex); }
        if (!ex.stones) { var st0 = []; for (var s0 = 1; s0 <= 6; s0++) { var t0 = col(r, 'Stone ' + s0 + ' Type'); if (t0) { var c0 = col(r, 'Stone ' + s0 + ' Total Carat'), o0 = col(r, 'Stone ' + s0 + ' Origin'); st0.push([o0, t0].filter(String).join(' ') + (c0 ? ' ' + c0 + ' ct' : '')); } } ex.stones = st0.join('; '); }
        ex._dirty = 1; enriched++; return;
      }
      if (!id || have[id] || slugHave[id]) return; have[id] = 1; slugHave[id] = 1;
      var stones = [];
      for (var s = 1; s <= 4; s++) {
        var ty = col(r, 'Stone ' + s + ' Type'); if (!ty) continue;
        var ct = col(r, 'Stone ' + s + ' Total Carat'), og = col(r, 'Stone ' + s + ' Origin'), nt = col(r, 'Stone ' + s + ' Notes');
        stones.push([og, ty].filter(String).join(' ') + (ct ? ' ' + ct + ' ct' : '') + (nt ? ' (' + nt + ')' : ''));
      }
      var iv = num_(col(r, 'Item Value'));
      // Seller name / email columns are deliberately NOT read.
      add.push(COLS.map(function (c) {
        return ({ id: id, order: col(r, 'Order Short ID'), added: now_(), source: source, name: col(r, 'Item Name'),
                  metal: col(r, 'Metal Type'), karat: col(r, 'Purity/Karat'), gross: col(r, 'Gross Weight'), net: col(r, 'Net Weight'),
                  stones: stones.join('; '), itemValue: iv, offer: num_(col(r, 'Actual Unvault Offer')),
                  price: priceOf_({ offer: num_(col(r, 'Actual Unvault Offer')), itemValue: iv }), status: 'new', updated: now_(), slug: id, category: cat_(col(r, 'Item Name')), path: distFile ? stagePath_(col(r, 'Distribution Stage')) : '', sortAt: when_(col(r, 'Sort In Progress At')), photo: (/^https:\/\//.test(col(r, 'Item Photo')) ? col(r, 'Item Photo').slice(0, 1500) : '') })[c];
      }).map(function (v) { return v == null ? '' : v; }));
    });
    if (enriched) {                                // one write for all updated rows
      var sh = items_(), vals = existing.map(function (r) { return COLS.map(function (c) { return r[c] == null ? '' : r[c]; }); });
      sh.getRange(2, 1, vals.length, COLS.length).setValues(vals);
    }
    if (add.length) items_().getRange(items_().getLastRow() + 1, 1, add.length, COLS.length).setValues(add);
    lastEnriched_ = enriched;
    return add.length;
  }
  /** Reads Unvault's emailed CSVs (last 30 days) that were not imported before. */
  function importGmail() {
    return (function () {
      var done = JSON.parse(setting_('imported') || '[]'), n = 0, files = 0, threads;
      try { threads = GmailApp.search('from:' + FROM + ' has:attachment filename:csv newer_than:30d', 0, 30); }
      catch (e) { throw new Error('Reading Unvault\'s emails is not switched on yet. Use "Upload master" for now.'); }
      threads.forEach(function (th) {
        th.getMessages().forEach(function (m) {
          if (m.getFrom().toLowerCase().indexOf(FROM) < 0 || done.indexOf(m.getId()) >= 0) return;
          m.getAttachments().forEach(function (a) {
            if (!/\.csv$/i.test(a.getName())) return;
            files++; n += addCsv_(a.getDataAsString('UTF-8'), 'Email ' + fmt_(m.getDate(), 'MMM d') + ': ' + a.getName());
          });
          done.push(m.getId());
        });
      });
      lock_(function () { setting_('imported', JSON.stringify(done.slice(-500))); });
      var b = boot(); b.msg = files ? n + ' new piece' + (n === 1 ? '' : 's') + ' added from ' + files + ' Unvault file' + (files === 1 ? '' : 's') + '.' : 'No new Unvault lists in email.';
      return b;
    })();
  }
  function importCsv(text, fileName) {
    lastEnriched_ = 0; lastPathMsg_ = '';
    var n = addCsv_(text, 'Upload: ' + txt_(fileName, 80)), b = boot(), m = [];
    if (lastPathMsg_) { b.msg = lastPathMsg_; return b; }
    if (n) m.push(n + ' new piece' + (n === 1 ? '' : 's') + ' added to the master list');
    if (lastEnriched_) m.push('photos and Unvault refs updated on ' + lastEnriched_ + ' piece' + (lastEnriched_ === 1 ? '' : 's') + ' already on the list');
    b.msg = m.length ? m.join('; ') + '.' : 'Nothing new: everything in that file is already on the list.'; return b;
  }

  /* ---- picking and editing ---- */
  function pick(id, on) {
    return lock_(function () {
      var r = find_(id); if (r.status === 'live' || r.status === 'sold') throw new Error('That piece is already posted.');
      if (on !== 'pass') holdCheck_(r);
      r.status = on === 'pass' ? 'pass' : on ? 'pick' : 'new'; write_(r); return pub_(r);
    });
  }
  /** Hidden new pieces reach clients only when Karan says so. */
  function holdCheck_(r) { if (r.status === 'hold' && !karan_()) throw new Error('This piece is still hidden from clients. Only Karan can show it.'); }
  /** Karan: move hidden new pieces to Master (clients see a piece only once it is in Selected). ids = [] means all of them. */
  function release(ids) {
    if (!karan_()) throw new Error('Only Karan can move new pieces to Master.');
    var want = null, n = 0; if (Array.isArray(ids) && ids.length) { want = {}; ids.forEach(function (i) { want[String(i)] = 1; }); }
    lock_(function () {
      var rows = rows_(); rows.forEach(function (r) { if (r.status === 'hold' && (!want || want[String(r.id)])) { r.status = 'new'; n++; } });
      if (n) items_().getRange(2, COLS.indexOf('status') + 1, rows.length, 1).setValues(rows.map(function (r) { return [r.status || '']; }));
    });
    var b = boot(); b.msg = n + ' piece' + (n === 1 ? '' : 's') + ' moved to Master.'; return b;
  }
  /* ---- Hide what is out on memo or sold in Uploadify (Karan's button, Dec 25 2026) ----
   * Uploadify has no feed, so Claude reads its products, invoices and memos in the office Chrome and sends the whole
   * picture here through the sync-key route (uploadifyRead). It is kept in the "Uploadify out" tab, without customer names.
   * Pieces are matched by SKU, including SKUs typed into the text of NON-STOCK lines ("AF1706_key", "Gold Hoops AX2153").
   * Nothing changes until Karan presses the button (memoCheck(true)). Matched pieces go to "Not selling", which no client page shows. */
  var OUT_TAB = 'Uploadify out', OUT_NOTE = 'Uploadify check: ';
  function up_(v) { return String(v == null ? '' : v).trim().toUpperCase(); }
  /** SKUs in a typed line. have = SKUs on the W&W list. hits: on the list; other: a SKU that isn't; odd: looks like a SKU but mistyped. */
  function skusIn_(text, have) {
    var o = { hits: [], other: [], odd: [] }, tk = up_(text).replace(/[^A-Z0-9-]+/g, ' ').trim().split(/ +/);
    function add(k, v) { if (o[k].indexOf(v) < 0) o[k].push(v); }
    tk.forEach(function (t, n) {
      if (have[t]) return add('hits', t);
      t.split('-').forEach(function (x) {
        if (have[x]) add('hits', x);
        else if (/^(PT|AU|AG)\d{3}$/.test(x)) return;                                    // metal stamps, not SKUs
        else if (/^[A-Z]{2}\d{4}$|^(UN|VN|N)\d{3}$|^16\d{5}$/.test(x)) add('other', x);
        else if (/^[A-Z]{1,4}\d{3,6}$/.test(x)) add('odd', x);
      });
      if (/^[A-Z]{2}$/.test(t) && /^\d{4}$/.test(tk[n + 1] || '') && have[t + tk[n + 1]]) add('odd', t + ' ' + tk[n + 1]);   // "AT 1500" may be a price
    });
    return o;
  }
  /** Listed SKUs one typing slip away (an extra letter or digit, or a space). */
  function near_(code, have) {
    var c = code.replace(/ /g, ''), out = have[c] ? [c] : [];
    for (var i = 0; i < c.length; i++) { var x = c.slice(0, i) + c.slice(i + 1); if (have[x] && out.indexOf(x) < 0) out.push(x); }
    return out;
  }
  /** rows = W&W pieces, lines = [type, no, date, item id, text, status]. Pure: decides, changes nothing. */
  function outPlan_(rows, lines) {
    var have = {}, seen = {}, prod = {}, plan = { out: {}, odd: [], noSku: [], other: 0, checked: 0 }, other = {};
    rows.forEach(function (r) { [up_(r.id), up_(r.slug)].forEach(function (k) { if (k) have[k] = r; }); });
    function see(k) { return seen[k] = seen[k] || { inv: 0, sold: null, memo: null, memoSold: null }; }
    lines.forEach(function (l) {
      var type = String(l[0]), id = up_(l[3]), st = up_(l[5]), isOut = st !== 'RETURNED', doc = type + ' ' + l[1], ks;
      if (type === 'Product') { if (have[id] && (st === 'SOLD' || st === 'ON MEMO')) prod[id] = st === 'SOLD' ? 'Sold' : 'On memo'; return; }
      plan.checked++;
      if (!/^NON[- ]?STOCK/.test(id) && id) ks = have[id] ? [id] : [];
      else {
        var f = skusIn_(l[4], have); ks = f.hits;
        if (isOut) {
          var x = { doc: doc, date: String(l[2]), text: txt_(l[4], 90), st: st === 'ON MEMO' ? 'On memo' : 'Sold' };
          f.other.forEach(function (k) { other[k] = 1; });
          if (f.odd.length) { x.maybe = []; f.odd.forEach(function (c) { near_(c, have).forEach(function (k) { x.maybe.push({ sku: k, name: txt_(have[k].title || have[k].name, 60), shown: catShown_(have[k]) }); }); }); plan.odd.push(x); }
          else if (!ks.length && !f.other.length) plan.noSku.push(x);
        }
      }
      ks.forEach(function (k) {
        var s = see(k);
        if (type === 'Invoice') { s.inv++; if (isOut) s.sold = doc; }
        else if (st === 'ON MEMO') s.memo = doc;
        else if (isOut) s.memoSold = doc;                                               // sold from a memo: the invoice, when there is one, says if it came back
      });
    });
    Object.keys(prod).forEach(function (k) { see(k); });
    Object.keys(seen).forEach(function (k) {
      var s = seen[k], why = s.sold ? 'Sold, ' + s.sold : s.memo ? 'On memo, ' + s.memo : s.memoSold && !s.inv ? 'Sold, ' + s.memoSold : prod[k] || '', id = String(have[k].id);
      if (why && !plan.out[id]) plan.out[id] = why;
    });
    plan.other = Object.keys(other).length;
    function late(a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }
    plan.odd.sort(late); plan.noSku.sort(late);
    return plan;
  }
  function shown_(r) { return catOpen_(r); }   // for sale: Master, Selected or Live (all are checked against Uploadify)
  function outLines_() {
    var sh = ss_().getSheetByName(OUT_TAB), n = sh ? sh.getLastRow() - 1 : 0;
    return n > 0 ? sh.getRange(2, 1, n, 6).getDisplayValues() : [];
  }
  /** Sync-key route: the complete, fresh reading of Uploadify. A partial reading is refused, so the last good one stays. */
  function uploadifyRead(d) {
    d = d || {}; var docs = Number(d.docs) || 0, lines = Array.isArray(d.lines) ? d.lines : [], prods = Array.isArray(d.products) ? d.products : [];
    var last = JSON.parse(setting_('uplRead') || '{}');
    if (Number(d.failed)) throw new Error(d.failed + ' documents could not be read. Nothing was saved.');
    if (!docs || !lines.length || !prods.length) throw new Error('That reading is empty. Nothing was saved.');
    if (docs < (last.docs || 0) * 0.95 || prods.length < (last.products || 0) * 0.8) throw new Error('That reading is much smaller than the last one (' + docs + ' documents, ' + prods.length + ' products). Nothing was saved.');
    var rows = lines.map(function (l) { return [l[0] === 'memo' ? 'Memo' : 'Invoice', txt_(l[1], 30), txt_(l[2], 20), txt_(l[3], 60), txt_(l[4], 300).replace(/^[=+]+/, ''), txt_(l[5], 30)]; })
      .concat(prods.map(function (p) { return ['Product', '', '', txt_(p[0], 60), '', txt_(p[1], 30)]; }));
    var at = Date.now();
    lock_(function () {
      var ss = ss_(), sh = ss.getSheetByName(OUT_TAB) || ss.insertSheet(OUT_TAB);
      if (sh.getMaxRows() < rows.length + 1) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
      sh.getRange(1, 1, sh.getMaxRows(), 6).clearContent().setNumberFormat('@');         // plain text: "1/2" must not become a date
      sh.getRange(1, 1, rows.length + 1, 6).setValues([['type', 'no', 'date', 'item', 'text', 'status']].concat(rows));
      setting_('uplRead', JSON.stringify({ at: at, docs: docs, lines: lines.length, products: prods.length }));
    });
    return { saved: rows.length, at: at };
  }
  /** The button. go = true hides every match from clients (Karan only); anything else only reports. */
  function memoCheck(go) {
    go = go === true; if (go && !karan_()) throw new Error('Only Karan can hide these pieces.');
    return lock_(function () {
      var read = JSON.parse(setting_('uplRead') || '{}'), lines = outLines_();
      if (!read.at || lines.length !== read.lines + read.products) throw new Error('Uploadify has not been read yet, so nothing was checked.');
      var rows = rows_(), plan = outPlan_(rows, lines), hide = [], back = [], noSku = 0;
      rows.forEach(function (r) {
        var why = plan.out[String(r.id)], st = String(r.status || 'new'), mine = st === 'pass' && String(r.note).indexOf(OUT_NOTE) === 0;
        if (shown_(r) && !r.slug && !/^[A-Z]{2}\d{4}$/.test(up_(r.id))) noSku++;
        if (why && (shown_(r) || st === 'hold')) {
          hide.push({ id: String(r.id), sku: String(r.slug || r.id), name: txt_(r.title || r.name, 90), why: why, was: st });
          if (go) { var old = String(r.note || '').replace(/^Uploadify check: .*? \(was \w+\)(?: \| )?/, ''); r.note = OUT_NOTE + why + ' (was ' + st + ')' + (old ? ' | ' + old : ''); r.status = 'pass'; }
        } else if (mine && !why) back.push({ id: String(r.id), sku: String(r.slug || r.id), name: txt_(r.title || r.name, 90), why: String(r.note).slice(OUT_NOTE.length).split(' (was ')[0] });
      });
      if (go && hide.length) outSave_(rows);
      return { hidden: go, hide: hide, back: back, odd: plan.odd, noSku: plan.noSku, other: plan.other, checked: plan.checked, docs: read.docs, readAt: read.at, pieces: rows.length, piecesNoSku: noSku };
    });
  }
  function outSave_(rows) {                                                               // only these two columns, so prices, photos and posts are never touched
    ['status', 'note'].forEach(function (c) { items_().getRange(2, COLS.indexOf(c) + 1, rows.length, 1).setValues(rows.map(function (r) { return [r[c] == null ? '' : r[c]]; })); });
  }
  /** Karan: put pieces the button hid back where they were. */
  function memoUndo(ids) {
    if (!karan_()) throw new Error('Only Karan can show pieces to clients.');
    var want = {}, done = []; (Array.isArray(ids) ? ids : []).forEach(function (i) { want[String(i)] = 1; });
    lock_(function () {
      var rows = rows_(); rows.forEach(function (r) {
        var m = String(r.note).match(/^Uploadify check: .*? \(was (new|pick|live|hold)\)(?: \| ([\s\S]*))?$/);
        if (want[String(r.id)] && r.status === 'pass' && m) { r.status = m[1]; r.note = m[2] || ''; done.push(String(r.id)); }
      });
      if (done.length) outSave_(rows);
    });
    return done;
  }
  /** New pieces from Unvault's "to sort" and "in progress" exports. Added hidden from clients (status hold), at the usual price
   *  (Actual Unvault Offer + 10%). Pieces already on the list are left exactly as they are. "Completed" pieces are not added. */
  function addHidden(text, fileName) {
    var t = parseCsv_(text), H = (t[0] || []).map(function (h) { return String(h).trim().toLowerCase(); });
    function col(r, name) { var i = H.indexOf(name); return i < 0 ? '' : String(r[i] == null ? '' : r[i]).trim(); }
    if (['slug', 'item name', 'distribution stage'].some(function (c) { return H.indexOf(c) < 0; })) throw new Error('That file has no Slug, Item Name and Distribution Stage columns.');
    var add = [];
    lock_(function () {
      var have = {}, noSlug = {};
      rows_().forEach(function (r) { have[String(r.id)] = 1; if (r.slug) have[String(r.slug)] = 1; else noSlug[String(r.order).toUpperCase() + '|' + String(r.name).trim().toLowerCase()] = 1; });
      t.slice(1).forEach(function (r) {
        var id = col(r, 'slug'), st = col(r, 'distribution stage'), name = labFix_(col(r, 'item name'));
        if (!id || have[id] || !name || !/^(to sort|in progress)$/i.test(st) || noSlug[col(r, 'order short id').toUpperCase() + '|' + name.toLowerCase()]) return;
        have[id] = 1; var stones = [];
        for (var s = 1; s <= 6; s++) { var ty = col(r, 'stone ' + s + ' type'), ct = col(r, 'stone ' + s + ' total carat'); if (ty) stones.push([col(r, 'stone ' + s + ' origin'), ty].filter(String).join(' ') + (ct ? ' ' + ct + ' ct' : '')); }
        var iv = num_(col(r, 'item value')), of = num_(col(r, 'actual unvault offer')), ph = col(r, 'item photo');
        var o = { id: id, slug: id, order: col(r, 'order short id'), added: now_(), source: 'New: ' + txt_(fileName, 80), name: name, metal: col(r, 'metal type'), karat: col(r, 'purity/karat'), gross: col(r, 'gross weight'), net: col(r, 'net weight'),
                  stones: stones.join('; '), itemValue: iv, offer: of, price: priceOf_({ offer: of, itemValue: iv }), status: 'hold', updated: now_(), category: cat_(name), path: stagePath_(st), sortAt: when_(col(r, 'sort in progress at')), photo: /^https:\/\//.test(ph) ? ph.slice(0, 1500) : '' };
        add.push(COLS.map(function (c) { return o[c] == null ? '' : o[c]; }));
      });
      if (add.length) items_().getRange(items_().getLastRow() + 1, 1, add.length, COLS.length).setValues(add);
    });
    return { added: add.length, status: photoStatus() };
  }
  /** Tick several cards at once: on = true (Selected), 'pass' (Not selling) or false (back to Master). */
  function pickMany(ids, on) {
    ids = (Array.isArray(ids) ? ids : []).map(String); if (!ids.length) throw new Error('Tick at least one piece.');
    return lock_(function () {
      var sh = items_(), want = {}; ids.forEach(function (i) { want[i] = 1; });
      var st = on === 'pass' ? 'pass' : on ? 'pick' : 'new', n = 0;
      rows_().forEach(function (r) {
        if (!want[String(r.id)] || r.status === 'live' || r.status === 'sold') return;
        if (on !== 'pass') holdCheck_(r);
        r.status = st; write_(r); n++;
      });
      var b = boot(); b.msg = n + ' piece' + (n === 1 ? '' : 's') + (st === 'pick' ? ' moved to Selected.' : st === 'pass' ? ' marked Not selling.' : ' moved back to Master.'); return b;
    });
  }
  function save(id, f) {
    return lock_(function () {
      var r = find_(id); f = f || {};
      if (f.price != null) { var p = num_(f.price); if (p <= 0) throw new Error('Enter a price.'); r.price = Math.round(p); }
      if (f.title != null) r.title = txt_(f.title, 120);
      if (f.post != null) r.post = String(f.post).slice(0, 1500);
      if (f.note != null) r.note = txt_(f.note, 300);
      write_(r); return pub_(r);
    });
  }

  /* ---- photos (kept private in Drive; used for the email) ---- */
  /** Saves photos to the piece as soon as they are taken. opts.append keeps the earlier ones; opts.thumb = small square for the card. */
  function addPhotos(id, list, opts) {
    opts = opts || {};
    list = Array.isArray(list) ? list.slice(0, 10) : [];
    if (!list.length) throw new Error('Take at least one photo.');
    var r = find_(id), fol = folder_(), ids = [], stamp = Date.now();
    list.forEach(function (b64, i) {
      b64 = String(b64 || '').replace(/^data:image\/\w+;base64,/, '');
      if (b64.length > 20 * 1024 * 1024) throw new Error('A photo is too large.');
      var blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', (r.slug || r.id) + '-' + stamp + '-' + (i + 1) + '.jpg');
      ids.push(fol.createFile(blob).getId());
    });
    return lock_(function () {
      var x = find_(id), old = opts.append ? String(x.photos || '').split(',').filter(String) : [];
      x.photos = old.concat(ids).slice(-10).join(',');
      if (opts.thumb && /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(opts.thumb) && (!x.thumb || !opts.append)) x.thumb = String(opts.thumb).slice(0, 45000);
      if (x.photoReq) { x.note = txt_('Photos taken for ' + x.photoReq, 300); x.photoReq = ''; x.photoReqAt = ''; }   // client photo request done
      write_(x); return pub_(x);
    });
  }
  function clearPhotos(id) {
    return lock_(function () { var x = find_(id); x.photos = ''; x.thumb = ''; write_(x); return pub_(x); });
  }

  /* ---- videos: sent from the phone in 4 MB pieces straight into Drive (resumable upload), so long clips don't fail ---- */
  var CHUNK = 4 * 1024 * 1024;
  function startVideo(id, size, mime) {
    var r = find_(id); size = Number(size) || 0; mime = /^video\/[\w.+-]+$/.test(String(mime)) ? String(mime) : 'video/mp4';
    if (size <= 0) throw new Error('Empty video.');
    if (size > 300 * 1024 * 1024) throw new Error('Video is over 300 MB. Record a shorter clip.');
    var ext = (mime.split('/')[1] || 'mp4').replace('quicktime', 'mov');
    var res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
      method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size) },
      payload: JSON.stringify({ name: (r.slug || r.id) + '-' + Date.now() + '.' + ext, parents: [folder_().getId()] }) });
    var url = (res.getHeaders() || {}).Location || (res.getHeaders() || {}).location;
    if (res.getResponseCode() !== 200 || !url) throw new Error('Could not start the video upload (' + res.getResponseCode() + ').');
    var up = Utilities.getUuid();
    CacheService.getScriptCache().put('salevid_' + up, JSON.stringify({ url: url, id: String(r.id), size: size, mime: mime }), 21600);
    return { upload: up, chunk: CHUNK };
  }
  function videoChunk(up, b64, start) {
    var c = JSON.parse(CacheService.getScriptCache().get('salevid_' + String(up)) || 'null');
    if (!c) throw new Error('Video upload expired. Pick the video again.');
    var bytes = Utilities.base64Decode(String(b64 || '')); start = Number(start) || 0;
    if (!bytes.length || bytes.length > CHUNK) throw new Error('Bad video piece.');
    var end = start + bytes.length - 1;
    var res = UrlFetchApp.fetch(c.url, { method: 'put', muteHttpExceptions: true, contentType: c.mime,
      headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + c.size }, payload: bytes });
    var code = res.getResponseCode();
    if (code === 308) return { next: end + 1 };
    if (code !== 200 && code !== 201) throw new Error('Video upload failed (' + code + '). Try again.');
    var fid = JSON.parse(res.getContentText()).id;
    CacheService.getScriptCache().remove('salevid_' + String(up));
    return lock_(function () { var x = find_(c.id); x.videos = String(x.videos || '').split(',').filter(String).concat([fid]).slice(-3).join(','); write_(x); var o = pub_(x); o.done = true; return o; });
  }
  /** Latest saved video, for sharing from a phone that did not record it (up to 40 MB). */
  function video(id) {
    var ids = String(find_(id).videos || '').split(',').filter(String); if (!ids.length) throw new Error('No video saved.');
    var f = DriveApp.getFileById(ids[ids.length - 1]);
    if (f.getSize() > 40 * 1024 * 1024) throw new Error('The saved video is too big to send back to the phone. Share it from the phone that recorded it.');
    return { b64: Utilities.base64Encode(f.getBlob().getBytes()), mime: f.getMimeType(), name: f.getName() };
  }

  /* ---- the post text (Claude from the test results; plain template without a key) ---- */
  function key_() { return P.getProperty('sale.ANTHROPIC_API_KEY'); }   // only a key set just for this page; otherwise the instant built-in line is used
  function money_(n) { return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function facts_(r) {
    var k = String(r.karat || '').toUpperCase();
    return [r.name, k && r.metal ? k + ' ' + r.metal : r.metal, r.gross ? r.gross + ' g' : '', r.stones].filter(String).join(' · ');
  }
  function link_(r) { return 'https://wa.me/12127544966?text=' + encodeURIComponent("Hi, I'm interested in SKU " + (r.slug || r.id)).replace(/'/g, '%27'); }
  function factsLine_(r) {
    var k = String(r.karat || '').toUpperCase(), st = String(r.stones || '').split('; ').filter(String).map(function (x) {
      x = x.replace(/(\w+)_(\w+)/g, '$2 $1').replace(/_/g, ' ');
      var m = x.match(/^(.*?)\s*([\d.]+) ct(.*)$/); return m ? Number(m[2]).toFixed(2) + 'ct ' + m[1].toLowerCase() + (/diamond|stone|sapphire|ruby|emerald|pearl/i.test(m[1]) && Number(m[2]) !== 1 ? 's' : '') : x;
    });
    var mt = String(r.metal || '').toLowerCase();
    return [k ? k + ' ' + (mt || 'gold') : mt].concat(st, r.gross ? [r.gross + ' g'] : []).filter(String).join(' · ');
  }
  /** Ready-to-paste WhatsApp post in Karan's format. The facts, price line and reply link are always filled in here, not by Claude. */
  function assemble_(r, title, desc, facts) {
    var pr = Math.round(num_(r.price));
    return '*' + title + '*\n' + desc + '\n' + (facts || factsLine_(r)) + ' · Price: ' + (pr > 0 ? '$' + pr.toLocaleString('en-US') : 'DM for details') + '\n\n👉 Interested? Tap to reply: ' + link_(r);
  }
  /** Short, ready-to-post description line built from the item name, type and stones (no API key needed). */
  function line_(r) {
    var n = String(r.name || '').toLowerCase(), cat = String(r.category || '').toLowerCase();
    var GEMS = ['diamond', 'sapphire', 'ruby', 'emerald', 'topaz', 'amethyst', 'pearl', 'opal', 'garnet', 'onyx', 'peridot', 'aquamarine', 'tanzanite', 'moonstone', 'citrine', 'alexandrite', 'tourmaline', 'turquoise', 'jade', 'quartz', 'rhodolite'];
    var gems = GEMS.filter(function (g) { return n.indexOf(g) >= 0; });
    if (!gems.length) gems = String(r.stones || '').toLowerCase().split('; ').map(function (x) { return (x.match(/(diamond|sapphire|ruby|emerald|topaz|amethyst|pearl|opal|garnet|peridot|aquamarine|tanzanite|citrine)/) || [])[1]; }).filter(function (g, i, a) { return g && a.indexOf(g) === i; });
    var has = function (w) { return new RegExp('\\b' + w).test(n); };
    var join = function (a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : (a[0] || ''); };
    var PL = { diamond: 'diamonds', sapphire: 'sapphires', ruby: 'rubies', emerald: 'emeralds', pearl: 'pearls', opal: 'opals', garnet: 'garnets', amethyst: 'amethysts', peridot: 'peridots' };
    var g = join(gems), gp = join(gems.map(function (x) { return PL[x] || x; }));   // g = "diamond and sapphire", gp = "diamonds and sapphires"
    var ring = /^(ring|band)/.test(cat) || has('ring') || has('band'), neck = /necklace/.test(cat) || has('necklace') || has('pendant') || has('chain'),
        ear = /earring/.test(cat) || has('earring') || has('stud') || has('hoop') || has('huggie'), brace = /bracelet/.test(cat) || has('bracelet') || has('bangle'), watch = /watch/.test(cat) || has('watch');
    var line;
    if (has('bridal') || has('wedding set') || has('ring set') || has('ring duo')) line = 'Matching set, ready to sell together.';
    else if (has('tennis')) line = 'Classic tennis ' + (brace ? 'bracelet' : 'line') + (g ? ' set with ' + gp : '') + '. Always a strong seller.';
    else if (has('eternity')) line = 'Eternity band' + (g ? ' lined with ' + gp : '') + '. Stackable and comfortable every day.';
    else if (has('halo')) line = 'Halo setting' + (g ? ' of ' + gp : '') + ' that gives the centre stone extra sparkle.';
    else if (has('solitaire')) line = 'Clean solitaire setting. Timeless and easy to wear.';
    else if (has('three stone') || has('three-stone') || has('trio')) line = 'Three-stone design with a balanced, classic look.';
    else if (has('cluster')) line = 'Cluster setting gives a big look' + (g ? ' in ' + gp : '') + '.';
    else if (has('signet')) line = 'Solid, classic signet with a polished finish.';
    else if (has('vintage') || has('antique') || has('milgrain') || has('filigree')) line = 'Vintage character and fine detail' + (g ? ', set with ' + gp : '') + '.';
    else if (ear) line = (has('hoop') ? 'Everyday hoops' : has('stud') ? 'Classic studs' : 'A pretty pair') + (g ? ' with ' + gp : '') + ', easy to wear.';
    else if (ring) line = (g ? g.charAt(0).toUpperCase() + g.slice(1) + ' ring' : 'A well-made ring') + ', easy to wear every day.';
    else if (neck) line = (has('chain') && !has('pendant') ? 'Solid chain, a staple piece.' : 'Elegant ' + (g ? g + ' ' : '') + 'pendant, easy to wear and layer.');
    else if (brace) line = has('bangle') ? 'Sleek bangle, easy to stack.' : 'Wearable bracelet' + (g ? ' with ' + gp : '') + ' and a polished finish.';
    else if (watch) line = 'Classic dress watch with a polished finish.';
    else line = 'A well-made piece' + (g ? ' set with ' + gp : '') + '.';
    return line + ' Tested & authenticated.';
  }
  function template_(r) { var t = txt_(r.name, 90); return { title: t, post: assemble_(r, t, line_(r), '') }; }
  /** Fills the post instantly from the item details. (Claude via API is used only if a working key is set in sale.ANTHROPIC_API_KEY.) */
  function describe(id) {
    var r = find_(id), key = key_(), out = null, why = '';
    if (key) {
      var prompt = 'Write a WhatsApp post for Worth and Weight, a trade-only jewellery channel run by Jupiter Rain, New York.\n' +
        'Item name: ' + r.name + '\nLab results: ' + facts_(r) + '\n' +
        'Example of the style (a different piece):\n' +
        'title: Le Vian Diamond Paw Print Earrings – 14K rose gold\n' +
        'desc: Paws pavé-set with chocolate and white diamonds. Playful, petite and easy to wear every day.\n' +
        'facts: 14K rose gold · 0.10ct natural diamonds · 2.8 g\n' +
        'Rules: title = item name (keep the brand only if the item name has it) + " – " + karat and colour of gold if the name says it; ' +
        'desc = ONE or TWO short sentences, max 25 words, what makes it appealing, no hype; facts = karat/metal, stones with carat, gram weight, ONLY from the lab results. ' +
        'NEVER mention melt, scrap, gold value, price, cost, Unvault or the seller. Do not invent details.\n' +
        'Return ONLY JSON: {"title":"...","desc":"...","facts":"..."}';
      try {
        var res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
          payload: JSON.stringify({ model: P.getProperty('sale.MODEL') || P.getProperty('calls.MODEL') || P.getProperty('auction.MODEL') || 'claude-sonnet-5-5', max_tokens: 400, messages: [{ role: 'user', content: prompt }] }) });
        if (res.getResponseCode() === 200) {
          var t = ((JSON.parse(res.getContentText()).content || [])[0] || {}).text || '', m = t.match(/\{[\s\S]*\}/);
          var j = m ? JSON.parse(m[0]) : null;
          if (j && j.title && j.desc && !/melt|scrap|item value|unvault|\$/i.test(j.title + j.desc + (j.facts || ''))) {
            var ti = txt_(j.title, 100); out = { title: ti, post: assemble_(r, ti, txt_(j.desc, 220), txt_(j.facts, 160)) };
          } else why = j ? 'reply failed the checks' : 'reply was not JSON';
        } else { var er = {}; try { er = JSON.parse(res.getContentText()).error || {}; } catch (e2) {} why = 'Claude API ' + res.getResponseCode() + ' ' + (er.type || '') + ' ' + txt_(er.message || '', 120); }
      } catch (e) { why = 'error: ' + txt_(e.message, 120); }
    }
    if (!out) { out = template_(r); Logger.log('W&W describe fallback: ' + why); }
    return lock_(function () { var x = find_(id); x.title = out.title; x.post = out.post; write_(x); var o = pub_(x);  return o; });
  }

  /* ---- go live, sold, decide ---- */
  function post(id, f) {
    return lock_(function () {
      var r = find_(id); f = f || {};
      if (f.price != null && num_(f.price) > 0) r.price = Math.round(num_(f.price));
      if (f.post != null) r.post = String(f.post).slice(0, 1500);
      if (f.title != null) r.title = txt_(f.title, 120);
      if (f.thumb) r.thumb = /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(f.thumb) ? String(f.thumb).slice(0, 45000) : r.thumb;
      if (!r.post) throw new Error('Write the post first.');
      holdCheck_(r);
      if (r.status !== 'live') { r.status = 'live'; r.postedAt = now_(); r.postedBy = JR__name; }
      write_(r); return pub_(r);
    });
  }
  function sold(id, to, price) {
    return lock_(function () {
      var r = find_(id); r.status = 'sold'; r.soldAt = now_(); r.soldTo = txt_(to, 120); r.soldPrice = num_(price) || num_(r.price); write_(r);
      try { if (typeof MOD_PUSH !== 'undefined' && JR__name !== 'Karan') MOD_PUSH._notify('Karan', [{ title: 'W&W Sale: sold', body: r.name + ' → ' + (r.soldTo || 'buyer') + ' ' + money_(r.soldPrice) + '. Buy it from Unvault and invoice.', tag: 'sale-' + r.id, url: 'sale.html' }]); } catch (e) {}
      return pub_(r);
    });
  }
  function undo(id) {
    return lock_(function () { var r = find_(id); r.status = r.postedAt ? 'live' : 'pick'; r.soldAt = ''; r.soldTo = ''; r.soldPrice = ''; write_(r); return pub_(r); });
  }
  /** "Unsold – decide": back to Unvault, or a fresh 3 days. Never touches any melt list. */
  function decide(id, what) {
    return lock_(function () {
      var r = find_(id);
      if (what === 'again') { r.postedAt = now_(); r.emailedAt = ''; r.status = 'live'; }
      else if (what === 'return') { r.status = 'pass'; r.note = txt_((r.note ? r.note + ' · ' : '') + 'Unsold, left with Unvault ' + fmt_(now_(), 'MMM d'), 300); }
      else throw new Error('Choose Repost or Leave with Unvault.');
      write_(r); return pub_(r);
    });
  }
  function photo(id, n, small) {
    var r = find_(id), ids = String(r.photos || '').split(',').filter(String), fid = ids[Number(n) || 0];
    if (!fid) throw new Error('No photo.');
    var f = DriveApp.getFileById(fid);
    if (small) { try { var t = f.getThumbnail(); if (t) return { b64: Utilities.base64Encode(t.getBytes()), mime: t.getContentType() || 'image/png', small: true }; } catch (e) {} }
    return { b64: Utilities.base64Encode(f.getBlob().getBytes()), mime: 'image/jpeg' };
  }
  /** Removes one saved photo (the Drive file goes to Drive's trash, recoverable for 30 days). */
  function removePhoto(id, n, thumb) {
    return lock_(function () {
      var x = find_(id), ids = String(x.photos || '').split(',').filter(String), k = Number(n);
      if (!(k >= 0 && k < ids.length)) throw new Error('That photo is already gone. Close and reopen the piece.');
      var gone = ids.splice(k, 1)[0];
      try { DriveApp.getFileById(gone).setTrashed(true); } catch (e) {}
      x.photos = ids.join(',');
      if (!ids.length) x.thumb = '';
      else if (k === 0) x.thumb = thumb && /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(thumb) ? String(thumb).slice(0, 45000) : '';
      write_(x); return pub_(x);
    });
  }

  /* ---- Client catalog: a private link clients open to search every piece for sale (no sign-in) ----
     Shows only what a client should see: SKU, description, karat, weight, stones, photo and (if switched on) the trade price.
     Never: Unvault value, markup, metal value, Unvault links, notes or seller details. */
  function catKey_() { var k = P.getProperty('sale.CATALOG_KEY'); if (!k) { k = Utilities.getUuid().replace(/-/g, '').slice(0, 16); P.setProperty('sale.CATALOG_KEY', k); } return k; }
  function catPass_() { var c = P.getProperty('sale.CATALOG_PASS'); if (!c) { c = String(100000 + Math.floor(Math.random() * 900000)); P.setProperty('sale.CATALOG_PASS', c); } return c; }
  /* ---- PIN limits and access passes ----
     Wrong PINs are counted for each link by itself: after 5 in 15 minutes that link takes no PIN for 15 minutes, right or wrong. Other links are not affected.
     A right PIN gives the browser an access pass to keep instead of the PIN. It works for that one link only, for sale.ACCESS_DAYS days (Script Property, 1-30, normally 7),
     and stops at once when the PIN is changed, the link is removed or a new client link is made. PINs and passes are never logged. */
  var PIN_TRIES = 5, PIN_WAIT = 900;
  function b64u_(x) { return Utilities.base64EncodeWebSafe(x).replace(/=+$/, ''); }
  function passSecret_() { var s = P.getProperty('sale.ACCESS_SECRET'); if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); P.setProperty('sale.ACCESS_SECRET', s); } return s; }
  function passSign_(key, pin, till) { return b64u_(Utilities.computeHmacSha256Signature(key + '\n' + pin + '\n' + till, passSecret_())); }
  function passMake_(key, pin) { var d = Math.min(30, Math.max(1, Number(P.getProperty('sale.ACCESS_DAYS')) || 7)), till = Date.now() + Math.round(d * 864e5); return { t: 'ap1.' + till + '.' + passSign_(key, pin, till), till: till }; }
  /** Right PIN -> true (and the caller may hand out a pass). A valid pass -> 'pass'. Anything else throws. */
  function pinCheck_(key, pin, given, word) {
    given = String(given == null ? '' : given).trim();
    var no = function (m) { throw new Error('PASSCODE: ' + m); };
    if (!given) no('Enter the ' + word + ' from Jupiter Rain.');
    var m = /^ap1\.(\d{10,16})\.([A-Za-z0-9_-]{20,90})$/.exec(given);
    if (m) { if (Number(m[1]) > Date.now() && passSign_(key, pin, m[1]) === m[2]) return 'pass'; no('Enter the ' + word + ' again.'); }
    var c = CacheService.getScriptCache(), ck = 'sale_pin_' + b64u_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key)).slice(0, 24);
    var wait = 'Too many wrong tries. Wait 15 minutes, then try again, or call Jupiter Rain at 212-754-4966.';
    var go = function () {
      var n = Number(c.get(ck) || 0); if (n >= PIN_TRIES) no(wait);
      if (given === String(pin)) { if (n) c.remove(ck); return true; }
      c.put(ck, String(n + 1), PIN_WAIT); no(n + 1 >= PIN_TRIES ? wait : 'That ' + word + ' is not right.');
    };
    if (given === String(pin) && !Number(c.get(ck) || 0)) return true;   // right the first time: nothing to count, so no waiting
    var l = LockService.getUserLock(); if (!l.tryLock(8000)) throw new Error('Busy. Please try again in a moment.');   // one try at a time, so many at once can't slip past the count
    try { return go(); } finally { l.releaseLock(); }
  }
  function catCheck_(key, pass) {
    if (!key || String(key) !== catKey_()) throw new Error('This catalog link is not valid any more. Ask Jupiter Rain for the new link.');
    return pinCheck_(String(key), catPass_(), pass, 'passcode');
  }
  /* Shared selections: Karan picks pieces in the catalog and sends a link that shows only those pieces (no passcode). */
  function share_(sid) { sid = String(sid || '').replace(/[^A-Za-z0-9]/g, ''); if (!sid) return null; try { return JSON.parse(P.getProperty('sale.share.' + sid) || 'null'); } catch (e) { return null; } }
  /** Checks a catalog key: the private link + passcode (all pieces) or a shared link "s:<id>" (only its pieces). Returns the allowed ids, or null for all. */
  function catAuth_(key, pass) {
    key = String(key || '');
    if (/^s:/.test(key)) {
      var sh = share_(key.slice(2)); if (!sh) throw new Error('This link has expired or was removed. Please ask Jupiter Rain for a new one.');
      if (sh.pin) pinCheck_(key, String(sh.pin), pass, 'PIN');
      var w = {}; (sh.ids || []).forEach(function (i) { w[String(i)] = 1; });
      if (sh.allOn === true) catData_().items.forEach(function (o) { w[o.i] = 1; });   // Karan switched this one link to every available piece (Master, Selected, Live; never hidden, passed or sold)
      return w;
    }
    catCheck_(key, pass); return null;
  }
  /** Custom prices for one link: { id: price }, only for pieces in the link, whole dollars. */
  function sharePrices_(ids, prices) {
    var out = {}, inList = {}; ids.forEach(function (i) { inList[i] = 1; });
    Object.keys(prices || {}).forEach(function (k) { var v = Math.round(num_(prices[k])); if (inList[String(k)] && v > 0) out[String(k)] = v; });
    return out;
  }
  function sharePin_(v) { var p = String(v == null ? '' : v).replace(/\D/g, ''); if (p && (p.length < 4 || p.length > 8)) throw new Error('Use a PIN of 4 to 8 digits.'); return p; }
  function shareIds_(ids) { return (Array.isArray(ids) ? ids : []).map(String).filter(String).filter(function (v, i, a) { return a.indexOf(v) === i; }).slice(0, 300); }
  function shareCreate(ids, label, prices) {
    if (!karan_()) throw new Error('Only Karan can share pieces.');
    ids = shareIds_(ids);   // may be empty: Karan starts a client list, then taps + on pieces
    var sid = Utilities.getUuid().replace(/-/g, '').slice(0, 12), pin = String(1000 + Math.floor(Math.random() * 9000));
    P.setProperty('sale.share.' + sid, JSON.stringify({ ids: ids, label: txt_(label, 60), prices: sharePrices_(ids, prices), pin: pin, at: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') }));
    return { sid: sid, n: ids.length, pin: pin, list: shareList() };
  }
  function shareGet(sid) {
    if (!karan_()) throw new Error('Only Karan can edit shared links.');
    var o = share_(sid); if (!o) throw new Error('That link was removed.');
    return { sid: String(sid), ids: o.ids || [], label: o.label || '', prices: o.prices || {}, pin: o.pin || '', partnerAsk: !!o.partnerAsk, partner: o.partner || null, browse: o.browseOn === true, every: o.allOn === true, everyPh: o.allPh === true, byClient: o.byClient || [] };
  }
  /** Edit a link: name, prices, which pieces (add or remove), PIN. The link itself stays the same. */
  function shareUpdate(sid, label, prices, ids, pin, opts) {
    if (!karan_()) throw new Error('Only Karan can edit shared links.');
    var o = share_(sid); if (!o) throw new Error('That link was removed.');
    opts = opts || {};
    if (opts.partnerAsk != null) o.partnerAsk = !!opts.partnerAsk;
    if (opts.browse != null) { o.browseOn = !!opts.browse; delete o.browse; }   // off unless Karan ticks it (old "browse" field ignored: it was on by default)
    if (opts.everyPh != null) o.allPh = opts.everyPh === true; if (opts.every != null) o.allOn = opts.every === true;   // this link shows every available piece, kept up to date by itself
    if (opts.approve && o.partner) { o.partner.status = 'approved'; o.partner.approvedAt = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
    if (Array.isArray(ids)) {
      // keep pieces the client added since Karan's page loaded, unless Karan took them off himself
      var rm = (opts.removed || []).map(String), old = o.ids || [];
      var keep = (o.byClient || []).filter(function (x) { return old.indexOf(x) >= 0 && ids.indexOf(x) < 0 && rm.indexOf(x) < 0; });
      o.ids = shareIds_(ids.concat(keep)); o.byClient = (o.byClient || []).filter(function (x) { return o.ids.indexOf(x) >= 0; });
    }
    if (pin != null) o.pin = sharePin_(pin);
    o.label = txt_(label, 60); o.prices = sharePrices_(o.ids || [], prices);
    P.setProperty('sale.share.' + String(sid).replace(/[^A-Za-z0-9]/g, ''), JSON.stringify(o));
    return { sid: String(sid), n: (o.ids || []).length, ids: o.ids || [], pin: o.pin || '', partnerAsk: !!o.partnerAsk, partner: o.partner || null, browse: o.browseOn === true, every: o.allOn === true, everyPh: o.allPh === true, byClient: o.byClient || [], list: shareList() };
  }
  function shareList() {
    if (!karan_()) throw new Error('Only Karan can see shared links.');
    return P.getKeys().filter(function (k) { return k.indexOf('sale.share.') === 0; }).map(function (k) {
      var o = share_(k.slice(11)) || {}; return { sid: k.slice(11), label: o.label || '', n: (o.ids || []).length, every: o.allOn === true, everyPh: o.allPh === true, priced: Object.keys(o.prices || {}).length, pin: o.pin || '', partner: o.partner ? o.partner.status : '', at: o.at || '' };
    }).sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 50);
  }
  /* Admin (Karan): what each team member can open, plus the client lists, for "View as" testing. Read-only. */
  function adminInfo(names) {
    if (!karan_()) throw new Error('Only Karan can do this.');
    var keep = JR__name;
    var people = (Array.isArray(names) ? names : []).slice(0, 20).map(function (n) {
      n = String(n || '').replace(/[^A-Za-z ]/g, '').slice(0, 30);
      var apps = [], links = [], w = MOD_TASKS._who;
      try { MOD_TASKS._who = function () { return n; }; var r = JR_route_({ m: 'auth', f: 'me', t: 'view-as' }); apps = (r && r.apps) || []; }
      catch (e) {} finally { MOD_TASKS._who = w; JR__name = keep; }
      if (!apps.length) { try { if (typeof JR_allowed_ === 'function') apps = JR_allowed_(n); } catch (e) {} }
      try { if (typeof APP_LINKS !== 'undefined') links = APP_LINKS.filter(function (l) { return (l.who || []).indexOf(n) >= 0; }).map(function (l) { return { name: l.name, url: l.url }; }); } catch (e) {}
      if (JR_SALE_MOD_.who.indexOf(n) >= 0 && !links.some(function (l) { return l.url === 'sale.html'; })) links.push({ name: 'W&W Sale', url: 'sale.html' });
      return { name: n, apps: apps, links: links };
    }).filter(function (x) { return x.name; });
    JR__name = keep;
    var shares = []; try { shares = shareList().map(function (s) { return { sid: s.sid, label: s.label, n: s.n, partner: s.partner }; }); } catch (e) {}
    return { people: people, shares: shares };
  }
  function shareDelete(sid) { if (!karan_()) throw new Error('Only Karan can remove shared links.'); P.deleteProperty('sale.share.' + String(sid || '').replace(/[^A-Za-z0-9]/g, '')); return shareList(); }
  function catPrices_() { return setting_('catalogPrices') !== '0'; }
  /* Dec 26 2026 (Karan): the client site shows only the pieces moved to Selected, and the Live ones posted from there.
     Master is for the team. A private client list still shows every piece Karan put on it, as long as it is for sale. */
  function catShown_(r) { return r.status === 'pick' || r.status === 'live'; }
  function catOpen_(r) { var st = String(r.status || 'new'); return st === 'new' || st === 'pick' || st === 'live'; }
  /** Every piece clients may see, built once per change and kept in the cache (the sheet read is the slow part). */
  function catData_() {
    var k = 'sale_cat2_' + ver_(), hit = bigGet_(k);
    if (hit) return JSON.parse(hit);
    var ph = {}, items = rows_().filter(catOpen_).map(function (r) {
      var o = { i: String(r.id), s: String(r.slug || r.id), n: txt_(r.title || r.name, 140), k: String(r.karat || ''), m: String(r.metal || ''), g: r.gross || '',
                c: String(r.category || ''), a: r.added instanceof Date ? Utilities.formatDate(r.added, TZ, 'yyyy-MM-dd') : '' };
      if (catShown_(r)) o.v = 1;
      if (r.stones) o.st = txt_(r.stones, 160);
      if (num_(r.price)) o.p = Math.round(num_(r.price));
      if (r.photo) { o.h = 1; ph[o.i] = String(r.photo); }
      if (r.desc) o.d = txt_(r.desc, 1200);
      if (r.gallery) o.gl = String(r.gallery).split(' ').filter(String).slice(0, 12);
      if (num_(r.net)) o.w = num_(r.net);
      var own = String(r.photos || '').split(',').filter(String).length; if (own) { o.o = own; if (r.thumb) o.t = String(r.thumb); }
      return o;
    }).reverse();
    var d = { items: items, ph: ph };
    bigPut_(k, JSON.stringify(d), 3600);
    return d;
  }
  function catalog(key, pass, mode) {
    var only = catAuth_(key, pass), sh = only ? share_(String(key).slice(2)) : null;
    var every = !!(sh && sh.allOn === true), all = !every && !!(sh && mode === 'all' && sh.browseOn === true);   // client on a shared link browsing everything to add to their list
    var prices = catPrices_(), cp = sh && sh.prices ? sh.prices : {};
    var items = catData_().items.filter(function (o) { return only && only[o.i] || (all || !only) && o.v; }).map(function (o) {
      delete o.v;
      if (!prices) delete o.p;
      if (num_(cp[o.i]) > 0) o.p = Math.round(num_(cp[o.i]));   // custom price on this link
      if (all && only[o.i]) o.l = 1;
      if (every && sh.allPh !== true) delete o.h;   // Unvault bag photos can show customer names: hidden unless Karan turned them on for this link
      return o;
    });
    var R = {}; try { R = rates_(); } catch (e) {}
    var pin = sh ? String(sh.pin || '') : catPass_(), given = String(pass || '').trim();
    var out = { items: items, prices: prices, pass: pin && given === pin ? passMake_(String(key), pin) : null, rates: R, today: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), wa: '12127544966' };
    if (sh) {
      if (sh.prices && Object.keys(sh.prices).length) out.prices = true; out.shared = 1;
      out.partner = sh.partner ? sh.partner.status : ''; out.partnerAsk = !!sh.partnerAsk && !sh.partner; out.browse = !every && sh.browseOn === true; out.browseOk = 1; if (all) out.all = 1; if (every) out.every = 1; out.label = sh.label || ''; out.asked = every ? 0 : (sh.ids || []).length;
    }
    return out;
  }
  function noPh_(key) { key = String(key || ''); var o = /^s:/.test(key) ? share_(key.slice(2)) : null; return !!o && o.allOn === true && o.allPh !== true; }
  function catSel_() { var m = {}; catData_().items.forEach(function (o) { if (o.v) m[o.i] = 1; }); return m; }
  function catPhotos(key, pass, ids) {
    var only = catAuth_(key, pass); if (noPh_(key)) return {};   // all-pieces link without Unvault photos
    var ph = catData_().ph, sel = only ? null : catSel_(); ids = (Array.isArray(ids) ? ids : []).slice(0, 120).map(String).filter(function (i) { return (only ? only[i] : sel[i]) && ph[i]; });
    var out = smalls_(ids);
    ids.forEach(function (i) { if (!out[i] && live_(ph[i])) out[i] = icon_(ph[i]); });
    return out;
  }
  /** Karan only: every available piece (Master too), to pick from while he makes a client's custom list. Clients never get these three. */
  function pickList() {
    if (!karan_()) throw new Error('Only Karan can pick from Master.');
    var R = {}; try { R = rates_(); } catch (e) {}
    return { items: catData_().items.map(function (o) { delete o.v; return o; }), prices: true, rates: R, today: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), wa: '12127544966' };
  }
  function pickPhotos(ids) {
    if (!karan_()) throw new Error('Only Karan can pick from Master.');
    var ph = catData_().ph; ids = (Array.isArray(ids) ? ids : []).slice(0, 120).map(String).filter(function (i) { return ph[i]; });
    var out = smalls_(ids); ids.forEach(function (i) { if (!out[i] && live_(ph[i])) out[i] = icon_(ph[i]); }); return out;
  }
  function pickBig(id) { if (!karan_()) throw new Error('Only Karan can pick from Master.'); id = String(id); if (!catData_().ph[id]) throw new Error('This piece is no longer available.'); return big_(id); }
  /** Large saved photo of one piece, for the piece view. */
  function catBig(key, pass, id) {
    var only = catAuth_(key, pass); id = String(id); if (only && !only[id]) throw new Error('This piece is not in your list.');
    if (noPh_(key)) throw new Error('Photo on request.');
    if (!catData_().ph[id] || (!only && !catSel_()[id])) throw new Error('This piece is no longer available.');
    return big_(id);
  }
  function catShot(key, pass, id, n) { var only = catAuth_(key, pass); if (only && !only[String(id)]) throw new Error('This piece is not in your list.'); var r = find_(id); if (!(only ? catOpen_(r) : catShown_(r))) throw new Error('This piece is no longer available.'); return photo(id, n); }
  /** Client asks for more photos of one or more pieces (from the catalog). Shows up on the team's "Photo requests" tab. */
  function catRequestPhotos(key, pass, ids, who) {
    var only = catAuth_(key, pass);
    who = txt_(who, 80); if (!who) throw new Error('Please enter your name and company.');
    var want = {}; (Array.isArray(ids) ? ids : []).slice(0, 50).forEach(function (i) { if (!only || only[String(i)]) want[String(i)] = 1; });
    if (!Object.keys(want).length) throw new Error('Choose at least one piece.');
    return lock_(function () {
      var n = 0;
      rows_().forEach(function (r) {
        if (!want[String(r.id)] || !(only ? catOpen_(r) : catShown_(r))) return;
        var list = String(r.photoReq || '').split('; ').filter(String);
        if (list.indexOf(who) < 0) list.push(who);
        r.photoReq = list.join('; ').slice(0, 300); if (!(r.photoReqAt instanceof Date)) r.photoReqAt = now_();
        write_(r); n++;
      });
      return { n: n };
    });
  }
  /** Client cart: an order request for the pieces in the cart. Nothing is reserved or sold; the team sees it under Orders and follows up. */
  function catOrder(key, pass, ids, who, contact, note) {
    var only = catAuth_(key, pass), sh = only ? share_(String(key).slice(2)) : null;
    who = txt_(who, 80); contact = txt_(contact, 80); note = txt_(note, 300);
    if (!who) throw new Error('Please enter your name and company.');
    if (!contact) throw new Error('Please enter a phone number or email so we can confirm.');
    var want = {}; (Array.isArray(ids) ? ids : []).slice(0, 100).forEach(function (i) { if (!only || only[String(i)]) want[String(i)] = 1; });
    if (!Object.keys(want).length) throw new Error('Your cart is empty.');
    var prices = catPrices_(), cp = sh && sh.prices ? sh.prices : {};
    return lock_(function () {
      var lines = [], total = 0, n = 0, gone = 0, by = who + ' (' + contact + ')';
      rows_().forEach(function (r) {
        var id = String(r.id); if (!want[id]) return;
        if (!(only ? catOpen_(r) : catShown_(r))) { gone++; return; }
        var p = num_(cp[id]) > 0 ? Math.round(num_(cp[id])) : (prices && num_(r.price) ? Math.round(num_(r.price)) : 0);
        total += p; n++;
        lines.push('SKU ' + (r.slug || id) + ' – ' + txt_(r.title || r.name, 80) + (p ? ' – $' + p : ''));
        var list = String(r.orderBy || '').split('; ').filter(String); if (list.indexOf(by) < 0) list.push(by);
        r.orderBy = list.join('; ').slice(0, 300); r.orderAt = now_(); r.orderNote = note; write_(r);
      });
      if (!n) throw new Error('Sorry, these pieces were just sold. Please refresh.');
      var ss = ss_(), osh = ss.getSheetByName('Orders');
      if (!osh) { osh = ss.insertSheet('Orders'); osh.appendRow(['When', 'Client', 'Phone / email', 'Note', 'From', 'Pieces', 'Total (USD)', 'Items']); osh.setFrozenRows(1); }
      osh.appendRow([now_(), who, contact, note, sh ? 'Shared link' + (sh.label ? ': ' + sh.label : '') : 'Catalog', n, total, lines.join('\n')]);
      try { if (typeof MOD_PUSH !== 'undefined') MOD_PUSH._notify('Karan', [{ title: '🛒 New order: ' + who, body: n + ' piece' + (n === 1 ? '' : 's') + (total ? ' · ' + money_(total) : '') + ' · ' + contact, tag: 'sale-order', url: 'sale.html' }]); } catch (e) {}
      return { n: n, total: total, gone: gone, lines: lines };
    });
  }
  /** Client on a shared link Karan switched it on for: asks to become a partner. Karan gets an email and a phone alert. */
  function catPartnerRequest(key, pass, who, contact, note) {
    key = String(key || ''); if (!/^s:/.test(key)) throw new Error('Not available here.');
    catAuth_(key, pass);
    var sid = key.slice(2).replace(/[^A-Za-z0-9]/g, ''), o = share_(sid);
    if (!o || !o.partnerAsk) throw new Error('Not available here.');
    if (o.partner) return { status: o.partner.status };
    who = txt_(who, 80); contact = txt_(contact, 80); note = txt_(note, 500);
    if (!who) throw new Error('Please enter your name and company.');
    if (!contact) throw new Error('Please enter a phone number or email.');
    o.partner = { status: 'requested', who: who, contact: contact, note: note, at: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') };
    P.setProperty('sale.share.' + sid, JSON.stringify(o));
    var url = 'https://app.jupiterrain.com/catalog.html?k=' + catKey_();
    try {
      MailApp.sendEmail('karan@jupiterrain.com', 'Partner request: ' + who,
        'A client asked to become a partner.\n\nName / company: ' + who + '\nPhone / email: ' + contact + (note ? '\nNote: ' + note : '') +
        '\nTheir list: ' + (o.label || 'No name') + ' (' + (o.ids || []).length + ' pieces)\nRequested: ' + o.partner.at +
        '\n\nTo approve and set their prices: open the catalog signed in as Karan, choose "' + (o.label || 'this client') + '" in the Client list bar, then tap Prices / PIN.\n' + url,
        { name: 'Jupiter Rain · Worth and Weight' });
    } catch (e) { o.partner.mailError = String(e.message || e).slice(0, 120); P.setProperty('sale.share.' + sid, JSON.stringify(o)); }
    try { if (typeof MOD_PUSH !== 'undefined') MOD_PUSH._notify('Karan', [{ title: '🤝 Partner request: ' + who, body: contact + (o.label ? ' · list ' + o.label : ''), tag: 'sale-partner', url: 'catalog.html?k=' + catKey_() }]); } catch (e) {}
    return { status: 'requested' };
  }
  /** Client on a shared link: add a piece to their own list, or take off one they added. Karan's picks stay. */
  function catListAdd(key, pass, id, add) {
    key = String(key || ''); if (!/^s:/.test(key)) throw new Error('Not available here.');
    catAuth_(key, pass);
    var sid = key.slice(2).replace(/[^A-Za-z0-9]/g, ''), o = share_(sid); id = String(id || '');
    if (!o || o.browseOn !== true) throw new Error('Adding pieces is not switched on for this list.');
    var ids = o.ids || [], mine = o.byClient || [];
    if (add) {
      if (ids.indexOf(id) < 0) {
        if (!catData_().items.some(function (x) { return x.i === id && x.v; })) throw new Error('Sorry, that piece was just sold.');
        if (ids.length >= 300) throw new Error('Your list is full (300 pieces).');
        ids.push(id); mine.push(id);
      }
    } else {
      if (mine.indexOf(id) < 0) throw new Error('Jupiter Rain picked this piece for you, so it stays on your list.');
      ids = ids.filter(function (x) { return x !== id; }); mine = mine.filter(function (x) { return x !== id; });
    }
    o.ids = ids; o.byClient = mine; P.setProperty('sale.share.' + sid, JSON.stringify(o));
    return { inList: ids.indexOf(id) >= 0, n: ids.length, mine: mine.indexOf(id) >= 0 };
  }
  /** Karan: our cost for each piece on a link (Unvault offer, or item value), to price a partner from cost. Never sent to clients. */
  function shareCosts(sid) {
    if (!karan_()) throw new Error('Only Karan can see costs.');
    var o = share_(sid); if (!o) throw new Error('That link was removed.');
    var want = {}, out = {}; (o.ids || []).forEach(function (i) { want[String(i)] = 1; });
    rows_().forEach(function (r) { var id = String(r.id); if (want[id]) { var c = num_(r.offer) || num_(r.itemValue); if (c) out[id] = Math.round(c); } });
    return out;
  }
  /** Team: the client's order has been dealt with (sold or not). */
  function orderDone(id) { return lock_(function () { var x = find_(id); x.orderBy = ''; x.orderAt = ''; x.orderNote = ''; write_(x); return pub_(x); }); }
  /** Team: the sort path chosen for a piece (P1–P4), one or many at once. */
  var PATHS = ['P1', 'P2', 'P3', 'P4', ''];
  function setPath(id, p) { p = String(p || ''); if (PATHS.indexOf(p) < 0) throw new Error('Choose P1, P2, P3 or P4.'); return lock_(function () { var x = find_(id); x.selPath = p; write_(x); return pub_(x); }); }
  function setPathMany(ids, p) {
    p = String(p || ''); if (PATHS.indexOf(p) < 0) throw new Error('Choose P1, P2, P3 or P4.');
    ids = (Array.isArray(ids) ? ids : []).map(String); if (!ids.length) throw new Error('Tick at least one piece.');
    return lock_(function () {
      var want = {}, n = 0; ids.forEach(function (i) { want[i] = 1; });
      rows_().forEach(function (r) { if (want[String(r.id)]) { r.selPath = p; write_(r); n++; } });
      var b = boot(); b.msg = n + ' piece' + (n === 1 ? '' : 's') + (p ? ' set to ' + p + '.' : ': path cleared.'); return b;
    });
  }
  /** Team: clear a photo request without taking photos (e.g. client no longer needs it). */
  function photoDone(id) { return lock_(function () { var x = find_(id); x.photoReq = ''; x.photoReqAt = ''; write_(x); return pub_(x); }); }
  /** Karan: the catalog link and price switch (Email tab). */
  function catalogInfo() { if (!karan_()) throw new Error('Only Karan can see the client link.'); return { key: catKey_(), prices: catPrices_(), pass: catPass_() }; }
  function catalogSet(o) {
    if (!karan_()) throw new Error('Only Karan can change the client catalog.');
    o = o || {};
    if (o.prices != null) setting_('catalogPrices', o.prices ? '1' : '0');
    if (o.newLink) P.setProperty('sale.CATALOG_KEY', Utilities.getUuid().replace(/-/g, '').slice(0, 16));
    if (o.pass != null) { var pc = String(o.pass).replace(/\D/g, ''); if (pc.length < 4 || pc.length > 8) throw new Error('Use a passcode of 4 to 8 digits.'); P.setProperty('sale.CATALOG_PASS', pc); }
    return catalogInfo();
  }

  /* ---- dealer list + the daily email ---- */
  function setDealers(text) {
    if (!karan_()) throw new Error('Only Karan can change the dealer list.');
    return lock_(function () { setting_('dealers', String(text || '').slice(0, 45000)); return boot(); });
  }
  function emailHtml_(list, inline) {
    var cards = list.map(function (r, i) {
      var ids = String(r.photos || '').split(',').filter(String), img = '';
      var own = !ids[0] && keep_()[String(r.id)]; if (own) ids = [own[0]];
      if (!ids[0] && live_(r.photo)) img = '<img src="' + esc_(r.photo) + '" width="280" style="width:280px;max-width:100%;border-radius:8px;display:block;margin-bottom:8px" alt="">';
      if (ids[0]) { try { inline['p' + i] = DriveApp.getFileById(ids[0]).getBlob().setName('p' + i + '.jpg'); img = '<img src="cid:p' + i + '" width="280" style="width:280px;max-width:100%;border-radius:8px;display:block;margin-bottom:8px" alt="">'; } catch (e) {} }
      return '<td style="vertical-align:top;padding:10px;width:50%">' + img +
        '<div style="font:600 16px Georgia,serif;color:#1C2420">' + esc_(r.title || r.name) + '</div>' +
        '<div style="font:13px Arial,sans-serif;color:#5B6660;margin:4px 0">' + esc_(facts_(r).replace(/^[^·]*·\s*/, '')) + '</div>' +
        '<div style="font:700 16px Arial,sans-serif;color:#1F3D33">' + money_(num_(r.price)) + ' <span style="font-weight:400;font-size:12px;color:#5B6660">trade · ref ' + esc_(r.id) + '</span></div></td>';
    });
    var rowsHtml = ''; for (var i = 0; i < cards.length; i += 2) rowsHtml += '<tr>' + cards[i] + (cards[i + 1] || '<td></td>') + '</tr>';
    return '<div style="max-width:640px;margin:0 auto;background:#F7F3EA;padding:18px">' +
      '<div style="font:600 24px Georgia,serif;color:#1F3D33">Worth and Weight</div>' +
      '<div style="font:14px Arial,sans-serif;color:#5B6660;margin:4px 0 12px">Today\'s Sale · ' + fmt_(now_(), 'EEEE, MMM d') + ' · trade only · tested &amp; authenticated</div>' +
      '<table style="width:100%;border-collapse:collapse;background:#FFFDF8">' + rowsHtml + '</table>' +
      '<div style="font:13px Arial,sans-serif;color:#1C2420;margin-top:14px">First confirmed takes it. Reply to this email or WhatsApp 212-754-4966 with the ref number to reserve.<br>' +
      'Jupiter Rain, Inc. · 580 5th Avenue, Floor 21, New York, NY 10036</div></div>';
  }
  function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  /** Sends every piece posted (and not yet emailed) in one email, BCC to the dealer list. */
  function sendEmail(auto) {
    if (!auto && !karan_()) throw new Error('Only Karan can send the email now. It goes out by itself at 5 PM.');
    return lock_(function () {
      var list = rows_().filter(function (r) { return r.status === 'live' && !r.emailedAt; });
      var to = dealers_();
      if (!list.length) { if (auto) return null; throw new Error('Nothing new to email: post pieces first.'); }
      if (!to.length) { if (auto) return null; throw new Error('Add dealer emails first (Settings on this page).'); }
      var qn = canMail_(); if (to.length + 1 > qn) throw new Error('Not enough email quota left today (' + qn + ').');
      var inline = {}, html = emailHtml_(list, inline);
      for (var i = 0; i < to.length; i += 90) {
        MailApp.sendEmail('karan@jupiterrain.com', 'Worth and Weight – Today\'s Sale (' + list.length + ' piece' + (list.length === 1 ? '' : 's') + ')',
          'Worth and Weight – Today\'s Sale. View this email in HTML.', { htmlBody: html, inlineImages: inline, bcc: to.slice(i, i + 90).join(','),
          name: 'Jupiter Rain · Worth and Weight', replyTo: 'karan@jupiterrain.com' });
      }
      list.forEach(function (r) { r.emailedAt = now_(); write_(r); });
      if (auto) return list.length;
      var b = boot(); b.msg = 'Sent ' + list.length + ' piece' + (list.length === 1 ? '' : 's') + ' to ' + to.length + ' dealers.'; return b;
    });
  }
  function testEmail() {
    if (!karan_()) throw new Error('Only Karan can do this.');
    var list = rows_().filter(function (r) { return r.status === 'live'; }).slice(-6);
    if (!list.length) throw new Error('Post at least one piece first.');
    canMail_();
    var inline = {}, html = emailHtml_(list, inline);
    MailApp.sendEmail('karan@jupiterrain.com', '[TEST] Worth and Weight – Today\'s Sale', 'Test', { htmlBody: html, inlineImages: inline, name: 'Jupiter Rain · Worth and Weight' });
    return { msg: 'Test email sent to karan@jupiterrain.com only.' };
  }

  return { boot: boot, rates: rates, item: item, photoUrls: photoUrls, photoMids: photoMids, photoStatus: photoStatus, photoTodo: photoTodo, photoPull: photoPull, photoKeep: photoKeep, photoLinks: photoLinks, addHidden: addHidden, release: release, memoCheck: memoCheck, memoUndo: memoUndo, uploadifyRead: uploadifyRead, catBig: catBig, importGmail: importGmail, importCsv: importCsv, pick: pick, pickMany: pickMany, save: save, addPhotos: addPhotos, describe: describe,
           post: post, sold: sold, undo: undo, decide: decide, photo: photo, removePhoto: removePhoto, clearPhotos: clearPhotos, startVideo: startVideo, videoChunk: videoChunk, video: video, setDealers: setDealers, sendEmail: sendEmail, testEmail: testEmail,
           catalog: catalog, catPhotos: catPhotos, catShot: catShot, catRequestPhotos: catRequestPhotos, catOrder: catOrder, orderDone: orderDone, catPartnerRequest: catPartnerRequest, catListAdd: catListAdd, shareCosts: shareCosts, photoDone: photoDone, setPath: setPath, setPathMany: setPathMany, catalogInfo: catalogInfo, catalogSet: catalogSet, shareCreate: shareCreate, shareList: shareList, shareDelete: shareDelete, shareGet: shareGet, shareUpdate: shareUpdate, pickList: pickList, pickPhotos: pickPhotos, pickBig: pickBig, adminInfo: adminInfo,
           _auto: function () { JR__name = 'Karan'; return sendEmail(true); }, _ss: ss_ };
})();

/* ---- plug into the router (no edits to Code.gs needed). Keep this file at the BOTTOM. ---- */
var JR_SALE_MOD_ = { who: ['Karan', 'Leo'],
  pub: ['boot', 'rates', 'item', 'photoUrls', 'photoMids', 'photoStatus', 'photoTodo', 'photoPull', 'photoKeep', 'photoLinks', 'addHidden', 'release', 'memoCheck', 'memoUndo', 'importGmail', 'importCsv', 'pick', 'pickMany', 'save', 'addPhotos', 'describe', 'post', 'sold', 'undo', 'decide', 'photo', 'removePhoto', 'clearPhotos', 'photoDone', 'orderDone', 'setPath', 'setPathMany', 'startVideo', 'videoChunk', 'video', 'setDealers', 'sendEmail', 'testEmail', 'catalogInfo', 'catalogSet', 'shareCreate', 'shareList', 'shareDelete', 'shareGet', 'shareUpdate', 'pickList', 'pickPhotos', 'pickBig', 'adminInfo', 'shareCosts'],
  open: ['catalog', 'catPhotos', 'catBig', 'catShot', 'catRequestPhotos', 'catOrder', 'catPartnerRequest', 'catListAdd'] };   // client catalog: no sign-in, checked against the private link key instead
JR_MODS.sale = JR_SALE_MOD_;
var JR_route_before_sale_ = JR_route_;
JR_route_ = function (q) {
  if (q && String(q.m || '') === 'sync' && String(q.f || '') === 'uploadifyRead') {   // Claude's reading of Uploadify, same sync key as the catalog sync
    var sk = PropertiesService.getScriptProperties().getProperty('BT_SYNC_KEY');
    if (!sk || sk.length < 24 || String(q.k || '') !== sk) throw new Error('Sync key refused.');
    return MOD_SALE.uploadifyRead(Array.isArray(q.a) ? q.a[0] : null);
  }
  JR_MODS.sale = JR_SALE_MOD_;
  if (q && String(q.m || '') === 'sale') {
    var f = String(q.f || ''), a = Array.isArray(q.a) ? q.a : [];
    if (JR_SALE_MOD_.open.indexOf(f) >= 0) { JR__name = ''; return MOD_SALE[f].apply(null, a); }
    if (JR_SALE_MOD_.pub.indexOf(f) < 0) throw new Error('Unknown action.');
    var name = q.t ? MOD_TASKS._who(String(q.t)) : null;
    if (!name) return { __auth: true };
    if (JR_SALE_MOD_.who.indexOf(name) < 0) throw new Error('Worth and Weight Sale is not open to ' + name + '.');
    JR__name = name;
    return MOD_SALE[f].apply(null, a);
  }
  return JR_route_before_sale_(q);
};

/* ---- "W&W Sale" button in the Tasks app menu, for Karan and Leo ---- */
var JR_tasks_api_before_sale_ = MOD_TASKS.api;
MOD_TASKS.api = function () {
  var r = JR_tasks_api_before_sale_.apply(null, arguments);
  if (r && r.me && Array.isArray(r.links) && JR_SALE_MOD_.who.indexOf(r.me) >= 0 &&
      !r.links.some(function (l) { return l.url === 'sale.html'; })) r.links.push({ name: 'W&W Sale', url: 'sale.html' });
  return r;
};

/** 5 PM daily: emails every piece posted today that has not gone out yet. */
function saleDailyEmail() { try { MOD_SALE._auto(); } catch (e) { Logger.log('W&W Sale email: ' + e.message); } }

/** Run once from the editor after adding this file. */
function saleSetup() {
  JR__name = 'Karan';
  var ss = MOD_SALE._ss(); try { ss.addEditor('karan@jupiterrain.com'); } catch (e) {}
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'saleDailyEmail') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('saleDailyEmail').timeBased().atHour(17).nearMinute(0).everyDays(1).inTimezone('America/New_York').create();
  Logger.log('W&W Sale ready. Sheet: ' + ss.getUrl() + ' · Email quota left today: ' + MailApp.getRemainingDailyQuota());
}

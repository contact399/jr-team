/* ======================= MOD_SHIP — Shipping section in Tasks =======================
 * Add as a NEW FILE named "zzShip" in the "JR Team App - API" project, at the BOTTOM (below Push). Nothing in Code.gs changes.
 *
 * Flow:  Leo (or Karan) adds a request: Uploadify memo/invoice PDF + customer, memo/invoice #, weight, box  ->
 *        Shivansh gets a phone alert (and an email if ship.TO is set), opens Tasks > Shipping, makes the label in My Malca,
 *        uploads the label + tracking on that request  ->  Leo gets a phone alert "Label ready", downloads / prints / shares it,
 *        packs, hands off, taps "Shipped".
 *
 * Who: Karan + Leo create requests and mark them shipped; Karan + Shivansh upload labels; all three see the list.
 * Storage: PDFs in Drive folder "JR Shipping Requests"; log in sheet "JR Shipping Requests (log)" in that folder (auto-created).
 * Optional Script Property:  ship.TO = Shivansh's email, for an email heads-up with the PDF attached (phone alert is sent either way).
 * Setup: run shipSetup() once from the editor (creates folder + sheet, asks for Drive/email permission), then
 *        Deploy > Manage deployments > edit > New version.
 */
var MOD_SHIP = (function () {
  var P = PropertiesService.getScriptProperties(), TZ = 'America/New_York';
  var COLS = ['id', 'sentAt', 'by', 'customer', 'doc', 'weight', 'box', 'notes', 'docFile', 'status', 'labelFile', 'tracking', 'labelAt', 'labelBy', 'shippedAt', 'shippedBy'];
  var HEAD = ['ID', 'Sent at', 'By', 'Customer', 'Memo / invoice #', 'Weight (lb)', 'Box', 'Notes', 'Memo/invoice file', 'Status', 'Label file', 'Tracking', 'Label at', 'Label by', 'Shipped at', 'Shipped by'];
  function folder_() {
    var id = P.getProperty('ship.FOLDER');
    if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
    var f = DriveApp.createFolder('JR Shipping Requests'); P.setProperty('ship.FOLDER', f.getId()); return f;
  }
  function sheet_() {
    var id = P.getProperty('ship.SHEET'), ss = null;
    if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) {} }
    if (!ss) {
      ss = SpreadsheetApp.create('JR Shipping Requests (log)'); P.setProperty('ship.SHEET', ss.getId());
      ss.getSheets()[0].appendRow(HEAD); ss.getSheets()[0].setFrozenRows(1);
      try { DriveApp.getFileById(ss.getId()).moveTo(folder_()); } catch (e) {}
    }
    return ss.getSheets()[0];
  }
  function lock_(fn) { var l = LockService.getScriptLock(); l.waitLock(25000); try { return fn(); } finally { l.releaseLock(); } }
  function clean_(s, n) { return String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').trim().slice(0, n || 120); }
  function when_(d) { return d instanceof Date ? Utilities.formatDate(d, TZ, 'MMM d, h:mm a') : String(d || ''); }
  function rows_() {
    var sh = sheet_(), last = sh.getLastRow();
    if (last < 2) return [];
    return sh.getRange(2, 1, last - 1, COLS.length).getValues().map(function (r, i) {
      var o = { _row: i + 2 }; COLS.forEach(function (c, j) { o[c] = r[j]; }); return o;
    });
  }
  function find_(id) { var r = rows_().filter(function (x) { return String(x.id) === String(id); })[0]; if (!r) throw new Error('That shipping request was not found.'); return r; }
  function write_(r) { sheet_().getRange(r._row, 1, 1, COLS.length).setValues([COLS.map(function (c) { return r[c] instanceof Date ? r[c] : (r[c] == null ? '' : r[c]); })]); }
  function pub_(r) {
    return { id: String(r.id), at: when_(r.sentAt), by: r.by, customer: r.customer, doc: String(r.doc), weight: r.weight, box: r.box, notes: r.notes,
             status: r.status || 'Waiting for label', tracking: String(r.tracking || ''), labelAt: when_(r.labelAt), labelBy: r.labelBy,
             shippedAt: when_(r.shippedAt), hasLabel: !!r.labelFile };
  }
  function pdf_(b64, max) {
    b64 = String(b64 || ''); if (!b64) throw new Error('Add the file.');
    if (b64.length > (max || 10) * 1.4 * 1024 * 1024) throw new Error('That file is too large (max ' + (max || 10) + ' MB).');
    return Utilities.base64Decode(b64);
  }
  /* The tag is the shipment's own: if the same alert ever goes twice, the phone shows one. */
  function push_(who, title, body, tag) {
    try { if (typeof MOD_PUSH !== 'undefined') MOD_PUSH._notify(who, [{ title: title, body: body, tag: tag || 'ship-' + Date.now(), url: 'index.html#ship' }]); } catch (e) {}
  }
  /* ---- the same request sent twice makes one shipment ----
     The page gives each request a number (rid) and keeps it until we answer. What has been done for it so far is kept in Script Property
     ship.rid.<person>.<rid> for 14 days: file made, row written, alert sent, email sent. A repeat carries on from there. */
  function ridKey_(rid) { return 'ship.rid.' + JR__name + '.' + rid; }
  function hash_(t) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t, Utilities.Charset.UTF_8)); }
  function newId_() { var x; do { x = Utilities.getUuid().slice(0, 8); } while (/^\d+(e\d+)?$/i.test(x)); return x; }   // never one the sheet would turn into a number
  function tidy_() {
    try { P.getKeys().forEach(function (k) { if (k.indexOf('ship.rid.') !== 0) return; var o = null; try { o = JSON.parse(P.getProperty(k)); } catch (e) {} if (!o || Date.now() - o.t > 14 * 864e5) P.deleteProperty(k); }); } catch (e) {}
  }
  function list() {
    var all = rows_().reverse(), open = all.filter(function (r) { return r.status !== 'Shipped'; }), done = all.filter(function (r) { return r.status === 'Shipped'; }).slice(0, 15);
    return { items: open.concat(done).map(pub_), me: JR__name };
  }
  function send(p) {
    if (['Karan', 'Leo'].indexOf(JR__name) < 0) throw new Error('Only Leo or Karan can request a label.');
    p = p || {};
    var customer = clean_(p.customer, 80), doc = clean_(p.doc, 40), weight = clean_(p.weight, 10), box = clean_(p.box, 30), notes = clean_(p.notes, 500);
    if (!customer || !doc || !weight || !box) throw new Error('Customer, memo/invoice #, weight and box are required.');
    if (!(Number(weight) > 0)) throw new Error('Weight must be a number of pounds.');
    var bytes = pdf_(p.b64, 10);
    if (String.fromCharCode.apply(null, bytes.slice(0, 4)) !== '%PDF') throw new Error('That file is not a PDF.');
    var rid = String(p.rid || ''); if (rid && !/^[A-Za-z0-9_-]{8,60}$/.test(rid)) throw new Error('That request could not be read. Reload the page and try again.');
    if (!rid) rid = 'x' + Utilities.getUuid().replace(/-/g, '');                     // a page from before request numbers
    var key = ridKey_(rid), h = hash_(JSON.stringify([customer, doc, weight, box, notes]) + String(p.b64));
    var name = 'SHIP ' + doc.replace(/[^\w.-]/g, '') + ' ' + customer.replace(/[^\w .-]/g, '').slice(0, 30) + '.pdf', temp = name.replace(/\.pdf$/, ' (' + rid + ').pdf');
    var blob = Utilities.newBlob(bytes, 'application/pdf', name), by = JR__name;
    var mine = lock_(function () {
      var o = null; try { o = JSON.parse(P.getProperty(key) || 'null'); } catch (e) {}
      if (o && o.h !== h) throw new Error('This request was already sent with different details. Reload the page and make a new one.');
      var keep = function () { P.setProperty(key, JSON.stringify(o)); };
      if (!o) { o = { h: h, t: Date.now(), id: newId_() }; keep(); tidy_(); }
      if (!o.file) {                                                                 // made under a name that holds the request number, so a file made just before a crash is found again
        var it = folder_().getFilesByName(temp), f = it.hasNext() ? it.next() : folder_().createFile(Utilities.newBlob(bytes, 'application/pdf', temp));
        o.file = f.getId(); keep(); try { f.setName(name); } catch (e) {}
      }
      if (!o.row) {
        if (!rows_().some(function (r) { return String(r.id) === o.id; })) sheet_().appendRow([o.id, new Date(), by, customer, doc, Number(weight), box, notes, o.file, 'Waiting for label', '', '', '', '', '', '']);
        SpreadsheetApp.flush(); o.row = 1; keep();
      }
      var todo = { id: o.id, push: !o.push || (o.push !== 'sent' && Date.now() - o.push > 120000), mail: !o.mail };
      if (todo.push) o.push = Date.now();                                            // an alert cut off half way goes again (same tag: the phone shows one)
      o.mail = o.mail || 1; if (todo.push || todo.mail) keep();                      // an email is claimed before it goes: if Google stops right here it is skipped, never sent twice. The alert and the Shipping list still have it
      return todo;
    });
    if (mine.push) push_('Shivansh', 'Label needed: ' + customer, 'Memo/invoice ' + doc + ' · ' + weight + ' lb · ' + box + '. Open Tasks > Shipping.', 'ship-' + mine.id);
    if (mine.push) lock_(function () { try { var o = JSON.parse(P.getProperty(key)); o.push = 'sent'; P.setProperty(key, JSON.stringify(o)); } catch (e) {} });
    var to = mine.mail ? clean_(P.getProperty('ship.TO'), 300) : '';
    if (to) {
      try {
        MailApp.sendEmail(to, 'SHIP | ' + customer + ' | ' + doc,
          'Hi Shivansh,\n\nA new label is needed. The memo / invoice is attached.\n\nCustomer: ' + customer + '\nMemo / invoice #: ' + doc +
          '\nPacked weight: ' + weight + ' lb\nBox: ' + box + '\n' + (notes ? 'Notes: ' + notes + '\n' : '') +
          '\nMake the label in My Malca, then upload it with the tracking number in the app: Tasks > Shipping.\n\n' +
          'Rules: declared value = the memo/invoice total. Generic description only, never jewelry, diamond, gold or similar. ' +
          'Over Karan\'s limit or international: ask Karan first. Add the customer\'s email in Malca so they get tracking.\n\nRequested by ' + JR__name + '.',
          { attachments: [blob], name: 'JR Shipping' });
      } catch (e) {}
    }
    return list();
  }
  function addLabel(id, p) {
    if (['Karan', 'Shivansh'].indexOf(JR__name) < 0) throw new Error('Only Shivansh or Karan can add a label.');
    p = p || {};
    var tracking = clean_(p.tracking, 60);
    if (!tracking) throw new Error('Type the tracking number.');
    var bytes = pdf_(p.b64, 10), mime = String(p.mime || '');
    var isPdf = String.fromCharCode.apply(null, bytes.slice(0, 4)) === '%PDF';
    if (!isPdf && !/^image\/(png|jpeg|gif)$/.test(mime)) throw new Error('The label must be a PDF or an image.');
    return lock_(function () {
      var r = find_(id);
      if (r.status === 'Shipped') throw new Error('That one is already shipped.');
      var ext = isPdf ? 'pdf' : mime.split('/')[1].replace('jpeg', 'jpg');
      var f = folder_().createFile(Utilities.newBlob(bytes, isPdf ? 'application/pdf' : mime, 'LABEL ' + String(r.doc).replace(/[^\w.-]/g, '') + ' ' + tracking.replace(/[^\w-]/g, '') + '.' + ext));
      if (r.labelFile) { try { DriveApp.getFileById(String(r.labelFile)).setTrashed(true); } catch (e) {} }
      r.labelFile = f.getId(); r.tracking = tracking; r.status = 'Label ready'; r.labelAt = new Date(); r.labelBy = JR__name;
      write_(r);
      var msg = r.customer + ' · ' + r.doc + ' · tracking ' + tracking + '. Tap to print.';
      push_('Leo', 'Label ready: ' + r.customer, msg);
      if (r.by && r.by !== 'Leo' && r.by !== 'Karan') push_(r.by, 'Label ready: ' + r.customer, msg);
      return list();
    });
  }
  function shipped(id) {
    if (['Karan', 'Leo'].indexOf(JR__name) < 0) throw new Error('Only Leo or Karan can mark it shipped.');
    return lock_(function () {
      var r = find_(id);
      if (!r.labelFile) throw new Error('There is no label yet.');
      r.status = 'Shipped'; r.shippedAt = new Date(); r.shippedBy = JR__name; write_(r);
      return list();
    });
  }
  function file(id, kind) {
    var r = find_(id), fid = kind === 'label' ? r.labelFile : r.docFile;
    if (!fid) throw new Error(kind === 'label' ? 'There is no label yet.' : 'The memo/invoice file is missing.');
    var f = DriveApp.getFileById(String(fid)), b = f.getBlob();
    return { name: f.getName(), mime: b.getContentType(), b64: Utilities.base64Encode(b.getBytes()) };
  }
  return { list: list, send: send, addLabel: addLabel, shipped: shipped, file: file };
})();

/* ---- plug into the router (no edits to Code.gs needed). Keep this file BELOW Code.gs and Push. ---- */
var JR_SHIP_MOD_ = { who: ['Karan', 'Leo', 'Shivansh'], pub: ['list', 'send', 'addLabel', 'shipped', 'file'] };
JR_MODS.ship = JR_SHIP_MOD_;
var JR_route_before_ship_ = JR_route_;
JR_route_ = function (q) {
  JR_MODS.ship = JR_SHIP_MOD_;
  if (q && String(q.m || '') === 'ship') {
    var f = String(q.f || ''), a = Array.isArray(q.a) ? q.a : [];
    if (JR_SHIP_MOD_.pub.indexOf(f) < 0) throw new Error('Unknown action.');
    var name = q.t ? MOD_TASKS._who(String(q.t)) : null;
    if (!name) return { __auth: true };
    if (JR_SHIP_MOD_.who.indexOf(name) < 0) throw new Error('Shipping is not open to ' + name + '.');
    JR__name = name;
    return MOD_SHIP[f].apply(null, a);
  }
  return JR_route_before_ship_(q);
};

/** Run once from the editor after adding this file. */
function shipSetup() {
  JR__name = 'Karan';
  var SP = PropertiesService.getScriptProperties();
  if (!SP.getProperty('ship.TO')) SP.setProperty('ship.TO', 'shivash@jupiterrain.com');   // Shivansh's email (email heads-up; phone alert is sent either way)
  var r = MOD_SHIP.list();
  Logger.log('Shipping ready: ' + r.items.length + ' requests. Email heads-up to Shivansh: ' + (PropertiesService.getScriptProperties().getProperty('ship.TO') || 'off (add ship.TO to turn on)'));
  Logger.log('Email quota left today: ' + MailApp.getRemainingDailyQuota());
}

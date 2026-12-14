/* ======================= MOD_MEET — Partner catch-ups with Chetan & Ajay (Karan only) =======================
 * Add as a NEW FILE named "Meetings" in the "JR Team App - API" project, BELOW Code.gs (and below Calls).
 * Nothing in Code.gs changes: this file plugs itself into the router as module "meet".
 * Data: Google Sheet "JR Partner Meetings (private)", created on first run in the deploying account.
 *   Its id is kept in Script Property meet.SHEET_ID. Only Karan can open this part of the app.
 * Schedule: Mon / Wed / Fri at 11:00 New York time (9:30 PM India) by default; changeable from the page.
 * Meetings are not stored until Karan writes something in one, so the calendar never fills the sheet.
 */
var MOD_MEET = (function () {
  var TZ = 'America/New_York';
  var P = PropertiesService.getScriptProperties();
  var TABS = {
    Meetings: ['id', 'date', 'time', 'status', 'updates', 'decisions', 'recap', 'updated'],
    Items: ['id', 'kind', 'text', 'owner', 'status', 'meetingId', 'doneIn', 'notes', 'created', 'updated'],
    Appts: ['id', 'date', 'time', 'end', 'title', 'who', 'withWhom', 'place', 'notes', 'status', 'created', 'updated'],
    Settings: ['key', 'value', 'updated']
  };
  var OWNERS = ['Karan', 'Chetan', 'Ajay'];
  var KINDS = ['topic', 'action', 'decide'];
  var APPT_WHO = ['Karan', 'Leo', 'DD', 'Shivansh', 'Yoki', 'Bora', 'Maggie'];   // who goes to the appointment
  var DEFAULTS = { days: '1,3,5', time: '11:00', partners: 'Chetan, Ajay' };

  function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
  function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
  function txt_(v, n) { return String(v == null ? '' : v).trim().slice(0, n || 2000); }
  function ss_() {
    var id = P.getProperty('meet.SHEET_ID'), ss = null;
    if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
    if (!ss) {
      ss = SpreadsheetApp.create('JR Partner Meetings (private)');
      P.setProperty('meet.SHEET_ID', ss.getId());
      ss.getSheets()[0].setName('Meetings');
    }
    return ss;
  }
  function tab_(name) {
    var cols = TABS[name], ss = ss_(), sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() < 1 || String(sh.getRange(1, cols.length).getValue()) !== cols[cols.length - 1]) {
      sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
      sh.setFrozenRows(1);
      sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@');
    }
    return sh;
  }
  function read_(name) {
    var cols = TABS[name], sh = tab_(name), last = sh.getLastRow();
    if (last < 2) return { sh: sh, rows: [] };
    var vals = sh.getRange(2, 1, last - 1, cols.length).getDisplayValues();
    var rows = [];
    vals.forEach(function (r, i) {
      if (!r[0]) return;
      var o = { _row: i + 2 }; cols.forEach(function (c, j) { o[c] = r[j]; }); rows.push(o);
    });
    return { sh: sh, rows: rows };
  }
  function line_(o, cols) { return cols.map(function (c) { return o[c] == null ? '' : String(o[c]); }); }
  function put_(name, o, row) {
    var cols = TABS[name], sh = tab_(name);
    if (row) sh.getRange(row, 1, 1, cols.length).setValues([line_(o, cols)]);
    else { var r = sh.getLastRow() + 1; sh.getRange(r, 1, 1, cols.length).setNumberFormat('@').setValues([line_(o, cols)]); }
  }
  function strip_(o) { var c = {}; Object.keys(o).forEach(function (k) { if (k !== '_row') c[k] = o[k]; }); return c; }
  function locked_(fn) { var l = LockService.getScriptLock(); l.waitLock(20000); try { return fn(); } finally { l.releaseLock(); } }

  function settings_() {
    var s = {}; Object.keys(DEFAULTS).forEach(function (k) { s[k] = DEFAULTS[k]; });
    read_('Settings').rows.forEach(function (r) { if (r.key in DEFAULTS && r.value !== '') s[r.key] = r.value; });
    return s;
  }
  function out_() {
    var items = read_('Items').rows.map(strip_);
    var cutoff = Utilities.formatDate(new Date(Date.now() - 120 * 864e5), TZ, 'yyyy-MM-dd');
    return {
      me: 'Karan', today: today_(), now: now_(), settings: settings_(),
      meetings: read_('Meetings').rows.map(strip_),
      items: items.filter(function (i) { return i.status !== 'done' || String(i.updated).slice(0, 10) >= cutoff; }),
      appts: read_('Appts').rows.map(strip_).filter(function (a) { return String(a.date) >= cutoff; }),
      sheetUrl: ss_().getUrl()
    };
  }

  function boot() { return out_(); }

  /** Save notes for one meeting (id = its date, yyyy-MM-dd). */
  function saveMeeting(id, f) {
    id = txt_(id, 10); f = f || {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(id)) throw new Error('Bad meeting date.');
    return locked_(function () {
      var t = read_('Meetings'), cur = t.rows.filter(function (r) { return r.id === id; })[0];
      var o = cur ? strip_(cur) : { id: id, date: id, time: settings_().time, status: 'Scheduled' };
      ['updates', 'decisions', 'recap'].forEach(function (k) { if (k in f) o[k] = txt_(f[k], 20000); });
      if ('time' in f && /^\d{1,2}:\d{2}$/.test(String(f.time))) o.time = String(f.time);
      if ('status' in f && ['Scheduled', 'Done', 'Skipped'].indexOf(String(f.status)) >= 0) o.status = String(f.status);
      o.updated = now_();
      put_('Meetings', o, cur && cur._row);
      return out_();
    });
  }

  function addItem(f) {
    f = f || {};
    var text = txt_(f.text, 1000); if (!text) throw new Error('Type the topic first.');
    return locked_(function () {
      var t = read_('Items'), n = 0;
      t.rows.forEach(function (r) { var m = /^MI-(\d+)$/.exec(r.id); if (m) n = Math.max(n, +m[1]); });
      put_('Items', {
        id: 'MI-' + (n + 1), kind: KINDS.indexOf(f.kind) >= 0 ? f.kind : 'topic', text: text,
        owner: OWNERS.indexOf(f.owner) >= 0 ? f.owner : '', status: 'open', meetingId: txt_(f.meetingId, 10),
        doneIn: '', notes: txt_(f.notes, 2000), created: now_(), updated: now_()
      });
      return out_();
    });
  }

  function updateItem(id, f) {
    f = f || {};
    return locked_(function () {
      var cur = read_('Items').rows.filter(function (r) { return r.id === String(id); })[0];
      if (!cur) throw new Error('That item was removed.');
      var o = strip_(cur);
      if ('text' in f) { var tx = txt_(f.text, 1000); if (tx) o.text = tx; }
      if ('notes' in f) o.notes = txt_(f.notes, 2000);
      if ('owner' in f) o.owner = OWNERS.indexOf(f.owner) >= 0 ? f.owner : '';
      if ('kind' in f && KINDS.indexOf(f.kind) >= 0) o.kind = f.kind;
      if ('status' in f) { o.status = f.status === 'done' ? 'done' : 'open'; o.doneIn = o.status === 'done' ? txt_(f.doneIn || today_(), 10) : ''; }
      o.updated = now_();
      put_('Items', o, cur._row);
      return out_();
    });
  }

  function removeItem(id) {
    return locked_(function () {
      var cur = read_('Items').rows.filter(function (r) { return r.id === String(id); })[0];
      if (cur) tab_('Items').deleteRow(cur._row);
      return out_();
    });
  }

  function saveSchedule(f) {
    f = f || {};
    var days = String(f.days || '').split(',').map(Number).filter(function (d) { return d >= 0 && d <= 6; });
    var time = String(f.time || '');
    if (!days.length) throw new Error('Pick at least one day.');
    if (!/^\d{1,2}:\d{2}$/.test(time)) throw new Error('Pick a time.');
    return locked_(function () {
      var t = read_('Settings');
      [['days', days.join(',')], ['time', time]].forEach(function (kv) {
        var cur = t.rows.filter(function (r) { return r.key === kv[0]; })[0];
        put_('Settings', { key: kv[0], value: kv[1], updated: now_() }, cur && cur._row);
      });
      return out_();
    });
  }

  /* ---- Appointments (Karan adds them on the Calendar tab) ---- */
  function apptFields_(o, f) {
    if ('title' in f) { var t = txt_(f.title, 300); if (t) o.title = t; }
    if ('date' in f) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(f.date))) throw new Error('Pick a date.'); o.date = String(f.date); }
    ['time', 'end'].forEach(function (k) { if (k in f) o[k] = /^\d{1,2}:\d{2}$/.test(String(f[k])) ? String(f[k]) : ''; });
    if ('who' in f) o.who = APPT_WHO.indexOf(f.who) >= 0 ? f.who : 'Karan';
    if ('withWhom' in f) o.withWhom = txt_(f.withWhom, 200);
    if ('place' in f) o.place = txt_(f.place, 300);
    if ('notes' in f) o.notes = txt_(f.notes, 2000);
    if ('status' in f && ['Scheduled', 'Done', 'Cancelled'].indexOf(String(f.status)) >= 0) o.status = String(f.status);
    return o;
  }
  function addAppt(f) {
    f = f || {};
    if (!txt_(f.title)) throw new Error('Type what the appointment is.');
    return locked_(function () {
      var n = 0;
      read_('Appts').rows.forEach(function (r) { var m = /^AP-(\d+)$/.exec(r.id); if (m) n = Math.max(n, +m[1]); });
      var o = apptFields_({ id: 'AP-' + (n + 1), time: '', end: '', who: 'Karan', withWhom: '', place: '', notes: '', status: 'Scheduled', created: now_() }, f);
      if (!o.date) throw new Error('Pick a date.');
      o.updated = now_();
      put_('Appts', o);
      return out_();
    });
  }
  function updateAppt(id, f) {
    return locked_(function () {
      var cur = read_('Appts').rows.filter(function (r) { return r.id === String(id); })[0];
      if (!cur) throw new Error('That appointment was removed.');
      var o = apptFields_(strip_(cur), f || {}); o.updated = now_();
      put_('Appts', o, cur._row);
      return out_();
    });
  }
  function removeAppt(id) {
    return locked_(function () {
      var cur = read_('Appts').rows.filter(function (r) { return r.id === String(id); })[0];
      if (cur) tab_('Appts').deleteRow(cur._row);
      return out_();
    });
  }

  return { boot: boot, saveMeeting: saveMeeting, addItem: addItem, updateItem: updateItem, removeItem: removeItem, saveSchedule: saveSchedule,
    addAppt: addAppt, updateAppt: updateAppt, removeAppt: removeAppt };
})();

/* ---- plug into the router (no edits to Code.gs needed). Keep this file BELOW Code.gs. ---- */
var JR_MEET_MOD_ = { who: ['Karan'], pub: ['boot', 'saveMeeting', 'addItem', 'updateItem', 'removeItem', 'saveSchedule', 'addAppt', 'updateAppt', 'removeAppt'] };
JR_MODS.meet = JR_MEET_MOD_;
var JR_route_before_meet_ = JR_route_;
JR_route_ = function (q) {
  JR_MODS.meet = JR_MEET_MOD_;
  if (q && String(q.m || '') === 'meet') {
    var f = String(q.f || ''), a = Array.isArray(q.a) ? q.a : [];
    if (JR_MEET_MOD_.pub.indexOf(f) < 0) throw new Error('Unknown action.');
    var name = q.t ? MOD_TASKS._who(String(q.t)) : null;
    if (!name) return { __auth: true };
    if (JR_MEET_MOD_.who.indexOf(name) < 0) throw new Error('This part of the app is not open to ' + name + '.');
    JR__name = name;
    return MOD_MEET[f].apply(null, a);
  }
  return JR_route_before_meet_(q);
};

/** Run once from the editor after adding this file: creates the private sheet and logs its link. */
function meetSetup() {
  var r = MOD_MEET.boot();
  try { SpreadsheetApp.openByUrl(r.sheetUrl).addEditor('karan@jupiterrain.com'); } catch (e) {}
  Logger.log('Partner Meetings OK: ' + r.sheetUrl); return r.sheetUrl;
}

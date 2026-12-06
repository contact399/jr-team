/* ======================= Register → People (one account per person) =======================
 * Add as a NEW FILE named "zzRegPeople" in the "JR Team App - API" project (anywhere after "zzRegPay").
 * Nothing else changes. To switch it off, delete this file.
 *
 * Sheet "JR Register (private)" gets a tab "People" (made automatically if missing):
 *   name      — the name shown in the app
 *   aliases   — other spellings, comma separated (Uploadify company/contact names, register names, Zoho names)
 *   zoho      — the old Zoho balance (+ they owe us / − we owe them), for reference only until the cutover
 *   extra     — money not in Uploadify or the register (+ they owe us / − we owe them): Zoho-only balances,
 *               agreed opening amounts, close-outs
 *   extraNote — why the extra is there
 *   status    — open · internal · closed
 *   note      — free text
 *   updated   — when it was last changed
 * The page works out each person's balance from Uploadify (open invoices and purchases), the register
 * (loans, money held, paid-for-others) and the extra. Only Karan can call this (register module, passcode).
 */
var JR_PCOLS_ = ['name', 'aliases', 'zoho', 'extra', 'extraNote', 'status', 'note', 'updated'];
var JRPP_STATUS_ = ['open', 'internal', 'closed'];

function JRPP_txt_(v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); }
function JRPP_num_(v) { var n = Math.round(Number(v || 0) * 100) / 100; if (!isFinite(n) || Math.abs(n) > 100000000) throw new Error('Bad amount.'); return n; }
function JRPP_out_(o) {
  return { name: String(o.name || ''), aliases: String(o.aliases || ''), zoho: JRP_r2_(o.zoho), extra: JRP_r2_(o.extra), extraNote: String(o.extraNote || ''),
    status: JRPP_STATUS_.indexOf(String(o.status)) >= 0 ? String(o.status) : 'open', note: String(o.note || ''), updated: String(o.updated || '') };
}

MOD_REG.peopleBoot = function () {
  return { people: JRP_read_('People', JR_PCOLS_).rows.filter(function (o) { return String(o.name || '').trim(); }).map(JRPP_out_) };
};

/* p: {name, was (old name when renaming, optional), aliases, extra, extraNote, status, note}. zoho is never changed from the page. */
MOD_REG.peopleSave = function (p) {
  p = p || {};
  var name = JRPP_txt_(p.name, 80), was = JRPP_txt_(p.was || p.name, 80);
  if (!name) throw new Error('Give the person a name.');
  var status = JRPP_STATUS_.indexOf(String(p.status)) >= 0 ? String(p.status) : 'open';
  var fields = { aliases: JRPP_txt_(p.aliases, 400), extra: JRPP_num_(p.extra), extraNote: JRPP_txt_(p.extraNote, 200), status: status, note: JRPP_txt_(p.note, 400) };
  return JRP_lock_(function () {
    var t = JRP_read_('People', JR_PCOLS_), low = function (s) { return String(s || '').trim().toLowerCase(); };
    var row = t.rows.filter(function (o) { return low(o.name) === low(was); })[0];
    if (low(name) !== low(was) && t.rows.some(function (o) { return low(o.name) === low(name); })) throw new Error('There is already someone called ' + name + '.');
    var stamp = JRP_now_();
    if (row) {
      row.name = name; Object.keys(fields).forEach(function (k) { row[k] = fields[k]; }); row.updated = stamp;
      JRP_write_(t.sh, row, JR_PCOLS_);
    } else {
      var o = { name: name, zoho: 0, updated: stamp }; Object.keys(fields).forEach(function (k) { o[k] = fields[k]; });
      JRP_append_(t.sh, [JR_PCOLS_.map(function (c) { return o[c] == null ? '' : o[c]; })], JR_PCOLS_.length);
    }
    JRP_log_('people-save', '', name + ' · extra ' + fields.extra + ' · ' + status);
    return MOD_REG.peopleBoot();
  });
};

['peopleBoot', 'peopleSave'].forEach(function (f) { if (JR_REG_MOD_.pub.indexOf(f) < 0) JR_REG_MOD_.pub.push(f); });

/** Editor check after adding this file. */
function regPeopleSetup() { var b = MOD_REG.peopleBoot(); Logger.log('People: ' + b.people.length); }

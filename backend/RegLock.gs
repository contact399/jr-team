/* ======================= Register lock: a second passcode for the money pages =======================
 * Add as a NEW FILE named "zzzRegLock" in the "JR Team App - API" project, as the LAST file.
 * Nothing else changes. To switch it off, delete this file (the register then opens with the normal PIN only).
 *
 * Every call to the Register ("reg") and Payroll ("payroll") modules needs, on top of Karan's sign-in:
 *   an unlock key, given only after the register passcode is typed. The key is tied to that sign-in,
 *   lasts 4 hours (or until "Lock" / closing the browser tab), and lives only on the server's cache.
 * The passcode is stored only as a salted SHA-256 hash in Script Properties, never in the code.
 * 5 wrong passcodes locks the register for 30 minutes for everyone; 20 wrong in a day locks it until
 * Karan runs regLockReset() from the Apps Script editor (which needs his Google login).
 * Forgot the passcode? Run regLockReset() from the editor; the next visit asks for a new one.
 */
var JR_RL_MODS_ = ['reg', 'payroll'];
var JR_RL_HOURS_ = 4;

var JR_RL_ = (function () {
  var P = function () { return PropertiesService.getScriptProperties(); };
  var C = function () { return CacheService.getScriptCache(); };
  function hash_(pass, salt) {
    var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + pass, Utilities.Charset.UTF_8);
    for (var i = 0; i < 2000; i++) b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, b.concat(Utilities.newBlob(salt).getBytes()));
    return Utilities.base64Encode(b);
  }
  function now_() { return Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd HH:mm'); }
  function log_(what) { try { if (typeof JRP_log_ === 'function') JRP_log_('lock: ' + what, '', ''); } catch (e) {} }
  function boss_(t) { var n = t ? MOD_TASKS._who(String(t)) : null; if (n !== 'Karan') throw new Error('Only Karan can open the register.'); return n; }
  function isSet_() { return !!P().getProperty('reglock.hash'); }
  function locked_() {
    if (P().getProperty('reglock.hardLock')) return 'Locked after too many wrong passcodes. Run regLockReset() in Apps Script to open it again.';
    if (C().get('reglock.cool')) return 'Too many wrong passcodes. Try again in 30 minutes.';
    return '';
  }
  function valid(t, u) {
    if (!t || !u || !/^[a-f0-9]{48}$/.test(String(u))) return false;
    return C().get('reglock.k.' + u) === Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(t)));
  }
  function issue_(t) {
    var u = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 48);
    C().put('reglock.k.' + u, Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(t))), JR_RL_HOURS_ * 3600);
    return u;
  }
  function fail_() {
    var c = C(), n = Number(c.get('reglock.fails') || 0) + 1, day = 'reglock.day.' + Utilities.formatDate(new Date(), 'America/New_York', 'yyyyMMdd');
    c.put('reglock.fails', String(n), 1800);
    var d = Number(P().getProperty(day) || 0) + 1; P().setProperty(day, String(d));
    log_('wrong passcode (' + n + ' in 30 min, ' + d + ' today)');
    if (n >= 5) { c.put('reglock.cool', '1', 1800); c.remove('reglock.fails'); }
    if (d >= 20) P().setProperty('reglock.hardLock', now_());
  }
  function strong_(p) {
    p = String(p || '');
    if (p.length < 6) throw new Error('Use at least 6 characters.');
    if (/^(\d)\1+$/.test(p) || /^(0123456789|1234567890|123456|654321|password)/i.test(p)) throw new Error('Too easy to guess. Pick another.');
    if (/^\d+$/.test(p) && p === (PINS_HINT_() || '')) throw new Error('Don’t reuse your sign-in PIN.');
    return p;
  }
  function PINS_HINT_() { try { return MOD_TASKS._pins && MOD_TASKS._pins.Karan; } catch (e) { return ''; } }
  return {
    status: function (t) { boss_(t); return { set: isSet_(), locked: locked_() }; },
    setup: function (t, pass) {               // first time only
      boss_(t);
      if (isSet_()) throw new Error('A passcode is already set. Use Change passcode.');
      var salt = Utilities.getUuid(); P().setProperties({ 'reglock.salt': salt, 'reglock.hash': hash_(strong_(pass), salt) });
      log_('passcode created'); return { u: issue_(t), hours: JR_RL_HOURS_ };
    },
    unlock: function (t, pass) {
      boss_(t);
      if (!isSet_()) return { setup: true };
      var l = locked_(); if (l) throw new Error(l);
      Utilities.sleep(400);
      if (hash_(String(pass || ''), P().getProperty('reglock.salt')) !== P().getProperty('reglock.hash')) { fail_(); throw new Error('Wrong passcode.'); }
      C().remove('reglock.fails'); log_('unlocked');
      return { u: issue_(t), hours: JR_RL_HOURS_ };
    },
    change: function (t, oldPass, newPass) {
      boss_(t);
      var l = locked_(); if (l) throw new Error(l);
      if (hash_(String(oldPass || ''), P().getProperty('reglock.salt')) !== P().getProperty('reglock.hash')) { fail_(); throw new Error('Current passcode is wrong.'); }
      var salt = Utilities.getUuid(); P().setProperties({ 'reglock.salt': salt, 'reglock.hash': hash_(strong_(newPass), salt) });
      log_('passcode changed'); return { u: issue_(t), hours: JR_RL_HOURS_ };
    },
    lock: function (t, u) { if (u && /^[a-f0-9]{48}$/.test(String(u))) C().remove('reglock.k.' + u); return { ok: true }; },
    valid: valid
  };
})();

var JR_route_before_reglock_ = JR_route_;
JR_route_ = function (q) {
  var m = String((q && q.m) || ''), f = String((q && q.f) || ''), a = Array.isArray(q && q.a) ? q.a : [];
  if (m === 'reglock') {
    if (['status', 'setup', 'unlock', 'change', 'lock'].indexOf(f) < 0) throw new Error('Unknown action.');
    var t = String(q.t || '');
    if (f === 'lock') return JR_RL_.lock(t, a[0]);
    if (f === 'status') return JR_RL_.status(t);
    if (f === 'setup') return JR_RL_.setup(t, a[0]);
    if (f === 'unlock') return JR_RL_.unlock(t, a[0]);
    return JR_RL_.change(t, a[0], a[1]);
  }
  if (JR_RL_MODS_.indexOf(m) >= 0) {
    var name = q.t ? MOD_TASKS._who(String(q.t)) : null;
    if (!name) return { __auth: true };
    if (!JR_RL_.valid(String(q.t), String(q.u || ''))) throw new Error('REG_LOCKED');
  }
  return JR_route_before_reglock_(q);
};

/** Editor: forgot the passcode, or locked out. Clears it; the next visit to the register asks for a new one. */
function regLockReset() {
  var P = PropertiesService.getScriptProperties();
  ['reglock.hash', 'reglock.salt', 'reglock.hardLock'].forEach(function (k) { P.deleteProperty(k); });
  CacheService.getScriptCache().removeAll(['reglock.cool', 'reglock.fails']);
  Logger.log('Register passcode cleared. Open the register to set a new one.');
}
/** Editor check after adding this file. */
function regLockCheck() { Logger.log('Register lock: ' + (PropertiesService.getScriptProperties().getProperty('reglock.hash') ? 'passcode set' : 'no passcode yet (asks on next visit)') + ' · covers ' + JR_RL_MODS_.join(', ')); }

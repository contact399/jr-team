/* ======================= MOD_RAPCALC — Rap Calc pricing rules =======================
 * Add as a NEW FILE named "RapCalc" in the "JR Team App - API" project, BELOW Code.gs, Register and Calls.
 * Nothing in Code.gs changes: this file plugs itself into the router as module "rapcalc".
 *
 * Two versions of the same page:
 *   - EDITORS (Karan) set the discounts and prices, and can type any discount on the page.
 *   - Everyone else in WHO gets the fixed version: the rules are sent to the page read-only.
 * The rules live in Script Property rapcalc.RULES. They are never in the website's public code.
 */
var MOD_RAPCALC = (function () {
  var P = PropertiesService.getScriptProperties();
  var EDITORS = ['Karan'];
  var KEYS = ['gr', 'gf', 'or', 'of', 'p1', 'p2', 'p3'];   // % off: GIA round/fancy, other lab round/fancy; $ per carat: under 0.40, under 0.70, no cert under 1 ct
  function get_() { try { return JSON.parse(P.getProperty('rapcalc.RULES') || '{}') || {}; } catch (e) { return {}; } }
  function rules(name) { return { rules: get_(), canEdit: EDITORS.indexOf(name) >= 0 }; }
  function saveRules(name, r) {
    if (EDITORS.indexOf(name) < 0) throw new Error('Only Karan can change the rules.');
    var o = {};
    KEYS.forEach(function (k) {
      var v = parseFloat(r && r[k]);
      if (!isFinite(v) || v < 0) return;
      if (k.charAt(0) !== 'p' && v > 100) throw new Error('A discount cannot be more than 100%.');
      o[k] = v;
    });
    P.setProperty('rapcalc.RULES', JSON.stringify(o));
    return { rules: o, canEdit: true };
  }
  return { rules: rules, saveRules: saveRules };
})();

/* ---- plug into the router (no edits to Code.gs needed). Keep this file BELOW Code.gs, Register and Calls. ---- */
var JR_RAPCALC_MOD_ = { who: ['Karan', 'Shivansh', 'Priyanshu'], pub: ['rules', 'saveRules'] };   // who may open Rap Calc
JR_MODS.rapcalc = JR_RAPCALC_MOD_;
var JR_route_before_rapcalc_ = JR_route_;
JR_route_ = function (q) {
  JR_MODS.rapcalc = JR_RAPCALC_MOD_;
  if (q && String(q.m || '') === 'rapcalc') {
    var f = String(q.f || ''), a = Array.isArray(q.a) ? q.a : [];
    if (JR_RAPCALC_MOD_.pub.indexOf(f) < 0) throw new Error('Unknown action.');
    var name = q.t ? MOD_TASKS._who(String(q.t)) : null;
    if (!name) return { __auth: true };
    if (JR_RAPCALC_MOD_.who.indexOf(name) < 0) throw new Error('This part of the app is not open to ' + name + '.');
    JR__name = name;
    return MOD_RAPCALC[f](name, a[0]);
  }
  return JR_route_before_rapcalc_(q);
};

/* ======================= Bins: turn a non-stock item into a stock (Uploadify) item =======================
 * Add as a NEW FILE named "zzBinsLink" in the "JR Team App - API" project, at the BOTTOM.
 * Nothing in Code.gs changes: this file adds one action to the Bins module and one to the sync key route.
 *
 * BT_linkNonStock({ sku: 'NS-003', newSku: 'J1234' })  — Karan only, from the Bins page ("Link to Uploadify SKU").
 *   The bin row keeps its bin, status, owner and history; its SKU becomes the Uploadify SKU, it stops being
 *   non-stock, and the description becomes the Uploadify title (when that SKU is already in the synced list).
 * Claude (Ask Claude) calls the same thing after it lists the item in Uploadify, through the sync-key route:
 *   POST {m:'sync', f:'linkNS', k:<Bin Tracker 'Sync Key'!A2>, a:[{sku, newSku}]}
 */
function BT_linkNonStock(p) {
  var me = II_me_();
  if (!me.isAdmin) throw new Error('Only Karan can turn a non-stock item into a stock item.');
  p = p || {};
  var ns = II_norm_(p.sku), nk = II_norm_(p.newSku);
  if (!/^NS-\d+$/.test(ns)) throw new Error('Pick the non-stock item (NS-…) to link.');
  if (!nk || /^NS-/.test(nk) || !/^[A-Z0-9][A-Z0-9._\/-]{0,40}$/.test(nk)) throw new Error('Type the Uploadify SKU to link it to.');
  BT_ensureCols_();
  return II_mutate_(function () {
    var t = II_read_(BT_T.ITEMS);
    var it = II_find_(t, ns);
    if (!it || !BT_isNS_(it)) throw new Error(ns + ' is not a non-stock item.');
    var dup = II_find_(t, nk);
    if (dup && dup._row !== it._row) throw new Error(nk + ' is already in the bin list (' + (dup.Bin || dup.Status) + '). Take one of them out first.');
    var c = II_cat_(nk), was = String(it.Description || '');
    it.SKU = nk;
    it['Non-Stock'] = '';
    if (c && c.title) it.Description = c.title;
    it['Updated By'] = me.name; it['Updated At'] = new Date();
    II_writeRow_(t, it);
    II_log_(nk, 'Linked to Uploadify', ns, it.Bin || '', 'Was non-stock ' + ns + ': ' + was.slice(0, 120), me.name, 'manual',
      'bin' + (it.Owner ? ' · owner: ' + it.Owner : ''));
    return { ok: true, sku: nk, inList: !!c,
      msg: ns + ' is now stock item ' + nk + (c ? '' : '. It isn\'t in the Uploadify list here yet — the title and photo will show after the next sync.'),
      item: BT_pub_(it) };
  });
}

JR_BINS.BT_linkNonStock = BT_linkNonStock;
if (JR_MODS.bins.pub.indexOf('BT_linkNonStock') < 0) JR_MODS.bins.pub.push('BT_linkNonStock');

/* Claude's route: same sync key the Uploadify catalog sync already uses. */
var JR_route_before_binslink_ = JR_route_;
JR_route_ = function (q) {
  if (q && String(q.m || '') === 'sync' && String(q.f || '') === 'linkNS') {
    var sk = PropertiesService.getScriptProperties().getProperty('BT_SYNC_KEY');
    if (!sk || sk.length < 24 || String(q.k || '') !== sk) throw new Error('Sync key refused.');
    JR__name = 'Karan'; II__me = null; II__memo = {};
    return BT_linkNonStock(Array.isArray(q.a) ? q.a[0] : null);
  }
  return JR_route_before_binslink_(q);
};

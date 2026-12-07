/* ======================= Register → Partnerships (pieces co-owned with a partner) =======================
 * Add as a NEW FILE named "zzRegPieces" in the "JR Team App - API" project, as the LAST file.
 * Nothing else changes. To switch it off, delete this file.
 *
 * How a partnership piece is handled (agreed Dec 2026):
 *   1. Bought: the partner's capital (their % of cost) is billed right away — an Uploadify invoice to the partner,
 *      one non-stock line "Partner capital …". Uploadify's Partnership box keeps the capital split by %.
 *   2a. We sell it: invoice our customer as normal. Uploadify does NOT bill anything to the partner, so we add a
 *      PURCHASE from the partner for their share of the sale (their % of the sale price). It nets against step 1.
 *   2b. The partner sells it: Partnership box → "A partner sold this piece" → Invoice Partner. Uploadify makes the
 *      invoice for our share (our % of the sale price) by itself.
 * The invoices and purchases then show up in Uploadify's list (tab UplInvoices) and in People like any other.
 * This tab only tracks each piece and which of those documents still need making, so nothing counts twice.
 *
 * Sheet "JR Register (private)" gets a tab "Partnerships" (made automatically if missing):
 *   id, sku, productId (Uploadify product page number), title, partner (People name), pct (partner's %),
 *   cost (whole piece), capital (partner's capital), capitalDoc / capitalUplId (the capital invoice),
 *   status (active · sold_us · sold_partner · returned · closed), soldOn, soldFor, shareDoc / shareUplId
 *   (the partner-share purchase, or the Invoice Partner invoice), note, updated
 * Only Karan can call this (register module, passcode).
 */
var JR_TCOLS_ = ['id', 'sku', 'productId', 'title', 'partner', 'pct', 'cost', 'capital', 'capitalDoc', 'capitalUplId', 'status', 'soldOn', 'soldFor', 'shareDoc', 'shareUplId', 'note', 'updated'];
var JRT_STATUS_ = ['active', 'sold_us', 'sold_partner', 'returned', 'closed'];
var JRT_ID_RE_ = /^PT\d{6,20}$/;

function JRT_num_(v, max) { var n = Math.round(Number(v || 0) * 100) / 100; if (!isFinite(n) || n < 0 || n > (max || 100000000)) throw new Error('Bad amount.'); return n; }
function JRT_out_(o) {
  return { id: String(o.id || ''), sku: String(o.sku || ''), productId: String(o.productId || ''), title: String(o.title || ''), partner: String(o.partner || ''),
    pct: JRP_r2_(o.pct), cost: JRP_r2_(o.cost), capital: JRP_r2_(o.capital), capitalDoc: String(o.capitalDoc || ''), capitalUplId: String(o.capitalUplId || ''),
    status: JRT_STATUS_.indexOf(String(o.status)) >= 0 ? String(o.status) : 'active', soldOn: String(o.soldOn || ''), soldFor: JRP_r2_(o.soldFor),
    shareDoc: String(o.shareDoc || ''), shareUplId: String(o.shareUplId || ''), note: String(o.note || ''), updated: String(o.updated || '') };
}
function JRT_find_(id) {
  id = JRP_id_(id, JRT_ID_RE_, 'piece');
  var t = JRP_read_('Partnerships', JR_TCOLS_), row = t.rows.filter(function (o) { return String(o.id) === id; })[0];
  if (!row) throw new Error('Piece not found.');
  return { t: t, row: row };
}

MOD_REG.pieceBoot = function () {
  return { pieces: JRP_read_('Partnerships', JR_TCOLS_).rows.filter(function (o) { return String(o.id || '').trim(); }).map(JRT_out_),
    importAsked: PropertiesService.getScriptProperties().getProperty('regpieces.importAsked') || '' };
};

/* p: {id (blank = new), sku, productId, title, partner, pct, cost, capital, capitalDoc, status, soldOn, soldFor, shareDoc, note} */
MOD_REG.pieceSave = function (p) {
  p = p || {};
  var f = {
    sku: JRPP_txt_(p.sku, 40), productId: String(p.productId || '').replace(/\D/g, '').slice(0, 12), title: JRPP_txt_(p.title, 120), partner: JRPP_txt_(p.partner, 80),
    pct: JRT_num_(p.pct, 100), cost: JRT_num_(p.cost), capital: JRT_num_(p.capital), capitalDoc: JRPP_txt_(p.capitalDoc, 30),
    status: JRT_STATUS_.indexOf(String(p.status)) >= 0 ? String(p.status) : 'active', soldOn: /^\d{4}-\d\d-\d\d$/.test(String(p.soldOn || '')) ? String(p.soldOn) : '',
    soldFor: JRT_num_(p.soldFor), shareDoc: JRPP_txt_(p.shareDoc, 30), note: JRPP_txt_(p.note, 400)
  };
  if (!f.partner) throw new Error('Pick the partner.');
  if (!f.sku && !f.title) throw new Error('Give the SKU or a title.');
  if (!(f.pct > 0 && f.pct < 100)) throw new Error('Partner % must be between 0 and 100.');
  if ((f.status === 'sold_us' || f.status === 'sold_partner') && !(f.soldFor > 0)) throw new Error('Enter what it sold for.');
  return JRP_lock_(function () {
    var t = JRP_read_('Partnerships', JR_TCOLS_), stamp = JRP_now_(), id = String(p.id || '');
    var row = id ? t.rows.filter(function (o) { return String(o.id) === id; })[0] : null;
    if (id && !row) throw new Error('Piece not found.');
    if (row) {
      if (!f.capitalDoc) row.capitalUplId = '';
      if (!f.shareDoc) row.shareUplId = '';
      Object.keys(f).forEach(function (k) { row[k] = f[k]; }); row.updated = stamp;
      JRP_write_(t.sh, row, JR_TCOLS_);
    } else {
      if (f.sku && t.rows.some(function (o) { return String(o.sku).toLowerCase() === f.sku.toLowerCase() && String(o.partner).toLowerCase() === f.partner.toLowerCase(); }))
        throw new Error('That SKU is already listed with ' + f.partner + '.');
      var o = { id: 'PT' + Utilities.formatDate(new Date(), 'America/New_York', 'yyMMddHHmmss') + ('0' + Math.floor(Math.random() * 100)).slice(-2), capitalUplId: '', shareUplId: '', updated: stamp };
      Object.keys(f).forEach(function (k) { o[k] = f[k]; });
      JRP_append_(t.sh, [JR_TCOLS_.map(function (c) { return o[c] == null ? '' : o[c]; })], JR_TCOLS_.length);
    }
    JRP_log_('piece-save', '', (f.sku || f.title) + ' · ' + f.partner + ' ' + f.pct + '% · ' + f.status);
    return MOD_REG.pieceBoot();
  });
};

/* Ask Claude to make the Uploadify document a piece still needs.
 * what: 'capital' (invoice partner for their capital) · 'share' (we sold: purchase from partner for their share)
 *       · 'invoicePartner' (partner sold: Partnership box → Invoice Partner) */
MOD_REG.pieceAsk = function (id, what) {
  var x = JRT_find_(id).row, P = JRT_out_(x);
  var pct = P.pct, cap = JRP_r2_(P.capital).toFixed(2);
  var label = (P.sku ? 'SKU ' + P.sku + ' ' : '') + P.title, where = P.productId ? 'https://app.uploadify.ai/inventory/product/' + P.productId : 'the product with SKU / Reference No. ' + JRP_data_(P.sku, 40);
  var partner = JRP_data_(P.partner, 80), item = JRP_data_(label, 100), today = Utilities.formatDate(new Date(), 'America/New_York', 'MM/dd/yyyy');
  var sheet = '\nThen open ' + JRP_SHEET_TXT_ + ', tab "Partnerships", row with id "' + P.id + '": ';
  var upl = ' Also on tab "UplInvoices" add a row for it (uplId, number, party, contact, total, paid, due, date yyyy-mm-dd, refreshed = now, kind).';
  var req, task;
  if (what === 'capital') {
    if (P.capitalDoc) throw new Error('Capital is already billed (' + P.capitalDoc + ').');
    if (!(P.capital > 0)) throw new Error('Set the partner’s capital first.');
    task = 'bill partner capital';
    req = 'Make an Uploadify INVOICE to the partner ' + partner + ' for their capital in a piece we co-own. Find them in Contacts (check close spellings and the People tab aliases in the sheet; if several match, stop and list them). ' +
      'One non-stock line (Add Non-Stock Product): title "Partner capital ' + pct + '% – ' + item + '", price ' + cap + '. Sales channel "Partnership". Date ' + today + '. Notes "Partnership capital, settle on sale. Register piece ' + P.id + '". Save. Do not email anyone. Do not add a payment.' +
      sheet + 'set capitalDoc = the invoice number and capitalUplId = the number at the end of its edit page address (/customers/invoice/edit/<n>), updated = now.' + upl + ' kind "invoice".';
  } else if (what === 'share') {
    if (P.status !== 'sold_us') throw new Error('Mark it sold by you first.');
    if (P.shareDoc) throw new Error('Already booked (' + P.shareDoc + ').');
    var share = JRP_r2_(P.soldFor * pct / 100).toFixed(2);
    task = 'book partner share of sale';
    req = 'We sold a piece we co-own with ' + partner + ' for ' + JRP_r2_(P.soldFor).toFixed(2) + '. Uploadify does not bill their share by itself, so make an Uploadify PURCHASE from ' + partner + ' (find the contact; if several match, stop and list them). ' +
      'One non-stock line: title "Partner share of sale ' + pct + '% – ' + item + '", amount ' + share + '. Date ' + (P.soldOn ? P.soldOn : today) + '. Notes "Partner\'s share of our sale. Nets against their capital invoice ' + (P.capitalDoc || '(none yet)') + '. Register piece ' + P.id + '". Save. Do not add a payment.' +
      sheet + 'set shareDoc = the purchase number and shareUplId = "P" + the number at the end of its edit page address (/suppliers/purchase/edit/<n>), updated = now.' + upl + ' kind "purchase".';
  } else if (what === 'invoicePartner') {
    if (P.status !== 'sold_partner') throw new Error('Mark it sold by the partner first.');
    if (P.shareDoc) throw new Error('Already invoiced (' + P.shareDoc + ').');
    var ours = JRP_r2_(P.soldFor * (100 - pct) / 100).toFixed(2);
    task = 'invoice partner (they sold)';
    req = 'The partner ' + partner + ' sold a piece we co-own for ' + JRP_r2_(P.soldFor).toFixed(2) + '. Open ' + where + ' → "Partnership" (next to Cost Breakdown). Check the partner is ' + partner + ' at ' + pct + '% and capital is split by %; if not, stop and say what it shows. ' +
      'Under "A partner sold this piece" pick ' + partner + ', Sold for ' + JRP_r2_(P.soldFor).toFixed(2) + ' (the money box fills from the right: type it with the decimals). It should say "You are owed ' + ours + '". If not, stop and say what it shows. Click "Invoice Partner" (if a click does nothing, close and reopen the box and try once more). ' +
      'Open the invoice it made (partner\'s contact page → Invoice & Memo): check the total is ' + ours + '. Do not email anyone.' +
      sheet + 'set shareDoc = the invoice number and shareUplId = the number at the end of its edit page address, updated = now.' + upl + ' kind "invoice".';
  } else throw new Error('Unknown request.');
  JRP_once_('piece.' + what + '.' + P.id);
  req += ' If anything is missing or unclear, stop and say what. Reply with the document number.';
  var url = JRP_fire_(P.id, 'Register · ' + task + ' · ' + String(P.partner).slice(0, 30) + ' · ' + String(P.sku || P.title).slice(0, 30), req);
  JRP_lock_(function () { var f = JRT_find_(P.id); f.row.note = ((f.row.note ? f.row.note + ' · ' : '') + 'Asked Claude: ' + task + ' ' + JRP_now_()).slice(-400); f.row.updated = JRP_now_(); JRP_write_(f.t.sh, f.row, JR_TCOLS_); });
  JRP_log_('piece-' + what, P.id, P.partner + ' · ' + (P.sku || P.title), url);
  return { url: url, boot: MOD_REG.pieceBoot() };
};

/* Ask Claude to list every partnership piece from Uploadify into the tab (read-only in Uploadify). */
MOD_REG.pieceImport = function () {
  JRP_once_('piece.import');
  var req = 'Fill tab "Partnerships" in ' + JRP_SHEET_TXT_ + ' (columns: ' + JR_TCOLS_.join(', ') + ') from Uploadify. Do not change anything in Uploadify. ' +
    'Find every product with a partnership: Products list with the "Partnership" tag (include sold and archived ones), and each partner contact\'s Partnerships tab (Active and Previous). For each piece open its Partnership box and read partner, ownership %, partner capital, total cost, price. ' +
    'For each piece + partner NOT already on the tab (match on sku + partner), add a row: id "PT" + yyMMddHHmmss + 2 random digits, sku = Reference No., productId = the number in the product page address, title, partner = the name used on tab "People" if that person is there (match aliases), pct, cost, capital, ' +
    'status: active if not sold; sold_partner if it was sold through Invoice Partner; sold_us if we invoiced a customer; soldOn yyyy-mm-dd and soldFor (sale price) when sold; capitalDoc / shareDoc and their uplIds only if you find an invoice or purchase that clearly is that capital bill or share; note "Imported"; updated = now. ' +
    'Never change rows already on the tab. Skip test pieces (title starts with TEST). Reply with the list (sku, partner, %, cost, status).';
  var url = JRP_fire_('PIECES', 'Register · list partnership pieces', req);
  PropertiesService.getScriptProperties().setProperty('regpieces.importAsked', JRP_now_());
  JRP_log_('piece-import', '', '', url);
  return { url: url };
};

['pieceBoot', 'pieceSave', 'pieceAsk', 'pieceImport'].forEach(function (f) { if (JR_REG_MOD_.pub.indexOf(f) < 0) JR_REG_MOD_.pub.push(f); });

/** Editor check after adding this file. */
function regPiecesSetup() { var b = MOD_REG.pieceBoot(); Logger.log('Partnership pieces: ' + b.pieces.length); }

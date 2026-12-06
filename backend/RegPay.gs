/* ======================= Register → Uploadify payments =======================
 * Add as a NEW FILE named "zzRegPay" in the "JR Team App - API" project, BELOW "Register".
 * Nothing in Code.gs or Register changes. To switch the feature off, delete this file
 * (the register page then simply hides the buttons).
 *
 * What it does: from the register, a money-in line that is linked to an invoice with an
 * Uploadify number gets an "Add payment to Uploadify" button. That sends Claude (same
 * Claude link as "Claude: make invoice") a request to add the payment to that invoice.
 * The payment's Transaction ID in Uploadify is the register line id, so:
 *   - Claude never adds the same line twice (it checks first), and
 *   - "Undo" removes exactly that one payment and puts the line back to "To record".
 */
var JR_REGPAY_SHEET_ = '10VM6j0WGfq0MX6KiHAvCbVEN1QNkyq6qt1YDX1UgYgY';

MOD_REG.payAsk = function (payId, method, undo) {
  payId = String(payId || '').trim();
  var d = MOD_REG.docs().docs.filter(function (x) { return x.kind === 'invoice' && x.pays.some(function (p) { return p.id === payId; }); })[0];
  if (!d) throw new Error('Link this payment to an invoice first.');
  var num = String(d.number || '').replace(/[^0-9A-Za-z-]/g, '');
  if (!num) throw new Error('That invoice has no Uploadify number yet. Add it with Edit first.');
  var p = d.pays.filter(function (x) { return x.id === payId; })[0];
  if (p.dir !== 'in') throw new Error('Only money received can go on an invoice.');
  var row = MOD_REG.yearRows(String(p.date).slice(0, 4)).filter(function (r) { return r.id === payId; })[0] || {};
  var m = String(method || '').replace(/[^A-Za-z0-9 &.\-]/g, '').trim().slice(0, 40) || 'Bank';
  var amt = '$' + Number(p.amount).toFixed(2), dt = String(p.date).split('-'), us = dt[1] + '/' + dt[2] + '/' + dt[0];
  var sheetNote = ' Then open Google Sheet ' + JR_REGPAY_SHEET_ + ', tab "Register", find the row whose id is ' + payId +
    ' and set its "uploadify" cell to "' + (undo ? 'to_record' : 'recorded') + '" and add to the end of its "notes" cell: " · ' +
    (undo ? 'Uploadify payment removed' : 'Uploadify payment added') + ' <today\'s date>". If you can\'t edit the sheet, say so in your reply.';
  var req = undo
    ? 'REMOVE one payment from Uploadify Invoice ' + num + ' (customer ' + d.party + '). Open https://app.uploadify.ai/customers/invoice/list, search ' + num +
      ', open it. In its payments, find the payment whose Transaction ID is exactly "' + payId + '" (' + amt + '). Remove only that one payment and save the invoice. ' +
      'If no payment has that Transaction ID, or more than one does, change nothing and say so.' + sheetNote
    : 'ADD one payment to Uploadify Invoice ' + num + ' (customer ' + d.party + '). Open https://app.uploadify.ai/customers/invoice/list, search ' + num + ', open it. ' +
      'First check its payments: if one already has Transaction ID "' + payId + '", add nothing (it is already in) and just do the sheet step. ' +
      'If a payment of the same amount (' + amt + ') is already there with a different or empty Transaction ID, it was probably entered by hand: change nothing, do not do the sheet step, and say so. ' +
      'Check the invoice amount due: if ' + amt + ' is MORE than the amount due, or the invoice is closed, change nothing and say so. ' +
      'Otherwise click Add Payment and fill: Payment Method "' + m + '", Amount ' + Number(p.amount).toFixed(2) + ', Received on ' + us +
      ', Transaction ID "' + payId + '", Notes "From the register' + (row.ref ? ' · ' + String(row.ref).replace(/"/g, '').slice(0, 60) : '') + '"' +
      '. Do not tick store credit. Add it, then save the invoice. Do not email anyone. Re-open the invoice and confirm the payment shows.' + sheetNote;
  req += ' Reply with the invoice number, the amount and the invoice\'s amount due after the change. (Register line ' + payId + '.)';
  var r = fireClaude_('REGPAY-' + payId + '-' + Utilities.getUuid().slice(0, 4), 'Register payment ' + (undo ? 'undo' : 'add') + ' · Invoice ' + num, req);
  if (r.needsLink) throw new Error('The Claude link isn’t set up (Tasks → Ask Claude → Claude link settings).');
  if (r.error) throw new Error(r.error);
  MOD_REG.update([payId], { notes: ((row.notes ? row.notes + ' · ' : '') + (undo ? 'Uploadify payment undo sent ' : 'Uploadify payment sent ') +
    Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd HH:mm')).slice(-600) });
  return { url: r.url, invoice: num };
};
if (JR_REG_MOD_.pub.indexOf('payAsk') < 0) JR_REG_MOD_.pub.push('payAsk');

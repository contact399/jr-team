/* ======================= Ask Claude: send Uploadify work to the office computer =======================
 * Add as a NEW FILE named "zzAskRoute" in the "JR Team App - API" project, at the BOTTOM.
 * Nothing in Code.gs changes.
 *
 * Why: the instant "JR Ask Claude" runs in the cloud and can't reach the office Chrome, where Uploadify is
 * signed in. The scheduled task "JR Ask Claude (office Chrome)" runs on the office computer every hour and
 * answers requests whose status is "Queued".
 * So: requests that need Uploadify (new item, invoice, listing, linking a non-stock NS-### item) are saved as
 * "Queued" and NOT sent to the cloud Claude. Everything else (emails, drafts, lookups) stays instant.
 * The page then shows its usual "Saved. Claude will pick it up within the hour."
 */
var JR_ASK_REQ_SHEET_ = '1bjGTiZpJrVn79watifUiC7CYfzEVX7SqrdAphk42AsY';
var JR_ASK_OFFICE_RE_ = /uploadify|invoice|inventory item|\bNS-\d+|\bSKU\b|listing|catalog/i;

function JR_askQueue_(token, taskId, request) {
  var me = MOD_TASKS._who(String(token || ''));
  if (!me) return { signedOut: true };
  if (me !== 'Karan') return { error: 'Only Karan can send requests to Claude.' };
  var text = String(request || '').trim().slice(0, 1000);
  if (!text) return { error: 'Type what Claude should do.' };
  var list = MOD_TASKS.api(token, 'list') || {};
  var t = (list.tasks || []).filter(function (x) { return String(x.id) === String(taskId); })[0];
  if (!t) return { error: 'That task was removed.' };
  var taskTxt = t.text + (t.notes ? ' (' + t.notes + ')' : '') + ' [owner: ' + t.owner + ']';
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var ssId = PropertiesService.getScriptProperties().getProperty('tasks.REQ_SHEET_ID') || JR_ASK_REQ_SHEET_;
    var sh = SpreadsheetApp.openById(ssId).getSheets()[0];
    sh.appendRow([Utilities.getUuid().slice(0, 13), Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd HH:mm'),
      me, String(t.id), taskTxt, text, 'Queued', '', '', '']);
  } finally { lock.releaseLock(); }
  try { CacheService.getScriptCache().remove('tasks.reqs'); } catch (e) {}
  var out = MOD_TASKS.api(token, 'list');
  out.queued = true;
  return out;
}

var JR_askClaude_before_route_ = MOD_TASKS.askClaude;
MOD_TASKS.askClaude = function (token, taskId, request) {
  if (JR_ASK_OFFICE_RE_.test(String(request || ''))) return JR_askQueue_(token, taskId, request);
  return JR_askClaude_before_route_.apply(null, arguments);
};

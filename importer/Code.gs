/**
 * Partnership & Finances: bank alert email importer.
 *
 * Runs hourly on Nate's Google account. Reads new emails labelled "Bank alerts",
 * pulls out the store, amount, date and card, and sends them to Supabase.
 * Each email is sent once (its Gmail message id is the import key), then labelled "Bank alerts/Imported".
 *
 * Setup: see importer/README.md. The only thing you add yourself is the secret:
 * Project Settings > Script properties > INGEST_TOKEN = the secret from the app (More > Email importer).
 */

// The app's address and public key (safe to share: the database's own rules protect the data).
var SUPABASE_URL = 'https://ynurynrgairthticokox.supabase.co';
var SUPABASE_KEY = 'sb_publishable_5kDbwoCegVL5Jrzv7SkZDg_CYIU4DJz';

var LABEL = 'Bank alerts';
var DONE_LABEL = 'Bank alerts/Imported';
var SKIP_LABEL = 'Bank alerts/Not a purchase';

/** Run once from the editor: creates the labels and the hourly trigger. */
function setup() {
  label_(LABEL); label_(DONE_LABEL); label_(SKIP_LABEL);
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'importAlerts') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('importAlerts').timeBased().everyHours(1).create();
  Logger.log('Ready. Labels created and importAlerts will run every hour.');
}

/** Shows what would be sent, without sending anything. Run this first to check the parsing. */
function dryRun() { importAlerts(true); }

function importAlerts(dry) {
  var threads = GmailApp.search('label:"' + LABEL + '" -label:"' + DONE_LABEL + '" -label:"' + SKIP_LABEL + '" newer_than:30d', 0, 100);
  var rows = [], skipped = [];
  threads.forEach(function (th) {
    th.getMessages().forEach(function (m) {
      var row = parseAlert(m.getSubject(), m.getPlainBody(), m.getFrom(), m.getDate());
      if (row) { row.key = 'gmail:' + m.getId(); rows.push(row); }
      else skipped.push(m.getSubject());
    });
  });
  if (dry === true) { Logger.log(JSON.stringify(rows, null, 2)); Logger.log('Not purchases: ' + JSON.stringify(skipped)); return; }
  if (rows.length) {
    var p = PropertiesService.getScriptProperties();
    if (!p.getProperty('INGEST_TOKEN')) throw new Error('Add INGEST_TOKEN in Project Settings > Script properties (the secret from the app: More > Email importer).');
    var url = p.getProperty('SUPABASE_URL') || SUPABASE_URL, key = p.getProperty('SUPABASE_KEY') || SUPABASE_KEY;
    var res = UrlFetchApp.fetch(url + '/rest/v1/rpc/pf_ingest_alerts', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { apikey: key, Authorization: 'Bearer ' + key },
      payload: JSON.stringify({ p_token: p.getProperty('INGEST_TOKEN'), p_rows: rows })
    });
    if (res.getResponseCode() >= 300) throw new Error('Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    Logger.log(res.getContentText());
  }
  threads.forEach(function (th) {
    var ok = th.getMessages().some(function (m) { return parseAlert(m.getSubject(), m.getPlainBody(), m.getFrom(), m.getDate()); });
    th.addLabel(label_(ok ? DONE_LABEL : SKIP_LABEL));
  });
}

/**
 * Turns one alert email into { account, date, amount_cents, description }, or null if it isn't a purchase.
 * Purchases are negative, money in is positive (same as the bank downloads).
 */
function parseAlert(subject, body, from, sent) {
  var text = (subject + '\n' + body).replace(/ /g, ' ');
  var amount = matchAmount_(text);
  if (amount === null) return null;
  var bank = /chase/i.test(from + text) ? 'chase' : /schwab/i.test(from + text) ? 'schwab' : /blupeak/i.test(from + text) ? 'blupeak' : 'other';

  // Which way the money went.
  var moneyIn = /\b(deposit|credit(ed)?|refund|received|incoming|direct deposit)\b/i.test(subject) && !/credit card/i.test(subject);
  var store = pick_(text, [
    /transaction with (.+?)(?:\s+was|\s*$|\n)/i,           // Chase: "Your $54.23 transaction with KING SOOPERS"
    /\bMerchant\s*[:\n]\s*(.+)/i,                         // Chase body: "Merchant\nKING SOOPERS"
    /\b(?:at|to|from)\s+([A-Z0-9][A-Z0-9 &'.*#-]{2,40})(?:\s+on\b|\s+for\b|\.|\n)/,  // "... at TARGET on 12/01"
    /\bDescription\s*[:\n]\s*(.+)/i
  ]);
  var last4 = pick_(text, [/ending in\s*\(?\.{0,3}(\d{3,4})\b/i, /\(\.\.\.(\d{3,4})\)/, /account\s*(?:ending|\*+|x+|-)\s*(\d{3,4})\b/i, /(?:\*|x){2,}(\d{3,4})\b/i]);
  var when = parseWhen_(pick_(text, [/\bDate\s*[:\n]\s*(.+)/i, /\bon\s+(\w{3,9} \d{1,2}, \d{4})/, /\bon\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/])) || sent;

  return {
    account: last4 || '',
    date: Utilities.formatDate(when, 'America/Denver', 'yyyy-MM-dd'),
    amount_cents: Math.round(amount * 100) * (moneyIn ? 1 : -1),
    description: (store || subject).trim().replace(/\s+/g, ' ').slice(0, 120),
    memo: null  // the store name alone drives guesses and matching
  };
}

function matchAmount_(text) {
  var m = text.match(/\$\s?([\d,]+\.\d{2})/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}
function pick_(text, res) {
  for (var i = 0; i < res.length; i++) { var m = text.match(res[i]); if (m && m[1]) return m[1].trim(); }
  return '';
}
function parseWhen_(s) {
  if (!s) return null;
  var d = new Date(s.replace(/\s+at\s+.*$/i, '').replace(/\s+(ET|MT|CT|PT)$/i, ''));
  return isNaN(d) ? null : d;
}
function label_(name) { return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name); }

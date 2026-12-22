// ============================================================
// CLTStartups: "Submit a Startup" form -> Google Sheet (Google Apps Script).
//
// Receives the directory form in index.html (APPS_SCRIPT_URL) and adds each
// entry to the "Live Startups" tab as PENDING. Nothing shows on the site until
// you change its status to APPROVED.
//
// Columns are found by their header name, so adding or moving columns in the
// sheet can't put values in the wrong place. Renaming a header can: keep the
// names in `row` below in step with row 1 of the sheet.
//
// This is a different project from apps-script.gs, which serves the Pulse,
// Careers and Funding forms.
//
// To install or update:
//   1. Open the Apps Script project that serves APPS_SCRIPT_URL. Keep a copy of
//      its current code, then replace it with this whole file.
//   2. If the project is not attached to the sheet (Extensions -> Apps Script),
//      set SHEET_ID in Project Settings -> Script Properties: the long id in the
//      sheet's address, between /d/ and /edit.
//   3. Run checkSetup and approve access if asked. The log should say "Ready".
//   4. Deploy -> Manage deployments -> Edit (pencil) -> Version: New version ->
//      Deploy. The /exec URL stays the same.
// ============================================================

var TAB = 'Live Startups';
var MAX_LEN = 500;   // per field

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var row = {
      'title': clean_(data.title),
      'description': clean_(data.description),
      'category': clean_(data.category),
      'location': clean_(data.location),
      'link': clean_(data.link),
      'linkedin': clean_(data.linkedin),
      'submission_time': clean_(data.timestamp) || new Date().toISOString(),
      'status': 'PENDING'
    };
    if (!row.title || !row.link) return reply_({ ok: false, error: 'title and link are required' });

    lock.waitLock(20000);   // one entry at a time
    var sheet = openTab_();
    var headers = headers_(sheet);
    sheet.appendRow(headers.map(function (h) {
      return row.hasOwnProperty(h) ? asText_(row[h]) : '';
    }));
    return reply_({ ok: true });
  } catch (err) {
    console.error(err);     // see Executions in the Apps Script editor
    return reply_({ ok: false, error: 'server' });
  } finally {
    lock.releaseLock();
  }
}

// Run by hand after pasting: checks the sheet and its headers, writes nothing.
function checkSetup() {
  var headers = headers_(openTab_());
  var missing = ['title', 'description', 'category', 'location', 'link', 'linkedin', 'submission_time', 'status']
    .filter(function (h) { return headers.indexOf(h) === -1; });
  console.log(missing.length ? 'Missing columns: ' + missing.join(', ') : 'Ready');
}

function openTab_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  var book = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!book) throw new Error('Set SHEET_ID in Script Properties');
  var sheet = book.getSheetByName(TAB);
  if (!sheet) throw new Error('No tab named ' + TAB);
  return sheet;
}

function headers_(sheet) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
    .map(function (h) { return String(h).trim().toLowerCase(); });
  if (headers.indexOf('title') === -1 || headers.indexOf('status') === -1) {
    throw new Error('Row 1 must have "title" and "status" headers');
  }
  return headers;
}

// One line, no double quotes: the site's CSV reader can't handle either.
function clean_(v) {
  return String(v == null ? '' : v).replace(/"/g, "'").replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
}

// The leading ' makes Sheets store the value as plain text, never as a formula.
function asText_(v) {
  return v ? "'" + v : '';
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ============================================================
// CLTStartups — community submissions intake (Google Apps Script).
//
// Receives the Submit forms on Pulse, Careers and Funding (assets/submit.js)
// and adds each entry to the "Submissions" tab of the directory Sheet with
// status PENDING. Nothing reaches the site until a row is set to APPROVED.
//
// Set up (once):
//   1. Go to script.google.com → New project, name it "CLTStartups submissions",
//      and replace the starter code with this whole file. (A project of its own:
//      the directory's Submit form keeps its own script, untouched.)
//   2. Set SHEET_ID below to the directory Sheet's id (the long part of its
//      address, between /d/ and /edit).
//   3. Deploy → New deployment → type "Web app". Execute as: Me. Who has access:
//      Anyone. Authorise when asked, and copy the /exec URL.
//   4. Put that URL in SUBMIT_URL at the top of assets/submit.js.
// The "Submissions" tab and its header row are created on the first submission.
// ============================================================

var SHEET_ID = '';               // the directory Sheet's id
var SUBMISSIONS_TAB = 'Submissions';
var COLUMNS = ['submitted', 'type', 'status', 'company', 'title', 'url', 'date',
               'round', 'amount', 'investors', 'workplace', 'jobtype', 'page', 'notes'];
var TYPES = { story: true, job: true, funding: true };
var MAX_LEN = 500;               // per field
var MAX_PER_HOUR = 60;           // across everyone: a ceiling against floods, not a per-person limit

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var problem = check_(data);
    if (problem) return reply_({ ok: false, error: problem });
    if (!underLimit_()) return reply_({ ok: false, error: 'busy' });

    var lock = LockService.getDocumentLock();
    lock.waitLock(10000);
    try {
      var sheet = tab_();
      var row = COLUMNS.map(function (c) {
        if (c === 'submitted') return new Date();
        if (c === 'status') return 'PENDING';
        return clean_(data[c]);
      });
      sheet.appendRow(row);
    } finally {
      lock.releaseLock();
    }
    return reply_({ ok: true });
  } catch (err) {
    return reply_({ ok: false, error: 'server' });
  }
}

// A quick look in a browser at the /exec URL says the endpoint is alive.
function doGet() {
  return reply_({ ok: true, accepts: Object.keys(TYPES) });
}

function check_(d) {
  if (!d || !TYPES[d.type]) return 'type';
  if (d.website) return 'spam';                               // the hidden honeypot box
  if (!/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(String(d.url || ''))) return 'url';
  if (d.type !== 'story' && !String(d.company || '').trim()) return 'company';
  if ((d.type === 'story' || d.type === 'job') && !String(d.title || '').trim()) return 'title';
  if (d.type === 'funding' && !String(d.round || '').trim()) return 'round';
  if (d.date && !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return 'date';
  return '';
}

// Plain text only, trimmed, and never read as a formula by Sheets.
function clean_(v) {
  var s = String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, MAX_LEN);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function tab_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(SUBMISSIONS_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(SUBMISSIONS_TAB);
    sheet.appendRow(COLUMNS);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function underLimit_() {
  var cache = CacheService.getScriptCache();
  var key = 'subs-' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMddHH');
  var n = Number(cache.get(key) || 0);
  if (n >= MAX_PER_HOUR) return false;
  cache.put(key, String(n + 1), 3700);
  return true;
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

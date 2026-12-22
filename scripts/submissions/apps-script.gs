// ============================================================
// CLTStartups — community submissions relay (Google Apps Script).
//
// Receives the Submit forms on Pulse, Careers and Funding (assets/submit.js) and
// the directory's "Submit a Startup" form (index.html),
// and files each entry as an issue in the PRIVATE inbox repository, then
// emails you a link. Nothing reaches the site until you add the "approved"
// label to the issue; scripts/submissions/collect.js then publishes it.
//
// It also receives report requests from reports.html (type "report": a name,
// work email and company). Those are filed with the "report" label for you to
// answer by email; they are never published, and must never be approved.
//
// After changing this file: in the Apps Script editor, paste the whole file,
// then Deploy → Manage deployments → Edit (pencil) → Version: New version →
// Deploy. The /exec URL stays the same.
//
// Set up (once):
//   1. On GitHub: Settings → Developer settings → Fine-grained tokens → Generate.
//      Repository access: only the inbox repository (REPO below).
//      Permissions: Issues → Read and write. Nothing else.
//   2. Go to script.google.com → New project, name it "CLTStartups submissions",
//      and replace the starter code with this whole file.
//   3. Project Settings (gear) → Script Properties → Add: GITHUB_TOKEN = the token.
//      (Kept there, never in this file.)
//   4. Deploy → New deployment → type "Web app". Execute as: Me. Who has access:
//      Anyone. Authorise when asked (it needs to reach GitHub and send you email),
//      and copy the /exec URL.
//   5. Put that URL in SUBMIT_URL at the top of assets/submit.js.
// ============================================================

var REPO = 'zack0liver/cltstartup-submissions';   // the private inbox
var EMAIL_ME = true;                              // email the script's owner about each new entry
var MAX_LEN = 500;                                // per field
var MAX_PER_HOUR = 60;                            // across everyone: a ceiling against floods

var TYPES = {
  story:   { label: 'story',   name: 'Story',         fields: ['url', 'title', 'company', 'date'], required: ['url', 'title', 'date'] },
  job:     { label: 'job',     name: 'Job',           fields: ['company', 'title', 'url', 'workplace', 'jobtype'], required: ['company', 'title', 'url'] },
  funding: { label: 'funding', name: 'Funding round', fields: ['company', 'round', 'amount', 'date', 'url', 'investors'], required: ['company', 'round', 'date', 'url'] },
  // From index.html. Published by the private repo's Directory workflow, not by collect.js.
  startup: { label: 'startup', name: 'Startup',       fields: ['title', 'link', 'category', 'description', 'location', 'linkedin'], required: ['title', 'link', 'category', 'description'] },
  // Private: a request for the hiring report (reports.html). Answered by email, never published.
  // reports.html sends the job title as `role` and plan "Quarterly"; `note` answers "which insights are you most excited about?".
  report:  { label: 'report',  name: 'Report request', fields: ['name', 'email', 'company', 'role', 'plan', 'note'], required: ['name', 'email', 'company', 'plan'], private: true }
};
var PLANS = ['December report', 'Monthly', 'Quarterly'];

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (data.website) return reply_({ ok: true });              // the hidden box only bots fill in
    var spec = TYPES[data.type];
    if (!spec) return reply_({ ok: false, error: 'type' });
    var entry = { type: data.type };
    for (var i = 0; i < spec.fields.length; i++) {
      var f = spec.fields[i], v = clean_(data[f]);
      if (v) entry[f] = v;
    }
    for (var j = 0; j < spec.required.length; j++) {
      if (!entry[spec.required[j]]) return reply_({ ok: false, error: spec.required[j] });
    }
    if (spec.fields.indexOf('url') !== -1 && !/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(entry.url)) return reply_({ ok: false, error: 'url' });
    if (entry.link && !/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(entry.link)) return reply_({ ok: false, error: 'link' });
    if (entry.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(entry.email)) return reply_({ ok: false, error: 'email' });
    if (data.type === 'report' && PLANS.indexOf(entry.plan) === -1) return reply_({ ok: false, error: 'plan' });
    if (entry.date && !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) return reply_({ ok: false, error: 'date' });
    if (!underLimit_()) return reply_({ ok: false, error: 'busy' });

    var issue = fileIssue_(spec, entry);
    if (EMAIL_ME) notify_(spec, entry, issue);
    return reply_({ ok: true });
  } catch (err) {
    console.error(err);
    return reply_({ ok: false, error: 'server' });
  }
}

// A look at the /exec URL in a browser says the relay is alive.
function doGet() {
  return reply_({ ok: true, accepts: Object.keys(TYPES) });
}

// Plain one-line text; no backticks, so nothing can break the issue's json block.
function clean_(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
}

function fileIssue_(spec, entry) {
  if (spec.private) return fileRequest_(spec, entry);
  var headline = entry.type === 'funding' ? entry.company + ': ' + entry.round + (entry.amount ? ' (' + entry.amount + ')' : '')
    : (entry.company && entry.type === 'job' ? entry.company + ': ' : '') + entry.title;
  var lines = ['**' + spec.name + '** submitted on the site.', ''];
  spec.fields.forEach(function (f) { if (entry[f]) lines.push('- **' + f + '**: ' + entry[f]); });
  lines.push('', 'Check the link. To publish it, add the **approved** label (fix any field in the json block first). ' +
    'To turn it down, close the issue.', '', '```json', JSON.stringify(entry, null, 1), '```');
  var res = UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + '/issues', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token_(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    payload: JSON.stringify({ title: '[' + spec.name + '] ' + headline.slice(0, 200), body: lines.join('\n'), labels: [spec.label, 'pending'] }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 201) throw new Error('GitHub said ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}

// A report request: who asked and for what. Answer by email, then close the issue. Never approve it.
function fileRequest_(spec, entry) {
  var lines = ['**' + spec.name + '** from reports.html.', ''];
  spec.fields.forEach(function (f) { if (entry[f]) lines.push('- **' + f + '**: ' + entry[f]); });
  lines.push('', 'Email the report to the address above, then close this issue. ' +
    'Do not add the approved label: report requests are private and are never published.');
  var res = UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + '/issues', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token_(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    payload: JSON.stringify({ title: '[' + spec.name + '] ' + (entry.company + ' (' + entry.plan + ')').slice(0, 200), body: lines.join('\n'), labels: [spec.label] }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 201) throw new Error('GitHub said ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}

function notify_(spec, entry, issue) {
  var me = Session.getEffectiveUser().getEmail();
  if (!me) return;
  MailApp.sendEmail(me, 'New ' + spec.name.toLowerCase() + ' for CLTStartups: ' + (entry.company || entry.title || ''),
    'Someone submitted a ' + spec.name.toLowerCase() + ' on the site.\n\n' +
    spec.fields.filter(function (f) { return entry[f]; }).map(function (f) { return f + ': ' + entry[f]; }).join('\n') +
    (spec.private ? '\n\nEmail them the report, then close the issue: ' : '\n\nReview it (add the "approved" label to publish, or close it): ') +
    issue.html_url + '\n');
}

function token_() {
  var t = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!t) throw new Error('GITHUB_TOKEN is not set in Script Properties');
  return t;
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

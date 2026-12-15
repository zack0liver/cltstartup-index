// ============================================================
// CLTStartups — submissions triage (Google Apps Script web app, for you only).
//
// One page to go through the private inbox quickly: each new entry with its
// fields (editable), its link, and Approve / Reject buttons. Report requests
// get an "Email them" button and "Answered" (closes the issue).
//
//   Approve  → saves any edits into the issue's json block, adds "approved".
//              The hourly publishing job (.github/workflows/submissions.yml)
//              puts it on the site and closes the issue.
//   Reject   → closes the issue as "not planned". Nothing is published.
//   Undo     → takes "approved" off again, before the job has run.
//
// Keys: J / K next / previous, A approve, R reject, O open the link.
//
// It is a SEPARATE Apps Script project from the relay (apps-script.gs): the
// relay must be open to anyone, this page must be open to you alone.
//
// Set up (once):
//   1. script.google.com → New project, name it "CLTStartups triage", and
//      replace the starter code with this whole file.
//   2. Project Settings (gear) → Script Properties → Add: GITHUB_TOKEN = a
//      fine-grained token with access to the inbox repository only and
//      Issues: Read and write (the relay's token works). Never in this file.
//   3. Deploy → New deployment → type "Web app". Execute as: Me.
//      Who has access: **Only myself**. Authorise when asked, open the /exec URL
//      and bookmark it (it works on your phone too, signed in to the same Google account).
//
// After changing this file: paste the whole file, then Deploy → Manage
// deployments → Edit (pencil) → Version: New version → Deploy.
// ============================================================

var REPO = 'zack0liver/cltstartup-submissions';   // the private inbox (scripts/submissions/config.json)
var TIMEZONE = 'America/New_York';

// Same rules as scripts/submissions/lib.js (the publishing job checks again; keep the two in step).
var TYPES = {
  story:   { name: 'Story',         label: 'story',   fields: ['url', 'title', 'company', 'date'], required: ['url', 'title', 'date'] },
  job:     { name: 'Job',           label: 'job',     fields: ['company', 'title', 'url', 'workplace', 'jobtype'], required: ['company', 'title', 'url'] },
  funding: { name: 'Funding round', label: 'funding', fields: ['company', 'round', 'amount', 'date', 'url', 'investors'], required: ['company', 'round', 'date', 'url'] }
};
var CHOICES = {
  workplace: ['On-site', 'Hybrid', 'Remote'],
  jobtype: ['Full-time', 'Part-time', 'Contract', 'Internship'],
  round: ['Pre-seed', 'Seed', 'Series A', 'Series B', 'Series C+', 'Grant', 'Debt', 'Other']
};
var REPORT_FIELDS = ['name', 'email', 'company', 'role', 'plan', 'note'];
var MAX_LEN = 500;

function doGet() {
  guard_();
  return HtmlService.createHtmlOutput(PAGE_HTML)
    .setTitle('CLTStartups triage')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// "Only myself" already keeps others out; this refuses anyone but the owner a second time.
function guard_() {
  var me = Session.getEffectiveUser().getEmail(), you = Session.getActiveUser().getEmail();
  if (!me || me !== you) throw new Error('This page is only for the owner of the script.');
}

// ── Called from the page ─────────────────────────────────────────────────────

// Every open issue in the inbox, sorted into the page's sections.
function listInbox() {
  guard_();
  var issues = [];
  for (var page = 1; page <= 5; page++) {
    var batch = gh_('get', '/issues?state=open&per_page=100&page=' + page);
    issues = issues.concat(batch);
    if (batch.length < 100) break;
  }
  return {
    repo: REPO,
    choices: CHOICES,
    types: TYPES,
    items: issues.filter(function (i) { return !i.pull_request; }).map(toItem_)
  };
}

function approve(number, fields) {
  guard_();
  var issue = gh_('get', '/issues/' + number);
  var item = toItem_(issue);
  if (item.section === 'report') throw new Error('Report requests are private and are never published.');
  var entry = { type: item.type };
  Object.keys(fields || {}).forEach(function (f) { entry[f] = fields[f]; });
  var checked = validate_(entry, today_());
  if (checked.error) throw new Error('Not approved: ' + checked.error + '.');
  gh_('patch', '/issues/' + number, { body: bodyFor_(TYPES[entry.type], checked.entry, issue.body) });
  gh_('post', '/issues/' + number + '/labels', { labels: ['approved'] });
  removeLabel_(number, 'needs-fix');
  return toItem_(gh_('get', '/issues/' + number));
}

function unapprove(number) {
  guard_();
  removeLabel_(number, 'approved');
  return toItem_(gh_('get', '/issues/' + number));
}

function reject(number, note) {
  guard_();
  note = clean_(note);
  if (note) gh_('post', '/issues/' + number + '/comments', { body: 'Turned down in triage: ' + note });
  removeLabel_(number, 'approved');
  gh_('patch', '/issues/' + number, { state: 'closed', state_reason: 'not_planned' });
  return { number: number, closed: true };
}

// A report request you have answered by email.
function answered(number) {
  guard_();
  gh_('patch', '/issues/' + number, { state: 'closed', state_reason: 'completed' });
  return { number: number, closed: true };
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function toItem_(issue) {
  var labels = (issue.labels || []).map(function (l) { return typeof l === 'string' ? l : l.name; });
  var has = function (n) { return labels.indexOf(n) !== -1; };
  var type = has('report') ? 'report' : (Object.keys(TYPES).filter(has)[0] || '');
  var fields = type === 'report' ? bulletsFrom_(issue.body) : (entryFrom_(issue.body) || {});
  var section = type === 'report' ? 'report'
    : has('needs-fix') ? 'fix'
    : has('approved') ? 'approved'
    : 'review';
  if (!type) section = 'other';
  return {
    number: issue.number, title: issue.title, url: issue.html_url, created: issue.created_at,
    state: issue.state, labels: labels, type: type, section: section, fields: fields,
    fixNote: section === 'fix' ? lastComment_(issue) : ''
  };
}

// The last ```json block in an issue body (as lib.js reads it).
function entryFrom_(body) {
  var blocks = String(body || '').match(/```json\s*([\s\S]*?)```/g);
  if (!blocks) return null;
  try { return JSON.parse(blocks[blocks.length - 1].replace(/^```json\s*|```$/g, '')); } catch (e) { return null; }
}

// Report requests have no json block: "- **field**: value" lines.
function bulletsFrom_(body) {
  var out = {};
  String(body || '').split('\n').forEach(function (line) {
    var m = line.match(/^- \*\*(\w+)\*\*: (.*)$/);
    if (m && REPORT_FIELDS.indexOf(m[1]) !== -1) out[m[1]] = m[2].trim();
  });
  return out;
}

// Why the publishing job sent it back (its last comment), so you can fix it here.
function lastComment_(issue) {
  if (!issue.comments) return '';
  var list = gh_('get', '/issues/' + issue.number + '/comments?per_page=100');
  return list.length ? String(list[list.length - 1].body || '').slice(0, 400) : '';
}

function validate_(raw, today) {
  var spec = TYPES[raw.type];
  if (!spec) return { error: 'unknown type' };
  var out = { type: raw.type };
  for (var i = 0; i < spec.fields.length; i++) {
    var f = spec.fields[i], s = clean_(raw[f]);
    if (String(raw[f] == null ? '' : raw[f]).length > MAX_LEN) return { error: f + ' is longer than ' + MAX_LEN + ' characters' };
    if (s) out[f] = s;
  }
  for (var j = 0; j < spec.required.length; j++) if (!out[spec.required[j]]) return { error: spec.required[j] + ' is missing' };
  if (!/^https?:\/\/[^\s]+\.[^\s]+$/i.test(out.url)) return { error: 'the link is not a web address' };
  if (out.date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(out.date) || isNaN(Date.parse(out.date))) return { error: 'the date is not YYYY-MM-DD' };
    if (out.date > today) return { error: 'the date is in the future' };
  }
  for (var k in CHOICES) {
    if (out[k] && CHOICES[k].indexOf(out[k]) === -1) return { error: k + ' must be one of ' + CHOICES[k].join(', ') };
  }
  return { entry: out };
}

// The issue body in the relay's format, with the (edited) entry as its json block.
function bodyFor_(spec, entry, oldBody) {
  var lines = ['**' + spec.name + '** submitted on the site.', ''];
  spec.fields.forEach(function (f) { if (entry[f]) lines.push('- **' + f + '**: ' + entry[f]); });
  var edited = JSON.stringify(entryFrom_(oldBody) || {}) !== JSON.stringify(entry);
  lines.push('', 'Approved in triage' + (edited ? ' (fields edited first)' : '') + '. The hourly job publishes it and closes this issue.',
    '', '```json', JSON.stringify(entry, null, 1), '```');
  return lines.join('\n');
}

// One line of plain text, without backticks (they would break the json block).
function clean_(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
}

function today_() {
  return Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd');
}

function removeLabel_(number, name) {
  gh_('delete', '/issues/' + number + '/labels/' + encodeURIComponent(name), null, true);
}

function gh_(method, path, payload, okIfMissing) {
  var t = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!t) throw new Error('GITHUB_TOKEN is not set in Script Properties.');
  var opts = {
    method: method,
    headers: { Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    muteHttpExceptions: true
  };
  if (payload) { opts.contentType = 'application/json'; opts.payload = JSON.stringify(payload); }
  var res = UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + path, opts);
  var code = res.getResponseCode();
  if (okIfMissing && code === 404) return null;
  if (code >= 300) throw new Error('GitHub said ' + code + ': ' + res.getContentText().slice(0, 200));
  var text = res.getContentText();
  return text ? JSON.parse(text) : null;
}

// ── The page ─────────────────────────────────────────────────────────────────
// Everything shown comes from the public, so it is only ever set as text, never as HTML.
var PAGE_HTML = `<!DOCTYPE html>
<html><head><base target="_top"><meta charset="utf-8">
<style>
  :root { --bg:#f5f2eb; --dark:#0a0f1e; --accent:#00e5a0; --muted:#6b7280; --border:#e8e4da; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--dark); font: 15px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  header { background:var(--dark); color:#fff; padding:14px 20px; display:flex; align-items:center; gap:14px; flex-wrap:wrap; position:sticky; top:0; z-index:5; }
  header b { font-weight:900; letter-spacing:-.02em; } header b span { color:var(--accent); }
  .tabs { display:flex; gap:6px; flex-wrap:wrap; margin-left:auto; }
  .tab { border:1px solid rgba(255,255,255,.2); background:transparent; color:rgba(255,255,255,.7); border-radius:99px; padding:5px 12px; font-weight:700; font-size:13px; cursor:pointer; }
  .tab.on { background:var(--accent); border-color:var(--accent); color:var(--dark); }
  .tab .n { opacity:.75; margin-left:4px; }
  main { max-width:760px; margin:0 auto; padding:18px 16px 80px; }
  .hint { color:var(--muted); font-size:13px; margin:0 0 14px; }
  .card { background:#fff; border:1.5px solid var(--border); border-radius:16px; padding:16px 18px; margin-bottom:14px; }
  .card.cur { border-color:var(--dark); box-shadow:0 8px 24px -12px rgba(10,15,30,.25); }
  .top { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:10px; }
  .chip { font-size:11px; font-weight:800; text-transform:uppercase; letter-spacing:.05em; border-radius:6px; padding:2px 7px; background:var(--bg); border:1px solid var(--border); color:var(--muted); }
  .chip.t { background:var(--dark); color:#fff; border-color:var(--dark); }
  .meta { color:var(--muted); font-size:12px; margin-left:auto; }
  .meta a { color:var(--muted); }
  .row { display:grid; grid-template-columns:90px 1fr; gap:6px 10px; align-items:center; margin:6px 0; }
  .row label { font-size:12px; font-weight:800; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); }
  .row input, .row select, .note { width:100%; font:inherit; border:1.5px solid var(--border); border-radius:10px; padding:7px 10px; background:#fff; }
  .row input:focus, .row select:focus, .note:focus { outline:none; border-color:var(--dark); }
  .ro { padding:2px 0; word-break:break-word; }
  .link { display:inline-block; margin:6px 0 2px; font-weight:800; color:var(--dark); word-break:break-all; }
  .fix { background:#fef2f2; border:1px solid #fecaca; color:#991b1b; border-radius:10px; padding:8px 10px; font-size:13px; margin-bottom:8px; white-space:pre-wrap; }
  .actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:12px; align-items:center; }
  button.b { font:inherit; font-weight:800; border-radius:99px; padding:8px 16px; border:1.5px solid var(--dark); cursor:pointer; background:#fff; color:var(--dark); }
  button.b.go { background:var(--accent); border-color:var(--accent); }
  button.b.no { border-color:#ef4444; color:#b91c1c; }
  button.b:disabled { opacity:.5; cursor:wait; }
  .err { color:#b91c1c; font-size:13px; font-weight:700; }
  .empty { text-align:center; color:var(--muted); padding:60px 0; font-weight:700; }
  kbd { font: 11px ui-monospace, monospace; border:1px solid var(--border); border-bottom-width:2px; border-radius:4px; padding:0 4px; background:#fff; }
  @media (max-width:520px) { .row { grid-template-columns:1fr; } .meta { margin-left:0; width:100%; } }
</style></head>
<body>
<header><b>CLT<span>Startups</span> triage</b><div class="tabs" id="tabs"></div></header>
<main>
  <p class="hint" id="hint">Loading the inbox…</p>
  <div id="list"></div>
</main>
<script>
var S = { data: null, tab: 'review', cur: 0 };
var SECTIONS = [
  ['review', 'To review', 'New entries. Approve publishes within the hour; Reject closes the issue.'],
  ['fix', 'Needs fix', 'The publishing job sent these back. Fix the field it names, then approve again.'],
  ['approved', 'Approved', 'Waiting for the hourly job (23 minutes past the hour). Undo takes them back.'],
  ['report', 'Report requests', 'Private: email them the report, then mark it answered. Never published.'],
  ['other', 'Other', 'Open issues without a type label. Handle these on GitHub.']
];
var NAMES = { story: 'Story', job: 'Job', funding: 'Funding', report: 'Report request' };

function el(tag, attrs, kids) {
  var e = document.createElement(tag);
  Object.keys(attrs || {}).forEach(function (k) {
    if (k === 'text') e.textContent = attrs[k]; else if (k === 'on') Object.keys(attrs.on).forEach(function (ev) { e.addEventListener(ev, attrs.on[ev]); });
    else e.setAttribute(k, attrs[k]);
  });
  (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
  return e;
}
function safeUrl(u) { return /^https?:\\/\\//i.test(u || '') ? u : null; }
function call(fn) {
  var args = [].slice.call(arguments, 1);
  return new Promise(function (ok, fail) {
    var r = google.script.run.withSuccessHandler(ok).withFailureHandler(function (e) { fail(e && e.message ? e : new Error(String(e))); });
    r[fn].apply(r, args);
  });
}
function load() {
  call('listInbox').then(function (d) { S.data = d; draw(); }).catch(function (e) { document.getElementById('hint').textContent = 'Could not load the inbox: ' + e.message; });
}
function items(sec) { return S.data.items.filter(function (i) { return i.section === sec; }).sort(function (a, b) { return a.number - b.number; }); }

function draw() {
  var tabs = document.getElementById('tabs'); tabs.textContent = '';
  SECTIONS.forEach(function (s) {
    var n = items(s[0]).length;
    if (!n && s[0] === 'other') return;
    tabs.appendChild(el('button', { class: 'tab' + (S.tab === s[0] ? ' on' : ''), on: { click: function () { S.tab = s[0]; S.cur = 0; draw(); } } },
      [document.createTextNode(s[1]), el('span', { class: 'n', text: String(n) })]));
  });
  var sec = SECTIONS.filter(function (s) { return s[0] === S.tab; })[0];
  document.getElementById('hint').textContent = sec[2];
  var list = document.getElementById('list'); list.textContent = '';
  var its = items(S.tab);
  if (!its.length) { list.appendChild(el('div', { class: 'empty', text: S.tab === 'review' ? 'Inbox zero. Nothing waiting.' : 'Nothing here.' })); return; }
  if (S.cur >= its.length) S.cur = its.length - 1;
  its.forEach(function (it, i) { list.appendChild(card(it, i)); });
  if (S.tab === 'review' || S.tab === 'fix') list.appendChild(el('p', { class: 'hint' }, [
    document.createTextNode('Keys: '), el('kbd', { text: 'J' }), document.createTextNode(' / '), el('kbd', { text: 'K' }),
    document.createTextNode(' move, '), el('kbd', { text: 'A' }), document.createTextNode(' approve, '), el('kbd', { text: 'R' }),
    document.createTextNode(' reject, '), el('kbd', { text: 'O' }), document.createTextNode(' open the link.')]));
}

function field(it, f, editable) {
  var v = it.fields[f] == null ? '' : String(it.fields[f]);
  var input;
  if (!editable) input = el('div', { class: 'ro', text: v || '—' });
  else if (S.data.choices[f]) {
    input = el('select', { 'data-f': f }, [el('option', { value: '', text: '—' })].concat(S.data.choices[f].map(function (c) { var o = el('option', { value: c, text: c }); if (c === v) o.selected = true; return o; })));
    if (v && S.data.choices[f].indexOf(v) === -1) { var o = el('option', { value: v, text: v + ' (not allowed)' }); o.selected = true; input.appendChild(o); }
  } else input = el('input', { 'data-f': f, value: v, type: f === 'date' ? 'date' : 'text', maxlength: '500' });
  var spec = S.data.types[it.type];
  var req = spec && spec.required.indexOf(f) !== -1;
  return el('div', { class: 'row' }, [el('label', { text: f + (req ? ' *' : '') }), input]);
}

function card(it, i) {
  var editable = it.section === 'review' || it.section === 'fix';
  var spec = S.data.types[it.type];
  var fields = it.type === 'report' ? ['name', 'email', 'company', 'role', 'plan', 'note'] : spec ? spec.fields : Object.keys(it.fields);
  var c = el('div', { class: 'card' + (i === S.cur ? ' cur' : ''), 'data-n': String(it.number), on: { click: function () { if (S.cur !== i) { S.cur = i; mark(); } } } });
  var gh = el('a', { href: it.url, target: '_blank', rel: 'noopener noreferrer', text: '#' + it.number });
  c.appendChild(el('div', { class: 'top' }, [
    el('span', { class: 'chip t', text: NAMES[it.type] || 'Untyped' }),
    it.labels.indexOf('approved') !== -1 ? el('span', { class: 'chip', text: 'approved' }) : null,
    el('span', { class: 'meta' }, [document.createTextNode(new Date(it.created).toLocaleString() + ' · '), gh])
  ]));
  if (it.fixNote) c.appendChild(el('div', { class: 'fix', text: it.fixNote }));
  var url = safeUrl(it.fields.url);
  if (url) c.appendChild(el('a', { class: 'link', href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Open the link ↗' }));
  fields.forEach(function (f) { c.appendChild(field(it, f, editable)); });
  var err = el('span', { class: 'err' });
  var acts = el('div', { class: 'actions' });
  function busy(on) { acts.querySelectorAll('button').forEach(function (b) { b.disabled = on; }); }
  function run(p, after) { busy(true); err.textContent = ''; p.then(after).catch(function (e) { busy(false); err.textContent = e.message; }); }
  if (editable) {
    var note = el('input', { class: 'note', placeholder: 'Why not? (optional, stays private)', maxlength: '300' });
    c.appendChild(el('div', { class: 'row' }, [el('label', { text: 'note' }), note]));
    c._approve = function () {
      var vals = {}; c.querySelectorAll('[data-f]').forEach(function (x) { vals[x.getAttribute('data-f')] = x.value; });
      run(call('approve', it.number, vals), function (upd) { replace(it, upd); });
    };
    c._reject = function () { run(call('reject', it.number, note.value), function () { drop(it); }); };
    acts.appendChild(el('button', { class: 'b go', text: 'Approve', on: { click: c._approve } }));
    acts.appendChild(el('button', { class: 'b no', text: 'Reject', on: { click: c._reject } }));
  } else if (it.section === 'approved') {
    acts.appendChild(el('button', { class: 'b', text: 'Undo approve', on: { click: function () { run(call('unapprove', it.number), function (upd) { replace(it, upd); }); } } }));
  } else if (it.section === 'report') {
    var mail = /^[^\\s@]+@[^\\s@]+$/.test(it.fields.email || '') ? 'mailto:' + encodeURIComponent(it.fields.email).replace('%40', '@') + '?subject=' + encodeURIComponent('Your Charlotte Tech Hiring Report') : null;
    if (mail) acts.appendChild(el('a', { class: 'b go', href: mail, style: 'text-decoration:none', text: 'Email them' }));
    acts.appendChild(el('button', { class: 'b', text: 'Answered: close', on: { click: function () { run(call('answered', it.number), function () { drop(it); }); } } }));
  }
  acts.appendChild(err);
  c.appendChild(acts);
  return c;
}
function replace(it, upd) { var k = S.data.items.indexOf(it); if (k !== -1) S.data.items[k] = upd; draw(); }
function drop(it) { S.data.items = S.data.items.filter(function (x) { return x !== it; }); draw(); }
function mark() { document.querySelectorAll('.card').forEach(function (c, i) { c.classList.toggle('cur', i === S.cur); }); }
function curCard() { return document.querySelectorAll('.card')[S.cur]; }

document.addEventListener('keydown', function (e) {
  if (!S.data || e.metaKey || e.ctrlKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  var n = document.querySelectorAll('.card').length, c = curCard(), k = e.key.toLowerCase();
  if (k === 'j' && S.cur < n - 1) { S.cur++; mark(); curCard().scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  else if (k === 'k' && S.cur > 0) { S.cur--; mark(); curCard().scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  else if (k === 'a' && c && c._approve) c._approve();
  else if (k === 'r' && c && c._reject) c._reject();
  else if (k === 'o' && c) { var a = c.querySelector('a.link'); if (a) window.open(a.href, '_blank', 'noopener'); }
});
load();
</script>
</body></html>`;

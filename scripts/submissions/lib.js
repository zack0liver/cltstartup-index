// ============================================================
// CLTStartups — community submissions: pure logic (no network, no disk).
//
// Entries from the Submit forms arrive as issues in a PRIVATE repository
// (config.json "repo"), filed by the relay (apps-script.gs). Each issue body
// ends with the entry as a ```json block. Only issues the owner has labelled
// "approved" are read; each is checked again here (the issue text came from
// the public) and written to data/submissions.json.
// ============================================================
'use strict';

const TYPES = {
  story:   { list: 'stories', required: ['url', 'title', 'date'], fields: ['company', 'title', 'url', 'date'] },
  job:     { list: 'jobs',    required: ['url', 'company', 'title'], fields: ['company', 'title', 'url', 'workplace', 'jobtype'] },
  funding: { list: 'rounds',  required: ['url', 'company', 'round', 'date'], fields: ['company', 'round', 'amount', 'date', 'url', 'investors'] }
};
const CHOICES = {
  workplace: ['On-site', 'Hybrid', 'Remote'],
  jobtype: ['Full-time', 'Part-time', 'Contract', 'Internship'],
  round: ['Pre-seed', 'Seed', 'Series A', 'Series B', 'Series C+', 'Grant', 'Debt', 'Other']
};
const MAX_LEN = 500;

function isUrl(s) {
  if (!/^https?:\/\/[^\s]+$/i.test(s) || s.length > MAX_LEN) return false;
  try { const u = new URL(s); return /\./.test(u.hostname); } catch (e) { return false; }
}

// The last ```json block in an issue body.
function entryFromBody(body) {
  const blocks = String(body || '').match(/```json\s*([\s\S]*?)```/g);
  if (!blocks) return null;
  try { return JSON.parse(blocks[blocks.length - 1].replace(/^```json\s*|```$/g, '')); } catch (e) { return null; }
}

// Checks one entry and keeps only the fields its type uses. Returns { entry } or { error }.
function validate(raw, today) {
  if (!raw || typeof raw !== 'object') return { error: 'no entry found in the issue' };
  const spec = TYPES[raw.type];
  if (!spec) return { error: 'unknown type "' + raw.type + '"' };
  const out = { type: raw.type };
  for (const f of spec.fields) {
    const v = raw[f] == null ? '' : raw[f];
    if (typeof v !== 'string') return { error: f + ' is not text' };
    const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (s.length > MAX_LEN) return { error: f + ' is longer than ' + MAX_LEN + ' characters' };
    if (s) out[f] = s;
  }
  for (const f of spec.required) if (!out[f]) return { error: f + ' is missing' };
  if (!isUrl(out.url)) return { error: 'the link is not a web address' };
  if (out.date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(out.date) || isNaN(Date.parse(out.date))) return { error: 'the date is not YYYY-MM-DD' };
    if (today && out.date > today) return { error: 'the date is in the future' };
  }
  for (const f of Object.keys(CHOICES)) {
    if (out[f] && CHOICES[f].indexOf(out[f]) === -1) return { error: f + ' "' + out[f] + '" is not one of ' + CHOICES[f].join(', ') };
  }
  return { entry: out };
}

// Startups are added to the directory by the private repo's Directory workflow, not here.
function isStartup(issue) {
  return (issue.labels || []).some(l => (l.name || l) === 'startup');
}

// An approved issue → { entry } (with id and dates) or { error }.
function fromIssue(issue, today) {
  const r = validate(entryFromBody(issue.body), today);
  if (r.error) return r;
  return { entry: Object.assign({ id: issue.number }, r.entry, {
    submitted: (issue.created_at || '').slice(0, 10),
    approved: today
  }) };
}

function emptyData() {
  return {
    _help: 'Community submissions approved by hand; written by scripts/submissions/collect.js. To change an entry, fix it in the inbox issue and approve it again; to take one down, delete it here. Each entry: id (the inbox issue number), type, its fields, submitted and approved dates.',
    stories: [], jobs: [], rounds: []
  };
}

// Adds entries to the data file's lists (by id: a re-approved issue replaces its earlier entry).
function merge(data, entries) {
  const out = Object.assign(emptyData(), data || {});
  Object.keys(TYPES).forEach(t => { out[TYPES[t].list] = (out[TYPES[t].list] || []).slice(); });
  entries.forEach(e => {
    const list = out[TYPES[e.type].list];
    const i = list.findIndex(x => x.id === e.id);
    if (i === -1) list.push(e); else list[i] = e;
  });
  Object.keys(TYPES).forEach(t => out[TYPES[t].list].sort((a, b) => a.id - b.id));
  return out;
}

module.exports = { TYPES, CHOICES, MAX_LEN, isUrl, entryFromBody, validate, fromIssue, isStartup, emptyData, merge };

#!/usr/bin/env node
// ============================================================
// CLTStartups — publish approved community submissions.
//
//   node scripts/submissions/collect.js                 read approved issues, update data/submissions.json,
//                                                       list what happened in --result (default: submissions-result.json)
//   node scripts/submissions/collect.js --close         after the commit is pushed: comment on and close the published
//                                                       issues; send the ones that failed the checks back with the reason
//   --issues f.json   read issues from a file instead of GitHub (development, tests)
//   --dry-run         change nothing
//
// Needs SUBMISSIONS_TOKEN: a fine-grained token for the private inbox repository
// (config.json "repo") with Issues: read and write. Nothing else.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./lib.js');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA_FILE = path.join(ROOT, 'data', 'submissions.json');
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));

function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--close' || a[i] === '--dry-run') o[a[i].slice(2).replace('-', '')] = true;
    else if (a[i].startsWith('--')) o[a[i].slice(2)] = a[++i];
  }
  return o;
}

async function gh(method, url, body) {
  const token = process.env.SUBMISSIONS_TOKEN;
  if (!token) throw new Error('SUBMISSIONS_TOKEN is not set');
  const res = await fetch('https://api.github.com' + url, {
    method: method,
    headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'cltstartups-submissions' },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) throw new Error(method + ' ' + url + ': HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200));
  return res.status === 204 ? null : res.json();
}

async function approvedIssues(opt) {
  if (opt.issues) return JSON.parse(fs.readFileSync(opt.issues, 'utf8'));
  const out = [];
  for (let page = 1; page < 20; page++) {
    const batch = await gh('GET', '/repos/' + config.repo + '/issues?state=open&labels=' +
      encodeURIComponent(config.labels.approved) + '&per_page=100&page=' + page);
    batch.filter(i => !i.pull_request && !lib.isStartup(i)).forEach(i => out.push(i));
    if (batch.length < 100) break;
  }
  return out;
}

// Creates any of config.labelSet the inbox doesn't have yet (so "approved" can be picked in the issue page).
async function ensureLabels() {
  const have = new Set((await gh('GET', '/repos/' + config.repo + '/labels?per_page=100')).map(l => l.name.toLowerCase()));
  for (const [name, color, description] of config.labelSet || []) {
    if (have.has(name.toLowerCase())) continue;
    await gh('POST', '/repos/' + config.repo + '/labels', { name, color, description });
    console.log('created label ' + name);
  }
}

async function collect(opt) {
  const today = new Date().toISOString().slice(0, 10);
  if (!opt.issues && !opt.dryrun) await ensureLabels();
  const issues = await approvedIssues(opt);
  const published = [], failed = [];
  issues.forEach(issue => {
    const r = lib.fromIssue(issue, today);
    if (r.error) failed.push({ id: issue.number, reason: r.error });
    else published.push(r.entry);
  });
  const before = fs.existsSync(DATA_FILE) ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) : lib.emptyData();
  const after = lib.merge(before, published);
  published.forEach(e => console.log('publish #' + e.id + '  ' + e.type + '  ' + (e.company || '') + '  ' + (e.title || e.round || '')));
  failed.forEach(f => console.log('send back #' + f.id + '  ' + f.reason));
  if (!issues.length) console.log('No approved submissions waiting.');

  const result = { published: published.map(e => ({ id: e.id, type: e.type })), failed: failed };
  if (opt.dryrun) { console.log('Dry run: nothing written.'); return; }
  fs.writeFileSync(DATA_FILE, JSON.stringify(after, null, 1) + '\n');
  fs.writeFileSync(opt.result || 'submissions-result.json', JSON.stringify(result) + '\n');
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'stories=' + published.filter(e => e.type === 'story').length + '\n');
  }
}

async function close(opt) {
  const file = opt.result || 'submissions-result.json';
  if (!fs.existsSync(file)) { console.log('Nothing to close.'); return; }
  const result = JSON.parse(fs.readFileSync(file, 'utf8'));
  const sha = process.env.GITHUB_SHA_PUSHED || '';
  const site = { story: 'Pulse', job: 'Careers', funding: 'Funding' };
  for (const p of result.published) {
    const note = 'Published on the ' + site[p.type] + ' page' + (sha ? ' in ' + sha.slice(0, 7) : '') + '. Thanks for approving.';
    if (opt.dryrun) { console.log('would close #' + p.id + ': ' + note); continue; }
    await gh('POST', '/repos/' + config.repo + '/issues/' + p.id + '/comments', { body: note });
    await gh('POST', '/repos/' + config.repo + '/issues/' + p.id + '/labels', { labels: [config.labels.published] });
    await gh('PATCH', '/repos/' + config.repo + '/issues/' + p.id, { state: 'closed', state_reason: 'completed' });
  }
  for (const f of result.failed) {
    const note = 'Not published: ' + f.reason + '. Edit the json block at the end of the issue to fix it, then add the "' +
      config.labels.approved + '" label again.';
    if (opt.dryrun) { console.log('would send back #' + f.id + ': ' + note); continue; }
    await gh('POST', '/repos/' + config.repo + '/issues/' + f.id + '/comments', { body: note });
    await gh('DELETE', '/repos/' + config.repo + '/issues/' + f.id + '/labels/' + encodeURIComponent(config.labels.approved));
    await gh('POST', '/repos/' + config.repo + '/issues/' + f.id + '/labels', { labels: [config.labels.needsFix] });
  }
  console.log('Closed ' + result.published.length + ', sent back ' + result.failed.length + '.');
}

const opt = args();
(opt.close ? close(opt) : collect(opt)).catch(e => { console.error('FAILED: ' + e.message); process.exit(1); });

#!/usr/bin/env node
// ============================================================
// CLTStartups — Corporate tech jobs runner.
// Reads each employer in corporates.json within a small request budget,
// keeps Charlotte-area key tech roles (corporate.js) and writes
// data/corporate-jobs.json. Separate from the startup feed on purpose.
//
//   node scripts/jobs/fetch-corporate.js             normal run
//   node scripts/jobs/fetch-corporate.js --dry-run   build and report, write nothing
//   node scripts/jobs/fetch-corporate.js --only "Lowe's"
//   node scripts/jobs/fetch-corporate.js --out f.json --report f.md
//
// Also keeps data/corporate-near-misses.json (ENH-009): Charlotte-area titles the
// role filter left out that still look technical, with the days first and last seen,
// for tuning the filter in corporate.js. --near-misses f.json writes it elsewhere.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const corp = require('./corporate.js');
const lib = require('./lib.js');

const ROOT = path.resolve(__dirname, '..', '..');
const UA = 'Mozilla/5.0 (compatible; careers-feed/1.0)';
// An employer that can't be read keeps its last roles for at most this long.
const KEEP_DAYS = 7;
// Near misses not seen for this long are forgotten.
const NEAR_MISS_DAYS = 120;
const REASONS = { leadership: 'leadership', 'it-business': 'IT business systems', vehicle: 'vehicle engineering' };

function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--dry-run') o.dryRun = true;
    else if (a[i].startsWith('--')) o[a[i].slice(2)] = a[++i];
  }
  return o;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return fb; } };

class RateLimited extends Error {}

async function readSource(src, cfg, now) {
  const reader = corp.READERS[src.system];
  if (!reader) throw new Error('unknown system ' + src.system);
  const budget = src.maxRequests || cfg.maxRequests;
  const raw = [];
  let used = 0;
  for (let page = 0; page < budget; page++) {
    const req = reader.requests(src, page);
    await sleep(cfg.requestDelayMs);
    used++;
    const res = await fetch(req.url, {
      method: req.method || 'GET',
      headers: Object.assign({ 'User-Agent': UA, 'Accept': reader.html ? 'text/html' : 'application/json' },
        req.body ? { 'Content-Type': 'application/json' } : {}, req.headers || {}),
      body: req.body,
      signal: AbortSignal.timeout(30000)
    });
    if (res.status === 429) throw new RateLimited('rate-limited (HTTP 429) after ' + used + ' request(s)');
    if (res.status !== 200) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    const data = reader.html ? text : JSON.parse(text);
    reader.parse(data, src, now).forEach(j => raw.push(j));
    if (!reader.more(data, page)) return { raw, used, complete: true };
  }
  return { raw, used, complete: false };   // budget reached before the last page
}

async function main() {
  const opt = args();
  const cfg = readJson(path.join(__dirname, 'corporates.json'), null);
  if (!cfg) throw new Error('scripts/jobs/corporates.json is missing or invalid');
  const outFile = opt.out ? path.resolve(opt.out) : path.join(ROOT, 'data', 'corporate-jobs.json');
  const now = Date.now();
  const previous = readJson(outFile, { employers: [], jobs: [] });

  let employers = cfg.employers;
  if (opt.only) {
    const only = opt.only.split(',').map(s => s.trim().toLowerCase());
    employers = employers.filter(e => only.indexOf(e.name.toLowerCase()) !== -1);
  }

  const nearFile = opt['near-misses'] ? path.resolve(opt['near-misses']) : path.join(ROOT, 'data', 'corporate-near-misses.json');
  const prevNear = readJson(nearFile, { titles: [] });
  const fresh = [], failed = [], rows = [], near = [], readOk = [], hiddenFresh = [];
  for (const e of employers) {
    const row = { company: e.name, status: 'ok', open: 0, sources: [] };
    let raw = [], broken = false, complete = true;
    for (const src of e.sources) {
      try {
        const r = await readSource(src, cfg, now);
        r.raw.forEach(j => raw.push(j));
        if (!r.complete) complete = false;
        row.sources.push(src.system + ': ' + r.raw.length + ' listed, ' + r.used + ' request(s)' + (r.complete ? '' : ', stopped at the request limit'));
      } catch (err) {
        broken = true;
        row.sources.push(src.system + ': ' + (err.message || err));
      }
    }
    const prevRow = (previous.employers || []).find(r => r.company === e.name) || {};
    if (broken && !raw.length) {
      // Nothing read: keep the last roles for this employer, but not indefinitely —
      // roles that can't be re-checked for a week may well be filled.
      row.last_ok = prevRow.last_ok || previous.generated || '';
      const age = row.last_ok ? (now - Date.parse(row.last_ok)) / 86400000 : Infinity;
      if (age <= KEEP_DAYS) {
        failed.push(e.name);
        row.status = 'error';
        row.open = (previous.jobs || []).filter(j => j.company === e.name).length;
      } else {
        row.status = 'stale';
        row.open = 0;
        row.sources.push('not read since ' + (row.last_ok || 'ever') + ': last roles dropped');
      }
    } else {
      row.last_ok = new Date(now).toISOString();
      const opts = { remoteOk: !!e.remoteOk, maxAgeDays: cfg.maxAgeDays, now: now, hidden: hiddenFresh };
      const jobs = corp.selectJobs(raw, e.name, cfg.capPerEmployer, opts);
      corp.nearMisses(raw, e.name, opts).forEach(m => near.push(m));
      readOk.push(e.name);
      jobs.forEach(j => fresh.push(j));
      row.open = jobs.length;
      if (broken) row.status = 'partial';
      // Every role the employer lists was read (no source failed or stopped at its request limit):
      // only then can the hiring history treat a missing role as closed.
      row.complete = !broken && complete;
    }
    rows.push(row);
    console.log(e.name.padEnd(24) + ' ' + row.status.padEnd(8) + String(row.open).padStart(3) + '  ' + row.sources.join(' | '));
  }

  const notRun = opt.only ? (previous.jobs || []).map(j => j.company).filter(c => !employers.some(e => e.name === c)) : [];
  const jobs = lib.mergeJobs(fresh, previous.jobs, failed.concat(notRun), now);
  // Qualifying roles not shown (aged past maxAgeDays, or over the per-employer cap), for the
  // private hiring history. A role keeps its first_seen as it moves between the two lists.
  const seenBefore = new Map((previous.jobs || []).concat(previous.hidden || []).map(j => [j.key, j.first_seen]));
  const hidden = lib.mergeJobs(hiddenFresh, previous.hidden, failed.concat(notRun), now)
    .map(j => Object.assign(j, { first_seen: seenBefore.get(j.key) || j.first_seen }));
  jobs.forEach(j => { if (seenBefore.get(j.key)) j.first_seen = seenBefore.get(j.key); });
  const allRows = rows.concat(opt.only ? (previous.employers || []).filter(r => !employers.some(e => e.name === r.company)) : []);

  const byRole = {};
  jobs.forEach(j => { byRole[j.role] = (byRole[j.role] || 0) + 1; });
  const report = ['## Corporate tech run', '',
    '- ' + jobs.length + ' roles at ' + new Set(jobs.map(j => j.company)).size + ' employers',
    '- By role: ' + Object.keys(byRole).map(k => k + ' ' + byRole[k]).join(', '),
    allRows.some(r => r.status === 'stale') ? '- **Not read for over ' + KEEP_DAYS + ' days, roles dropped:** ' + allRows.filter(r => r.status === 'stale').map(r => r.company).join(', ') : '',
    '', '| Employer | Status | Roles | Sources |', '|---|---|---|---|']
    .concat(allRows.map(r => '| ' + r.company + ' | ' + r.status + ' | ' + r.open + ' | ' + r.sources.join('; ') + ' |'))
    .join('\n') + '\n' + nearMissReport(near);
  if (opt.report) fs.writeFileSync(opt.report, report);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  console.log('\n' + jobs.length + ' corporate tech roles.');

  if (rows.length && rows.every(r => r.status === 'error')) {
    throw new Error('Every employer failed — feed left unchanged.');
  }
  console.log(near.filter(m => m.reason === 'no-match').length + ' near-miss titles (no role type fits), ' +
    near.filter(m => m.reason !== 'no-match').length + ' left out by policy.');
  if (opt.dryRun) { console.log('Dry run — nothing written.'); return; }

  const titles = corp.mergeNearMisses(near, prevNear.titles, readOk, now, NEAR_MISS_DAYS);
  if (JSON.stringify(titles) !== JSON.stringify(prevNear.titles)) {
    fs.mkdirSync(path.dirname(nearFile), { recursive: true });
    fs.writeFileSync(nearFile, JSON.stringify({
      _help: 'Near misses for the Corporate tech role filter (ENH-009): Charlotte-area titles left out that look technical. ' +
        'reason: no-match (no role type fits: tune ROLES in scripts/jobs/corporate.js), or leadership / it-business / vehicle (out by policy, ENH-024). ' +
        'open: still listed at the last successful read. Forgotten ' + NEAR_MISS_DAYS + ' days after last seen.',
      updated: new Date(now).toISOString(), titles: titles }, null, 1) + '\n');
    console.log('Wrote ' + path.relative(ROOT, nearFile));
  }

  const out = { generated: new Date(now).toISOString(), employers: allRows, jobs: jobs, hidden: hidden };
  const same = previous.generated && JSON.stringify(previous.jobs) === JSON.stringify(jobs) &&
    JSON.stringify(previous.hidden || []) === JSON.stringify(hidden) &&
    JSON.stringify(previous.employers) === JSON.stringify(allRows);
  if (same) { console.log('No change — file left as is.'); return; }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1) + '\n');
  console.log('Wrote ' + path.relative(ROOT, outFile));
}

// Run summary section: titles to look at for tuning, by employer; policy exclusions as counts.
function nearMissReport(near) {
  const miss = near.filter(m => m.reason === 'no-match');
  const lines = ['', '### Near misses', '',
    'Charlotte-area titles that look technical but match no role type. Tune `ROLES` in `scripts/jobs/corporate.js` from these; the running list is in `data/corporate-near-misses.json`.', ''];
  if (!miss.length) lines.push('_None this run._');
  const byCo = {};
  miss.forEach(m => (byCo[m.company] = byCo[m.company] || []).push(m));
  Object.keys(byCo).forEach(c => {
    lines.push('- **' + c + '** (' + byCo[c].length + '): ' + byCo[c].map(m => m.title.replace(/\|/g, '/')).join('; '));
  });
  const policy = {};
  near.filter(m => m.reason !== 'no-match').forEach(m => { policy[m.reason] = (policy[m.reason] || 0) + 1; });
  if (Object.keys(policy).length) {
    lines.push('', 'Left out by policy (ENH-024): ' + Object.keys(policy).map(r => (REASONS[r] || r) + ' ' + policy[r]).join(', ') + '.');
  }
  return lines.join('\n') + '\n';
}

main().catch(e => { console.error('FAILED: ' + (e && e.message ? e.message : e)); process.exit(1); });

#!/usr/bin/env node
// ============================================================
// CLTStartups — funding feed runner (SEC Form D).
// Downloads the quarterly Form D data sets, keeps Charlotte-area operating
// companies and writes data/funding.json.
//
//   SEC_CONTACT="name@example.com" node scripts/funding/fetch.js
//   node scripts/funding/fetch.js --dry-run     report, write nothing
//   node scripts/funding/fetch.js --cache-dir d reuse downloaded zips (development)
//
// SEC refuses automated requests without a contact in the User-Agent, so
// SEC_CONTACT is required (a GitHub Actions secret; never committed).
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./lib.js');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'data', 'funding.json');
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const cacheDir = argv.includes('--cache-dir') ? argv[argv.indexOf('--cache-dir') + 1] : null;
const contact = process.env.SEC_CONTACT;
if (!contact) { console.error('SEC_CONTACT is not set (SEC requires a contact in the User-Agent).'); process.exit(2); }
const UA = 'CLTStartups funding feed ' + contact;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function download(q) {
  const name = q.y + 'q' + q.q + '_d.zip';
  const cached = cacheDir && path.join(cacheDir, name);
  if (cached && fs.existsSync(cached)) return fs.readFileSync(cached);
  for (const base of config.baseUrls) {
    await sleep(config.requestDelayMs);
    const res = await fetch(base + name, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120000) });
    if (res.status === 404) continue;                 // quarter not published here (yet)
    if (!res.ok) throw new Error(name + ': HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    if (cached) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cached, buf); }
    return buf;
  }
  return null;
}

(async () => {
  const now = Date.now();
  const filings = [];
  const used = [];
  for (const q of lib.quarters(now, config.quartersBack)) {
    const buf = await download(q);
    if (!buf) { console.log(q.y + ' Q' + q.q + ': not published'); continue; }
    const files = lib.readZip(buf), t = {};
    for (const n of ['FORMDSUBMISSION', 'ISSUERS', 'OFFERING']) {
      if (!files[n + '.tsv']) throw new Error(q.y + 'q' + q.q + ': ' + n + '.tsv missing');
      t[n] = lib.parseTSV(files[n + '.tsv'].toString('utf8'));
    }
    const f = lib.buildFilings(t);
    filings.push(...f); used.push(q.y + 'Q' + q.q);
    console.log(q.y + ' Q' + q.q + ': ' + f.length + ' primary-issuer filings');
  }
  if (!used.length) throw new Error('No quarterly data set could be downloaded.');
  const { companies, vehiclesSkipped } = lib.toFeed(filings, config, now);
  console.log(companies.length + ' Charlotte-area companies, ' + vehiclesSkipped + ' funds/property vehicles skipped');

  // Keep the existing file when nothing but the timestamp would change.
  let prev = null; try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { /* first run */ }
  const feed = { generated: new Date(now).toISOString(), source: 'SEC EDGAR Form D data sets', quarters: used, vehiclesSkipped, companies };
  if (prev && JSON.stringify({ ...prev, generated: 0 }) === JSON.stringify({ ...feed, generated: 0 })) { console.log('Feed unchanged.'); return; }
  if (dryRun) { console.log('(dry run — nothing written)'); return; }
  fs.writeFileSync(OUT, JSON.stringify(feed, null, 1) + '\n');
  console.log('Wrote ' + path.relative(ROOT, OUT));
})().catch(e => { console.error(e.message || e); process.exit(1); });

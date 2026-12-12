#!/usr/bin/env node
// ============================================================
// CLTStartups — funding feed runner (SEC Form D).
// Reads the SEC's quarterly Form D data sets, keeps Charlotte-area operating
// companies and merges them into data/funding.json, which keeps every filing
// it has seen. A normal run refreshes the latest quarters; --from backfills.
//
//   SEC_CONTACT="name@example.com" node scripts/funding/fetch.js
//   node scripts/funding/fetch.js --from 2008q1   backfill every quarter since then
//   node scripts/funding/fetch.js --dry-run       report, write nothing
//   node scripts/funding/fetch.js --cache-dir d   reuse downloaded zips (development)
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
const opt = k => argv.includes(k) ? argv[argv.indexOf(k) + 1] : null;
const dryRun = argv.includes('--dry-run');
const cacheDir = opt('--cache-dir');
const from = opt('--from');
const contact = process.env.SEC_CONTACT;
if (!contact) { console.error('SEC_CONTACT is not set (SEC requires a contact in the User-Agent).'); process.exit(2); }
if (from && !/^\d{4}q[1-4]$/.test(from)) { console.error('--from takes a quarter like 2008q1'); process.exit(2); }
const UA = 'CLTStartups funding feed ' + contact;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, binary) {
  let lastErr;
  for (let i = 0; i < 3; i++) {
    await sleep(config.requestDelayMs * (i ? 10 : 1));
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(180000) });
      if (res.ok) return binary ? Buffer.from(await res.arrayBuffer()) : await res.text();
      lastErr = new Error(url + ': HTTP ' + res.status);
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

async function zipFor(ds) {
  const cached = cacheDir && path.join(cacheDir, ds.key + '_d.zip');
  if (cached && fs.existsSync(cached)) return fs.readFileSync(cached);
  const buf = await get(ds.url, true);
  if (cached) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cached, buf); }
  return buf;
}

(async () => {
  const sets = lib.parseDataSetLinks(await get(config.dataSetsPage), config.dataSetsPage);
  if (!sets.length) throw new Error('No data set links found on ' + config.dataSetsPage + ' (page layout changed?)');
  const wanted = from ? sets.filter(s => s.key >= from) : sets.slice(0, config.quartersBack);

  const fresh = [];
  for (const ds of wanted) {
    const files = lib.readZip(await zipFor(ds)), t = {};
    for (const n of ['FORMDSUBMISSION', 'ISSUERS', 'OFFERING']) {
      if (!files[n + '.tsv']) throw new Error(ds.key + ': ' + n + '.tsv missing');
      t[n] = lib.parseTSV(files[n + '.tsv'].toString('utf8'));
    }
    const f = lib.buildFilings(t);
    fresh.push(...f);
    console.log(ds.key + ': ' + f.length + ' primary-issuer filings');
  }

  let prev = null; try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { /* first run */ }
  const all = lib.mergeFilings(lib.filingsFromFeed(prev), fresh);
  const { companies, vehiclesSkipped } = lib.toFeed(all, config);
  const keys = new Set([...((prev && prev.quarters) || []), ...wanted.map(s => s.key)]);
  const quarters = [...keys].sort().reverse();
  const nFilings = companies.reduce((n, c) => n + c.filings.length, 0);
  console.log(companies.length + ' Charlotte-area companies, ' + nFilings + ' filings, ' + quarters.length + ' quarters; ' + vehiclesSkipped + ' funds/property vehicles skipped this run');

  const feed = { generated: new Date().toISOString(), source: 'SEC EDGAR Form D data sets', quarters, companies };
  if (prev && JSON.stringify({ ...prev, generated: 0, vehiclesSkipped: 0 }) === JSON.stringify({ ...feed, generated: 0, vehiclesSkipped: 0 })) { console.log('Feed unchanged.'); return; }
  if (dryRun) { console.log('(dry run — nothing written)'); return; }
  fs.writeFileSync(OUT, JSON.stringify(feed, null, 1) + '\n');
  console.log('Wrote ' + path.relative(ROOT, OUT));
})().catch(e => { console.error(e.message || e); process.exit(1); });

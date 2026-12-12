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
//   node scripts/funding/fetch.js --directory f.csv   read the startup directory from a file
//   node scripts/funding/fetch.js --no-recent     skip filings newer than the latest data set
//   node scripts/funding/fetch.js --no-directory  skip it (development only: directory companies
//                                                 that look public or like holding companies get excluded)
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
const directoryFile = opt('--directory');
const noDirectory = argv.includes('--no-directory');
const noRecent = argv.includes('--no-recent');
const pulseLib = require('../pulse/lib.js');
const pulseConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'pulse', 'config.json'), 'utf8'));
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

// '2026q3' -> '2026-09-30'
function quarterEnd(key) {
  const y = key.slice(0, 4), q = +key.slice(5);
  return y + ['', '-03-31', '-06-30', '-09-30', '-12-31'][q];
}
// Weekdays after a date, up to yesterday (UTC).
function weekdaysAfter(date) {
  const out = [], d = new Date(date + 'T00:00:00Z'), end = new Date(); end.setUTCHours(0, 0, 0, 0);
  for (d.setUTCDate(d.getUTCDate() + 1); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

async function zipFor(ds) {
  const cached = cacheDir && path.join(cacheDir, ds.key + '_' + (ds.kind || 'd') + '.zip');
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
    for (const n of ['FORMDSUBMISSION', 'ISSUERS', 'OFFERING', 'RELATEDPERSONS']) {
      if (!files[n + '.tsv']) throw new Error(ds.key + ': ' + n + '.tsv missing');
      t[n] = lib.parseTSV(files[n + '.tsv'].toString('utf8'));
    }
    const f = lib.buildFilings(t, config);
    fresh.push(...f);
    console.log(ds.key + ': ' + f.length + ' primary-issuer filings');
  }

  // Reg CF community rounds (Form C, amendments, progress updates), from 2016q2 on.
  const cfSets = lib.parseDataSetLinks(await get(config.cfDataSetsPage), config.cfDataSetsPage, 'cf').map(s => ({ ...s, kind: 'cf' }));
  if (!cfSets.length) throw new Error('No Reg CF data set links found on ' + config.cfDataSetsPage + ' (page layout changed?)');
  const cfWanted = from ? cfSets.filter(s => s.key >= from) : cfSets.slice(0, config.quartersBack);
  for (const ds of cfWanted) {
    const files = lib.readZip(await zipFor(ds)), t = {};
    for (const n of ['FORM_C_SUBMISSION', 'FORM_C_ISSUER_INFORMATION', 'FORM_C_DISCLOSURE']) {
      if (!files[n + '.tsv']) throw new Error(ds.key + ' (Reg CF): ' + n + '.tsv missing');
      t[n] = lib.parseTSV(files[n + '.tsv'].toString('utf8'));
    }
    const f = lib.buildCrowdfunding(t, config);
    fresh.push(...f);
    console.log(ds.key + ' Reg CF: ' + f.length + ' Form C filings');
  }

  // Public companies: the SEC's list of CIKs with a stock ticker (plus a SIC code on any filing, in lib.js).
  const tickers = JSON.parse(await get(config.tickersUrl));
  const publicCiks = new Set(Object.values(tickers).map(t => String(t.cik_str)));
  // The startup directory overrides every exclusion.
  // An optional sec_cik column (one or more CIKs, comma-separated) ties a company to
  // its filings outright: renamed companies, and ones that filed from another address.
  let directory = null, directoryCiks = new Set();
  if (!noDirectory) {
    const csv = directoryFile ? fs.readFileSync(directoryFile, 'utf8') : await get(pulseConfig.directoryCsvUrl);
    // Ecosystem organizations (angel funds, accelerators) are listed but aren't startups raising money.
    const rows = pulseLib.parseCSV(csv).filter(r => /approved/i.test(r.status || 'approved') && !/ecosystem/i.test(r.category || ''));
    directory = new Set(rows.map(r => lib.normName(r.title)).filter(Boolean));
    rows.forEach(r => String(r.sec_cik || '').split(/[,;\s]+/).map(c => c.replace(/^0+/, '')).filter(c => /^\d+$/.test(c)).forEach(c => directoryCiks.add(c)));
    console.log('Directory: ' + directory.size + ' companies, ' + directoryCiks.size + ' with an SEC CIK');
  }

  let prev = null; try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { /* first run */ }
  let all = lib.mergeFilings(lib.filingsFromFeed(prev), fresh);
  const ctx = { publicCiks, directory, directoryCiks };

  // Filings newer than the latest data set (the SEC publishes each quarter after it ends):
  // the daily EDGAR index lists every Form D, but not where the issuer is, so only companies
  // already in the feed or named by CIK in the directory are fetched. New companies appear
  // when their quarter's data set comes out.
  const dataSetsThrough = quarterEnd(sets[0].key);
  let recentThrough = '';
  if (!noRecent) {
    const known = new Set([...lib.toFeed(all, config, ctx).companies.map(c => c.cik), ...directoryCiks]);
    // Re-read recent filings every run (a few requests), so parser improvements reach them too;
    // only accessions the quarterly data sets already cover are skipped.
    const have = new Set(fresh.map(f => f.accession));
    let found = 0;
    for (const day of weekdaysAfter(dataSetsThrough)) {
      const q = 'QTR' + Math.ceil(+day.slice(5, 7) / 3);
      let idx;
      try { idx = await get('https://www.sec.gov/Archives/edgar/daily-index/' + day.slice(0, 4) + '/' + q + '/company.' + day.replace(/-/g, '') + '.idx'); }
      catch (e) { if (/HTTP (403|404)/.test(e.message)) continue; throw e; }   // holidays have no index
      recentThrough = day;
      for (const line of lib.parseCompanyIdx(idx)) {
        if (!known.has(line.cik) || have.has(line.accession)) continue;
        const xml = await get(line.xmlUrl);
        fresh.push(...lib.buildFilings(lib.formDXmlTables(xml, line.filed, line.accession), config));
        have.add(line.accession); found++;
      }
    }
    console.log('Daily index ' + dataSetsThrough + ' to ' + (recentThrough || '(none yet)') + ': ' + found + ' new filings from known companies');
    all = lib.mergeFilings(lib.filingsFromFeed(prev), fresh);
  }
  const { companies, excluded, vehiclesSkipped } = lib.toFeed(all, config, ctx);
  const keys = new Set([...((prev && prev.quarters) || []), ...wanted.map(s => s.key)]);
  const quarters = [...keys].sort().reverse();
  const nFilings = companies.reduce((n, c) => n + c.filings.length, 0);
  console.log(companies.length + ' Charlotte-area companies, ' + nFilings + ' filings, ' + quarters.length + ' quarters; ' + excluded.length + ' public/holding companies excluded; ' + vehiclesSkipped + ' funds/property vehicles skipped this run');

  const cfKeys = new Set([...((prev && prev.cfQuarters) || []), ...cfWanted.map(s => s.key)]);
  const cfQuarters = [...cfKeys].sort().reverse();
  const feed = { generated: new Date().toISOString(), source: 'SEC EDGAR Form D and Reg CF data sets', quarters, cfQuarters, dataSetsThrough,
    recentThrough: recentThrough || (prev && prev.recentThrough) || '', companies, excluded };
  if (prev && JSON.stringify({ ...prev, generated: 0, vehiclesSkipped: 0 }) === JSON.stringify({ ...feed, generated: 0, vehiclesSkipped: 0 })) { console.log('Feed unchanged.'); return; }
  if (dryRun) { console.log('(dry run — nothing written)'); return; }
  fs.writeFileSync(OUT, JSON.stringify(feed, null, 1) + '\n');
  console.log('Wrote ' + path.relative(ROOT, OUT));
})().catch(e => { console.error(e.message || e); process.exit(1); });

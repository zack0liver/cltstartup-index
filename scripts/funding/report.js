#!/usr/bin/env node
// Weekly directory check: Charlotte-area companies in data/funding.json that raised money in
// the last year and look like startups but aren't in the directory Sheet, plus Sheet rows left
// Pending for more than a month. Prints Markdown, and adds it to the GitHub Actions job summary
// when run there. Reads no SEC data, so it needs no SEC_CONTACT.
//
//   node scripts/funding/report.js [--directory file.csv]
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./lib.js');
const pulseLib = require('../pulse/lib.js');

const ROOT = path.join(__dirname, '..', '..');
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const pulseConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'pulse', 'config.json'), 'utf8'));
const argv = process.argv.slice(2);
const directoryFile = argv.includes('--directory') ? argv[argv.indexOf('--directory') + 1] : null;

(async () => {
  const feed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'funding.json'), 'utf8'));
  const csv = directoryFile ? fs.readFileSync(directoryFile, 'utf8')
    : await (await fetch(pulseConfig.directoryCsvUrl, { signal: AbortSignal.timeout(60000) })).text();
  const md = lib.reportMarkdown(lib.directoryReport(feed, pulseLib.parseCSV(csv), config));
  process.stdout.write(md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
})().catch(e => { console.error(e.message || e); process.exit(1); });

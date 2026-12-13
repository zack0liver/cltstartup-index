#!/usr/bin/env node
// ============================================================
// CLTStartups — Download every directory logo into the repo.
//
//   node scripts/logos/fetch.js                       read the directory Sheet
//   node scripts/logos/fetch.js --companies f.csv     read the directory from a file
//   node scripts/logos/fetch.js --dry-run             report only, write nothing
//
// Writes assets/logos/<slug>.<ext> and data/logos.json ({ company name → file }).
// A logo that fails to download keeps the copy from an earlier run, so a broken
// link in the Sheet never blanks a logo that already worked.
// ============================================================
'use strict';

const fs = require('fs');
const path = require('path');
const lib = require('./lib.js');
const pulse = require('../pulse/lib.js');
const pulseCfg = require('../pulse/config.json');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'assets', 'logos');
const MANIFEST = path.join(ROOT, 'data', 'logos.json');
const UA = 'Mozilla/5.0 (compatible; directory-logos/1.0)';

function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--dry-run') o.dryRun = true;
    else if (a[i].startsWith('--')) o[a[i].slice(2)] = a[++i];
  }
  return o;
}
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } };

async function download(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept': 'image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5' },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const len = +res.headers.get('content-length') || 0;
  if (len > lib.MAX_BYTES) throw new Error('over 1 MB');
  return Buffer.from(await res.arrayBuffer());
}

async function main() {
  const opt = args();
  const csv = opt.companies ? fs.readFileSync(opt.companies, 'utf8')
    : await (await fetch(pulseCfg.directoryCsvUrl, { signal: AbortSignal.timeout(30000) })).text();
  const rows = lib.rowsToFetch(pulse.parseCSV(csv));
  if (!rows.length) throw new Error('The directory had no approved companies; not touching the logos.');

  const old = readJson(MANIFEST, { logos: {} }).logos || {};
  const logos = {}, failed = [];
  let changed = 0, kept = 0;
  if (!opt.dryRun) fs.mkdirSync(DIR, { recursive: true });

  // A few at a time: the logos live on many different hosts.
  const queue = rows.slice();
  async function worker() {
    for (let r; (r = queue.shift());) {
      const before = old[r.key];
      try {
        if (!r.url) throw new Error('no logo link or website');
        // The Sheet's link first; if it is broken or not an image, the site's own icon.
        let buf, ok, source = r.url;
        try { buf = await download(r.url); ok = lib.accept(buf); } catch (e) { ok = { error: e.message }; }
        if (ok.error && r.fallback) {
          const first = ok.error;
          try { buf = await download(r.fallback); ok = lib.accept(buf); source = r.fallback; } catch (e) { ok = { error: first }; }
          if (ok.error) ok = { error: first };
        }
        if (ok.error) throw new Error(ok.error);
        const file = 'assets/logos/' + r.slug + '.' + ok.ext;
        const abs = path.join(ROOT, file);
        const same = fs.existsSync(abs) && fs.readFileSync(abs).equals(buf);
        if (!same) {
          changed++;
          if (!opt.dryRun) {
            fs.writeFileSync(abs, buf);
            if (before && before.file !== file && fs.existsSync(path.join(ROOT, before.file))) fs.unlinkSync(path.join(ROOT, before.file));
          }
        }
        logos[r.key] = { file, source };
      } catch (e) {
        failed.push(r.title + ' (' + e.message + ')');
        if (before && fs.existsSync(path.join(ROOT, before.file))) { logos[r.key] = before; kept++; }
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));

  const sorted = {};
  Object.keys(logos).sort().forEach(k => { sorted[k] = logos[k]; });
  console.log(`${rows.length} companies: ${Object.keys(sorted).length} logos (${changed} new or changed, ${kept} kept from an earlier run), ${failed.length} failed.`);
  failed.forEach(f => console.log('  failed: ' + f));
  if (opt.dryRun) return;

  // Rewrite the manifest only when its content changed, so an unchanged run commits nothing.
  const prev = readJson(MANIFEST, null);
  if (!prev || JSON.stringify(prev.logos) !== JSON.stringify(sorted)) {
    fs.writeFileSync(MANIFEST, JSON.stringify({ generated: new Date().toISOString(), logos: sorted }, null, 1) + '\n');
    console.log('Wrote data/logos.json');
  } else console.log('data/logos.json unchanged.');
}

main().catch(e => { console.error(e); process.exit(1); });

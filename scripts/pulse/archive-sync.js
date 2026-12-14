#!/usr/bin/env node
// ============================================================
// CLTStartups — move the private Pulse archive between the private
// repo (config.json "archive") and a local file for fetch.js.
//
//   node scripts/pulse/archive-sync.js pull FILE   download it (a new archive if there is none yet)
//   node scripts/pulse/archive-sync.js push FILE   upload it, if pull succeeded this run
//
// Needs the SUBMISSIONS_TOKEN secret with Contents: Read and write on the private repo.
// Without it, or on any error, it says why and exits 0: the archive is skipped, the
// public feed is unaffected, and an archive that could not be read is never overwritten.
// Prints counts only: Actions logs on the public repo are public.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const { repo, path: filePath } = config.archive || {};
const token = process.env.SUBMISSIONS_TOKEN || '';
const API = 'https://api.github.com/repos/' + repo + '/contents/' + filePath;
const headers = extra => Object.assign({
  Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'cltstartups-pulse'
}, extra || {});

function skip(why) {
  console.log('::warning::Pulse archive skipped: ' + why);
  process.exit(0);
}

async function pull(file) {
  const okMarker = file + '.ok';
  try { fs.unlinkSync(okMarker); } catch (e) { /* none yet */ }
  if (!token) skip('no SUBMISSIONS_TOKEN secret.');
  const res = await fetch(API, { headers: headers({ Accept: 'application/vnd.github.raw+json' }) });
  if (res.status === 404) {
    // No file yet, or no access to the repo at all: find out which before starting a new one.
    const probe = await fetch('https://api.github.com/repos/' + repo, { headers: headers() });
    if (!probe.ok) skip('the token cannot see ' + repo + ' (HTTP ' + probe.status + ').');
    fs.writeFileSync(file, 'null');
    console.log('No archive yet in ' + repo + '; starting one.');
  } else if (res.status === 401 || res.status === 403) {
    skip('the token cannot read files in ' + repo + ' (HTTP ' + res.status + '). Give the submissions token "Contents: Read and write".');
  } else if (!res.ok) {
    skip('could not read the archive (HTTP ' + res.status + ').');
  } else {
    const text = await res.text();
    const data = JSON.parse(text);
    fs.writeFileSync(file, text);
    console.log('Read the archive: ' + Object.keys((data && data.stories) || {}).length + ' stories.');
  }
  fs.writeFileSync(okMarker, '');
}

async function push(file) {
  if (!fs.existsSync(file + '.ok')) skip('it was not read this run, so it is left as it is.');
  const body = fs.readFileSync(file, 'utf8');
  const data = JSON.parse(body);
  if (!data || !data.stories) skip('the build wrote no archive.');
  const meta = await fetch(API, { headers: headers({ Accept: 'application/vnd.github+json' }) });
  const sha = meta.ok ? (await meta.json()).sha : undefined;
  if (!meta.ok && meta.status !== 404) skip('could not check the archive before saving (HTTP ' + meta.status + ').');
  const res = await fetch(API, {
    method: 'PUT', headers: headers({ Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }),
    body: JSON.stringify({ message: 'Update Pulse archive', content: Buffer.from(body).toString('base64'), sha: sha })
  });
  if (res.status === 401 || res.status === 403) skip('the token cannot write files in ' + repo + ' (HTTP ' + res.status + '). Give the submissions token "Contents: Read and write".');
  if (!res.ok) skip('could not save the archive (HTTP ' + res.status + ').');
  console.log('Saved the archive: ' + Object.keys(data.stories).length + ' stories.');
}

const [cmd, file] = process.argv.slice(2);
if (!file || (cmd !== 'pull' && cmd !== 'push')) { console.error('usage: archive-sync.js pull|push FILE'); process.exit(2); }
(cmd === 'pull' ? pull : push)(path.resolve(file)).catch(e => skip(e.message));

#!/usr/bin/env node
// ============================================================
// CLTStartups — Careers feed runner.
// Reads the company directory, finds each company's job board (from
// config.json, or from a link on the company's own website), reads the
// board's public feed and writes data/jobs.json.
//
//   node scripts/jobs/fetch.js                    normal run
//   node scripts/jobs/fetch.js --dry-run          build and report, write nothing
//   node scripts/jobs/fetch.js --only "Aiwyn,Lucid Bots"
//   node scripts/jobs/fetch.js --companies f.csv  read the directory from a file
//   node scripts/jobs/fetch.js --rediscover       ignore cached discovery results
//   node scripts/jobs/fetch.js --report f.md      also write the run report to a file
//   node scripts/jobs/fetch.js --out f.json       write the feed somewhere else
//   node scripts/jobs/fetch.js --featured-out f.json   keep the featured log somewhere else
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const pulse = require('../pulse/lib.js');
const lib = require('./lib.js');
const details = require('./details.js');
const featured = require('./featured.js');
const funding = require('../funding/lib.js');

const ROOT = path.resolve(__dirname, '..', '..');
const ALGORITHM = 'jobs-2';
// Bump when discovery changes so cached results are redone on the next run.
const DISCOVERY_VERSION = 4;
const MAX_JOB_PAGES = 30;
const UA = 'Mozilla/5.0 (compatible; careers-feed/1.0)';

function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--dry-run') o.dryRun = true;
    else if (a[i] === '--rediscover') o.rediscover = true;
    else if (a[i].startsWith('--')) o[a[i].slice(2)] = a[++i];
  }
  return o;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } };

let DELAY = 400;
async function get(url, accept) {
  await sleep(DELAY);
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept': accept || '*/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000)
  });
  const text = await res.text();
  return { status: res.status, url: res.url || url, text: text };
}

// The board's list, and its raw response (for descriptions and pay; details.js). Ashby and
// Workable give more when asked; if Workable refuses the richer request, the plain list still counts.
const RICHER = { ashby: 'includeCompensation=true', workable: 'details=true' };
async function readBoard(source) {
  const sys = lib.SYSTEMS[source.ats];
  const accept = sys.html ? 'text/html' : 'application/json';
  const plain = sys.feed(source.slug);
  let r = await get(RICHER[source.ats] ? plain + (plain.indexOf('?') === -1 ? '?' : '&') + RICHER[source.ats] : plain, accept);
  if (r.status !== 200 && r.status !== 404 && RICHER[source.ats]) r = await get(plain, accept);
  if (r.status === 404) return { missing: true, jobs: [] };
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  const data = sys.html ? r.text : JSON.parse(r.text);
  return { jobs: sys.parse(data, source.slug), data: data };
}

// Pay, equity and founding role for each role (details.js): from the board's list where it
// has them, else kept from an earlier run, else read from the posting's own page, within
// cfg.detailPagesPerCompany pages per company. A page is read again after cfg.detailRefreshDays.
async function withDetails(jobs, ats, data, slug, ctx) {
  const list = data ? details.fromList(ats, data) : new Map();
  const listed = new Map();
  list.forEach((v, id) => listed.set(ats + ':' + id, v));
  let pages = ctx.cfg.detailPagesPerCompany;
  const refresh = new Date(ctx.now - ctx.cfg.detailRefreshDays * 86400000).toISOString().slice(0, 10);
  for (const j of jobs) {
    delete j.pay; delete j.equity; delete j.founding; delete j.detailed;
    if (listed.has(j.key)) { Object.assign(j, details.detailsOf(Object.assign({ title: j.title }, listed.get(j.key)))); continue; }
    const prev = ctx.prev.get(j.key);
    if (prev && prev.detailed && prev.detailed >= refresh) {
      ['pay', 'equity', 'founding', 'detailed'].forEach(k => { if (prev[k] !== undefined) j[k] = prev[k]; });
      continue;
    }
    const url = details.pageUrl(ats, { id: j.key.slice(j.key.indexOf(':') + 1), url: j.url }, slug);
    if (!url || pages <= 0) continue;
    pages--;
    ctx.stats.pages++;
    try {
      const r = await get(url, /^https:\/\/api\./.test(url) ? 'application/json' : 'text/html');
      const page = r.status === 200 ? details.fromPage(ats, r.text) : null;
      if (!page) { ctx.stats.pagesFailed++; continue; }
      Object.assign(j, details.detailsOf(Object.assign({ title: j.title }, page)), { detailed: ctx.today });
    } catch (e) { ctx.stats.pagesFailed++; }
  }
  return jobs;
}

// Look at the company's own site for a job board, or failing that, job listings in its careers page.
async function discover(profile, cfg) {
  const result = { version: DISCOVERY_VERSION, checked: new Date().toISOString(), source: null, careers_url: '', link_only: '', others: [] };
  if (!profile.domain) return Object.assign(result, { note: 'no website in the directory' });
  const base = 'https://' + profile.domain.replace(/\/+$/, '') + '/';
  const pages = [];
  const visit = async (url) => {
    if (pages.some(p => p.url === url) || pages.length >= 5) return null;
    try {
      const r = await get(url, 'text/html');
      const page = { url: r.url, ok: r.status === 200, html: r.status === 200 ? r.text : '' };
      pages.push(page);
      return page;
    } catch (e) { pages.push({ url: url, ok: false, html: '' }); return null; }
  };

  const home = await visit(base);
  const candidates = cfg.careers ? [cfg.careers] : [];
  if (home && home.ok) lib.findCareersLinks(home.html, home.url).slice(0, 2).forEach(u => candidates.push(u));
  cfg.careersPaths.forEach(p => candidates.push(new URL(p, base).toString()));

  const boardsIn = page => lib.findBoards(page.html);
  let boards = home && home.ok ? boardsIn(home) : [];
  for (const url of candidates) {
    if (boards.some(b => b.ats !== 'link')) break;
    const page = await visit(url);
    if (!page || !page.ok) continue;
    // A careers page named in config is trusted even when it doesn't look like one
    // (e.g. openings at the bottom of an About page).
    const named = cfg.careers && url === cfg.careers;
    const careersLike = named || lib.looksLikeCareersPage(page.html, home && home.html);
    if (!result.careers_url && page.url.replace(/\/$/, '') !== base.replace(/\/$/, '') && careersLike) result.careers_url = page.url;
    boards = boards.concat(boardsIn(page));
    if (boards.some(b => b.ats !== 'link')) break;
    const ld = lib.parseJsonLdJobs(page.html, page.url);
    if (ld.length) { result.source = { ats: 'careers-page', url: page.url }; break; }
    // A plain careers page whose openings link to pages of their own.
    if (careersLike && lib.findJobPageLinks(page.html, page.url).length) {
      result.source = { ats: 'site', url: page.url };
      result.careers_url = page.url;
      break;
    }
    // A careers page that lists its roles but links each to a board we can't read (Wellfound…).
    if (careersLike && lib.findListedRoles(page.html, page.url).length) {
      result.source = { ats: 'listing', url: page.url };
      result.careers_url = page.url;
      break;
    }
  }
  const readable = boards.filter(b => b.ats !== 'link');
  if (readable.length) result.source = { ats: readable[0].ats, slug: readable[0].slug };
  result.others = readable.slice(1).map(b => b.ats + ':' + b.slug);
  const linkOnly = boards.find(b => b.ats === 'link');
  if (linkOnly) result.link_only = linkOnly.url;
  if (!home || !home.ok) result.note = 'website did not load';
  return result;
}

async function main() {
  const opt = args();
  const cfg = readJson(path.join(__dirname, 'config.json'), null);
  const pulseCfg = readJson(path.join(ROOT, 'scripts', 'pulse', 'config.json'), null);
  if (!cfg || !pulseCfg) throw new Error('scripts/jobs/config.json or scripts/pulse/config.json is missing or invalid');
  DELAY = cfg.requestDelayMs;
  const outFile = opt.out ? path.resolve(opt.out) : path.join(ROOT, 'data', 'jobs.json');
  const featuredFile = opt['featured-out'] ? path.resolve(opt['featured-out']) : path.join(ROOT, 'data', 'jobs-featured.json');
  const now = Date.now();

  const csv = opt.companies ? fs.readFileSync(opt.companies, 'utf8') : await (await fetch(pulseCfg.directoryCsvUrl, { signal: AbortSignal.timeout(30000) })).text();
  const directoryRows = pulse.parseCSV(csv);
  let profiles = pulse.buildProfiles(directoryRows, pulseCfg);
  if (!profiles.length) throw new Error('No APPROVED companies found in the directory — refusing to overwrite the feed.');
  if (opt.only) {
    const only = opt.only.split(',').map(s => s.trim().toLowerCase());
    profiles = profiles.filter(p => only.indexOf(p.name.toLowerCase()) !== -1);
  }

  const previous = readJson(outFile, { companies: [], jobs: [], history: {} });
  const prevCompany = new Map((previous.companies || []).map(c => [c.company, c]));
  const staleAfter = cfg.rediscoverDays * 86400000;
  const detailCtx = {
    cfg: cfg, now: now, today: new Date(now).toISOString().slice(0, 10), stats: { pages: 0, pagesFailed: 0 },
    prev: new Map((previous.jobs || []).concat(previous.hidden || []).map(j => [j.key, j]))
  };
  // When we first read each company's board: roles with no posting date that were already
  // there on that first read are not new (featured.js). Before this was kept, the earliest
  // day the feed saw the company stands in.
  const firstSeenBy = {};
  (previous.jobs || []).concat(previous.hidden || []).forEach(j => {
    const d = (j.first_seen || '').slice(0, 10);
    if (d && (!firstSeenBy[j.company] || d < firstSeenBy[j.company])) firstSeenBy[j.company] = d;
  });
  Object.keys(previous.history || {}).sort().forEach(day => Object.keys(previous.history[day]).forEach(c => {
    if (!firstSeenBy[c] || day < firstSeenBy[c]) firstSeenBy[c] = day;
  }));

  // On-site jobs left out (storefront and hands-on clinical roles, ENH-030), for the run summary.
  const onSite = [];
  const fresh = [], failed = [], rows = [];
  // Roles past the age cutoff: still posted, so kept in the feed's `hidden` list (not shown on the
  // page) for the private hiring history, which records when each role aged out.
  const agedFresh = [];
  let boardsTried = 0, boardsFailed = 0;
  for (const p of profiles) {
    const conf = cfg.companies[p.name] || {};
    const row = { company: p.name, ecosystem: p.isEcosystem, status: 'none', open: 0 };
    if (conf.none) { rows.push(Object.assign(row, { note: 'skipped in config' })); continue; }
    // Sites that refuse automated visits or list roles only in the browser: link, don't read.
    if (conf.link) { rows.push(Object.assign(row, { status: 'careers-page', careers_url: conf.link, note: 'link only (set in config)' })); continue; }
    // Acquired companies: only roles in the Charlotte area count, and no careers link
    // is shown for them (the buyer's careers page is not this company's).
    // Roles posted more than cfg.maxAgeDays ago are left out (long-open evergreen postings).
    const local = jobs => jobs.filter(j => (!conf.localOnly || j.charlotte) &&
      !(lib.tooOld(j, cfg.maxAgeDays, now) && agedFresh.push(Object.assign({}, j, { hidden: 'aged' }))));
    if (conf.localOnly) row.local_only = true;

    let disc;
    if (conf.jobPage) {
      disc = { source: { ats: 'jobpage', url: conf.jobPage }, careers_url: conf.jobPage, confirmed: true };
    } else if (conf.listing) {
      disc = { source: { ats: 'listing', url: conf.listing }, careers_url: conf.listing, confirmed: true };
    } else if (conf.ats) {
      disc = { source: { ats: conf.ats, slug: conf.slug }, careers_url: conf.careers || '', confirmed: true };
    } else {
      const prev = prevCompany.get(p.name);
      const fresh_enough = prev && prev.discovery && !opt.rediscover && prev.discovery.version === DISCOVERY_VERSION &&
        (now - Date.parse(prev.discovery.checked || 0)) < staleAfter;
      disc = fresh_enough ? prev.discovery : await discover(p, Object.assign({ careers: conf.careers }, cfg));
      row.discovery = disc;
    }
    if (disc.careers_url) row.careers_url = disc.careers_url;
    if (disc.link_only) row.careers_url = row.careers_url || disc.link_only;

    const src = disc.source;
    try {
      if (src && lib.SYSTEMS[src.ats]) {
        boardsTried++;
        row.ats = src.ats;
        row.board_url = lib.SYSTEMS[src.ats].board(src.slug);
        const r = await readBoard(src);
        if (r.missing) {
          row.status = 'board-missing';
          if (!disc.confirmed && row.discovery) row.discovery.checked = new Date(0).toISOString(); // look again next run
        } else {
          const jobs = await withDetails(local(lib.normalizeJobs(r.jobs, p.name, src.ats, onSite)), src.ats, r.data, src.slug, detailCtx);
          jobs.forEach(j => fresh.push(j));
          row.status = 'board';
          row.open = jobs.length;
        }
      } else if (src && src.ats === 'careers-page') {
        boardsTried++;
        row.ats = 'careers-page';
        row.board_url = src.url;
        const page = await get(src.url, 'text/html');
        if (page.status !== 200) throw new Error('HTTP ' + page.status);
        const jobs = await withDetails(local(lib.normalizeJobs(lib.parseJsonLdJobs(page.text, page.url), p.name, 'page', onSite)), 'page', null, '', detailCtx);
        jobs.forEach(j => fresh.push(j));
        row.status = 'board';
        row.open = jobs.length;
      } else if (src && src.ats === 'jobpage') {
        boardsTried++;
        row.ats = 'jobpage';
        row.board_url = src.url;
        const page = await get(src.url, 'text/html');
        if (page.status !== 200) throw new Error('HTTP ' + page.status);
        const jobs = local(lib.normalizeJobs(lib.parseSingleJobPage(page.text, page.url), p.name, 'site', onSite));
        const one = details.fromPage('site', page.text);
        jobs.forEach(j => { if (one) Object.assign(j, details.detailsOf(Object.assign({ title: j.title }, one))); fresh.push(j); });
        row.status = 'board';
        row.open = jobs.length;
      } else if (src && (src.ats === 'site' || src.ats === 'listing')) {
        // A careers page of the company's own: roles with pages of their own on the site (read
        // each for details), and roles it lists with a link to a board we can't read (Wellfound…).
        boardsTried++;
        row.ats = src.ats;
        row.board_url = src.url;
        const page = await get(src.url, 'text/html');
        if (page.status !== 200) throw new Error('HTTP ' + page.status);
        const raw = [];
        for (const link of lib.findJobPageLinks(page.text, page.url).slice(0, MAX_JOB_PAGES)) {
          let job = null;
          try {
            const d = await get(link.url, 'text/html');
            if (d.status === 200) job = lib.parseJobDetail(d.text, link.url);
          } catch (e) { /* keep the listing's own title below */ }
          raw.push(Object.assign({ id: link.url, url: link.url, locations: [], team: '', type: '', workplace: '', posted: '' },
            job || {}, { title: (job && job.title) || link.title, url: link.url }));
        }
        const listed = lib.findListedRoles(page.text, page.url).filter(j => !raw.some(r => r.title.toLowerCase() === j.title.toLowerCase()));
        const jobs = local(lib.normalizeJobs(raw, p.name, 'site', onSite).concat(lib.normalizeJobs(listed, p.name, 'listing', onSite)));
        await withDetails(jobs.filter(j => j.key.startsWith('site:')), 'site', null, '', detailCtx);
        await withDetails(jobs.filter(j => j.key.startsWith('listing:')), 'listing', null, '', detailCtx);
        jobs.forEach(j => fresh.push(j));
        row.status = 'board';
        row.open = jobs.length;
      } else if (row.careers_url) {
        row.status = 'careers-page';
      }
    } catch (e) {
      boardsFailed++;
      failed.push(p.name);
      row.status = 'error';
      row.error = String(e && e.message || e).slice(0, 120);
      row.open = (previous.jobs || []).filter(j => j.company === p.name).length;
    }
    if (row.local_only && !row.open) { delete row.careers_url; if (row.status === 'careers-page') row.status = 'none'; }
    if (row.status === 'board' || row.status === 'error') {
      const prev = prevCompany.get(p.name);
      row.since = (prev && prev.since) || firstSeenBy[p.name] || detailCtx.today;
    }
    rows.push(row);
    console.log(p.name.padEnd(30).slice(0, 30) + ' ' + row.status.padEnd(13) + ' ' +
      String(row.open).padStart(3) + '  ' + (row.ats ? row.ats + ' ' : '') + (row.board_url || row.careers_url || row.note || (disc && disc.note) || ''));
  }

  if (boardsTried && boardsFailed / boardsTried > cfg.maxFailedBoardShare) {
    throw new Error(boardsFailed + ' of ' + boardsTried + ' job boards failed — feed left unchanged.');
  }

  // A partial run (--only) keeps everyone else's stored jobs and rows untouched.
  const ran = new Set(profiles.map(p => p.name));
  // Without --only, a company missing from the directory drops out.
  const notRun = opt.only ? (previous.jobs || []).map(j => j.company).filter(c => !ran.has(c)) : [];
  const merged = lib.mergeJobs(fresh, previous.jobs, failed.concat(notRun), now);
  // A role that just aged out keeps the first_seen it had while shown.
  const shownBefore = new Map((previous.jobs || []).map(j => [j.key, j.first_seen]));
  const hidden = lib.mergeJobs(agedFresh, previous.hidden, failed.concat(notRun), now)
    .map(j => shownBefore.get(j.key) && !(previous.hidden || []).some(h => h.key === j.key) ? Object.assign(j, { first_seen: shownBefore.get(j.key) }) : j);
  const allRows = rows.concat(opt.only ? (previous.companies || []).filter(c => !ran.has(c.company)) : [])
    .sort((a, b) => b.open - a.open || a.company.localeCompare(b.company));

  // Featured roles (featured.js), from the roles the page shows.
  const directoryByName = new Map(directoryRows.map(r => [(r.title || '').trim(), r]));
  const rounds = featured.lastRounds(readJson(path.join(ROOT, 'data', 'funding.json'), {}), directoryRows, funding.normName);
  const companyFacts = new Map(allRows.map(r => [r.company, {
    hq: featured.isHq((directoryByName.get(r.company) || {}).location), ecosystem: !!r.ecosystem,
    raised: rounds.get(r.company) || '', since: r.since || ''
  }]));
  const featuredLog = readJson(featuredFile, {});
  const feat = featured.selectFeatured(merged, { companies: companyFacts, history: featuredLog.history || [], now: now }, cfg);
  const hot = featured.hotRoles(merged, feat, cfg);

  const report = buildReport(allRows, merged, onSite, feat, companyFacts, detailCtx.stats, hot);
  if (opt.report) fs.writeFileSync(opt.report, report);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  const hiring = allRows.filter(r => r.open > 0).length;
  console.log('\n' + merged.length + ' open roles at ' + hiring + ' companies; ' +
    allRows.filter(r => r.status === 'careers-page').length + ' more link to a careers page only.');
  if (opt.dryRun) { console.log('Dry run — nothing written.'); return; }

  const out = {
    generated: new Date(now).toISOString(),
    algorithm: ALGORITHM,
    companies: allRows,
    jobs: merged,
    // Keys of the featured roles, in the order picked (featured.js).
    featured: feat.picks.map(j => j.key),
    // The other strong roles, wearing a fire badge on the page: key → why (featured.js hotRoles).
    hot: Object.fromEntries(hot),
    hidden: hidden,
    history: lib.updateHistory(previous.history, merged, now, cfg.historyDays)
  };
  const comparable = o => JSON.stringify({ c: o.companies.map(c => Object.assign({}, c, { discovery: undefined })), j: o.jobs, h: o.hidden || [], f: o.featured || [], hot: o.hot || {} });
  if (JSON.stringify(feat.history) !== JSON.stringify(featuredLog.history || [])) {
    fs.writeFileSync(featuredFile, JSON.stringify({ _help: FEATURED_HELP, history: feat.history }, null, 1) + '\n');
    console.log('Wrote ' + path.relative(ROOT, featuredFile));
  }
  if (previous.generated && comparable(previous) === comparable(out) &&
      Object.keys(previous.history || {}).indexOf(new Date(now).toISOString().slice(0, 10)) !== -1) {
    console.log('No change to the feed — file left as is.');
    return;
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1) + '\n');
  console.log('Wrote ' + path.relative(ROOT, outFile));
}

const FEATURED_HELP = 'Written by scripts/jobs/fetch.js: every role featured at the top of the Careers page, from when to when (to: null = featured now), ' +
  'with its feature score before freshness. Kept for good. To pin or block a role, use scripts/jobs/config.json featured.feature / noFeature instead of editing this file.';

function buildReport(rows, jobs, onSite, feat, facts, stats, hot) {
  const L = ['## Careers run', ''];
  L.push('- ' + jobs.length + ' open roles at ' + rows.filter(r => r.open > 0).length + ' companies');
  const withPay = jobs.filter(j => j.pay).length;
  L.push('- Details: pay listed on ' + withPay + ' roles, equity on ' + jobs.filter(j => j.equity).length +
    ', founding roles ' + jobs.filter(j => j.founding).length + '; ' + stats.pages + ' posting pages read (' + stats.pagesFailed + ' gave nothing)');
  if (feat) {
    const line = j => { const s = feat.scores.get(j.key); return j.company + ': ' + j.title + ' (' + s.score + '; ' + s.why.join(', ') + (s.age === null ? '; no date' : '; ' + s.age + 'd') + ')'; };
    L.push('- Featured: ' + (feat.picks.map(line).join(' | ') || 'none'));
    const hotJobs = jobs.filter(j => hot.has(j.key));
    L.push('- Hot (fire): ' + (hotJobs.map(line).join(' | ') || 'none'));
    const next = jobs.filter(j => feat.scores.has(j.key) && feat.picks.indexOf(j) === -1 && !hot.has(j.key))
      .sort((a, b) => feat.scores.get(b.key).score - feat.scores.get(a.key).score).slice(0, 5);
    if (next.length) L.push('- Next in line: ' + next.map(line).join(' | '));
    const hiring = rows.filter(r => r.open > 0 && !r.ecosystem);
    L.push('- Charlotte HQ (the directory location says HQ): ' + (hiring.filter(r => facts.get(r.company).hq).map(r => r.company).join(', ') || 'none') +
      '; not marked HQ: ' + (hiring.filter(r => !facts.get(r.company).hq).map(r => r.company).join(', ') || 'none'));
  }
  const bySys = {};
  rows.filter(r => r.ats).forEach(r => { bySys[r.ats] = (bySys[r.ats] || 0) + 1; });
  L.push('- Boards read: ' + (Object.keys(bySys).map(k => k + ' ' + bySys[k]).join(', ') || 'none'));
  const errs = rows.filter(r => r.status === 'error');
  if (errs.length) L.push('- Could not read: ' + errs.map(r => r.company + ' (' + r.error + ')').join(', '));
  const missing = rows.filter(r => r.status === 'board-missing');
  if (missing.length) L.push('- Board no longer exists: ' + missing.map(r => r.company + ' ' + r.board_url).join(', '));
  L.push('', '| Company | Status | Open roles | Where |', '|---|---|---|---|');
  rows.forEach(r => {
    const where = r.board_url || r.careers_url || (r.discovery && r.discovery.note) || r.note || '';
    const extra = r.discovery && r.discovery.others && r.discovery.others.length ? ' (also linked: ' + r.discovery.others.join(', ') + ')' : '';
    L.push('| ' + r.company + ' | ' + r.status + ' | ' + r.open + ' | ' + where + extra + ' |');
  });
  if (onSite && onSite.length) {
    // Same title at several locations counts once per company.
    const by = {};
    onSite.forEach(d => { const k = d.company; by[k] = by[k] || new Set(); by[k].add(d.title + (d.reason === 'clinician' ? ' (clinical)' : '')); });
    L.push('', '### On-site jobs left out', '',
      'Storefront, route and hands-on clinical jobs are not shown (ENH-030); clinical leadership is. Tune `STOREFRONT` / `CLINICIAN` in `scripts/jobs/lib.js` if one of these is a company role.', '');
    Object.keys(by).sort().forEach(c => L.push('- **' + c + '** (' + by[c].size + '): ' + Array.from(by[c]).join('; ')));
  }
  return L.join('\n') + '\n';
}

main().catch(e => { console.error('FAILED: ' + (e && e.message ? e.message : e)); process.exit(1); });

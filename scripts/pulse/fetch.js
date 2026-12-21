#!/usr/bin/env node
// ============================================================
// CLTStartups — Pulse feed runner.
// Reads the company directory, searches Google News several ways
// per company, runs a few broad searches for the Charlotte startup
// scene (config.scene), reads local newsletters' own feeds (config.localFeeds),
// scores the results (lib.js), picks the featured stories (featured.js) and
// writes data/pulse.json and the featured log, data/pulse-featured.json.
//
//   node scripts/pulse/fetch.js                 normal run
//   node scripts/pulse/fetch.js --dry-run       score and report, write nothing
//   node scripts/pulse/fetch.js --only "Ekos,Passport"
//   node scripts/pulse/fetch.js --companies f.csv   read the directory from a file
//   node scripts/pulse/fetch.js --cache-dir d   reuse saved search results (development)
//   node scripts/pulse/fetch.js --report f.md   also write the run report to a file
//   node scripts/pulse/fetch.js --out f.json    write the feed somewhere else
//   node scripts/pulse/fetch.js --featured-out f.json   keep the featured log somewhere else
//   node scripts/pulse/fetch.js --archive f.json   also update the private archive in this file
//                                               (archive-sync.js moves it to and from the private repo)
//   node scripts/pulse/fetch.js --feeds-only    read only the local newsletters, write nothing (a preview)
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const lib = require('./lib.js');
const featured = require('./featured.js');
const archive = require('./archive.js');

const ROOT = path.resolve(__dirname, '..', '..');
let OUT_FILE = path.join(ROOT, 'data', 'pulse.json');
const OVERRIDES_FILE = path.join(ROOT, 'data', 'pulse-overrides.json');
// Stories sent in with the Submit form and approved by hand (scripts/submissions/).
const SUBMISSIONS_FILE = path.join(ROOT, 'data', 'submissions.json');
// Which stories were featured, and when: decides company rotation and "Featured this month".
let FEATURED_FILE = path.join(ROOT, 'data', 'pulse-featured.json');
const FEATURED_HELP = 'Written by scripts/pulse/fetch.js: every story featured at the top of Pulse, by view, from when to when (to: null = featured now). ' +
  'It decides company rotation and the page\'s \'Featured this month\'. To pin or block a story, use data/pulse-overrides.json feature / noFeature instead of editing this file.';
const ALGORITHM = 'evidence-1';

function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--dry-run') o.dryRun = true;
    else if (a[i] === '--feeds-only') { o.feedsOnly = true; o.dryRun = true; }
    else if (a[i].startsWith('--')) o[a[i].slice(2)] = a[++i];
  }
  return o;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } };

async function fetchText(url, tries) {
  let lastErr;
  for (let i = 0; i < (tries || 3); i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; pulse-feed/1.0)', 'Accept': 'application/rss+xml, text/xml, text/csv, */*' },
        signal: AbortSignal.timeout(30000)
      });
      if (res.ok) return await res.text();
      lastErr = new Error('HTTP ' + res.status);
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) { lastErr = e; }
    await sleep(4000 * (i + 1));
  }
  throw lastErr;
}

async function main() {
  const opt = args();
  if (opt.out) OUT_FILE = path.resolve(opt.out);
  if (opt['featured-out']) FEATURED_FILE = path.resolve(opt['featured-out']);
  const config = readJson(path.join(__dirname, 'config.json'), null);
  if (!config) throw new Error('scripts/pulse/config.json is missing or invalid');
  const overrides = readJson(OVERRIDES_FILE, {});
  const now = Date.now();

  const csv = opt.companies ? fs.readFileSync(opt.companies, 'utf8') : await fetchText(config.directoryCsvUrl);
  let profiles = lib.buildProfiles(lib.parseCSV(csv), config);
  if (!profiles.length) throw new Error('No APPROVED companies found in the directory — refusing to overwrite the feed.');
  const allProfiles = profiles;
  const allNames = profiles.map(p => p.name);
  if (opt.only) {
    const only = opt.only.split(',').map(s => s.trim().toLowerCase());
    profiles = profiles.filter(p => only.indexOf(p.name.toLowerCase()) !== -1);
  }

  let requests = 0, failed = 0;
  async function search(q) {
    const url = 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=en-US&gl=US&ceid=US:en';
    const cacheFile = opt['cache-dir'] && path.join(opt['cache-dir'], crypto.createHash('sha1').update(q).digest('hex') + '.xml');
    if (cacheFile && fs.existsSync(cacheFile)) return lib.parseRSS(fs.readFileSync(cacheFile, 'utf8'));
    requests++;
    await sleep(config.requestDelayMs);
    try {
      const xml = await fetchText(url);
      if (cacheFile) { fs.mkdirSync(opt['cache-dir'], { recursive: true }); fs.writeFileSync(cacheFile, xml); }
      return lib.parseRSS(xml);
    } catch (e) {
      failed++;
      console.error('  search failed (' + e.message + '): ' + q);
      return null;
    }
  }

  // A feed's address, or a home page that names its feed (<link rel="alternate">).
  async function readFeed(feed) {
    const cacheFile = opt['cache-dir'] && path.join(opt['cache-dir'], 'feed-' + crypto.createHash('sha1').update(feed.url).digest('hex') + '.xml');
    if (cacheFile && fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile, 'utf8');
    await sleep(config.requestDelayMs);
    let text = await fetchText(feed.url, 2);
    if (!/<rss\b|<feed\b/i.test(text.slice(0, 2000))) {
      const found = lib.discoverFeedUrl(text, feed.url);
      if (!found) {
        // Name any feed-looking links on the page, so the right address can be put in config.
        const hints = Array.from(new Set((text.match(/https?:\/\/[^"'\s<>]*(rss|feed)[^"'\s<>]*/gi) || []))).slice(0, 5);
        throw new Error('no RSS feed linked from ' + feed.url + (hints.length ? ' (feed-like links on the page: ' + hints.join(' ') + ')' : ''));
      }
      text = await fetchText(found, 2);
    }
    if (cacheFile) { fs.mkdirSync(opt['cache-dir'], { recursive: true }); fs.writeFileSync(cacheFile, text); }
    return text;
  }

  const scored = [], stats = [], incomplete = new Set();
  // --feeds-only skips Google; unmarked names then count as moderately distinctive (0.35).
  for (const profile of (opt.feedsOnly ? [] : profiles)) {
    const results = [];
    for (const query of lib.buildQueries(profile, config, now)) {
      const articles = await search(query.q);
      if (articles === null) { incomplete.add(profile.name); continue; }
      results.push({ type: query.type, articles: articles });
    }
    const r = lib.scoreCompany(profile, results, config, now, allProfiles);
    r.scored.forEach(a => scored.push(a));
    const shown = r.scored.filter(a => a.score >= config.showScore);
    stats.push({
      name: profile.name, distinctiveness: r.distinctiveness,
      named: r.scored.length, shown: shown.length, junk: r.rejected.length,
      weakProfile: profile.nameKind !== 'unique' && profile.ownerTerms.length === 0 && r.distinctiveness < config.ambiguousBelow,
      near: r.scored.filter(a => a.score < config.showScore && a.score >= config.showScore - 15)
        .sort((a, b) => b.score - a.score).slice(0, 3)
    });
    console.log(profile.name.padEnd(28) + ' name ' + String(Math.round(r.distinctiveness * 100)).padStart(3) + '%  ' +
      'named ' + String(r.scored.length).padStart(3) + '  shown ' + String(shown.length).padStart(3));
  }

  // The Charlotte startup scene: broad searches, kept when the headline names a
  // Charlotte-area place and a startup topic (see lib.js, "The Charlotte startup scene").
  const sceneName = config.scene && config.scene.name;
  const sceneFound = [];
  for (const q of (opt.feedsOnly || opt.only ? [] : lib.sceneQueries(config, now))) {
    const articles = await search(q);
    if (articles === null) continue;
    lib.scoreScene(articles, config, now).forEach(a => { scored.push(a); sceneFound.push(a); });
  }

  // Local newsletters, read from their own feeds (see lib.js, "Local newsletter feeds").
  const distinct = {};
  stats.forEach(s => { distinct[s.name] = s.distinctiveness; });
  const feedStats = [];
  // Podcasts (config.podcasts) are read the same way, keeping only Charlotte episodes
  // (see lib.js, "Podcasts").
  const feeds = (config.localFeeds || []).map(f => ({ feed: f, podcast: false }))
    .concat((config.podcasts || []).map(f => ({ feed: f, podcast: true })));
  for (const { feed, podcast } of feeds) {
    const fs_ = { name: feed.name, items: 0, matched: [], error: '', podcast: podcast };
    try {
      const xml = await readFeed(feed);
      const items = lib.parseFeed(xml, feed);
      fs_.items = items.length;
      if (opt.feedsOnly && !podcast) items.forEach(it => console.log('    ' + it.published.slice(0, 10) + '  ' + it.title + '  (' + it.text.length + ' characters of text)'));
      const found = podcast ? { companies: lib.scorePodcastItems(items, feed, profiles, distinct, config, now), scene: [] }
        : { companies: lib.scoreFeedItems(items, profiles, distinct, config, now), scene: lib.scoreScene(items, config, now) };
      found.companies.forEach(a => {
        scored.push(a);
        fs_.matched.push(a);
      });
      found.scene.forEach(a => {
        scored.push(a);
        fs_.matched.push(a);
        sceneFound.push(a);
      });
    } catch (e) {
      fs_.error = e.message;
      console.error('  feed failed (' + e.message + '): ' + feed.name);
    }
    feedStats.push(fs_);
    fs_.matched.slice().sort((a, b) => b.score - a.score).forEach(a =>
      console.log('    ' + (a.score >= config.showScore ? 'SHOWN ' : 'below ') + a.score + '  ' + a.company + '  ·  ' + a.title + '  (' + a.why.join(', ') + ')'));
    console.log(feed.name.padEnd(28) + (podcast ? ' episodes ' : ' stories ') + String(fs_.items).padStart(3) +
      (podcast ? '  about a company ' : '  naming a company ') +
      String(fs_.matched.filter(a => a.score >= config.showScore).length).padStart(3) + (fs_.error ? '  FAILED' : ''));
  }

  if (requests && failed / requests > config.maxFailedRequestShare) {
    throw new Error(failed + ' of ' + requests + ' searches failed — Google may be throttling. Feed left unchanged.');
  }

  lib.manualArticles(overrides, config, allNames).forEach(a => scored.push(a));
  const community = lib.submittedStories(readJson(SUBMISSIONS_FILE, {}), allNames);
  lib.manualArticles({ add: community }, config, allNames).forEach(a => scored.push(Object.assign(a, { why: ['community'] })));
  if (community.length) console.log(community.length + ' approved community stor' + (community.length === 1 ? 'y' : 'ies') + ' from data/submissions.json');
  const startupNames = allProfiles.filter(p => !p.isEcosystem).map(p => p.name);
  const fresh = lib.settleScene(lib.applyOverrides(lib.mergeArticles(scored, config), overrides), sceneName, startupNames);
  const previousFile = readJson(OUT_FILE, null);
  // A change of algorithm re-judges everything; otherwise keep stories Google no longer returns.
  let previous = previousFile && previousFile.algorithm === ALGORITHM ? previousFile.articles : [];
  previous = lib.applyOverrides(lib.renameCompanies(previous, config), overrides);
  // Stored stories survive a run that did not return them (Google samples its
  // results, and a company's searches can fail), until they age out.
  const merged = lib.mergeWithPrevious(fresh, previous, allNames.concat(sceneName ? [sceneName] : []), config, now).map(lib.toOutput);

  // Featured stories and badges, from the stories the page shows.
  const shownStories = merged.filter(a => a.score >= config.showScore);
  const ecosystemNames = allProfiles.filter(p => p.isEcosystem).map(p => p.name).concat(sceneName ? [sceneName] : []);
  const featuredLog = readJson(FEATURED_FILE, {});
  const feat = featured.selectFeatured(shownStories, {
    ecosystem: ecosystemNames, sceneName: sceneName, history: featuredLog.history || [], overrides: overrides
  }, config, now);
  const badges = featured.badges(shownStories, config, now);
  merged.forEach(a => { if (badges.has(a.url)) a.badge = badges.get(a.url); });
  const recentSince = new Date(now - 62 * 86400000).toISOString();
  const featuredOut = {
    startups: feat.picks.startups.map(a => a.url),
    ecosystem: feat.picks.ecosystem.map(a => a.url),
    // Recent features, for "Featured this month" (the page picks this month's).
    recent: feat.history.filter(h => !h.to || h.to >= recentSince)
  };
  ['startups', 'ecosystem'].forEach(v => {
    console.log('Featured in ' + v + ': ' + (feat.picks[v].map(a => a.title + ' (' + feat.scores.get(a.url).score + ')').join(' | ') || 'none'));
  });

  const report = buildReport(stats, merged, config, { requests, failed, incomplete: Array.from(incomplete), feeds: feedStats, scene: sceneFound, featured: feat });
  if (sceneFound.length) {
    console.log('\n' + (sceneName || 'Scene') + ':');
    const logged = new Set();
    sceneFound.slice().sort((a, b) => b.published < a.published ? -1 : 1)
      .filter(a => !logged.has(a.title) && logged.add(a.title))
      .forEach(a => console.log('    ' + a.published.slice(0, 10) + '  ' + a.title + '  (' + a.source + ')'));
  }
  if (opt.report) fs.writeFileSync(opt.report, report);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);

  const visible = merged.filter(a => a.score >= config.showScore).length;
  console.log('\n' + merged.length + ' stories stored, ' + visible + ' at or above the display score (' +
    requests + ' searches, ' + failed + ' failed).');

  if (opt.dryRun) { console.log('Dry run — nothing written.'); return; }

  // The private archive: every story ever stored, with its scores (archive.js).
  if (opt.archive) {
    const before = readJson(opt.archive, null);
    const updated = archive.updateArchive(before, merged, {
      showScore: config.showScore, ecosystem: ecosystemNames, history: feat.history,
      fresh: new Set(fresh.map(a => a.url))
    }, config, now);
    fs.writeFileSync(opt.archive, JSON.stringify(updated) + '\n');
    console.log('Archive: ' + Object.keys(updated.stories).length + ' stories (' +
      (Object.keys(updated.stories).length - Object.keys((before && before.stories) || {}).length) + ' new).');
  }

  const before = previousFile ? JSON.stringify([previousFile.articles, previousFile.featured]) : '';
  if (previousFile && previousFile.algorithm === ALGORITHM && JSON.stringify([merged, featuredOut]) === before) {
    console.log('No change to the feed — file left as is.');
    return;
  }
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify({
    generated: new Date(now).toISOString(),
    algorithm: ALGORITHM,
    show_score: config.showScore,
    scene: sceneName || undefined,
    featured: featuredOut,
    articles: merged
  }, null, 1) + '\n');
  console.log('Wrote ' + path.relative(ROOT, OUT_FILE));
  if (JSON.stringify(feat.history) !== JSON.stringify(featuredLog.history || [])) {
    fs.writeFileSync(FEATURED_FILE, JSON.stringify({ _help: FEATURED_HELP, history: feat.history }, null, 1) + '\n');
    console.log('Wrote ' + path.relative(ROOT, FEATURED_FILE));
  }
}

function buildReport(stats, merged, config, run) {
  const L = [];
  const visible = merged.filter(a => a.score >= config.showScore);
  L.push('## Pulse run', '');
  L.push('- ' + visible.length + ' stories shown, ' + (merged.length - visible.length) + ' stored below the display score');
  L.push('- ' + run.requests + ' searches, ' + run.failed + ' failed');
  if (run.incomplete.length) L.push('- Searches failed for: ' + run.incomplete.join(', '));
  const weak = stats.filter(s => s.weakProfile).map(s => s.name);
  if (weak.length) L.push('- Shared-looking names with no hand-picked keywords (add `keywords` in scripts/pulse/config.json): ' + weak.join(', '));
  L.push('', '| Company | Name confidence | Headlines naming it | Shown |', '|---|---|---|---|');
  stats.slice().sort((a, b) => b.named - a.named).forEach(s => {
    L.push('| ' + s.name + ' | ' + Math.round(s.distinctiveness * 100) + '% | ' + s.named + ' | ' + s.shown + ' |');
  });
  [[false, 'Local newsletters', 'stories'], [true, 'Podcasts', 'episodes']].forEach(([podcast, heading, unit]) => {
    const feeds = (run.feeds || []).filter(f => !!f.podcast === podcast);
    if (!feeds.length) return;
    L.push('', '### ' + heading, '');
    feeds.forEach(f => {
      if (f.error) { L.push('- **' + f.name + '**: could not be read (' + f.error + ')'); return; }
      const shown = f.matched.filter(a => a.score >= config.showScore);
      L.push('- **' + f.name + '**: ' + f.items + ' ' + unit + ' in the feed, ' + shown.length + (podcast ? ' shown (about one directory company)' : ' shown for a company') +
        (f.matched.length > shown.length ? ', ' + (f.matched.length - shown.length) + ' below the display score' : ''));
      f.matched.slice().sort((a, b) => b.score - a.score || (b.published < a.published ? -1 : 1)).slice(0, podcast ? 25 : 15).forEach(a => {
        L.push('  - ' + a.score + ' · **' + a.company + '** · ' + (podcast ? a.published.slice(0, 10) + ' · ' : '') + a.title + ' _(' + a.why.join(', ') + ')_');
      });
    });
  });
  if (run.scene && run.scene.length) {
    const seen = new Set();
    L.push('', '### ' + ((config.scene && config.scene.name) || 'Charlotte startup scene'), '');
    run.scene.slice().sort((a, b) => b.published < a.published ? -1 : 1).forEach(a => {
      if (seen.has(a.title)) return;
      seen.add(a.title);
      L.push('- ' + a.published.slice(0, 10) + ' · ' + a.title + ' _(' + a.source + '; ' + a.why.slice(1).join(', ') + ')_');
    });
  }
  if (run.featured) {
    L.push('', '### Featured', '');
    ['startups', 'ecosystem'].forEach(v => {
      const picks = run.featured.picks[v];
      L.push('- **' + (v === 'startups' ? 'Startups' : 'Ecosystem') + '**: ' + (picks.length ? picks.map(a => {
        const f = run.featured.scores.get(a.url);
        return a.title + ' _(' + a.source + '; ' + (f ? f.score + ': ' + f.why.join(', ') : 'pinned') + ')_';
      }).join(' · ') : 'nothing scored high enough'));
    });
    const next = merged.filter(a => a.score >= config.showScore && run.featured.scores.get(a.url))
      .filter(a => ['startups', 'ecosystem'].every(v => run.featured.picks[v].indexOf(a) === -1))
      .sort((a, b) => run.featured.scores.get(b.url).score - run.featured.scores.get(a.url).score).slice(0, 8);
    if (next.length) L.push('', 'Next in line:', '');
    next.forEach(a => {
      const f = run.featured.scores.get(a.url);
      L.push('- ' + f.score + ' · **' + a.company + '** · ' + a.title + ' _(' + a.source + '; ' + f.why.join(', ') + ')_');
    });
  }
  const near = [];
  stats.forEach(s => s.near.forEach(a => near.push(a)));
  if (near.length) {
    L.push('', '### Just below the display score', '');
    near.sort((a, b) => b.score - a.score).slice(0, 40).forEach(a => {
      L.push('- ' + a.score + ' · **' + a.company + '** · ' + a.title + ' _(' + a.source + '; ' + a.why.join(', ') + ')_');
    });
  }
  return L.join('\n') + '\n';
}

main().catch(e => { console.error('FAILED: ' + (e && e.message ? e.message : e)); process.exit(1); });

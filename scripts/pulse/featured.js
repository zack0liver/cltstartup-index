// ============================================================
// CLTStartups — Pulse featured stories.
// Picks the stories shown at the top of Pulse (two in Startups, one in
// Ecosystem; config.json "featured"), keeps a log of what was featured
// (data/pulse-featured.json) and marks standout stories in the feed with a
// badge. Pulse's own score (lib.js) says whether a story is about the company;
// this score says whether it is worth putting in front of everyone.
//
// The feature score, 0–100:
//   start at base
//   + a local outlet (config.localPublishers + featured.localOutlets) or a national one
//   − a press-release wire or a site that republishes them
//   + a profile or feature headline ("A Charlotte startup is…", "How…", "Inside…"),
//     or a story found in a local newsletter
//   + a milestone (raises, acquires, expands, hires, opens…)
//   − press-release language (announces, appoints, award, finalist, webinar…), or the
//     company writing about itself on its own site
//   + a person picked it (added by hand or approved from the Submit form)
//   + other outlets covering the same news within a few days ("buzz")
// then × recency: full weight for three weeks, fading through week four, near zero after.
// Bad news (breaches, lawsuits, layoffs…) and roundups are never featured or badged.
// ============================================================
'use strict';
const lib = require('./lib.js');

const DAY = 86400000;

function compile(cfg) {
  if (cfg._re) return cfg._re;
  const p = cfg.patterns || {};
  const re = s => new RegExp(s, 'i');
  cfg._re = {
    profile: re(p.profile), milestone: re(p.milestone), pr: re(p.prLanguage),
    negative: re(p.negative), roundup: re(p.roundup), offTopic: re(p.offTopic)
  };
  return cfg._re;
}

function hostIn(host, list) {
  return (list || []).some(d => host === d || host.endsWith('.' + d));
}

// Two cards about the same news: near-identical headlines, or the same company
// in headlines a few days apart that share words.
function sameNews(a, b, cfg) {
  const sim = lib.titleSimilarity(a.title, b.title);
  if (sim >= 0.5) return true;
  const days = Math.abs(Date.parse(a.published) - Date.parse(b.published)) / DAY;
  return days <= cfg.buzzDays && sim > 0.2 && (a.companies || []).some(c => (b.companies || []).indexOf(c) !== -1);
}

// Full weight for freshDays, fading to lateWeight by maxDays, staleWeight after.
function recency(days, cfg) {
  if (days <= cfg.freshDays) return 1;
  if (days <= cfg.maxDays) return 1 - (1 - cfg.lateWeight) * (days - cfg.freshDays) / (cfg.maxDays - cfg.freshDays);
  return cfg.staleWeight;
}

// { score, quality, kind, buzz, why } or null for a story that is never featured.
// quality is the score before recency (it decides the badge); score includes it.
function featureScore(a, all, config, now) {
  const cfg = config.featured, w = cfg.weights, re = compile(cfg);
  const t = a.title || '';
  if (re.negative.test(t) || re.roundup.test(t) || re.offTopic.test(t)) return null;
  const host = lib.hostOf(a.source_url || a.sourceUrl || a.url);
  const tags = a.why || [];
  const why = [];
  let s = w.base, kind = 'news';

  if (hostIn(host, (config.localPublishers || []).concat(cfg.localOutlets || []))) { s += w.localOutlet; why.push('local outlet'); }
  else if (hostIn(host, cfg.nationalOutlets)) { s += w.nationalOutlet; why.push('national outlet'); }
  if (hostIn(host, cfg.wires)) { s += w.wire; why.push('press-release wire'); }
  else if (hostIn(host, cfg.republishers)) { s += w.republisher; why.push('republished'); }

  if (re.profile.test(t) || tags.indexOf('newsletter') !== -1) { s += w.profile; kind = 'profile'; why.push('profile'); }
  else if (re.milestone.test(t)) { s += w.milestone; kind = 'milestone'; why.push('milestone'); }
  if (re.pr.test(t)) { s += w.prLanguage; why.push('press-release language'); }
  else if (tags.indexOf('own-site') !== -1) { s += w.prLanguage; why.push('own site'); }
  if (tags.indexOf('added-by-hand') !== -1 || tags.indexOf('community') !== -1) { s += w.pickedByPerson; why.push('picked by a person'); }

  const outlets = new Set();
  (all || []).forEach(b => {
    if (b !== a && b.url !== a.url && b.source && b.source !== a.source && sameNews(a, b, cfg)) outlets.add(b.source);
  });
  if (outlets.size) { s += Math.min(w.buzzCap, w.buzzPerOutlet * outlets.size); why.push('covered by ' + (outlets.size + 1) + ' outlets'); }

  const quality = Math.max(0, Math.min(100, Math.round(s)));
  const days = (now - Date.parse(a.published)) / DAY;
  return { score: Math.round(quality * recency(days, cfg)), quality, kind, buzz: outlets.size + 1, why };
}

// The badge a story wears in the feed, or '' (see pulse.html BADGES).
function badgeFor(f, config) {
  const cfg = config.featured;
  if (!f || f.quality < cfg.hot) return '';
  if (f.buzz >= cfg.buzzOutlets) return 'buzzing';
  if (f.kind === 'profile') return 'profile';
  if (f.kind === 'milestone') return 'big-move';
  return 'standout';
}

// Badges for a list of stories: Map url → badge. Only the best-scoring copy of the
// same news wears one, so a raise covered by five outlets is marked once; likewise one
// per company within badgeDays.
function badges(articles, config, now) {
  const scored = articles.map(a => ({ a, f: featureScore(a, articles, config, now) }))
    .filter(x => badgeFor(x.f, config))
    .sort((x, y) => y.f.quality - x.f.quality || (x.a.published < y.a.published ? -1 : 1));
  const out = new Map(), kept = [];
  const scene = config.scene && config.scene.name;
  // Same company within a few days counts as the same news here, even in different words
  // ("LeanTaaS Acquires LookDeep…" / "LeanTaaS expands iQueue… with LookDeep acquisition").
  const close = (k, a) => Math.abs(Date.parse(k.published) - Date.parse(a.published)) <= config.featured.badgeDays * DAY &&
    k.companies.some(c => c !== scene && a.companies.indexOf(c) !== -1);
  scored.forEach(x => {
    if (kept.some(k => sameNews(k, x.a, config.featured) || close(k, x.a))) return;
    kept.push(x.a);
    out.set(x.a.url, badgeFor(x.f, config));
  });
  return out;
}

// Earlier features of a company (other stories) inside the rotation year. Stories
// featured right now don't count: the same company twice at once is handled when picking.
function companyRecord(company, url, history, now, cfg) {
  const since = now - cfg.rotation.yearDays * DAY;
  const urls = new Set(), recent = [];
  (history || []).forEach(h => {
    if (!h.to || h.url === url || (h.companies || []).indexOf(company) === -1) return;
    if (Date.parse(h.from) < since) return;
    urls.add(h.url);
    if (now - Date.parse(h.to) <= cfg.rotation.recentDays * DAY) recent.push(h.url);
  });
  return { count: urls.size, recent: recent.length > 0 };
}

// Pick the featured stories for each view and update the log.
//   articles   the feed's stories (output shape), shown ones only
//   ctx.ecosystem  names filed under Ecosystem (ecosystem orgs and the scene)
//   ctx.sceneName  the scene's stand-in name (never rotated)
//   ctx.history    data/pulse-featured.json "history"
//   ctx.overrides  data/pulse-overrides.json (feature / noFeature)
// Returns { picks: {startups: [article], ecosystem: [article]}, scores: Map(url → feature), history }.
function selectFeatured(articles, ctx, config, now) {
  const cfg = config.featured;
  const eco = new Set(ctx.ecosystem || []);
  const scene = ctx.sceneName || '';
  // The log keeps every feature for good (featured.html is the public archive); the
  // picking below only looks at the last year or so of it.
  const fullHistory = ctx.history || [];
  const history = fullHistory.filter(h => now - Date.parse(h.to || h.from) <= (cfg.rotation.yearDays + 35) * DAY);
  const overrides = ctx.overrides || {};
  // A link, or part of a headline, matches a story.
  const matcher = list => {
    const items = (list || []).map(s => String(s || '').trim()).filter(Boolean);
    return a => items.some(b => lib.canonicalUrl(b) === lib.canonicalUrl(a.url) ||
      (!/^https?:/i.test(b) && lib.normalizeTitle(a.title).indexOf(lib.normalizeTitle(b)) !== -1));
  };
  const isPinned = matcher(overrides.feature), isBlocked = matcher(overrides.noFeature);
  // A pin lasts pinDays from the day the story was first featured, however old the story.
  const firstFeatured = new Map();
  history.forEach(h => { if (!firstFeatured.has(h.url) || h.from < firstFeatured.get(h.url)) firstFeatured.set(h.url, h.from); });
  const pinLive = a => !firstFeatured.has(a.url) || now - Date.parse(firstFeatured.get(a.url)) <= cfg.pinDays * DAY;
  const current = new Set(history.filter(h => !h.to).map(h => h.view + ' ' + h.url));

  const scores = new Map();
  articles.forEach(a => { scores.set(a.url, featureScore(a, articles, config, now)); });

  const views = {
    startups: a => a.companies.some(c => !eco.has(c)),
    ecosystem: a => a.companies.some(c => eco.has(c))
  };
  const used = new Set(), picks = {};
  ['startups', 'ecosystem'].forEach(view => {
    const slots = (cfg.slots && cfg.slots[view]) || 0;
    const inView = c => view === 'ecosystem' ? eco.has(c) : !eco.has(c);
    const chosen = [];
    const cands = [];
    articles.forEach(a => {
      if (used.has(a.url) || !views[view](a) || isBlocked(a)) return;
      const pinned = isPinned(a) && pinLive(a);
      const f = scores.get(a.url);
      if (!f && !pinned) return;
      const isCurrent = current.has(view + ' ' + a.url);
      // Rotation applies to newcomers; a story already featured only has to stay above the floor.
      let adj = f ? f.score : 0, out = false;
      if (!isCurrent) a.companies.filter(c => c !== scene && inView(c)).forEach(c => {
        const r = companyRecord(c, a.url, history, now, cfg);
        if (r.count >= cfg.rotation.maxPerYear) out = true;
        adj = Math.min(adj, (f ? f.score : 0) - r.count * cfg.rotation.perEarlier - (r.recent ? cfg.rotation.recentPenalty : 0));
      });
      if (pinned) { cands.push({ a, rank: 1000, pinned: true }); return; }
      if (out || adj < cfg.floor) return;
      cands.push({ a, rank: adj + (isCurrent ? cfg.keepMargin : 0) });
    });
    cands.sort((x, y) => y.rank - x.rank || (x.a.published < y.a.published ? 1 : x.a.published > y.a.published ? -1 : (x.a.url < y.a.url ? -1 : 1)));
    const rotated = a => a.companies.filter(c => c !== scene && inView(c));
    // First pass: different companies; second: the same company again, if nothing else qualified.
    [true, false].forEach(distinct => {
      cands.forEach(c => {
        if (chosen.length >= slots || chosen.indexOf(c.a) !== -1) return;
        if (chosen.some(p => sameNews(p, c.a, cfg))) return;
        if (distinct && !c.pinned && chosen.some(p => rotated(p).some(n => rotated(c.a).indexOf(n) !== -1))) return;
        chosen.push(c.a);
      });
    });
    chosen.forEach(a => used.add(a.url));
    picks[view] = chosen;
  });

  // The log: open an entry for each new pick, close the ones no longer picked.
  // score is the story's feature score before the age fade (quality), the highest seen
  // while featured; featured.html orders each month by it. An entry from before scores
  // were kept gets one the next time its story is in the feed.
  const nowIso = new Date(now).toISOString();
  const next = fullHistory.map(h => {
    const e = Object.assign({}, h), f = scores.get(h.url);
    if (f && (!h.to || h.score == null)) e.score = Math.max(h.score || 0, f.quality);
    return e;
  });
  const open = new Map(next.filter(h => !h.to).map(h => [h.view + ' ' + h.url, h]));
  const picked = new Set();
  Object.keys(picks).forEach(view => picks[view].forEach(a => {
    const key = view + ' ' + a.url;
    picked.add(key);
    if (open.has(key)) return;
    const f = scores.get(a.url);
    next.push({
      view, url: a.url, title: a.title, source: a.source, source_url: a.source_url,
      published: a.published, companies: a.companies.slice(), kind: f ? f.kind : 'news',
      score: f ? f.quality : null, from: nowIso, to: null
    });
  }));
  open.forEach((h, key) => { if (!picked.has(key)) h.to = nowIso; });
  next.sort((x, y) => x.from < y.from ? -1 : x.from > y.from ? 1 : (x.view < y.view ? -1 : 1));
  return { picks, scores, history: next };
}

module.exports = { featureScore, badgeFor, badges, selectFeatured, sameNews, recency };

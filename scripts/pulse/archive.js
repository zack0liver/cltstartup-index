// ============================================================
// CLTStartups — Pulse archive.
// Every story Pulse has ever stored, with its scores and what is known about it,
// kept for later use (trends, reports, tuning). Unlike data/pulse.json, nothing is
// dropped when a story ages out of the feed.
//
// The archive is private: it lives in the private submissions repo
// (config.archive), read and written by archive-sync.js with the
// SUBMISSIONS_TOKEN secret. fetch.js only updates a local copy (--archive file).
//
// One entry per story, keyed by its link:
//   url, title, source, source_url, published   the story
//   companies, views                            who it is filed under; startups / ecosystem
//   first_seen, last_seen, last_in_feed         first returned by a build; last returned; last kept in the feed
//   pulse_score, pulse_why, shown                Pulse's relevance score and reasons; on the page?
//   feature_quality, feature_kind, feature_why   the feature score before recency (featured.js)
//   feature_peak                                 the highest feature score it reached while stored (recency included)
//   coverage                                     other outlets that ran the same news
//   badge                                        the badge it wears, if any
//   featured                                     [{view, from, to}] every stint at the top of Pulse
//   manual                                       'added-by-hand' or 'community', when a person added it
// ============================================================
'use strict';
const featured = require('./featured.js');

const VERSION = 1;

// Its feature score on the day Pulse first found it (for stories already stored when the archive began).
function peakWhenFound(a, f, old, config) {
  const found = Date.parse(old.first_seen || a.first_seen || a.published);
  const days = Math.max(0, (found - Date.parse(a.published)) / 86400000);
  return Math.round(f.quality * featured.recency(days, config.featured));
}

// Pure: the archive after this build. `prev` is the archive as read (or null).
//   merged   the feed's stories (output shape, badges set), stored ones included
//   ctx      { showScore, ecosystem: [names], history: featured log, fresh: Set of links this build returned }
function updateArchive(prev, merged, ctx, config, now) {
  const stories = Object.assign({}, (prev && prev.stories) || {});
  const nowIso = new Date(now).toISOString();
  const eco = new Set(ctx.ecosystem || []);
  const shown = merged.filter(a => a.score >= ctx.showScore);

  merged.forEach(a => {
    const old = stories[a.url] || {};
    const f = featured.featureScore(a, shown, config, now);
    const coverage = new Set(old.coverage || []);
    shown.forEach(b => {
      if (b.url !== a.url && b.source && b.source !== a.source && featured.sameNews(a, b, config.featured)) coverage.add(b.source);
    });
    const why = a.why || [];
    stories[a.url] = {
      url: a.url, title: a.title, source: a.source, source_url: a.source_url, published: a.published,
      companies: a.companies,
      views: ['startups', 'ecosystem'].filter(v => a.companies.some(c => v === 'ecosystem' ? eco.has(c) : !eco.has(c))),
      first_seen: old.first_seen || a.first_seen || nowIso,
      last_seen: ctx.fresh && !ctx.fresh.has(a.url) ? (old.last_seen || a.first_seen || nowIso) : nowIso,
      last_in_feed: nowIso,
      pulse_score: a.score, pulse_why: why,
      shown: a.score >= ctx.showScore,
      feature_quality: f ? f.quality : null,
      feature_kind: f ? f.kind : null,
      feature_why: f ? f.why : ['never featured: bad news, roundup or off topic'],
      feature_peak: Math.max(old.feature_peak || 0, f ? f.score : 0, f ? peakWhenFound(a, f, old, config) : 0),
      coverage: Array.from(coverage).sort(),
      badge: a.badge || null,
      featured: old.featured || [],
      manual: why.indexOf('added-by-hand') !== -1 ? 'added-by-hand' : why.indexOf('community') !== -1 ? 'community' : null
    };
  });

  // Featured stints, from the log (which forgets after a year; the archive does not).
  (ctx.history || []).forEach(h => {
    const s = stories[h.url];
    if (!s) return;
    const stints = s.featured.filter(x => !(x.view === h.view && x.from === h.from));
    stints.push({ view: h.view, from: h.from, to: h.to });
    stints.sort((x, y) => x.from < y.from ? -1 : 1);
    s.featured = stints;
  });

  return {
    _help: 'Every story CLT Startups Pulse has stored, with its scores. Written by scripts/pulse/fetch.js (see scripts/pulse/archive.js for the fields). Private: do not publish.',
    version: VERSION,
    updated: nowIso,
    stories: stories
  };
}

module.exports = { updateArchive, VERSION };

// ============================================================
// CLTStartups — Featured roles at the top of the Careers page (Startups view).
// Same idea as Pulse's featured stories (scripts/pulse/featured.js): a score says
// which open roles are worth putting first, and rules keep the picks varied.
//
// The feature score, 0–100 (config.json "featured"):
//   start at base
//   + the company is headquartered in the Charlotte area (the directory's location says HQ)
//   + the role is in the Charlotte area
//   + the posting lists pay; more when the range starts at $100k, more again at $150k
//   + the company raised a round in the last 12 months (SEC Form D, data/funding.json)
//   + the posting offers equity or stock options
//   + a founding or first-hire role
// then × freshness: full weight for a week, half in the second week, near zero after.
// Part-time roles, internships and Ecosystem organisations' roles are never featured.
//
// Picking: up to `slots` roles scoring at least `floor`, one per company, from different
// teams when possible. A pick stays up to holdDays while it still qualifies; then its
// company sits out cooldownDays, unless no other company has a role to fill the slot.
// The log (data/jobs-featured.json) keeps every feature for good.
//
// Hot roles: the other roles that reach the floor get a fire badge on their card, and so do
// strong roles however old: those whose score before the freshness fade (quality) reaches
// hotFloor stay hot while they're open. At most hotPerCompany per company (its best), so one
// busy employer doesn't fill the page.
// ============================================================
'use strict';

const DAY = 86400000;

// How old the role is, in days, for freshness: the employer's posting date, else when the
// feed first saw it. A role first seen on the day we started reading its board is not
// new, only newly read, so it has no age (and is not featured).
function ageDays(job, company, now) {
  if (job.posted) return (now - Date.parse(job.posted)) / DAY;
  const seen = job.first_seen || '';
  if (!seen || (company && company.since && seen.slice(0, 10) <= company.since.slice(0, 10))) return null;
  return (now - Date.parse(seen)) / DAY;
}

function freshness(days, cfg) {
  if (days === null || isNaN(days)) return 0;
  if (days <= cfg.freshDays) return 1;
  if (days <= cfg.halfDays) return 0.5;
  return cfg.staleWeight;
}

// { score, quality, why } or null for a role that is never featured.
// company: { hq, ecosystem, raised (ISO date of the last round), since }
function scoreJob(job, company, config, now) {
  const cfg = config.featured, w = cfg.weights;
  const c = company || {};
  if (c.ecosystem || /part-time|internship/i.test(job.type || '') || /\b(part[- ]time|intern|internship)\b/i.test(job.title || '')) return null;
  let s = w.base;
  const why = [];
  if (c.hq) { s += w.charlotteHq; why.push('Charlotte HQ'); }
  if (job.charlotte) { s += w.charlotteRole; why.push('Charlotte role'); }
  const pay = job.pay;
  if (pay) {
    s += w.pay; why.push('lists pay');
    if (pay.annual_min >= 100000) { s += w.pay100k; why.push('$100k+'); }
    if (pay.annual_min >= 150000) { s += w.pay150k; why.push('$150k+'); }
  }
  if (c.raised && now - Date.parse(c.raised) <= cfg.raisedDays * DAY) { s += w.raised; why.push('raised ' + c.raised.slice(0, 7)); }
  if (job.equity) { s += w.equity; why.push('equity'); }
  if (job.founding) { s += w.founding; why.push('founding role'); }
  const quality = Math.max(0, Math.min(100, Math.round(s)));
  const days = ageDays(job, c, now);
  return { score: Math.round(quality * freshness(days, cfg)), quality, why, age: days === null ? null : Math.round(days) };
}

// A link, or part of a title, in config "feature" / "noFeature".
function matcher(list) {
  const items = (list || []).map(s => String(s || '').trim().toLowerCase()).filter(Boolean);
  return j => items.some(b => b === String(j.url || '').toLowerCase() || b === String(j.key || '').toLowerCase() ||
    (!/^https?:/.test(b) && String(j.title || '').toLowerCase().indexOf(b) !== -1));
}

// jobs: the startup roles the page shows. ctx: { companies: Map(name → company), history, now }.
// Returns { picks: [job], scores: Map(key → score), history }.
function selectFeatured(jobs, ctx, config) {
  const cfg = config.featured, now = ctx.now;
  const companies = ctx.companies || new Map();
  const history = (ctx.history || []).map(h => Object.assign({}, h));
  const isPinned = matcher(cfg.feature), isBlocked = matcher(cfg.noFeature);

  const scores = new Map();
  jobs.forEach(j => { const s = scoreJob(j, companies.get(j.company), config, now); if (s) scores.set(j.key, s); });

  const open = new Map(history.filter(h => !h.to).map(h => [h.key, h]));
  // Companies whose last feature ended within cooldownDays (a current pick doesn't count).
  const cooling = new Set(history.filter(h => h.to && now - Date.parse(h.to) <= cfg.cooldownDays * DAY).map(h => h.company));

  const ok = j => scores.has(j.key) && !isBlocked(j);
  const qualifies = j => ok(j) && scores.get(j.key).score >= cfg.floor;
  const picks = [];
  const add = j => { if (picks.length < cfg.slots && !picks.some(p => p.company === j.company)) picks.push(j); };

  // Pinned roles first (whatever their score), then current picks still qualifying and inside holdDays.
  jobs.filter(j => ok(j) && isPinned(j)).forEach(add);
  jobs.filter(j => open.has(j.key) && qualifies(j) && now - Date.parse(open.get(j.key).from) < cfg.holdDays * DAY)
    .sort((a, b) => scores.get(b.key).score - scores.get(a.key).score || open.get(a.key).from.localeCompare(open.get(b.key).from)).forEach(add);

  const ranked = jobs.filter(qualifies).sort((a, b) => scores.get(b.key).score - scores.get(a.key).score ||
    (b.posted || b.first_seen || '').localeCompare(a.posted || a.first_seen || '') || a.key.localeCompare(b.key));
  // A role whose spell just ended (held for holdDays) makes way: its company cools down.
  const heldOut = new Set(Array.from(open.values()).filter(h => now - Date.parse(h.from) >= cfg.holdDays * DAY).map(h => h.company));
  const passes = [
    j => !cooling.has(j.company) && !heldOut.has(j.company) && !picks.some(p => p.team === j.team),
    j => !cooling.has(j.company) && !heldOut.has(j.company),
    () => true
  ];
  passes.forEach(pass => ranked.forEach(j => { if (pass(j)) add(j); }));

  // The log: open an entry for each new pick, close the ones no longer picked. score is the
  // role's score before freshness, the highest it reached while featured.
  const nowIso = new Date(now).toISOString();
  const picked = new Set(picks.map(j => j.key));
  history.forEach(h => {
    if (h.to) return;
    if (!picked.has(h.key)) { h.to = nowIso; return; }
    const s = scores.get(h.key);
    if (s) h.score = Math.max(h.score || 0, s.quality);
  });
  picks.forEach(j => {
    if (open.has(j.key)) return;
    const e = { key: j.key, company: j.company, title: j.title, url: j.url, team: j.team, location: j.location,
      score: scores.get(j.key).quality, from: nowIso, to: null };
    if (j.pay) e.pay = { min: j.pay.min, max: j.pay.max, period: j.pay.period };
    history.push(e);
  });
  history.sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : a.key.localeCompare(b.key));
  return { picks, scores, history };
}

// Map(key → reasons) for roles that aren't featured and score at least the floor, or whose
// quality (the score before the freshness fade) reaches cfg.hotFloor whatever their age;
// best first, at most cfg.hotPerCompany per company.
function hotRoles(jobs, feat, config) {
  const cfg = config.featured, perCompany = {}, out = new Map();
  const picked = new Set(feat.picks.map(j => j.key));
  const q = j => feat.scores.get(j.key).quality;
  const isHot = j => feat.scores.get(j.key).score >= cfg.floor || q(j) >= (cfg.hotFloor || Infinity);
  jobs.filter(j => !picked.has(j.key) && feat.scores.has(j.key) && isHot(j))
    .sort((a, b) => q(b) - q(a) || feat.scores.get(b.key).score - feat.scores.get(a.key).score || a.key.localeCompare(b.key))
    .forEach(j => {
      if ((perCompany[j.company] || 0) >= cfg.hotPerCompany) return;
      perCompany[j.company] = (perCompany[j.company] || 0) + 1;
      out.set(j.key, feat.scores.get(j.key).why.filter(w => !/^raised /.test(w)).concat(
        feat.scores.get(j.key).why.some(w => /^raised /.test(w)) ? ['raised in the last year'] : []).join(', '));
    });
  return out;
}

// ── Company facts for scoring ────────────────────────────────
// Last new round (Form D, not an amendment) per directory company, from data/funding.json:
// matched on the directory's sec_cik column, else on the company's names.
function lastRounds(funding, directoryRows, normName) {
  const compact = n => normName(n).replace(/ /g, '');
  const byCik = new Map(), byName = new Map();
  (funding.companies || []).forEach(c => {
    const date = (c.filings || []).filter(f => f.form === 'D')
      .map(f => /^\d{4}-\d{2}-\d{2}/.test(f.firstSale || '') ? f.firstSale : f.filed).filter(Boolean).sort().pop();
    if (!date) return;
    byCik.set(String(c.cik), date);
    [c.name, c.displayName].concat(c.alsoKnownAs || [], (c.filings || []).flatMap(f => (f.dba || []).concat(f.previousNames || [])))
      .filter(Boolean).forEach(n => { const k = compact(n); if (k && (!byName.has(k) || byName.get(k) < date)) byName.set(k, date); });
  });
  const out = new Map();
  (directoryRows || []).forEach(r => {
    const name = (r.title || '').trim();
    if (!name) return;
    const ciks = String(r.sec_cik || '').split(/[,;\s]+/).map(c => c.replace(/^0+/, '')).filter(Boolean);
    const dates = ciks.map(c => byCik.get(c)).concat(name.split('/').map(n => byName.get(compact(n)))).filter(Boolean).sort();
    if (dates.length) out.set(name, dates.pop());
  });
  return out;
}

// The directory's location column marks a headquarters with "HQ" ("South End HQ"); anything
// else is a hub, a Charlotte office of a company based elsewhere (same rule as index.html).
const isHq = location => /\bhq\b/i.test(location || '');

module.exports = { scoreJob, selectFeatured, hotRoles, lastRounds, isHq, ageDays, freshness };

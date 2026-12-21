// Run with:  node --test scripts/jobs/featured-test.js
// Posting details (details.js) and featured roles (featured.js).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const details = require('./details.js');
const featured = require('./featured.js');
const funding = require('../funding/lib.js');
const config = require('./config.json');

const NOW = Date.parse('2026-12-20T12:00:00Z');
const daysAgo = d => new Date(NOW - d * 86400000).toISOString();

// ── Pay ──────────────────────────────────────────────────────
test('details: pay from a structured range and from the description', () => {
  assert.deepEqual(details.payFromFields({ min: 120000, max: 150000, currency: 'USD', period: 'YEAR' }),
    { min: 120000, max: 150000, period: 'year', annual_min: 120000, annual_max: 150000 });
  const hourly = details.payFromFields({ min: 22, max: 30, period: 'per hour' });
  assert.equal(hourly.period, 'hour');
  assert.equal(hourly.annual_min, 45760);
  assert.equal(details.payFromFields({ min: 90000, max: 110000, currency: 'CAD' }), null, 'USD only');

  assert.equal(details.payFromText('The base salary range for this role is $135,000-150,000 per year.').annual_max, 150000);
  assert.equal(details.payFromText('Compensation: $120K–$150K plus equity').annual_min, 120000);
  assert.equal(details.payFromText('Pay rate: $55/hr').period, 'hour');
  assert.equal(details.payFromText('Our customers save over $80K a year with us.'), null, 'an amount with no pay word');
  // Ranges by location: the Charlotte one wins; only other places' ranges don't count.
  assert.equal(details.payFromText('Salary ranges: New York, NY: $150,000 - $180,000. Charlotte, NC: $120,000 - $140,000.').annual_min, 120000);
  assert.equal(details.payFromText('Salary range: Oakland $162,500 - $200,000'), null);
});

test('details: equity and stock options, but not health or pay equity', () => {
  ['Competitive salary and stock options', 'We offer meaningful equity in the company',
    'Base salary + equity', 'Benefits include RSUs and a 401(k) match', 'Compensation: $150k–$180k plus equity',
    'Generous equity package'].forEach(t => assert.equal(details.offersEquity(t), true, t));
  ['We are a health equity company', 'We are committed to pay equity', 'Our diversity, equity and inclusion council',
    'Experience in private equity preferred', 'Equity research analyst', 'Home equity lending experience'].forEach(t => assert.equal(details.offersEquity(t), false, t));
});

test('details: founding roles', () => {
  assert.equal(details.isFounding('Founding Engineer', ''), true);
  assert.equal(details.isFounding('Account Executive', 'You will be our first sales hire.'), true);
  assert.equal(details.isFounding('Designer', 'Join as employee #8.'), true);
  assert.equal(details.isFounding('Account Executive', 'Founded in 2019, we help lenders.'), false);
  assert.equal(details.isFounding('Engineer', 'Join our founding team’s mission.'), false);
});

test('details: lists and pages', () => {
  const gh = details.fromList('greenhouse', { jobs: [{ id: 7, content: '&lt;p&gt;Salary: $100,000 - $120,000&lt;/p&gt;', metadata: [] }] });
  assert.equal(details.detailsOf(Object.assign({ title: 'X' }, gh.get('7'))).pay.annual_min, 100000);
  const ashby = details.fromList('ashby', { jobs: [{ id: 'a', descriptionHtml: '<p>Hi</p>',
    compensation: { summaryComponents: [{ compensationType: 'Salary', minValue: 160000, maxValue: 180000, currencyCode: 'USD', interval: '1 YEAR' },
      { compensationType: 'EquityPercentage', minValue: 0.1, maxValue: 0.2 }] } }] });
  const a = details.detailsOf(Object.assign({ title: 'X' }, ashby.get('a')));
  assert.equal(a.pay.annual_max, 180000);
  assert.equal(a.equity, true);
  const page = '<script type="application/ld+json">{"@type":"JobPosting","description":"Stock options.","baseSalary":{"currency":"USD","value":{"minValue":95000,"maxValue":110000,"unitText":"YEAR"}}}</script>';
  const d = details.detailsOf(Object.assign({ title: 'X' }, details.fromPage('site', page)));
  assert.equal(d.pay.annual_min, 95000);
  assert.equal(d.equity, true);
  assert.equal(details.pageUrl('greenhouse', { id: '1', url: 'https://x' }, 's'), '', 'the list has it');
  assert.match(details.pageUrl('rippling', { id: 'u-1', url: 'https://ats.rippling.com/x/jobs/u-1' }, 'petfolk'), /api\.rippling\.com\/.*\/petfolk\/jobs\/u-1$/);
  assert.equal(details.pageUrl('listing', { id: 'x', url: 'https://www.indeed.com/job/abc' }, ''), '', 'Indeed refuses automated reads');
});

// ── Scoring ──────────────────────────────────────────────────
const job = (o) => Object.assign({ key: 'ashby:' + (o.title || 'x') + (o.company || ''), company: 'Siftwell', title: 'Engineer', url: 'https://x/' + Math.random(),
  team: 'Engineering', type: 'Full-time', charlotte: false, remote: true, posted: daysAgo(2), first_seen: daysAgo(2) }, o);
const co = (o) => Object.assign({ hq: true, ecosystem: false, raised: '', since: '2026-11-01' }, o);
const score = (j, c) => featured.scoreJob(j, c, config, NOW);

test('featured: the score adds up as configured', () => {
  const w = config.featured.weights;
  assert.equal(score(job({}), co({ hq: false })).score, w.base);
  const all = score(job({ charlotte: true, pay: { annual_min: 160000, annual_max: 180000 }, equity: true, founding: true }), co({ raised: '2026-09-22' }));
  assert.equal(all.quality, Math.min(100, w.base + w.charlotteHq + w.charlotteRole + w.pay + w.pay100k + w.pay150k + w.raised + w.equity + w.founding));
  assert.deepEqual(score(job({ pay: { annual_min: 120000 } }), co({})).why, ['Charlotte HQ', 'lists pay', '$100k+']);
  assert.equal(score(job({}), co({ raised: '2025-06-01' })).why.indexOf('raised 2025-06'), -1, 'a round over a year ago');
});

test('featured: part-time roles, internships and Ecosystem organisations are never featured', () => {
  assert.equal(score(job({ type: 'Part-time' }), co({})), null);
  assert.equal(score(job({ title: 'Summer Intern' }), co({})), null);
  assert.equal(score(job({}), co({ ecosystem: true })), null);
});

test('featured: freshness halves in the second week; undated roles from a newly read board have no age', () => {
  const base = score(job({ charlotte: true }), co({})).quality;
  assert.equal(score(job({ charlotte: true, posted: daysAgo(10) }), co({})).score, Math.round(base * 0.5));
  assert.equal(score(job({ charlotte: true, posted: daysAgo(20) }), co({})).score, Math.round(base * config.featured.staleWeight));
  // No posting date: first seen counts, unless it was the day we started reading the board.
  assert.equal(score(job({ posted: '', first_seen: daysAgo(3) }), co({ since: '2026-11-01' })).score, score(job({}), co({})).score);
  assert.equal(score(job({ posted: '', first_seen: daysAgo(0) }), co({ since: new Date(NOW).toISOString().slice(0, 10) })).score, 0);
});

// ── Picking ──────────────────────────────────────────────────
const companies = names => new Map(names.map(n => [n, co({})]));
// Three slots, to test variety (the site shows one).
const three = Object.assign({}, config, { featured: Object.assign({}, config.featured, { slots: 3 }) });
const pick = (jobs, history, facts) => featured.selectFeatured(jobs, { companies: facts || companies(jobs.map(j => j.company)), history: history || [], now: NOW }, three);

test('featured: one role per company, from different teams when possible', () => {
  const jobs = [
    job({ company: 'A', title: 'AE 1', team: 'Sales', charlotte: true, pay: { annual_min: 160000 } }),
    job({ company: 'A', title: 'AE 2', team: 'Sales', charlotte: true, pay: { annual_min: 160000 } }),
    job({ company: 'B', title: 'AE', team: 'Sales', charlotte: true, pay: { annual_min: 150000 } }),
    job({ company: 'C', title: 'SWE', team: 'Engineering', charlotte: true }),
    job({ company: 'D', title: 'CSM', team: 'Customer', charlotte: true })
  ];
  const r = pick(jobs);
  assert.deepEqual(r.picks.map(j => j.company).sort(), ['A', 'C', 'D'], 'B is a second Sales role');
  assert.equal(r.history.length, 3);
  assert.ok(r.history.every(h => h.to === null && h.score > 0));
  // With no other team left, a second Sales role is better than an empty slot.
  assert.deepEqual(pick(jobs.slice(0, 3)).picks.map(j => j.company), ['A', 'B']);
});

test('featured: one pick on the site; the other roles over the floor are hot, two per company at most', () => {
  const jobs = [
    job({ company: 'A', title: 'Best', charlotte: true, pay: { annual_min: 160000 } }),
    job({ company: 'B', title: 'B1', charlotte: true }), job({ company: 'B', title: 'B2', charlotte: true }), job({ company: 'B', title: 'B3', charlotte: true }),
    job({ company: 'C', title: 'Weak' })
  ];
  const facts = new Map([['A', co({ raised: '2026-09-22' })], ['B', co({})], ['C', co({ hq: false })]]);
  const feat = featured.selectFeatured(jobs, { companies: facts, history: [], now: NOW }, config);
  assert.equal(config.featured.slots, 1);
  assert.deepEqual(feat.picks.map(j => j.title), ['Best']);
  const hot = featured.hotRoles(jobs, feat, config);
  assert.deepEqual(Array.from(hot.keys()).map(k => jobs.find(j => j.key === k).title).sort(), ['B1', 'B2']);
  assert.equal(hot.get(jobs[1].key), 'Charlotte HQ, Charlotte role');
});

test('featured: a strong role stays hot however old; an ordinary one only while new', () => {
  const old = daysAgo(100);
  const jobs = [
    job({ company: 'A', title: 'Pick', charlotte: true, pay: { annual_min: 160000 } }),
    job({ company: 'B', title: 'Strong and old', pay: { annual_min: 160000 }, equity: true, posted: old, first_seen: old }),
    job({ company: 'C', title: 'Ordinary and old', charlotte: true, posted: old, first_seen: old }),
    job({ company: 'D', title: 'Ordinary and new', charlotte: true })
  ];
  const facts = new Map(['A', 'B', 'C', 'D'].map(c => [c, co({})]));
  const feat = featured.selectFeatured(jobs, { companies: facts, history: [], now: NOW }, config);
  assert.ok(feat.scores.get(jobs[1].key).quality >= config.featured.hotFloor);
  assert.ok(feat.scores.get(jobs[1].key).score < config.featured.floor, 'faded below the floor by age');
  const hot = featured.hotRoles(jobs, feat, config);
  assert.deepEqual(jobs.filter(j => hot.has(j.key)).map(j => j.title), ['Strong and old', 'Ordinary and new']);
});

test('featured: nothing under the floor', () => {
  const r = pick([job({ company: 'A' })], [], new Map([['A', co({ hq: false })]]));
  assert.deepEqual(r.picks, []);
});

test('featured: a pick holds up to a week, then its company sits out', () => {
  const held = job({ company: 'A', title: 'Held', team: 'Sales', charlotte: true });
  const better = job({ company: 'B', title: 'Better', team: 'Sales', charlotte: true, pay: { annual_min: 160000 } });
  const one = config;
  const sel = (jobs, history) => featured.selectFeatured(jobs, { companies: companies(['A', 'B']), history, now: NOW }, one);
  const entry = from => [{ key: held.key, company: 'A', title: held.title, from: daysAgo(from), to: null }];
  assert.equal(sel([held, better], entry(3)).picks[0].key, held.key, 'held while inside the week');
  // Fewer slots than held picks (the site went from three to one): the best of them stays.
  const both = [{ key: held.key, company: 'A', title: held.title, from: daysAgo(2), to: null },
    { key: better.key, company: 'B', title: better.title, from: daysAgo(2), to: null }];
  assert.equal(sel([held, better], both).picks[0].key, better.key);
  const after = sel([held, better], entry(8));
  assert.equal(after.picks[0].key, better.key, 'then makes way');
  assert.ok(after.history.find(h => h.key === held.key).to, 'and the log closes it');
  // Cooling down: A was featured until 5 days ago; B wins even with a lower score.
  const a2 = job({ company: 'A', title: 'New A role', team: 'Sales', charlotte: true, pay: { annual_min: 200000 }, equity: true });
  const b2 = job({ company: 'B', title: 'B role', team: 'Sales', charlotte: true });
  const ended = [{ key: 'old', company: 'A', title: 'x', from: daysAgo(12), to: daysAgo(5) }];
  assert.equal(sel([a2, b2], ended).picks[0].company, 'B');
  // ...unless nobody else qualifies.
  assert.equal(sel([a2], ended).picks[0].company, 'A');
});

test('featured: pins and blocks', () => {
  const low = job({ company: 'A', title: 'Pinned role' });
  const high = job({ company: 'B', title: 'Strong role', charlotte: true, pay: { annual_min: 160000 } });
  const facts = new Map([['A', co({ hq: false })], ['B', co({})]]);
  const sel = f => featured.selectFeatured([low, high], { companies: facts, history: [], now: NOW },
    Object.assign({}, config, { featured: Object.assign({}, config.featured, f) }));
  assert.equal(sel({ feature: ['pinned role'] }).picks[0].key, low.key);
  assert.deepEqual(sel({ noFeature: [high.url] }).picks, []);
});

test('featured: last round per directory company, by CIK or by name', () => {
  const fundingFeed = { companies: [
    { cik: '1995626', name: 'Spakl Tech, Inc.', displayName: 'Craftwork', filings: [
      { form: 'D', filed: '2026-11-18', firstSale: '2026-10-30' }, { form: 'D', filed: '2023-10-05', firstSale: '2023-09-19' }] },
    { cik: '42', name: 'Siftwell Analytics, Inc.', filings: [{ form: 'D', filed: '2026-09-25', firstSale: 'Yet to Occur' }, { form: 'D/A', filed: '2026-12-01' }] }
  ] };
  const rows = [{ title: 'Craftwork' }, { title: 'Siftwell Analytics' }, { title: 'Other Co', sec_cik: '0001995626' }, { title: 'Nobody' }];
  const r = featured.lastRounds(fundingFeed, rows, funding.normName);
  assert.equal(r.get('Craftwork'), '2026-10-30');
  assert.equal(r.get('Siftwell Analytics'), '2026-09-25', 'an amendment is not a new round');
  assert.equal(r.get('Other Co'), '2026-10-30');
  assert.equal(r.has('Nobody'), false);
  assert.equal(featured.isHq('South End HQ'), true);
  assert.equal(featured.isHq('Uptown hub'), false);
});

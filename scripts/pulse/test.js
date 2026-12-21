// Run with:  node --test scripts/pulse/test.js
// Fixtures are real: fixtures/directory.csv is a slice of the live directory and
// fixtures/noise.json holds headlines the old fetcher stored for the wrong company
// (most were marked `exclude` by hand in the Pulse sheet).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const lib = require('./lib.js');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const csv = fs.readFileSync(path.join(__dirname, 'fixtures', 'directory.csv'), 'utf8');
const noise = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'noise.json'), 'utf8'));
const profiles = lib.buildProfiles(lib.parseCSV(csv), config);
const P = name => profiles.find(p => p.name === name);
const NOW = Date.parse('2026-11-30T00:00:00Z');

let seq = 0;
function art(title, source, sourceUrl, daysAgo) {
  return {
    title: title, url: 'https://news.google.com/rss/articles/' + (++seq), source: source || 'Example News',
    sourceUrl: sourceUrl || 'https://example.com', published: new Date(NOW - (daysAgo || 5) * 86400000).toISOString()
  };
}
// Score one headline as if the named searches had returned it, alongside filler
// bare-name results that set how distinctive the name looks.
function scoreOne(company, article, types, filler) {
  const results = types.map(t => ({ type: t, articles: [article] }));
  if (filler) results.push({ type: 'bare', articles: filler });
  const r = lib.scoreCompany(P(company), results, config, NOW);
  return r.scored.find(a => a.url === article.url);
}

test('parseCSV handles quotes, commas and line breaks inside fields', () => {
  const rows = lib.parseCSV('Title,Description\r\n"A, Inc","says ""hi""\nline two"\r\nB,plain\r\n');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { title: 'A, Inc', description: 'says "hi"\nline two' });
  assert.equal(rows[1].title, 'B');
});

test('parseRSS reads Google News items and strips the publisher suffix', () => {
  const xml = '<rss><channel><item><title>Finzly Appoints Paul Finch &amp; Co - citybiz</title>' +
    '<link>https://news.google.com/rss/articles/ABC?oc=5</link><pubDate>Mon, 16 Nov 2026 08:00:00 GMT</pubDate>' +
    '<source url="https://www.citybiz.co">citybiz</source></item><item><title>No link</title></item></channel></rss>';
  const items = lib.parseRSS(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Finzly Appoints Paul Finch & Co');
  assert.equal(items[0].url, 'https://news.google.com/rss/articles/ABC');
  assert.equal(items[0].sourceUrl, 'https://www.citybiz.co');
  assert.equal(items[0].published, '2026-11-16T08:00:00.000Z');
});

test('canonicalUrl drops tracking parameters but keeps real ones', () => {
  assert.equal(lib.canonicalUrl('https://a.com/story/?utm_source=x&id=7&fbclid=9#top'), 'https://a.com/story/?id=7');
  assert.equal(lib.canonicalUrl('https://a.com/story?utm_medium=email'), 'https://a.com/story');
});

test('buildProfiles keeps APPROVED companies only and derives domain, name forms and terms', () => {
  assert.equal(P('Not Approved Co'), undefined);
  assert.equal(P('Passport').domain, 'passportinc.com');          // from the link column
  assert.equal(P('Lucid Bots').domain, 'lucidbots.com');          // full URL in the domain column
  assert.ok(P('Lucid Bots').forms.includes('LucidBots'));
  assert.ok(P('FastBreak.ai').forms.includes('FastBreak AI'));
  assert.ok(P('ekos').words.includes('breweries'));
  assert.ok(P('Passport').phrases.includes('parking compliance')); // lifted from the description: steers searches only
  assert.ok(!P('Passport').ownerTerms.includes('parking compliance'));
  assert.ok(P('Passport').ownerTerms.includes('parking'));        // hand-picked in config.json: counts as proof
  assert.ok(P('REBEL').ownerTerms.includes('open-box'));
  assert.equal(P('LeanTaaS').nameKind, 'unique');
  assert.equal(P('Path').nameKind, 'shared');
  assert.ok(P('Path').forms.includes('TryPath'));
  // config.json replaces the sheet's pulse_query / pulse_keywords for a company it lists
  assert.deepEqual(P('StreetFair').searches, ['"StreetFair" Thumbtack']);
  assert.deepEqual(P('Path').searches, []);
  assert.equal(P('Polymer').domainSearch, false);
});

test('buildQueries asks for the name alone, with its domain, with context, and locally', () => {
  const q = lib.buildQueries(P('ekos'), config, NOW);
  assert.deepEqual(q.map(x => x.type), ['bare', 'bare', 'domain', 'context', 'local']);
  assert.equal(q[0].q, '"ekos"');
  assert.equal(q[2].q, '"ekos" "goekos.com" after:2025-11-30');
  assert.match(q[3].q, /^"ekos" \(.*breweries.*\) after:2025-11-30$/);
  assert.ok(lib.buildQueries(P('StreetFair'), config, NOW).some(x => x.type === 'user' && x.q.startsWith('"StreetFair" Thumbtack')));
  assert.ok(!lib.buildQueries(P('Polymer'), config, NOW).some(x => x.type === 'domain'));
  assert.ok(!lib.buildQueries(P('Charlotte Fund'), config, NOW).some(x => x.type === 'local'));
});

test('analyzeName tells a company from the same word used another way', () => {
  const n = (company, title) => lib.analyzeName(title, P(company));
  assert.equal(n('Finzly', 'Bank picks a new payments vendor'), null);
  assert.ok(n('REBEL', 'Rebel Wilson cleared of defaming an actor').partOfOtherName);
  assert.ok(n('REBEL', 'Honda Rebel 300 launched at Rs 2.22 lakh').partOfOtherName);
  assert.ok(n('RYSE', 'Ryse Energy sells turbines in Belgium').partOfOtherName);
  assert.ok(n('ekos', 'Vontier acquires EKOS to expand fleet connectivity').partOfOtherName);     // capitals differ
  assert.ok(n('Polymer', 'Structural Characterization of Amphiphilic Star‐Polymer Co‐Networks').partOfOtherName);
  assert.ok(n('Pet Screening', 'PET Screening in Endocarditis Detects Asymptomatic Lesions').partOfOtherName);
  assert.ok(n('Path', 'Island maps path to IPO fresh off $400M raise').commonNoun);
  assert.ok(n('Charlotte Fund', 'Charlotte fund helping thousands of people').commonNoun);

  const finzly = n('Finzly', 'Finzly Certified for Request for Payment on the RTP® Network');
  assert.ok(!finzly.partOfOtherName && finzly.subject);            // Title Case verb is not a name
  const passport = n('Passport', 'Charlotte parking tech firm Passport targeted for acquisition');
  assert.ok(!passport.partOfOtherName && !passport.commonNoun);
  assert.ok(n('Passport', "Passport's sale to Arrive closes").subject);
  assert.ok(n('LeanTaaS', 'PE-backed LeanTaaS acquires Hospital IQ').distinctSpelling);
  assert.ok(n('Pet Screening', 'PetScreening integrates animal screening with HostBuddy AI').distinctSpelling);
  assert.ok(!n('REBEL', 'Open-box marketplace Rebel is now selling snacks').distinctSpelling);
});

test('localityInTitle means Charlotte the city, not Charlotte the person or the state', () => {
  assert.ok(lib.localityInTitle('Charlotte startup Lucid Bots plots expansion'));
  assert.ok(lib.localityInTitle('Lucid Bots Expands HQ In Charlotte, Doubling Size'));
  assert.ok(lib.localityInTitle("Sale will recycle capital into Charlotte's tech ecosystem"));
  assert.ok(!lib.localityInTitle('Judge dismisses case from co-star Charlotte MacInnes'));
  assert.ok(!lib.localityInTitle('ESPN: North Carolina Has Path to Upset Notre Dame'));
});

test('stemming matches plurals without collapsing unrelated words', () => {
  assert.ok(lib.sameStem('brewers', 'breweries'));
  assert.ok(lib.sameStem('payment', 'payments'));
  assert.ok(!lib.sameStem('parking', 'parks'));
  assert.ok(!lib.sameStem('productive', 'products'));
});

test('regression: headlines the old fetcher filed under the wrong company stay hidden', () => {
  const byCompany = {};
  noise.forEach(n => { (byCompany[n.company] = byCompany[n.company] || []).push(n); });
  Object.keys(byCompany).forEach(company => {
    const articles = byCompany[company].map(n => art(n.title, n.source, n.sourceUrl));
    const shown = results => lib.scoreCompany(P(company), results, config, NOW).scored
      .filter(a => a.score >= config.showScore).map(a => a.title);
    // As the old fetcher met them: returned by the bare-name search.
    assert.deepEqual(shown([{ type: 'bare', articles: articles }]), [], company + ' via bare search');
    // Worst case for each one: the context search happens to return it too. A shared
    // name returns a lot of unrelated headlines (REBEL: 137 in one live run), so pad
    // the bare-name results to a realistic volume.
    const name = P(company).forms[0];
    const volume = articles.slice();
    for (let i = 0; volume.length < 30; i++) volume.push(art('Match report ' + i + ': ' + name + ' Rovers win again'));
    articles.forEach(a => {
      assert.deepEqual(shown([{ type: 'bare', articles: volume }, { type: 'context', articles: [a] }]), [], company + ' via bare+context');
    });
  });
});

test('real coverage of a common-word name is shown once something proves it', () => {
  const filler = noise.filter(n => n.company === 'Passport').map(n => art(n.title, n.source, n.sourceUrl));
  const show = (title, types, source, sourceUrl) =>
    scoreOne('Passport', art(title, source, sourceUrl), types, filler).score >= config.showScore;
  // found by the domain search
  assert.ok(show('Passport Named Legacy Modernization Platform of the Year in 2026 GovTech Breakthrough Awards', ['bare', 'domain']));
  // Charlotte in the headline
  assert.ok(show("Passport CEO makes case for Charlotte as a startup city: 'There's serious alpha here'", ['local']));
  // a Charlotte outlet
  assert.ok(show('How Passport Helped Produce 15 Charlotte Startups', ['context'], 'Hypepotamus', 'https://www.hypepotamus.com'));
  // hand-picked keyword ("parking") in the headline, even on the bare search alone
  assert.ok(show('Arrive to acquire parking tech provider Passport', ['bare']));
  // …but not when the name is part of another name
  assert.ok(!show('North End Center Parking Garage now requires Hokie Passport access', ['bare', 'context']));
  // topic alone is not proof
  const weak = scoreOne('Passport', art('Passport to Austin restaurants expands'), ['bare', 'context'], filler);
  assert.ok(weak.score < config.showScore);
  assert.ok(weak.why.includes('needs-proof'));
});

test('a distinctive name is trusted on the bare search; a shared one is not', () => {
  const lean = ['LeanTaaS acquires Aidin to ease hospital discharges', 'LeanTaaS buys LookDeep to bring vision AI to hospital rooms',
    'PE-backed LeanTaaS acquires Hospital IQ', 'LeanTaaS CEO talks capacity troubles'].map(t => art(t));
  const r = lib.scoreCompany(P('LeanTaaS'), [{ type: 'bare', articles: lean }], config, NOW);
  assert.ok(r.distinctiveness > 0.6);
  assert.ok(r.scored.every(a => a.score >= config.showScore));
  // "unique" in config.json: one bare mention is enough, no measuring needed
  const one = lib.scoreCompany(P('Finzly'), [{ type: 'bare', articles: [art('Metropolitan Commercial Bank picks Finzly')] }], config, NOW);
  assert.ok(one.scored[0].score >= config.showScore);

  const rebel = noise.filter(n => n.company === 'REBEL').map(n => art(n.title, n.source, n.sourceUrl));
  const r2 = lib.scoreCompany(P('REBEL'), [{ type: 'bare', articles: rebel }], config, NOW);
  assert.ok(r2.distinctiveness < config.ambiguousBelow);
});

test('a Charlotte-only organisation shows only stories tied to Charlotte', () => {
  assert.ok(P('NC IDEA').charlotteOnly);
  assert.match(lib.buildQueries(P('NC IDEA'), config, NOW).find(q => q.type === 'local').q, /\("Charlotte"\) after:/);
  const stories = [
    art('Charlotte startups vie for $50,000 NC IDEA grants'),                                           // Charlotte in the headline
    art('NC IDEA names spring grant recipients', 'QCity Metro', 'https://www.qcitymetro.com'),          // Charlotte city outlet
    art('Lucid Bots wins $50K NC IDEA grant'),                                                          // names a directory company
    art('NC IDEA awards $500K to 22 NC startups, $210K to the Triangle'),
    art('NC IDEA Takes “Ecosysteming” to Wilmington for 2026 Summit', 'GrepBeat', 'https://grepbeat.com')
  ];
  // Returned by every search, the Charlotte one included: a mention of the city somewhere is not a tie.
  const results = ['bare', 'domain', 'context', 'local'].map(t => ({ type: t, articles: stories }));
  const r = lib.scoreCompany(P('NC IDEA'), results, config, NOW, profiles);
  const shown = r.scored.filter(a => a.score >= config.showScore).map(a => a.title);
  assert.deepEqual(shown, stories.slice(0, 3).map(a => a.title));
  assert.ok(r.scored.find(a => a.title.startsWith('Lucid Bots')).why.includes('names:Lucid Bots'));
  assert.ok(r.scored.find(a => a.title.includes('Wilmington')).why.includes('not-charlotte'));
});

test('junk sources, junk headlines and exclusion keywords are dropped before scoring', () => {
  const p = Object.assign({}, P('Finzly'), { excludeKeywords: ['webinar'] });
  const articles = [
    art('Finzly Revenue 2023: $18.2M Est. ARR', 'GetLatka', 'https://getlatka.com'),
    art('Finzly', 'The Business Journals', 'https://www.bizjournals.com'),
    art('Finzly Brokerage Review 2026: Fees, Services & More'),
    art('Finzly webinar: the future of payments'),
    art('Finzly Unveils AI Assurance Layer Assure', 'Finovate', 'https://finovate.com')
  ];
  const r = lib.scoreCompany(p, [{ type: 'bare', articles: articles }], config, NOW);
  assert.deepEqual(r.scored.map(a => a.title), ['Finzly Unveils AI Assurance Layer Assure']);
  assert.deepEqual(r.rejected.map(x => x.reason), ['junk-source', 'junk-title', 'junk-title', 'exclude-keyword:webinar']);
});

test('stories older than the window are ignored', () => {
  const old = art('Finzly Unveils Something', 'Finovate', 'https://finovate.com', 500);
  const r = lib.scoreCompany(P('Finzly'), [{ type: 'bare', articles: [old] }], config, NOW);
  assert.equal(r.scored.length, 0);
});

test('mergeArticles tags one story with every company it names and collapses syndicated copies', () => {
  const base = { published: '2026-11-01T00:00:00.000Z', why: [] };
  const scored = [
    Object.assign({}, base, { company: 'ekos', title: 'Next Glass acquires Ekos', url: 'u1', source: 'A', sourceUrl: 'https://a.com', score: 90 }),
    Object.assign({}, base, { company: 'NextGlass', title: 'Next Glass acquires Ekos', url: 'u1', source: 'A', sourceUrl: 'https://a.com', score: 95 }),
    Object.assign({}, base, { company: 'Finzly', title: 'Finzly Launches Assure for BankOS', url: 'u2', source: 'Yahoo', sourceUrl: 'https://finance.yahoo.com', score: 80 }),
    Object.assign({}, base, { company: 'Finzly', title: 'Finzly Launches Assure for BankOS', url: 'u3', source: 'PR Newswire', sourceUrl: 'https://www.prnewswire.com', score: 80 }),
    Object.assign({}, base, { company: 'Finzly', title: 'Something below the bar', url: 'u4', source: 'B', sourceUrl: 'https://b.com', score: 30 })
  ];
  const merged = lib.mergeArticles(scored, config);
  assert.equal(merged.length, 2);
  const deal = merged.find(a => a.url === 'u1');
  assert.deepEqual(deal.companies, ['NextGlass', 'ekos']);
  assert.equal(deal.score, 95);
  assert.equal(merged.find(a => a.company === 'Finzly').source, 'PR Newswire');   // the wire original wins
});

test('applyOverrides removes hand-excluded links and headlines', () => {
  const list = [{ url: 'https://x.com/a?utm_source=n', title: 'Keep me' }, { url: 'https://x.com/b', title: 'Craftwork is Fostering Creativity' }];
  assert.equal(lib.applyOverrides(list, { excludeUrls: ['https://x.com/a'] }).length, 1);
  assert.equal(lib.applyOverrides(list, { excludeTitles: ['craftwork is fostering'] }).length, 1);
  assert.equal(lib.applyOverrides(list, {}).length, 2);
});

test('a renamed company keeps its stored stories and still matches its old name', () => {
  const cfg = { companies: { Monetary: { name: 'shared', formerly: ['DebtBook'], keywords: ['treasury'] } } };
  const rows = [{ title: 'Monetary', status: 'APPROVED', domain: 'monetaryhq.com', description: 'Treasury software' }];
  const m = lib.buildProfiles(rows, Object.assign({}, config, cfg))[0];
  assert.ok(m.forms.includes('DebtBook'));
  assert.ok(lib.buildQueries(m, config, NOW)[0].q.includes('"DebtBook"'));
  const stored = [{ company: 'DebtBook', companies: ['DebtBook', 'Finzly'], title: 'DebtBook rebrands as Monetary', url: 'u' }];
  const out = lib.renameCompanies(stored, cfg);
  assert.equal(out[0].company, 'Monetary');
  assert.deepEqual(out[0].companies, ['Monetary', 'Finzly']);
  // Pulse keeps only stored stories of companies still in the directory: after the rename that is Monetary.
  const kept = lib.mergeWithPrevious([], out.map(a => Object.assign({}, a, { published: new Date(NOW - 5 * 864e5).toISOString() })), ['Monetary'], config, NOW);
  assert.equal(kept.length, 1);
});

test('mergeWithPrevious keeps stored stories until they age out and preserves first_seen', () => {
  const day = d => new Date(NOW - d * 86400000).toISOString();
  const previous = [
    { url: 'old', company: 'Finzly', title: 'Still recent', published: day(100), first_seen: day(99), score: 80 },
    { url: 'same', company: 'Finzly', title: 'Seen again', published: day(10), first_seen: day(9), score: 70 },
    { url: 'aged', company: 'Finzly', title: 'Too old', published: day(400), first_seen: day(399), score: 80 },
    { url: 'gone', company: 'Removed Co', title: 'Company left the directory', published: day(5), first_seen: day(5), score: 80 }
  ];
  const fresh = [
    { url: 'same', company: 'Finzly', title: 'Seen again', published: day(10), score: 85 },
    { url: 'new', company: 'Finzly', title: 'Brand new', published: day(1), score: 90 }
  ];
  const out = lib.mergeWithPrevious(fresh, previous, ['Finzly'], config, NOW);
  assert.deepEqual(out.map(a => a.url), ['new', 'same', 'old']);
  assert.equal(out[1].first_seen, day(9));
  assert.equal(out[1].score, 85);
  assert.equal(out[0].first_seen, new Date(NOW).toISOString());
});

// ── Local newsletter feeds ──
const feedXml = fs.readFileSync(path.join(__dirname, 'fixtures', 'newsletter-feed.xml'), 'utf8');
const LEDGER = { name: 'The Charlotte Ledger', url: 'https://www.thecharlotteledger.com/feed', site: 'www.thecharlotteledger.com' };

test('parseFeed reads titles, links, dates and story text from a newsletter feed', () => {
  const items = lib.parseFeed(feedXml, LEDGER);
  assert.equal(items.length, 6);
  assert.equal(items[0].title, 'A Charlotte startup is calling the plays in global sports');
  assert.equal(items[0].url, 'https://www.thecharlotteledger.com/p/sample-feature');
  assert.equal(items[0].source, 'The Charlotte Ledger');
  assert.equal(items[0].sourceUrl, 'https://www.thecharlotteledger.com');
  assert.match(items[0].text, /^Fastbreak AI builds scheduling software/);
  assert.doesNotMatch(items[0].text, /<a /);
});

test('discoverFeedUrl finds the feed a home page links to', () => {
  const html = '<html><head><link rel="icon" href="/x.png"><link rel="alternate" type="application/rss+xml" title="RSS" href="https://rss.beehiiv.com/feeds/abc.xml"></head></html>';
  assert.equal(lib.discoverFeedUrl(html, 'https://charlotteoptimist.beehiiv.com/'), 'https://rss.beehiiv.com/feeds/abc.xml');
  assert.equal(lib.discoverFeedUrl('<link rel="alternate" type="application/rss+xml" href="/feed">', 'https://a.com/'), 'https://a.com/feed');
  assert.equal(lib.discoverFeedUrl('<html></html>', 'https://a.com/'), '');
});

test('newsletter stories: a feature counts even when its headline does not name the company', () => {
  const items = lib.parseFeed(feedXml, LEDGER);
  const found = lib.scoreFeedItems(items, profiles, { Passport: 0.05, Path: 0.05, REBEL: 0.05, LeanTaaS: 1 }, config, NOW);
  const get = (company, slug) => found.find(a => a.company === company && a.url.endsWith(slug));

  const fb = get('FastBreak.ai', 'sample-feature');
  assert.ok(fb.score >= config.showScore, JSON.stringify(fb));
  assert.ok(fb.why.indexOf('links-to-site') !== -1 && fb.why.indexOf('mentions:3') !== -1);

  // Named once, deep in a roundup: stored, not shown.
  const lt = get('LeanTaaS', 'sample-roundup');
  assert.ok(lt.score < config.showScore && lt.why.indexOf('passing-mention') !== -1, JSON.stringify(lt));

  // Lowercase "path" and "Rebel Wilson" are not the companies.
  assert.equal(get('Path', 'sample-path'), undefined);
  assert.equal(get('REBEL', 'sample-path'), undefined);

  // A shared name needs proof: a hand-picked keyword beside it…
  const pp = get('Passport', 'sample-curb');
  assert.ok(pp.score >= config.showScore && pp.why.some(w => /^keyword:parking/.test(w)), JSON.stringify(pp));
  // …and without one it is held back.
  const travel = get('Passport', 'sample-travel');
  assert.ok(!travel || travel.score < config.showScore, JSON.stringify(travel));

  // Older than the window: ignored.
  assert.equal(found.find(a => a.url.endsWith('sample-old')), undefined);
  // Newsletter stories carry the outlet as a local publisher, so they win over syndicated copies.
  assert.ok(found.every(a => a.localPublisher === true));
});

test('stories added by hand are always shown, under each company named', () => {
  const overrides = { add: [
    { company: 'FastBreak.ai', companies: ['Lucid Bots'], url: 'https://www.thecharlotteledger.com/p/feature-be6e?utm_source=x', title: 'A Charlotte startup is calling the plays', published: '2026-11-20' },
    { company: 'Not In Directory', url: 'https://a.com/x', title: 'X', published: '2026-11-20' },
    { company: 'Finzly', url: 'https://a.com/no-date', title: 'No date' }
  ] };
  const added = lib.manualArticles(overrides, config, profiles.map(p => p.name));
  assert.deepEqual(added.map(a => a.company), ['FastBreak.ai', 'Lucid Bots']);
  assert.equal(added[0].source, 'The Charlotte Ledger');
  assert.equal(added[0].sourceUrl, 'https://www.thecharlotteledger.com');
  assert.equal(added[0].url, 'https://www.thecharlotteledger.com/p/feature-be6e');
  assert.equal(added[0].score, 100);
  const merged = lib.mergeArticles(added, config);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].companies, ['FastBreak.ai', 'Lucid Bots']);
  // A hand-added story survives the merge with stored stories and the window.
  const out = lib.mergeWithPrevious(merged, [], ['FastBreak.ai', 'Lucid Bots'], config, NOW);
  assert.equal(out.length, 1);
});

test('Charlotte startup scene: headlines naming a Charlotte-area place and a startup topic', () => {
  const scene = config.scene;
  const yes = [
    'Charlotte fintech conference sells out again as 35 startups pitch investors from other markets',
    "Atrium's The Pearl innovation district in Charlotte gains new funding vehicle",
    'NC IDEA to hold free Charlotte info session on business startup grants',
    'UNC Charlotte Launches New Entrepreneurship School',
    'Charlotte health accelerator selects five startups after widening search for second cohort',
    'Davidson startup raises seed round'
  ];
  const no = [
    'Sandwich shop launched by Chipotle and Peloton founders to open spot in Charlotte', // founders: not a topic
    'Biscuit Jam founders talk Charlotte food scene',
    'Startups Attracting Job Workers Who Want To Make An Impact',                       // no place
    'SoftBank sold data center startup SkyVault over possible Alice Huang link',          // Charlotte only in the outlet's name
    'Charlotte restaurant startup opens second spot',                                    // excluded topic
    'Charlotte entrepreneur prepares to row across Atlantic',                            // entrepreneur(s): too broad
    'Charlotte MacInnes on startups'                                                      // a person named Charlotte
  ];
  yes.forEach(t => assert.ok(lib.sceneMatch(t, scene), t));
  no.forEach(t => assert.equal(lib.sceneMatch(t, scene), '', t));

  const items = yes.concat(no).map((t, i) => art(t, 'The Business Journals', 'https://www.bizjournals.com', i + 1));
  const found = lib.scoreScene(items, config, NOW);
  assert.equal(found.length, yes.length);
  assert.ok(found.every(a => a.company === scene.name && a.score >= config.showScore));
  // Searches run over the last `days` days.
  const qs = lib.sceneQueries(config, NOW);
  assert.equal(qs.length, scene.queries.length);
  assert.match(qs[0], /after:2026-10-31$/);
});

test('a scene story about a directory startup stays with the startup; one about an ecosystem org keeps both', () => {
  const S = config.scene.name;
  const articles = [
    { company: S, companies: [S, 'FastBreak.ai'], title: 'a', url: 'u1' },
    { company: 'RevTech Labs', companies: ['RevTech Labs', S], title: 'b', url: 'u2' },
    { company: S, companies: [S], title: 'c', url: 'u3' }
  ];
  const out = lib.settleScene(articles, S, ['FastBreak.ai']);
  assert.deepEqual(out.map(a => [a.company, a.companies]), [
    ['FastBreak.ai', ['FastBreak.ai']],
    ['RevTech Labs', ['RevTech Labs', S]],
    [S, [S]]
  ]);
});

// ── Podcasts ──
const podcastXml = fs.readFileSync(path.join(__dirname, 'fixtures', 'podcast-feed.xml'), 'utf8');
const GREPBEAT_POD = config.podcasts.find(p => p.name === 'The GrepBeat Podcast');
const LEDGER_POD = config.podcasts.find(p => p.name === 'The Charlotte Ledger Podcast');

test('podcasts: only Charlotte episodes are kept, by directory company or by place', () => {
  const items = lib.parseFeed(podcastXml, GREPBEAT_POD);
  assert.equal(items.length, 6);
  // An episode with no page of its own links to its audio.
  assert.equal(items[3].url, 'https://audio.pod.co/the-grepbeat-podcast/side-quest-capacity.mp3');
  const withGrep = profiles.concat(lib.buildProfiles([{ title: 'GrepBeat', description: 'Startup news for North Carolina.',
    domain: 'grepbeat.com', link: 'https://grepbeat.com', status: 'APPROVED' }], config));
  const { companies, scene } = lib.scorePodcastItems(items, GREPBEAT_POD, withGrep, {}, config, NOW);

  // A directory company named in the show notes: shown under it, tagged as a podcast.
  const lt = companies.find(a => a.company === 'LeanTaaS');
  assert.ok(lt && lt.score >= config.showScore, JSON.stringify(lt));
  assert.equal(lt.why[0], 'podcast');
  assert.equal(lt.localPublisher, true);
  // The show's own organisation never counts, however often its notes name it.
  assert.equal(companies.find(a => a.company === 'GrepBeat'), undefined);

  // Charlotte in the opening of a startup show's notes: the Charlotte startup scene.
  assert.deepEqual(scene.map(a => a.url), ['https://pod.co/the-grepbeat-podcast/in-the-soup-getting-plugged-in']);
  assert.equal(scene[0].company, config.scene.name);
  assert.ok(scene[0].score >= config.showScore);
  assert.ok(scene[0].why.includes('podcast') && scene[0].why.includes('in:notes') && scene[0].why.includes('topic:startup-show'), scene[0].why.join());

  // "Triangle, Wilmington, and Charlotte" boilerplate, Durham and Wilmington episodes, and one older than the window: nothing.
  const all = companies.concat(scene).map(a => a.url);
  ['monday-mix-deadlines', 'side-quest-nick-jordan', 'friday-nooner-blue-economy', 'in-the-soup-old']
    .forEach(s => assert.ok(!all.some(u => u.endsWith(s)), s));
});

test('podcasts: lines a show repeats are dropped; a general Charlotte show needs a startup or tech topic', () => {
  let n = 0;
  const ep = (title, text) => ({ title, url: 'https://example.fm/ep' + (++n), source: 'Show', sourceUrl: 'https://example.fm',
    published: new Date(NOW - n * 86400000).toISOString(), html: '', text });

  // Ecosysteming ends every episode the same way, naming NC IDEA: those lines go.
  const outro = "Join NC IDEA's Thom Ruhe as he talks with founders. Catch new episodes every other Tuesday.";
  const eco = ['Anne', 'Frank', 'Lauren', 'Runbin'].map(g => ep('With ' + g, g + ' talks about grants in Wilson County. ' + outro));
  const stripped = lib.stripBoilerplate(eco, {});
  assert.ok(stripped.every(it => !/NC IDEA|every other Tuesday/.test(it.text)), stripped[0].text);
  assert.match(stripped[0].text, /^Anne talks about grants/);
  // A line in only a few episodes stays (a two-part interview shares its intro).
  const twoPart = lib.stripBoilerplate([ep('Part 1', 'FastBreak.ai schedules leagues.'), ep('Part 2', 'FastBreak.ai schedules leagues.'), ep('Other', 'x'), ep('Other 2', 'y')], {});
  assert.match(twoPart[0].text, /FastBreak/);

  // The Ledger covers all of Charlotte, so an episode needs a startup or tech topic in its
  // title: topic words in the notes alone don't count.
  const yes = [
    ep("Understanding Charlotte's tech sector, with John Espey", 'How does the region stack up nationally?'),
    ep('Why Charlotte startups keep raising venture money', 'Founders explain.')
  ];
  const no = [
    ep('Why founders keep moving here', 'Charlotte startups are raising more venture capital than ever.'),
    ep('The power of storytelling and starting over', 'A Charlotte journalist on entrepreneurship.'),
    ep("LendingTree's new CEO", 'The Charlotte company, one of the area\'s big tech companies, has a new leader.'),
    ep('Behind the deal to bring 2,000 bank jobs to Charlotte', 'Japanese banking giant SMBC is adding jobs.'),
    ep("How Counter- became Charlotte's only Michelin-starred restaurant", 'The chef uses AI to plan menus.'),
    ep('Keeping ballet alive in Charlotte', 'Charlotte Ballet enters a new chapter.'),
    ep('The 2026 Republican primary election in Mecklenburg', 'Who is running for county commission.')
  ];
  yes.forEach(it => assert.ok(lib.podcastSceneMatch(it, LEDGER_POD, config), it.title));
  no.forEach(it => assert.equal(lib.podcastSceneMatch(it, LEDGER_POD, config), '', it.title));

  // A startup show only needs Charlotte, or a nearby town; a person named Charlotte doesn't count.
  const show = { startupShow: true };
  assert.ok(lib.podcastSceneMatch(ep('Meet the founder', 'A Charlotte-based fintech founder joins David this week.'), show, config));
  assert.ok(lib.podcastSceneMatch(ep('A Davidson spinout', 'Two professors built it.'), show, config));
  assert.equal(lib.podcastSceneMatch(ep('Charlotte Smith of Acme', 'Charlotte Smith joins us from Raleigh.'), show, config), '');
});

test('podcasts: dropped series, one episode per company per month', () => {
  const pb = lib.buildProfiles([{ title: 'PitchBreakfast', description: 'Monthly pitch event for Charlotte founders.',
    domain: 'pitchbreakfast.com', link: 'https://pitchbreakfast.com', status: 'APPROVED' }], config);
  const ep = (title, days) => ({ title, url: 'https://example.fm/' + encodeURIComponent(title), source: 'Show', sourceUrl: 'https://example.fm',
    published: new Date(NOW - days * 86400000).toISOString(), html: '', text: 'This week: ' + title + '.' });
  const feed = { name: 'Show', startupShow: true, dropTitles: ['^Monday Mix\\b'] };
  const items = [ep('Monday Mix: PitchBreakfast and more', 1), ep('PitchBreakfast returns', 2),
    ep('Inside PitchBreakfast', 9), ep('PitchBreakfast turns five', 60)];
  const got = lib.scorePodcastItems(items, feed, pb, {}, config, NOW).companies.map(a => a.title);
  assert.ok(!got.some(t => /^Monday Mix/.test(t)), got.join(' | '));
  assert.equal(got.filter(t => t === 'PitchBreakfast returns' || t === 'Inside PitchBreakfast').length, 1, got.join(' | '));
  assert.ok(got.includes('PitchBreakfast turns five'), got.join(' | '));
});

test('podcasts: Buzzsprout pages, common-word names in titles, weekly recaps', () => {
  // A Buzzsprout item has no <link>: its audio address, less ".mp3", is the episode page.
  const xml = '<rss><channel><title>Show</title><link>https://www.buzzsprout.com/2116908</link>' +
    '<item><title>E229 The Charlotte Angel Fund</title><guid isPermaLink="false">Buzzsprout-1</guid>' +
    '<enclosure url="https://www.buzzsprout.com/2116908/episodes/1-the-charlotte-angel-fund.mp3" type="audio/mpeg"/>' +
    '<pubDate>Wed, 09 Dec 2026 12:00:00 +0000</pubDate><description>Charlotte angels.</description></item></channel></rss>';
  assert.equal(lib.parseFeed(xml, { name: 'Show' })[0].url, 'https://www.buzzsprout.com/2116908/episodes/1-the-charlotte-angel-fund');

  let n = 0;
  const ep = (title, text) => ({ title, url: 'https://example.fm/r' + (++n), source: 'Show', sourceUrl: 'https://example.fm',
    published: new Date(NOW - n * 86400000).toISOString(), html: '', text });
  const path = lib.buildProfiles([{ title: 'Path', description: 'Software for home sellers.', domain: 'trypath.com',
    link: 'https://trypath.com', status: 'APPROVED' }], config);
  assert.equal(path[0].nameKind, 'shared');
  // "A Founder's Path" in a Title Case podcast title is not the company.
  const titled = lib.scorePodcastItems([ep("A Founder's Path to a Fellowship", 'A founder talks about grants.')], {}, path, {}, config, NOW);
  assert.ok(titled.companies.every(a => a.score < config.showScore), JSON.stringify(titled.companies));

  // A weekly recap that previews another episode doesn't count for the company it previews.
  const recapShow = { startupShow: true, recapTitles: ['^E\\d+ The Week In Venture'] };
  const fb = profiles.filter(p => p.name === 'FastBreak.ai');
  const found = lib.scorePodcastItems([
    ep('E276 The Week In Venture', 'FastBreak.ai schedules pro sports leagues, on Wednesday\'s show.'),
    ep('E277 FastBreak.ai schedules the leagues', 'FastBreak.ai schedules pro sports leagues.')
  ], recapShow, fb, {}, config, NOW).companies.filter(a => a.score >= config.showScore);
  assert.deepEqual(found.map(a => a.title), ['E277 FastBreak.ai schedules the leagues']);
});

test('a story added by hand with no company is filed under the scene', () => {
  const added = lib.manualArticles({ add: [
    { url: 'https://www.bizjournals.com/charlotte/news/2026/12/08/venture-135-startups-raise-funding-capital.html?csrc=6398&utm_source=linkedin',
      title: 'Charlotte fintech conference sells out again as 35 startups pitch investors from other markets', published: '2026-12-08' }
  ] }, config, profiles.map(p => p.name));
  assert.equal(added.length, 1);
  assert.equal(added[0].company, config.scene.name);
  assert.equal(added[0].url, 'https://www.bizjournals.com/charlotte/news/2026/12/08/venture-135-startups-raise-funding-capital.html');
});

test('approved community stories: matched to the directory, or filed under the scene', () => {
  const names = profiles.map(p => p.name);
  const stories = lib.submittedStories({ stories: [
    { id: 1, type: 'story', company: 'fastbreak.AI', url: 'https://a.com/1', title: 'One', date: '2026-11-20' },
    { id: 2, type: 'story', company: 'Not In Directory', url: 'https://a.com/2', title: 'Two', date: '2026-11-21' },
    { id: 3, type: 'story', url: 'https://a.com/3', title: 'Three', date: '2026-11-22' },
    { id: 4, type: 'story', url: 'https://a.com/4', title: 'No date' }
  ] }, names);
  assert.equal(stories.length, 3);
  const added = lib.manualArticles({ add: stories }, config, names);
  assert.deepEqual(added.map(a => a.company), ['FastBreak.ai', config.scene.name, config.scene.name]);
  assert.ok(added.every(a => a.score >= config.showScore));
  assert.deepEqual(lib.submittedStories({}, names), []);
});

test('the same outlet editing its headline is one story, kept with the full headline', () => {
  const a = Object.assign(art('NC IDEA to hold free Charlotte info session on business startup grants', 'QCity Metro', 'https://qcitymetro.com', 8),
    { company: 'NC IDEA', score: 100, why: [] });
  const b = Object.assign(art('NC IDEA to hold free Charlotte info session on Spring 2027 s...', 'QCity Metro', 'https://qcitymetro.com', 8),
    { company: 'NC IDEA', score: 100, why: [] });
  const c = Object.assign(art('NC IDEA to hold free Charlotte info session on business startup grants', 'Other', 'https://other.com', 8),
    { company: 'NC IDEA', score: 100, why: [] });
  assert.ok(lib.editedHeadline(a, b));
  assert.ok(!lib.editedHeadline(b, Object.assign({}, c, { title: 'NC IDEA opens its Spring 2027 grant cycle' })));
  const merged = lib.mergeArticles([b, a], config);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].title, a.title);
});

// ── Featured stories (featured.js) ──
const featured = require('./featured.js');
const FNOW = Date.parse('2026-12-13T12:00:00Z');
let fseq = 0;
function story(title, companies, opts) {
  opts = opts || {};
  return {
    company: companies[0], companies: companies, title: title, url: 'https://example.com/s/' + (++fseq),
    source: opts.source || 'The Business Journals', source_url: opts.host || 'https://www.bizjournals.com',
    published: new Date(FNOW - (opts.days == null ? 3 : opts.days) * 86400000).toISOString(),
    score: 100, why: opts.why || ['name:100%']
  };
}
const ECO = ['NC IDEA', 'The Pearl', config.scene.name];
const pick = (articles, ctx) => featured.selectFeatured(articles, Object.assign({ ecosystem: ECO, sceneName: config.scene.name, history: [] }, ctx || {}), config, FNOW);

test('feature score: profiles and local outlets lead; press releases, wires and bad news trail', () => {
  const profile = story('A Charlotte startup is calling the plays in global sports', ['FastBreak.ai'],
    { source: 'The Charlotte Ledger', host: 'https://www.thecharlotteledger.com', why: ['added-by-hand'] });
  const raise = story('Charlotte startup SetSale lands $2M to overhaul HVAC sales with AI', ['SetSale']);
  const pr = story('Dualboot Partners Announces AWS Generative AI Competency', ['Dualboot Partners'], { source: 'PR Newswire', host: 'https://www.prnewswire.com' });
  const all = [profile, raise, pr];
  const f = a => featured.featureScore(a, all, config, FNOW);
  assert.ok(f(profile).score > f(raise).score);
  assert.ok(f(raise).score > f(pr).score);
  assert.equal(f(profile).kind, 'profile');
  assert.equal(f(raise).kind, 'milestone');
  assert.ok(f(pr).score < config.featured.floor);
  assert.equal(f(story('Tradier Brokerage Inc. Data Breach', ['Tradier'])), null);
  assert.equal(f(story('Café serving made-to-order breakfast opens at The Pearl', ['The Pearl'])), null);
  assert.equal(f(story('Tradier Brokerage | Opening Bell 12-11-26', ['Tradier'])), null);
});

test('feature score: the same for three weeks, fading in week four, near zero after', () => {
  const at = days => featured.featureScore(story('Charlotte startup SetSale lands $2M', ['SetSale'], { days: days }), [], config, FNOW);
  assert.equal(at(1).score, at(20).score);
  assert.ok(at(25).score < at(20).score && at(25).score > at(29).score);
  assert.ok(at(29).score <= 5);
  assert.equal(at(29).quality, at(1).quality);
});

test('feature score: other outlets covering the same news add buzz', () => {
  const a = story('Lucid Bots raises $20M for window-washing drones', ['Lucid Bots'], { source: 'Business North Carolina', host: 'https://businessnc.com' });
  const b = story('Lucid Bots raises $20M to keep up with demand for its drones', ['Lucid Bots'], { source: 'TechCrunch', host: 'https://techcrunch.com' });
  const c = story('Charlotte startup Lucid Bots plots expansion after $20M raise', ['Lucid Bots']);
  const alone = featured.featureScore(a, [a], config, FNOW);
  const buzzing = featured.featureScore(a, [a, b, c], config, FNOW);
  assert.ok(buzzing.score > alone.score);
  assert.equal(buzzing.buzz, 3);
  // One badge for the news, on the best copy.
  const badges = featured.badges([a, b, c], config, FNOW);
  assert.equal(badges.size, 1);
  assert.equal(badges.get(a.url), 'buzzing');
  // The same company's news in different words, two days apart: still one badge.
  const d = story('LeanTaaS Acquires LookDeep Health to Expand iQueue Platform', ['LeanTaaS'], { days: 3 });
  const e = story('LeanTaaS expands iQueue into ambient intelligence with LookDeep acquisition', ['LeanTaaS'], { days: 1 });
  assert.equal(featured.badges([d, e], config, FNOW).size, 1);
});

test('featured: two startups from different companies, an ecosystem story, none reused', () => {
  const fb1 = story('A Charlotte startup is calling the plays in global sports', ['FastBreak.ai'], { why: ['added-by-hand'] });
  const fb2 = story('How FastBreak.ai is building the operating system for youth sports', ['FastBreak.ai']);
  const ss = story('Charlotte startup SetSale lands $2M to overhaul HVAC sales with AI', ['SetSale']);
  const scene = story('Charlotte fintech conference sells out again as 35 startups pitch investors', [config.scene.name]);
  const both = story('How The Pearl is turning Charlotte health startups into investor-ready companies', ['The Pearl', 'Skiptown']);
  const r = pick([fb1, fb2, ss, scene, both]);
  assert.equal(r.picks.startups.length, 2);
  assert.equal(r.picks.startups[0].url, fb1.url);
  const startupCompanies = r.picks.startups.map(a => a.companies.filter(c => ECO.indexOf(c) === -1)[0]);
  assert.equal(new Set(startupCompanies).size, 2, 'different companies when possible');
  assert.equal(r.picks.ecosystem.length, 1);
  assert.ok(r.picks.startups.every(a => a.url !== r.picks.ecosystem[0].url));
  // The log opens an entry for each pick.
  assert.equal(r.history.length, 3);
  assert.ok(r.history.every(h => h.to === null));
});

test('featured: the same company twice only when nothing else qualifies', () => {
  const fb1 = story('A Charlotte startup is calling the plays in global sports', ['FastBreak.ai'], { why: ['added-by-hand'] });
  const fb2 = story('How FastBreak.ai is building the operating system for youth sports', ['FastBreak.ai'], { days: 10 });
  const weak = story('Phoozy capsules keep your battery alive', ['Phoozy'], { source: 'Blog', host: 'https://blog.example' });
  const r = pick([fb1, fb2, weak]);
  assert.deepEqual(r.picks.startups.map(a => a.url), [fb1.url, fb2.url]);
  // ...but never two copies of the same news.
  const copy = story('A Charlotte startup is calling the plays in global sports!', ['FastBreak.ai']);
  assert.deepEqual(pick([fb1, copy]).picks.startups.map(a => a.url), [fb1.url]);
});

test('featured: a pick keeps its place unless clearly beaten, and the log closes it when it goes', () => {
  const held = story('Charlotte startup SetSale lands $2M to overhaul HVAC sales with AI', ['SetSale']);
  const close = story('Charlotte startup Botsi raises $1.5M', ['Botsi'], { days: 1 });
  const other = story('Charlotte vet startup Petfolk closes $40M funding round', ['Petfolk'], { days: 2 });
  const history = [{ view: 'startups', url: held.url, title: held.title, companies: ['SetSale'], from: '2026-12-10T12:00:00.000Z', to: null }];
  const one = Object.assign({}, config, { featured: Object.assign({}, config.featured, { slots: { startups: 1, ecosystem: 1 } }) });
  const sel = (arts, h) => featured.selectFeatured(arts, { ecosystem: ECO, sceneName: config.scene.name, history: h }, one, FNOW);
  assert.equal(sel([held, close], history).picks.startups[0].url, held.url);
  const profile = story('Inside Petfolk: how a Charlotte startup is rebuilding the vet visit', ['Petfolk'],
    { source: 'The Charlotte Ledger', host: 'https://www.thecharlotteledger.com', why: ['added-by-hand'] });
  const r = sel([held, other, profile], history);
  assert.equal(r.picks.startups[0].url, profile.url);
  const closed = r.history.find(h => h.url === held.url);
  assert.ok(closed.to, 'the old pick is closed in the log');
  assert.ok(r.history.find(h => h.url === profile.url && h.to === null));
});

test('featured: the log keeps each story\'s best feature score (before the age fade)', () => {
  const a = story('Charlotte startup SetSale lands $2M to overhaul HVAC sales with AI', ['SetSale']);
  const one = Object.assign({}, config, { featured: Object.assign({}, config.featured, { slots: { startups: 1, ecosystem: 1 } }) });
  const sel = h => featured.selectFeatured([a], { ecosystem: ECO, sceneName: config.scene.name, history: h }, one, FNOW);
  const quality = featured.featureScore(a, [a], one, FNOW).quality;
  assert.equal(sel([]).history[0].score, quality, 'a new entry records the score');
  const open = [{ view: 'startups', url: a.url, title: a.title, companies: ['SetSale'], from: '2026-12-10T12:00:00.000Z', to: null, score: quality + 20 }];
  assert.equal(sel(open).history[0].score, quality + 20, 'never lowered while featured');
  const old = [{ view: 'ecosystem', url: a.url, title: a.title, companies: ['SetSale'], from: '2026-12-01T12:00:00.000Z', to: '2026-12-05T12:00:00.000Z' }];
  assert.equal(sel(old).history.find(h => h.view === 'ecosystem').score, quality, 'an old entry without one is filled in');
});

test('featured: the log keeps features older than the rotation year', () => {
  const a = story('Charlotte startup SetSale lands $2M to overhaul HVAC sales with AI', ['SetSale']);
  const ancient = { view: 'startups', url: 'https://example.com/old', title: 'Old', companies: ['SetSale'],
    from: '2023-01-01T00:00:00.000Z', to: '2023-01-20T00:00:00.000Z', score: 70 };
  const r = featured.selectFeatured([a], { ecosystem: ECO, sceneName: config.scene.name, history: [ancient] }, config, FNOW);
  assert.ok(r.history.find(h => h.url === ancient.url), 'kept in the log');
  assert.equal(r.picks.startups[0].url, a.url, 'and does not count against the company');
});

test('featured: companies rotate (recently featured waits; three a year is the limit)', () => {
  const daysAgo = d => new Date(FNOW - d * 86400000).toISOString();
  const entry = (url, from, to) => ({ view: 'startups', url: url, title: 'x', companies: ['SetSale'], from: daysAgo(from), to: to == null ? null : daysAgo(to) });
  const ss = story('Charlotte startup SetSale lands $2M to overhaul HVAC sales with AI', ['SetSale']);
  const pf = story('Charlotte vet startup Petfolk closes $40M funding round', ['Petfolk'], { days: 4 });
  const one = Object.assign({}, config, { featured: Object.assign({}, config.featured, { slots: { startups: 1, ecosystem: 1 } }) });
  const sel = h => featured.selectFeatured([ss, pf], { ecosystem: ECO, history: h }, one, FNOW).picks.startups[0];
  assert.equal(sel([]).url, ss.url, 'equal scores: the newer story');
  assert.equal(sel([entry('https://e.com/old', 40, 20)]).url, pf.url, 'featured 20 days ago: someone else first');
  assert.equal(sel([entry('https://e.com/a', 300, 280), entry('https://e.com/b', 200, 180), entry('https://e.com/c', 120, 100)]).url, pf.url);
  assert.equal(featured.selectFeatured([ss], { ecosystem: ECO, history: [entry('https://e.com/a', 300, 280), entry('https://e.com/b', 200, 180), entry('https://e.com/c', 120, 100)] }, one, FNOW).picks.startups.length, 0, 'three this year: not again');
  assert.equal(sel([entry('https://e.com/a', 500, 480)]).url, ss.url, 'older than a year: forgotten');
});

test('featured: pins and blocks from the overrides file', () => {
  const ss = story('Charlotte startup SetSale lands $2M to overhaul HVAC sales with AI', ['SetSale']);
  const quiet = story('Joyntly adds a manager training module', ['Joyntly'], { source: 'Blog', host: 'https://blog.example' });
  const r = pick([ss, quiet], { overrides: { feature: [quiet.url], noFeature: ['SetSale lands'] } });
  assert.deepEqual(r.picks.startups.map(a => a.url), [quiet.url]);
});

test('featured: a pin features an old story for 30 days from the day it is first featured', () => {
  const old = story('Innovate Charlotte, LaunchCLT Join Forces To Strengthen Charlotte Ecosystem', ['NC IDEA'], { days: 76, source: 'GrepBeat', host: 'https://grepbeat.com' });
  const fresh = story('Charlotte fintech conference sells out again as 35 startups pitch investors', [config.scene.name]);
  const overrides = { feature: ['Join Forces To Strengthen Charlotte'] };
  const first = pick([old, fresh], { overrides: overrides });
  assert.deepEqual(first.picks.ecosystem.map(a => a.url), [old.url, fresh.url]);
  const since = days => [{ view: 'ecosystem', url: old.url, title: old.title, companies: old.companies, from: new Date(FNOW - days * 86400000).toISOString(), to: null }];
  assert.equal(pick([old, fresh], { overrides: overrides, history: since(20) }).picks.ecosystem[0].url, old.url);
  assert.ok(pick([old, fresh], { overrides: overrides, history: since(31) }).picks.ecosystem.every(a => a.url !== old.url), 'the pin has run its course');
});

test('archive: keeps every story with its scores, adds featured stints, forgets nothing', () => {
  const archive = require('./archive.js');
  const a = story('Charlotte startup SetSale lands $2M to overhaul HVAC sales with AI', ['SetSale']);
  const b = story('SetSale raises $2M for AI HVAC sales tools', ['SetSale'], { source: 'GrepBeat', host: 'https://grepbeat.com', days: 2 });
  const low = Object.assign(story('Path of Exile 2 hidden room', ['Path']), { score: 58 });
  const ctx = { showScore: config.showScore, ecosystem: ECO, fresh: new Set([a.url, b.url, low.url]),
    history: [{ view: 'startups', url: a.url, from: '2026-12-12T00:00:00.000Z', to: null }] };
  const one = archive.updateArchive(null, [a, b, low], ctx, config, FNOW);
  const sa = one.stories[a.url];
  assert.equal(sa.pulse_score, 100);
  assert.equal(sa.feature_kind, 'milestone');
  assert.deepEqual(sa.coverage, ['GrepBeat']);
  assert.deepEqual(sa.views, ['startups']);
  assert.equal(sa.featured.length, 1);
  assert.equal(one.stories[low.url].shown, false);
  // Next build: the story left the feed and the log; the archive keeps both.
  const later = FNOW + 40 * 86400000;
  const two = archive.updateArchive(one, [b], { showScore: config.showScore, ecosystem: ECO, fresh: new Set(), history: [] }, config, later);
  assert.ok(two.stories[a.url], 'kept after leaving the feed');
  assert.equal(two.stories[a.url].featured.length, 1);
  assert.equal(two.stories[a.url].last_in_feed, one.updated);
  assert.equal(two.stories[b.url].last_seen, one.stories[b.url].last_seen, 'not returned by this build');
  assert.ok(two.stories[b.url].feature_peak >= one.stories[b.url].feature_peak);
});

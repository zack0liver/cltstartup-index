// Run with:  node --test scripts/jobs/test.js
// fixtures/*.json are trimmed real responses from each hiring system's public feed.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const lib = require('./lib.js');

const fx = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name + '.json'), 'utf8'));
const NOW = Date.parse('2026-11-30T00:00:00Z');

test('each tested hiring system parses its real feed', () => {
  const gh = lib.SYSTEMS.greenhouse.parse(fx('greenhouse'), 'zinnia');
  assert.equal(gh.length, 3);
  assert.equal(gh[0].title, 'Associate II - Licensing');
  assert.match(gh[0].url, /^https:\/\/job-boards\.greenhouse\.io\/zinnia\/jobs\/\d+$/);
  assert.equal(gh[0].team, 'Insurance, Wealth, & Distribution');

  const lv = lib.SYSTEMS.lever.parse(fx('lever'), 'leantaas');
  assert.equal(lv.length, 2);
  assert.equal(lv[0].type, 'Full Time');
  assert.equal(lv[0].workplace, 'remote');
  assert.match(lv[0].posted, /^2026-/);

  const ab = lib.SYSTEMS.ashby.parse(fx('ashby'), 'old-well-labs');
  assert.equal(ab.length, 3);
  assert.ok(ab.some(j => j.title === 'General Interest'));

  const sr = lib.SYSTEMS.smartrecruiters.parse(fx('smartrecruiters'), 'ServiceNow');
  assert.equal(sr.length, 2);
  assert.match(sr[0].url, /^https:\/\/jobs\.smartrecruiters\.com\/ServiceNow\/\d+$/);
  assert.equal(sr[0].type, 'Full-time');
});

test('Rippling public job board API (Pet Screening, Petfolk; live 2026-12-20)', () => {
  const ps = lib.normalizeJobs(lib.SYSTEMS.rippling.parse(fx('rippling')['pet-screening-job-board'], 'pet-screening-job-board'), 'Pet Screening', 'rippling');
  assert.deepEqual(ps.map(j => j.title), ['Short Term Rental Account Executive']);
  assert.equal(ps[0].location, 'Mooresville, NC');
  assert.equal(ps[0].charlotte, true);          // Mooresville is in the Charlotte area
  assert.equal(ps[0].team, 'Sales');
  assert.equal(ps[0].key, 'rippling:918da39b-3066-42c9-9c33-9dc43c129e8f');   // same id as the board page gave
  assert.match(ps[0].url, /^https:\/\/ats\.rippling\.com\/pet-screening-job-board\/jobs\//);
  assert.equal(lib.SYSTEMS.rippling.feed('petfolk'), 'https://api.rippling.com/platform/api/ats/v1/board/petfolk/jobs');
  // Petfolk: names come with stray spaces; clinicians are left out as on-site roles.
  const dropped = [];
  const pf = lib.normalizeJobs(lib.SYSTEMS.rippling.parse(fx('rippling').petfolk, 'petfolk'), 'Petfolk', 'rippling', dropped);
  assert.deepEqual(pf.map(j => j.title + ' | ' + j.location), ['Veterinary Business Partner | Houston, TX']);
  assert.equal(pf[0].charlotte, false);         // left out by Petfolk's localOnly in the feed
  assert.equal(dropped.length, 2);
  // Vet students' clinic externships and clinic assistant managers are on-site roles too.
  assert.equal(lib.onSiteReason('Veterinary Student Externship'), 'clinician');
  assert.equal(lib.onSiteReason('Veterinary Assistant Business Manager'), 'clinician');
  assert.equal(lib.onSiteReason('Veterinary Business Partner'), '');
  assert.deepEqual(lib.findBoards('<a href="https://ats.rippling.com/pet-screening-job-board/jobs">Jobs</a>'),
    [{ ats: 'rippling', slug: 'pet-screening-job-board' }]);
});

test('YC company job pages (Craftwork, live 2026-11-30)', () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'yc.html'), 'utf8');
  const jobs = lib.normalizeJobs(lib.SYSTEMS.yc.parse(html, 'craftwork'), 'Craftwork', 'yc');
  assert.deepEqual(jobs.map(j => j.title).sort(), ['Brand Design Intern', 'Head of Marketing']);
  const intern = jobs.find(j => j.title === 'Brand Design Intern');
  assert.equal(intern.type, 'Internship');
  assert.equal(intern.charlotte, true);
  assert.match(intern.url, /^https:\/\/www\.ycombinator\.com\/companies\/craftwork\/jobs\//);
  assert.deepEqual(lib.findBoards('<a href="https://www.ycombinator.com/companies/craftwork">YC</a>'), [{ ats: 'yc', slug: 'craftwork' }]);
});

test('ADP boards are found from the careers link and an empty board reads as no jobs (Passport, live 2026-11-30)', () => {
  const link = 'https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=d23cef2c-fce4-4674-b862-6dab50ccc850&ccId=19000101_000001&lang=en_US';
  assert.deepEqual(lib.findBoards('<a href="' + link + '">Open roles</a>'), [{ ats: 'adp', slug: 'd23cef2c-fce4-4674-b862-6dab50ccc850' }]);
  assert.deepEqual(lib.SYSTEMS.adp.parse(fx('adp-empty')), []);
});

test('normalizeJobs drops general applications and sorts place, type and team', () => {
  const jobs = lib.normalizeJobs(lib.SYSTEMS.ashby.parse(fx('ashby')), 'Old Well Labs', 'ashby');
  assert.deepEqual(jobs.map(j => j.title).sort(), ['Senior Software Engineer, Data', 'Senior Software Engineer, Product']);
  const data = jobs.find(j => j.title.endsWith('Data'));
  assert.equal(data.charlotte, true);
  assert.equal(data.team, 'Engineering');
  assert.equal(data.type, 'Full-time');
  assert.equal(data.key, 'ashby:' + fx('ashby').jobs.find(j => j.title.endsWith('Data')).id);

  const remote = lib.normalizeJobs([{ id: 1, title: 'Account Executive', url: 'u', locations: ['United States'], workplace: 'Remote', team: 'Sales', type: 'FullTime' }], 'X', 'ashby')[0];
  assert.equal(remote.location, 'Remote · United States');
  assert.equal(remote.remote, true);
  assert.equal(remote.charlotte, false);
  assert.equal(remote.team, 'Sales');
});

test('general-application postings are recognised', () => {
  ['General Interest', 'General Application', "Don't see a role? Apply here", 'Join our Talent Community', 'Future Opportunities']
    .forEach(t => assert.ok(lib.GENERAL_APPLICATION.test(t), t));
  ['General Manager', 'Talent Acquisition Partner', 'Senior Software Engineer']
    .forEach(t => assert.ok(!lib.GENERAL_APPLICATION.test(t), t));
});

test('placeOf knows the Charlotte area and remote roles', () => {
  assert.deepEqual(lib.placeOf({ locations: ['Fort Mill, SC'] }), { charlotte: true, remote: false });
  assert.deepEqual(lib.placeOf({ locations: ['Charlotte, NC', 'Remote (US)'] }), { charlotte: true, remote: true });
  assert.deepEqual(lib.placeOf({ locations: ['Atlanta, GA'], workplace: 'Hybrid' }), { charlotte: false, remote: false });
  assert.deepEqual(lib.placeOf({ locations: ['Europe'], workplace: 'remote' }), { charlotte: false, remote: true });
  assert.deepEqual(lib.placeOf({ locations: ['Virtual'] }), { charlotte: false, remote: true });
});

test('typeOf and teamOf map the many spellings onto a few buckets', () => {
  assert.equal(lib.typeOf('FullTime'), 'Full-time');
  assert.equal(lib.typeOf('Full Time'), 'Full-time');
  assert.equal(lib.typeOf('permanent'), 'Full-time');
  assert.equal(lib.typeOf('Intern'), 'Internship');
  assert.equal(lib.typeOf('Contractor'), 'Contract');
  assert.equal(lib.teamOf({ team: 'Customer Success', title: 'Senior Process Optimization Specialist' }), 'Customer');
  assert.equal(lib.teamOf({ team: '', title: 'Director of FP&A' }), 'Finance & People');
  assert.equal(lib.teamOf({ team: '', title: 'Chief of Staff' }), 'Other');
  assert.equal(lib.teamOf({ team: '', title: 'Executive Assistant' }), 'Finance & People');
  assert.equal(lib.teamOf({ team: '', title: 'Staff Accountant' }), 'Finance & People');
  assert.equal(lib.teamOf({ team: '', title: 'Dog Daycare Attendant' }), 'Operations');
  assert.equal(lib.teamOf({ team: '', title: 'Dog Bather' }), 'Operations');
  assert.equal(lib.teamOf({ team: '', title: 'Marketing Associate' }), 'Marketing');
});

test('findBoards recognises board links and embeds on a company site', () => {
  const html = `
    <a href="https://boards.greenhouse.io/acme">Jobs</a>
    <script src="https://boards.greenhouse.io/embed/job_board/js?for=acmeco"></script>
    <iframe src="https://jobs.ashbyhq.com/acme-labs/embed?version=2"></iframe>
    <a href="https:\\/\\/jobs.lever.co\\/acme">escaped in JSON</a>
    <a href="https://apply.workable.com/acme/">Workable</a>
    <a href="https://acme.bamboohr.com/careers">BambooHR</a>
    <a href="https://ats.rippling.com/acme/jobs">Rippling</a>
    <a href="https://app.dover.com/jobs/acme">Dover</a>
    <a href="https://boards.greenhouse.io/embed/job_board">not a board</a>`;
  const found = lib.findBoards(html);
  const ids = found.map(b => b.ats + ':' + (b.slug || b.url));
  ['greenhouse:acme', 'greenhouse:acmeco', 'ashby:acme-labs', 'lever:acme', 'workable:acme', 'bamboohr:acme', 'rippling:acme']
    .forEach(x => assert.ok(ids.includes(x), x + ' in ' + ids.join(', ')));
  assert.ok(ids.includes('link:https://app.dover.com/jobs/acme'));   // recognised, not readable
  assert.ok(!ids.some(x => /:embed$|:job_board$/.test(x)));
});

test('findCareersLinks keeps same-site careers pages, best first', () => {
  const html = `<a href="/about">About</a><a href="/join-us">Join us</a><a href="https://acme.com/careers">Careers</a>
    <a href="https://twitter.com/acme/jobs">Twitter</a><a href="mailto:jobs@acme.com">Email</a>`;
  assert.deepEqual(lib.findCareersLinks(html, 'https://acme.com/'), ['https://acme.com/careers', 'https://acme.com/join-us']);
});

test('findCareersLinks ignores lookalikes found on the first live run', () => {
  const html = `<a href="/articles/path-joins-nvidia-inception">Path joins NVIDIA Inception</a>
    <a href="/features/jobboard">Job board</a><a href="/subscribe">Join</a><a href="/vendors/apply">Apply</a>
    <a href="/company/careers/">Careers</a><a href="/about">We're hiring</a>`;
  assert.deepEqual(lib.findCareersLinks(html, 'https://acme.com/'), ['https://acme.com/company/careers/', 'https://acme.com/about']);
});

test('looksLikeCareersPage rejects soft 404s, the home page again, and unrelated pages', () => {
  const home = '<title>Acme</title><h1>Software for landlords</h1>';
  assert.ok(lib.looksLikeCareersPage('<title>Careers | Acme</title>', home));
  assert.ok(lib.looksLikeCareersPage('<title>Acme</title><h2>Join our team</h2>', home));
  assert.ok(!lib.looksLikeCareersPage(home, home));
  assert.ok(!lib.looksLikeCareersPage('<title>Page not found | Acme</title><h1>Careers</h1>', home));
  assert.ok(!lib.looksLikeCareersPage('<title>Partner with Acme</title><h1>Work with our accelerator</h1>', home));
});

test('a plain careers page: job links under it, then each job page (Tradier, live 2026-11-30)', () => {
  const page = fs.readFileSync(path.join(__dirname, 'fixtures', 'site-careers.html'), 'utf8');
  const links = lib.findJobPageLinks(page, 'https://tradier.com/company/careers');
  assert.deepEqual(links, [{
    url: 'https://tradier.com/company/careers/customer-service-representative-bilingual',
    title: 'Customer Service Representative - English/Spanish Bilingual'
  }]);   // "Benefits" under the same path, and the careers link itself, are left out
  assert.ok(lib.looksLikeCareersPage(page, '<title>Tradier</title>'));

  const detail = fs.readFileSync(path.join(__dirname, 'fixtures', 'site-job.html'), 'utf8');
  const job = lib.normalizeJobs([lib.parseJobDetail(detail, links[0].url)], 'Tradier', 'site')[0];
  assert.equal(job.title, 'Customer Service Representative - English/Spanish Bilingual');
  assert.equal(job.location, 'Charlotte, NC');
  assert.equal(job.charlotte, true);
  assert.equal(job.team, 'Customer');
});

test('a job page with type and a bare country under the heading (Botsplash, live 2026-11-30)', () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'site-job-2.html'), 'utf8');
  const job = lib.normalizeJobs([lib.parseJobDetail(html, 'https://www.botsplash.com/jobs/security-analyst')], 'Botsplash', 'site')[0];
  assert.equal(job.title, 'Security Analyst');
  assert.equal(job.location, 'Nepal');               // not "Charlotte, NC" from the company blurb below
  assert.equal(job.type, 'Full-time');
  assert.equal(job.charlotte, false);

  const clt = lib.parseJobDetail('<h1>Client Success Associate</h1><div><div>Full time</div><div>US - Charlotte</div></div>' +
    '<div>Candidates must be willing to work in the United States. This opportunity is for Full-time, onsite employment only.</div><h3>Job Description</h3>', 'u');
  assert.deepEqual(clt.locations, ['US - Charlotte']);
  assert.equal(lib.normalizeJobs([clt], 'Botsplash', 'site')[0].charlotte, true);
});

test('a header line holding workplace, type and pay at once (CLT Startup House, live 2026-11-30)', () => {
  const html = '<h1>Community Engagement Manager.</h1><p>On-site Full-time · W-2 $50–70</p><h2>About the role</h2>';
  const job = lib.normalizeJobs([lib.parseJobDetail(html, 'https://cltstartuphouse.com/careers/community-manager.html')], 'CLT Startup House', 'site')[0];
  assert.equal(job.title, 'Community Engagement Manager');
  assert.equal(job.location, 'Charlotte area (on-site)');
  assert.equal(job.charlotte, true);
  assert.equal(job.remote, false);
  assert.equal(job.type, 'Full-time');

  const remote = lib.normalizeJobs([lib.parseJobDetail('<h1>Engineer</h1><p>Remote · Contract</p><h2>x</h2>', 'u')], 'X', 'site')[0];
  assert.equal(remote.remote, true);
  assert.equal(remote.type, 'Contract');
});

test('findJobPageLinks also accepts /jobs/<role> paths but not navigation words', () => {
  const html = '<a href="/jobs/dog-groomer">Dog Groomer</a><a href="/jobs/benefits">Benefits</a>' +
    '<a href="/careers/life-at-acme">Life at Acme</a><a href="https://other.com/jobs/engineer">Engineer</a>';
  assert.deepEqual(lib.findJobPageLinks(html, 'https://acme.com/careers').map(l => l.title), ['Dog Groomer']);
});

test('parseJsonLdJobs reads schema.org job postings from a careers page', () => {
  const html = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
    {"@type":"Organization","name":"Acme"},
    {"@type":"JobPosting","title":"Operations Coordinator","url":"https://acme.com/careers/12","datePosted":"2026-11-01",
     "employmentType":"PART_TIME","jobLocation":{"@type":"Place","address":{"addressLocality":"Charlotte","addressRegion":"NC"}}}]}
  </script><script type="application/ld+json">not json</script>`;
  const jobs = lib.normalizeJobs(lib.parseJsonLdJobs(html, 'https://acme.com/careers'), 'Acme', 'page');
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].title, 'Operations Coordinator');
  assert.equal(jobs[0].location, 'Charlotte, NC');
  assert.equal(jobs[0].type, 'Part-time');
  assert.equal(jobs[0].charlotte, true);
});

test('mergeJobs keeps first_seen, drops filled roles, and holds a failed board', () => {
  const day = d => new Date(NOW - d * 86400000).toISOString();
  const previous = [
    { key: 'a:1', company: 'A', title: 'Still open', first_seen: day(20) },
    { key: 'a:2', company: 'A', title: 'Filled', first_seen: day(30) },
    { key: 'b:1', company: 'B', title: 'Board down today', first_seen: day(5) }
  ];
  const fresh = [{ key: 'a:1', company: 'A', title: 'Still open' }, { key: 'a:3', company: 'A', title: 'New' }];
  const out = lib.mergeJobs(fresh, previous, ['B'], NOW);
  assert.deepEqual(out.map(j => j.key), ['a:3', 'b:1', 'a:1']);
  assert.equal(out.find(j => j.key === 'a:1').first_seen, day(20));
  assert.equal(out.find(j => j.key === 'a:3').first_seen, new Date(NOW).toISOString());
});

test('updateHistory records a daily count per company and trims old days', () => {
  const h = lib.updateHistory({ '2026-01-01': { A: 1 }, '2026-11-29': { A: 2 } }, [{ company: 'A' }, { company: 'A' }, { company: 'B' }], NOW, 2);
  assert.deepEqual(h, { '2026-11-29': { A: 2 }, '2026-11-30': { A: 2, B: 1 } });
});

test('single-role careers page (PairPEO): badges above the title, and nothing once the role is gone', () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'single-job-page.html'), 'utf8');
  const jobs = lib.normalizeJobs(lib.parseSingleJobPage(html, 'https://careers.pairpeo.com/'), 'PairPEO', 'site');
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].title, 'Sales / Growth Representative');
  assert.equal(jobs[0].location, 'Charlotte, NC');
  assert.equal(jobs[0].type, 'Full-time');
  assert.equal(jobs[0].charlotte, true);
  assert.deepEqual(lib.parseSingleJobPage('<h1>Careers</h1><p>No openings right now.</p>', 'u'), []);
  assert.deepEqual(lib.parseSingleJobPage('<h1>Sales Representative</h1><p>Position filled.</p>', 'u'), []);
});

test('Gem reader: public job board API (live response, 2026-12-04)', () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'gem.json'), 'utf8'));
  const jobs = lib.SYSTEMS.gem.parse(data, 'gem');
  assert.equal(jobs.length, 1);
  assert.deepEqual([jobs[0].title, jobs[0].team, jobs[0].type, jobs[0].workplace], ['Engineering Manager (AI Products)', 'Engineering', 'full-time', 'Hybrid']);
  assert.deepEqual(jobs[0].locations, ['San Francisco, United States']);   // office and location named once
  assert.match(jobs[0].url, /^https:\/\/jobs\.gem\.com\/gem\//);
  assert.deepEqual(lib.findBoards('<a href="https://jobs.gem.com/acme">Open roles</a>'), [{ ats: 'gem', slug: 'acme' }]);
});

test('Teamtailor reader: the career site\'s jobs.rss (live response, 2026-12-04)', () => {
  const xml = fs.readFileSync(path.join(__dirname, 'fixtures', 'teamtailor.rss'), 'utf8');
  const jobs = lib.SYSTEMS.teamtailor.parse(xml, 'career');
  assert.equal(jobs.length, 4);
  assert.deepEqual(jobs[1].locations, ['København, Denmark', 'Stockholm, Sweden']);
  assert.equal(jobs[0].team, 'Sales');
  assert.equal(jobs[0].workplace, 'Hybrid');
  assert.equal(jobs[0].posted, '2026-12-04T21:43:09.000Z');
  assert.ok(jobs.every(j => /^https:\/\/career\.teamtailor\.com\/jobs\//.test(j.url) && j.title && j.id));
  // A company's board is found; Teamtailor's own app, script and asset hosts are not boards.
  assert.deepEqual(lib.findBoards('<a href="https://acme.teamtailor.com/jobs">Jobs</a>' +
    '<script src="https://scripts.teamtailor.com/x.js"></script> https://app.teamtailor.com/login'),
    [{ ats: 'teamtailor', slug: 'acme' }]);
});

test('ENH-030: storefront and hands-on clinical jobs are left out, clinical leadership is not', () => {
  const out = {
    'Dog Bather': 'storefront', 'Full Time Groomer': 'storefront', 'Overnight Cleaning Position': 'storefront',
    'Full Time Route Delivery Driver': 'storefront', 'LaundroLab Store Manager - South Charlotte': 'storefront',
    'Customer Service Attendant (South Charlotte)': 'storefront',
    'Associate Veterinarian': 'clinician', 'Registered Nurse': 'clinician', 'Veterinary Technician': 'clinician'
  };
  const kept = ['Chief Clinical Officer', 'Medical Director', 'VP of Veterinary Medicine', 'Head of Clinical Operations',
    'Senior Clinical Workflow Implementation Manager', 'Nurse Informatics Product Manager', 'Pet Care Product Manager',
    'Vets Program Manager', 'Software Engineer, Device Drivers', 'Field Marketing Manager',
    'Customer Service Representative - English/Spanish Bilingual'];
  Object.keys(out).forEach(t => assert.equal(lib.onSiteReason(t), out[t], t));
  kept.forEach(t => assert.equal(lib.onSiteReason(t), '', t));
  const dropped = [];
  const jobs = lib.normalizeJobs([
    { id: 1, title: 'Dog Bather', url: 'u1', locations: ['Charlotte, NC'] },
    { id: 2, title: 'Field Marketing Manager', url: 'u2', locations: ['Charlotte, NC'] }
  ], 'Skiptown', 'breezy', dropped);
  assert.deepEqual(jobs.map(j => j.title), ['Field Marketing Manager']);
  assert.deepEqual(dropped, [{ company: 'Skiptown', title: 'Dog Bather', reason: 'storefront' }]);
});

test('tooOld: posted more than maxAgeDays ago; undated roles and no limit never count', () => {
  const now = Date.parse('2026-12-08T00:00:00Z');
  assert.equal(lib.tooOld({ posted: '2026-02-23T00:00:00Z' }, 180, now), true);
  assert.equal(lib.tooOld({ posted: '2026-07-02T00:00:00Z' }, 180, now), false);
  assert.equal(lib.tooOld({ posted: '' }, 180, now), false);
  assert.equal(lib.tooOld({ posted: '2015-08-20T00:00:00Z' }, 0, now), false);
});

test('careers page that lists roles but links out to Wellfound (Tada AI, live page 2026-12-20)', () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'listing-careers.html'), 'utf8');
  const raw = lib.findListedRoles(html, 'https://tadatoday.ai/careers');
  // Desktop and mobile copies of each card count once; two roles sharing one link stay two.
  assert.deepEqual(raw.map(j => j.title), ['GTM - Sales', 'Enterprise Account Executive', 'Mid-Level Software Engineer']);
  const jobs = lib.normalizeJobs(raw, 'Tada AI', 'listing');
  assert.equal(jobs.length, 3);
  assert.equal(jobs[0].url, 'https://wellfound.com/jobs/5183840-account-executive');
  assert.equal(jobs[1].url, jobs[0].url);
  assert.notEqual(jobs[1].key, jobs[0].key);
  assert.equal(jobs[2].key, 'listing:https://tadatoday.ai/careers#mid-level-software-engineer');
  assert.equal(jobs[2].location, 'Charlotte (NC)');
  assert.equal(jobs[2].charlotte, true);
  assert.equal(jobs[2].team, 'Engineering');
  assert.equal(jobs[0].team, 'Sales');
  // Company-level board links, navigation and social links are not roles.
  assert.deepEqual(lib.findListedRoles('<a href="https://wellfound.com/company/tada">Careers</a>' +
    '<a href="https://www.linkedin.com/company/tadaai/">LinkedIn</a><a href="https://wellfound.com/jobs/1-x">Apply now</a>', 'u'), []);
  assert.equal(lib.findListedRoles('<a href="https://www.linkedin.com/jobs/view/42"><h3>Data Analyst</h3><p>Remote</p><p>Full-time</p></a>', 'u')[0].type, 'Full-time');
});

test('careers page with role cards and "Read more" links, and labelled rows on the role page (Wellzesta, 2026-12-20)', () => {
  const page = fs.readFileSync(path.join(__dirname, 'fixtures', 'site-careers-cards.html'), 'utf8');
  assert.deepEqual(lib.findJobPageLinks(page, 'https://www.wellzesta.com/careers'),
    [{ url: 'https://www.wellzesta.com/career-marketing-manager', title: 'Marketing Manager' }]);
  const d = lib.parseJobDetail(fs.readFileSync(path.join(__dirname, 'fixtures', 'site-job-labelled.html'), 'utf8'),
    'https://www.wellzesta.com/career-marketing-manager');
  assert.equal(d.title, 'Marketing Manager');
  assert.deepEqual(d.locations, ['Greenville, SC']);
  assert.equal(d.type, 'Full-time');
  // Top-level pages that only start like careers pages are not roles.
  assert.deepEqual(lib.findJobPageLinks('<a href="/careers-benefits"><h3>Benefits</h3></a><a href="/about">Read more</a>', 'https://x.com/careers'), []);
});

test('careers cards with bare icon links, and a card hidden on every screen size (Left Main REI, 2026-12-20)', () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'listing-careers-icons.html'), 'utf8');
  const listed = lib.findListedRoles(html, 'https://leftmainrei.co/careers/');
  assert.equal(listed.length, 1);
  assert.equal(listed[0].title, 'Sales Development Representative');
  assert.equal(listed[0].url, 'https://www.indeed.com/job/sales-development-representative-7115002c75f7daa6');
  const jobs = lib.normalizeJobs(listed, 'Left Main REI', 'listing');
  assert.equal(jobs[0].location, 'Remote');
  assert.equal(jobs[0].remote, true);
  assert.equal(jobs[0].type, 'Full-time');
  // "Product Communications Manager" links to a page of its own, but its card is hidden everywhere.
  assert.deepEqual(lib.findJobPageLinks(html, 'https://leftmainrei.co/careers/'), []);
  assert.equal(lib.findJobPageLinks(html.replace(/elementor-hidden-mobile/g, ''), 'https://leftmainrei.co/careers/')[0].title, 'Product Communications Manager');
});

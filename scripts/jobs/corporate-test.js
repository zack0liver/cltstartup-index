// Run with:  node --test scripts/jobs/corporate-test.js
// Fixtures are trimmed live responses from the 2026-11-30 survey (CORPORATE-JOBS-PLAN.md),
// and corporate-titles.json holds every Charlotte-area title the survey saw.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const corp = require('./corporate.js');

const fx = f => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
const NOW = Date.parse('2026-11-30T00:00:00Z');

test('roleOf: the key roles, by title', () => {
  const cases = {
    'Forward Deployed Engineer': 'Solutions & Forward-Deployed',
    'Staff, Technical Account Manager: IDX Customer Success': 'Solutions & Forward-Deployed',
    'Digital Solution Engineering': 'Solutions & Forward-Deployed',
    'AI Agent Engineer': 'Data & AI',
    'Senior Data Scientist': 'Data & AI',
    'Fraud Red Team, Staff Security Engineer': 'Security',
    'Lead Security Engineer, IAM (Workforce Authentication)': 'Security',
    'Product Manager, OMS Warehouse Fulfillment': 'Product',
    'Senior Manager,  Digital Product Management-Vehicle Transaction Platform': 'Product',
    'Staff Technical Program Manager': 'Technical Program Management',
    'Agile Project Manager': 'Technical Program Management',
    'Senior Customer Experience Program Manager': 'Customer Success',
    'Technical Support Engineer': 'Customer Success',
    'Software Engineer - Full Stack': 'Software Engineering',
    'Software Engineer 2 - Mid Market': 'Software Engineering',
    'Sr. DevOps Engineer': 'Software Engineering',
    'Front End Developer (With an Eye for Design)': 'Software Engineering',
    'Manager, Software Engineering': 'Software Engineering'
  };
  Object.keys(cases).forEach(t => assert.equal(corp.roleOf(t), cases[t], t));
});

test('roleOf: leadership, vehicle engineering, IT business systems and non-tech stay out', () => {
  ['Director, Software Engineering', 'VP, Technology - AI', 'Director, Product Management - Search and Category Experience',
   'ADAS Calibration and Validation Engineer', 'Lead Engineer - Vehicle SW Package + SW Builds',
   'Senior Specialist, Product Management – E/E Architecture, Features & Requirements Management',
   'Sr. Specialist – Security & FuSa. Integration', 'System Engineer, Infotainment Systems',
   'Salesforce - Staff Engineer', 'Sr. IT Business Partner',
   'Principal Product Marketing Manager, Emerging Mid Market Platform', 'Senior Revenue Accountant',
   'Intern, Legal', 'General Counsel']
    .forEach(t => assert.equal(corp.roleOf(t), '', t));
});

test('roleOf over every surveyed title keeps roughly the expected share', () => {
  const titles = JSON.parse(fx('corporate-titles.json'));
  const kept = titles.filter(x => corp.roleOf(x.title));
  assert.equal(titles.length, 232);
  assert.ok(kept.length >= 50 && kept.length <= 70, 'kept ' + kept.length);
  // Every kept Scout Motors role is software, data, product or program work, not vehicle hardware.
  kept.filter(x => /Scout/.test(x.employer)).forEach(x => assert.ok(!/\b(adas|cae|e\/e|ecu|infotainment|calibration)\b/i.test(x.title), x.title));
});

test('Workday reader (Lowe\'s): URL, posted date and location', () => {
  const data = JSON.parse(fx('workday.json'));
  const src = { host: 'lowes.wd5.myworkdayjobs.com', tenant: 'lowes', site: 'LWS_External_CS', facets: { locationMainGroup: ['x'] } };
  const req = corp.READERS.workday.requests(src, 1);
  assert.equal(req.url, 'https://lowes.wd5.myworkdayjobs.com/wday/cxs/lowes/LWS_External_CS/jobs');
  assert.equal(JSON.parse(req.body).offset, 20);
  const jobs = corp.READERS.workday.parse(data, src, NOW);
  const fs_ = jobs.find(j => j.title === 'Software Engineer - Full Stack');
  assert.equal(fs_.url, 'https://lowes.wd5.myworkdayjobs.com/en-US/LWS_External_CS/job/Lowes-Charlotte-Technology-Hub-3505/Software-Engineer---Full-Stack_JR-02684821');
  assert.equal(fs_.posted.slice(0, 10), '2026-11-24');   // "Posted 6 Days Ago"
  assert.equal(corp.workdayPosted('Posted 30+ Days Ago', NOW).slice(0, 10), '2026-10-31');
  // The fixture is an unfiltered search: Bengaluru roles are dropped by location.
  const kept = corp.selectJobs(corp.READERS.workday.parse(data, Object.assign({}, src, { facets: {} }), NOW), "Lowe's", 25);
  assert.ok(kept.length >= 2);
  assert.ok(kept.every(j => /Charlotte|Mooresville/.test(j.location)), kept.map(j => j.location).join(','));
});

test('Phenom reader (Lowe\'s): category page paging, Charlotte roles only', () => {
  const html = fx('phenom.html');
  const src = { categoryUrl: 'https://talent.lowes.com/us/en/c/technology-jobs' };
  assert.equal(corp.READERS.phenom.requests(src, 0).url, 'https://talent.lowes.com/us/en/c/technology-jobs');
  assert.equal(corp.READERS.phenom.requests(src, 1).url, 'https://talent.lowes.com/us/en/c/technology-jobs?from=10&s=1');
  assert.equal(corp.READERS.phenom.more(html, 1), false);   // 19 total: two pages
  assert.equal(corp.READERS.phenom.more(html, 0), true);
  const jobs = corp.selectJobs(corp.READERS.phenom.parse(html, src), "Lowe's", 25);
  assert.ok(jobs.some(j => j.title === 'Lead AI Engineer - AI Platform' && j.role === 'Data & AI'));
  assert.ok(jobs.some(j => j.title === 'Sr Network Security Engineer' && j.role === 'Security'));
  assert.ok(!jobs.some(j => /Kirkland|Winston/.test(j.location)), jobs.map(j => j.location).join(','));
  jobs.forEach(j => assert.match(j.url, /^https:\/\/lowes\.wd5\.myworkdayjobs\.com\/LWS_External_CS\/job\/.+_JR-\d+(-\d+)?$/));
});

test('Eightfold reader (Microsoft): keeps roles listing Charlotte among several cities', () => {
  const data = JSON.parse(fx('eightfold.json'));
  const src = { host: 'apply.careers.microsoft.com', domain: 'microsoft.com', location: 'Charlotte, North Carolina, United States' };
  assert.match(corp.READERS.eightfold.requests(src, 1).url, /start=50&num=50$/);
  const jobs = corp.selectJobs(corp.READERS.eightfold.parse(data, src), 'Microsoft', 25);
  assert.ok(jobs.length >= 1);
  jobs.forEach(j => {
    assert.match(j.url, /^https:\/\/apply\.careers\.microsoft\.com\/careers\/job\/\d+$/);
    assert.match(j.location, /Charlotte/);
  });
});

test('Radancy reader (Intuit): one location-id search, all results in the area', () => {
  const data = JSON.parse(fx('radancy.json'));
  const src = { host: 'jobs.intuit.com', orgId: '27595', location: 'Charlotte, NC', lat: 35.22709, lon: -80.84313,
    locationPath: '6252001-4482348-4478884-4460243' };
  const req = corp.READERS.radancy.requests(src, 0);
  assert.match(req.url, /^https:\/\/jobs\.intuit\.com\/search-jobs\/results\?/);
  assert.match(req.url, /LocationPath=6252001-4482348-4478884-4460243/);
  assert.match(req.url, /RecordsPerPage=100/);
  assert.equal(req.headers['X-Requested-With'], 'XMLHttpRequest');
  const raw = corp.READERS.radancy.parse(data, src);
  assert.equal(raw.length, 12);
  assert.ok(raw.every(j => /^https:\/\/jobs\.intuit\.com\/job\//.test(j.url) && j.inArea));
  assert.ok(raw.every(j => /Multiple Locations|Charlotte/.test(j.locations[0])), raw.map(j => j.locations[0]).join(','));
  assert.equal(corp.READERS.radancy.more(data, 0), false);   // "50 jobs found": one request is enough
});

test('a multi-city role shows its Charlotte location', () => {
  const out = corp.selectJobs([{ id: 1, title: 'Sr. DevOps Engineer', url: 'u',
    locations: ['Blythewood, South Carolina, United States; Charlotte, North Carolina, United States'] }], 'Scout Motors', 25);
  assert.equal(out[0].location, 'Charlotte, North Carolina, United States');
});

test('selectJobs: Charlotte area only, key roles only, newest first, capped', () => {
  const raw = [
    { id: 1, title: 'Senior Software Engineer', url: 'u1', locations: ['Charlotte, NC'], posted: '2026-11-01' },
    { id: 2, title: 'Senior Software Engineer', url: 'u2', locations: ['Seattle, WA'], posted: '2026-11-20' },
    { id: 3, title: 'Product Manager', url: 'u3', locations: ['Multiple Locations'], posted: '', inArea: true },
    { id: 4, title: 'General Counsel', url: 'u4', locations: ['Charlotte, NC'], posted: '2026-11-25' },
    { id: 5, title: 'Data Engineer', url: 'u5', locations: ['Remote; Charlotte, NC'], posted: '2026-11-10' }
  ];
  const out = corp.selectJobs(raw, 'X', 25);
  assert.deepEqual(out.map(j => j.title), ['Data Engineer', 'Senior Software Engineer', 'Product Manager']);
  assert.equal(out[0].role, 'Data & AI');
  assert.equal(corp.selectJobs(raw, 'X', 1).length, 1);
});

test('Phenom search reader (Lowe\'s): several categories and cities per request, 100 at a time', () => {
  const data = JSON.parse(fx('phenomsearch.json'));
  const src = { host: 'talent.lowes.com', filters: { category: ['Corporate', 'Technology'], city: ['Charlotte', 'Mooresville'] } };
  const req = corp.READERS.phenomsearch.requests(src, 1);
  assert.equal(req.url, 'https://talent.lowes.com/widgets');
  const body = JSON.parse(req.body);
  assert.equal(body.from, 100);
  assert.equal(body.size, 100);
  assert.deepEqual(body.selected_fields, src.filters);
  assert.equal(corp.READERS.phenomsearch.more(data, 0), true);    // 166 total
  assert.equal(corp.READERS.phenomsearch.more(data, 1), false);
  const jobs = corp.selectJobs(corp.READERS.phenomsearch.parse(data), "Lowe's", 25);
  assert.ok(jobs.some(j => j.title === 'Software Engineer - Full Stack' && j.role === 'Software Engineering'));
  assert.ok(jobs.some(j => /Digital Product Management/.test(j.title) && j.role === 'Product'));
  assert.ok(!jobs.some(j => j.title === 'Construction Manager'));
  jobs.forEach(j => assert.match(j.url, /^https:\/\/lowes\.wd5\.myworkdayjobs\.com\//));
});

test('roleOf: "Cybersecurity" counts as Security', () => {
  assert.equal(corp.roleOf('Lead Analyst, Cybersecurity Operations Incident Response'), 'Security');
  assert.equal(corp.roleOf('Sr Manager, Cybersecurity Incident Management'), 'Security');
});

test('m-cloud reader (Vanguard): every role read, Charlotte found among extra locations, other states out', () => {
  const data = JSON.parse(fx('mcloud.json'));
  const src = { org: 'companies/fbd5ce04-22d1-4aae-90dc-0282e45ee06f' };
  assert.match(corp.READERS.mcloud.requests(src, 2).url, /companyName=companies%2Ffbd5ce04-22d1-4aae-90dc-0282e45ee06f&query=&pageSize=100&offset=200$/);
  assert.equal(corp.READERS.mcloud.more(data, 2), true);    // 311 roles: four requests
  assert.equal(corp.READERS.mcloud.more(data, 3), false);
  const jobs = corp.selectJobs(corp.READERS.mcloud.parse(data), 'Vanguard', 25);
  const ds = jobs.find(j => j.title === 'Data Scientist');
  assert.ok(ds, 'a Dallas-first role that also lists Charlotte');
  assert.equal(ds.location, 'Charlotte, NC');
  assert.ok(jobs.some(j => /Full-Stack Engineer/.test(j.title) && j.role === 'Software Engineering'));
  assert.ok(!jobs.some(j => /Client Service|Financial Advisor|Application Engineer III/.test(j.title)), jobs.map(j => j.title).join(','));
  jobs.forEach(j => assert.match(j.url, /^https:\/\/www\.vanguardjobs\.com\/job\/\d+\//));
});

test('Charlotte-area towns in other states are not Charlotte', () => {
  const lib = require('./lib.js');
  assert.equal(lib.placeOf({ locations: ['Concord, NH'] }).charlotte, false);
  assert.equal(lib.placeOf({ locations: ['Monroe, LA'] }).charlotte, false);
  assert.equal(lib.placeOf({ locations: ['Concord, NC'] }).charlotte, true);
  assert.equal(lib.placeOf({ locations: ['Dallas, TX; Charlotte, NC'] }).charlotte, true);
  assert.equal(corp.roleOf('Technology Leadership Program - Application Development (NC)'), 'Software Engineering');
});

test('nearMisses: Charlotte titles that look technical but are left out, with why', () => {
  const raw = [
    { id: 1, title: 'Technology Analyst', url: 'u1', locations: ['Charlotte, NC'] },
    { id: 2, title: 'Applications Engineer', url: 'u2', locations: ['Charlotte, NC'] },
    { id: 3, title: 'Senior Software Engineer', url: 'u3', locations: ['Charlotte, NC'] },   // kept: not a miss
    { id: 4, title: 'Applications Engineer', url: 'u4', locations: ['Seattle, WA'] },        // not Charlotte
    { id: 5, title: 'General Counsel', url: 'u5', locations: ['Charlotte, NC'] },            // not technical
    { id: 6, title: 'Director, Software Engineering', url: 'u6', locations: ['Charlotte, NC'] },
    { id: 7, title: 'Salesforce Developer', url: 'u7', locations: [], inArea: true },
    { id: 8, title: 'Technology  Analyst', url: 'u8', locations: ['Charlotte, NC'] }        // same title twice
  ];
  const out = corp.nearMisses(raw, 'X');
  assert.deepEqual(out.map(m => [m.title, m.reason]), [
    ['Applications Engineer', 'no-match'],
    ['Director, Software Engineering', 'leadership'],
    ['Salesforce Developer', 'it-business'],
    ['Technology Analyst', 'no-match']
  ]);
  assert.equal(corp.classify('ADAS Calibration and Validation Engineer').reason, 'vehicle');
});

test('mergeNearMisses: remembers first and last seen, keeps unread employers, forgets old titles', () => {
  const day = d => Date.parse('2026-12-' + d + 'T12:00:00Z');
  const prev = [
    { company: 'A', title: 'Engineer II', url: 'u', reason: 'no-match', first_seen: '2026-11-20', last_seen: '2026-12-03', open: true },
    { company: 'A', title: 'Gone Analyst', url: 'u', reason: 'no-match', first_seen: '2026-11-20', last_seen: '2026-12-03', open: true },
    { company: 'B', title: 'Data Steward', url: 'u', reason: 'no-match', first_seen: '2026-11-20', last_seen: '2026-12-03', open: true },
    { company: 'A', title: 'Ancient Title', url: 'u', reason: 'no-match', first_seen: '2026-01-01', last_seen: '2026-07-01', open: false }
  ];
  const fresh = [{ company: 'A', title: 'Engineer II', url: 'u2', reason: 'no-match' },
                 { company: 'A', title: 'Technology Analyst', url: 'u3', reason: 'no-match' }];
  const out = corp.mergeNearMisses(fresh, prev, ['A'], day('04'), 120);
  const by = Object.fromEntries(out.map(m => [m.company + ':' + m.title, m]));
  assert.equal(out.length, 4);                                    // the July title is forgotten
  assert.deepEqual([by['A:Engineer II'].first_seen, by['A:Engineer II'].last_seen, by['A:Engineer II'].open], ['2026-11-20', '2026-12-04', true]);
  assert.equal(by['A:Gone Analyst'].open, false);                 // A was read and no longer lists it
  assert.equal(by['B:Data Steward'].open, true);                  // B not read this run: left as it was
  assert.equal(by['A:Technology Analyst'].first_seen, '2026-12-04');
});

test('ENH-024: Design & UX and tech internships count; non-software ones do not', () => {
  const cases = {
    'Senior Product Designer': 'Design & UX', 'UX Researcher': 'Design & UX',
    'Senior Designer with Development Skills': 'Design & UX',
    'Sr. Designer/ Front-End Developer': 'Software Engineering',
    'Intern, Digital Products': 'Tech Internships', 'Intern, IT': 'Tech Internships',
    'Software Engineer – Undergrad Internship – Summer 2027': 'Software Engineering',
    'Kitchen Designer': '', 'Intern, Marketing': '',
    'Industrial Engineer Intern – Undergrad Internship – Summer 2027 - Field': ''
  };
  Object.keys(cases).forEach(t => assert.equal(corp.roleOf(t), cases[t], t));
});

test('ENH-017: US remote roles count only for employers marked remoteOk', () => {
  const raw = [
    { id: 1, title: 'Senior Software Engineer', url: 'u1', locations: ['Remote - United States'] },
    { id: 2, title: 'Data Engineer', url: 'u2', locations: ['Remote, Canada'] },
    { id: 3, title: 'Product Manager', url: 'u3', locations: ['Charlotte, NC'] }
  ];
  assert.deepEqual(corp.selectJobs(raw, 'X', 25).map(j => j.title), ['Product Manager']);
  const hq = corp.selectJobs(raw, 'X', 25, { remoteOk: true });
  assert.deepEqual(hq.map(j => j.title).sort(), ['Product Manager', 'Senior Software Engineer']);
  assert.equal(hq.find(j => j.title === 'Senior Software Engineer').remote, true);
});

test('Radancy reader, second layout (Citi): title as link text, location after it, total from data attribute', () => {
  const data = JSON.parse(fx('radancy-h3.json'));
  const src = { host: 'jobs.citi.com', orgId: '287', location: 'Charlotte, NC', lat: 35.22709, lon: -80.84313,
    locationPath: '6252001-4482348-4478884-4460243' };
  const raw = corp.READERS.radancy.parse(data, src);
  assert.deepEqual(raw.map(j => j.title), ['Product Management Lead Analyst', 'Senior Product Manager - Digital Payments']);
  assert.deepEqual(raw.map(j => j.locations[0]), ['Charlotte, North Carolina', 'Multiple Locations']);
  assert.equal(raw[1].url, 'https://jobs.citi.com/job/irving/senior-product-manager-digital-payments/287/104319442832');
  assert.equal(corp.READERS.radancy.more(data, 0), true);    // 128 results, 100 a page
  assert.equal(corp.READERS.radancy.more(data, 1), false);
});

test('Preload-state reader (TIAA): filters in the URL, 10 a page, every location kept', () => {
  const src = { host: 'careers.tiaa.org', filters: { city: ['Charlotte'], category: ['Information Technology', 'Data Analytics & Reporting'] } };
  const r = corp.READERS.preloadstate;
  assert.equal(r.requests(src, 0).url, 'https://careers.tiaa.org/jobs?filter%5Bcity%5D%5B0%5D=Charlotte' +
    '&filter%5Bcategory%5D%5B0%5D=Information%20Technology&filter%5Bcategory%5D%5B1%5D=Data%20Analytics%20%26%20Reporting');
  assert.match(r.requests(src, 1).url, /^https:\/\/careers\.tiaa\.org\/jobs\/page\/2\?/);
  const html = fx('preloadstate.html');
  const raw = r.parse(html, src);
  assert.equal(raw.length, 2);
  assert.deepEqual(raw[0].locations, ['Charlotte, NC', 'Frisco, TX']);
  assert.equal(raw[0].url, 'https://careers.tiaa.org/lead-developer/job/B3564FBFE8903D29F88DC192B5');
  assert.equal(raw[0].posted, '2026-12-02T00:00:00.000Z');
  assert.equal(raw[1].title, 'Wealth Advisor {"quoted"} }');   // braces inside strings don't end the JSON
  assert.equal(raw[1].url, 'https://careers.tiaa.org/wealth-advisor/job/C1');
  assert.equal(r.more(html, 0), true);
  assert.equal(r.more(html, 1), false);
  assert.deepEqual(r.parse('<html>no state</html>', src), []);
});

test('Jibe reader (Novant Health): category search, Charlotte checked per role', () => {
  const src = { host: 'jobs.novanthealth.org', categories: ['Information Technology'] };
  const r = corp.READERS.jibe;
  assert.equal(r.requests(src, 1).url, 'https://jobs.novanthealth.org/api/jobs?page=2&limit=100&categories=Information%20Technology');
  const data = JSON.parse(fx('jibe.json'));
  const raw = r.parse(data, src);
  assert.equal(raw[0].url, 'https://jobs.novanthealth.org/jobs/247100?lang=en-us');
  assert.equal(raw[0].posted, '2026-11-30T09:15:00.000Z');
  assert.equal(r.more(data, 0), true);
  const kept = corp.selectJobs(raw, 'Novant Health', 25);
  assert.deepEqual(kept.map(j => j.title), ['Senior Data Engineer']);
});

test('SuccessFactors reader (Brighthouse): HTML rows, place suffix trimmed from titles, remote noted', () => {
  const src = { host: 'jobs.brighthousefinancial.com', location: 'Charlotte' };
  const r = corp.READERS.successfactors;
  assert.equal(r.requests(src, 1).url, 'https://jobs.brighthousefinancial.com/search/?q=&locationsearch=Charlotte&startrow=25');
  const html = fx('successfactors.html');
  const raw = r.parse(html, src);
  assert.deepEqual(raw.map(j => j.title), ['Senior Data Engineer', 'Software Engineer (Java)']);
  assert.equal(raw[0].id, '1451591300');
  assert.equal(raw[0].posted, '2026-12-03T00:00:00.000Z');
  assert.equal(raw[1].posted, '2026-11-20T00:00:00.000Z');
  assert.equal(r.more(html, 0), true);       // 30 results, 25 a page
  assert.equal(r.more(html, 1), false);
  const kept = corp.selectJobs(raw, 'Brighthouse Financial', 25, { remoteOk: true });
  assert.equal(kept.length, 2);
  assert.ok(kept.find(j => j.title === 'Senior Data Engineer').remote);
});

test('selectJobs: roles posted longer ago than maxAgeDays are left out; undated roles stay', () => {
  const now = Date.parse('2026-12-08T00:00:00Z');
  const raw = [
    { id: 1, title: 'Front End Developer', url: 'a', locations: ['Charlotte, NC'], posted: '2017-10-31T00:00:00.000Z' },
    { id: 2, title: 'Software Engineer', url: 'b', locations: ['Charlotte, NC'], posted: '2026-06-11T00:00:00.000Z' },
    { id: 3, title: 'Data Engineer', url: 'c', locations: ['Charlotte, NC'], posted: '2026-06-08T00:00:00.000Z' },
    { id: 4, title: 'Product Manager', url: 'd', locations: ['Charlotte, NC'], posted: '' }
  ];
  const kept = corp.selectJobs(raw, 'X', 25, { maxAgeDays: 180, now: now }).map(j => j.title);
  assert.deepEqual(kept.sort(), ['Product Manager', 'Software Engineer']);
  assert.equal(corp.selectJobs(raw, 'X', 25).length, 4);    // no limit unless asked
});

test('selectJobs: roles not shown go to opts.hidden, marked aged or cap', () => {
  const now = Date.parse('2026-12-08T00:00:00Z');
  const raw = [
    { id: 1, title: 'Front End Developer', url: 'a', locations: ['Charlotte, NC'], posted: '2017-10-31T00:00:00.000Z' },
    { id: 2, title: 'Software Engineer', url: 'b', locations: ['Charlotte, NC'], posted: '2026-12-01T00:00:00.000Z' },
    { id: 3, title: 'Data Engineer', url: 'c', locations: ['Charlotte, NC'], posted: '2026-11-01T00:00:00.000Z' }
  ];
  const hidden = [];
  const shown = corp.selectJobs(raw, 'X', 1, { maxAgeDays: 180, now: now, hidden: hidden });
  assert.deepEqual(shown.map(j => j.title), ['Software Engineer']);
  assert.deepEqual(hidden.map(j => j.title + ':' + j.hidden).sort(), ['Data Engineer:cap', 'Front End Developer:aged']);
});

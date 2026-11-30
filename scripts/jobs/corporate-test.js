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
   'Intern, Legal', 'Intern, Digital Products', 'General Counsel']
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

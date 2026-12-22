// Run with:  node --test scripts/submissions/test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const lib = require('./lib.js');

const issues = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'issues.json'), 'utf8'));
const TODAY = '2026-12-13';

test('the entry is the last json block in the issue', () => {
  assert.equal(lib.entryFromBody('text\n```json\n{"a":1}\n```\nmore\n```json\n{"a":2}\n```').a, 2);
  assert.equal(lib.entryFromBody('no block here'), null);
  assert.equal(lib.entryFromBody('```json\n{broken\n```'), null);
});

test('approved issues become entries with only their type\'s fields', () => {
  const r = issues.map(i => lib.fromIssue(i, TODAY));
  assert.deepEqual(r[0].entry, { id: 3, type: 'story', title: 'Charlotte fintech conference sells out again as 35 startups pitch investors from other markets',
    url: 'https://www.bizjournals.com/charlotte/news/2026/12/08/venture-135.html', date: '2026-12-08', submitted: '2026-12-12', approved: TODAY });
  assert.equal(r[1].entry.extra, undefined);
  assert.equal(r[1].entry.workplace, 'On-site');
  assert.equal(r[2].entry.amount, '$40M');
  assert.match(r[3].error, /round "Series Z"/);
  assert.match(r[4].error, /not a web address/);
});

test('checks: required fields, dates, lengths, text only', () => {
  const ok = { type: 'story', url: 'https://a.com/x', title: 'T', date: '2026-12-01' };
  assert.ok(lib.validate(ok, TODAY).entry);
  assert.match(lib.validate(Object.assign({}, ok, { title: '' }), TODAY).error, /title is missing/);
  assert.match(lib.validate(Object.assign({}, ok, { date: '2027-01-01' }), TODAY).error, /future/);
  assert.match(lib.validate(Object.assign({}, ok, { date: '12/01/2026' }), TODAY).error, /YYYY-MM-DD/);
  assert.match(lib.validate(Object.assign({}, ok, { title: 'x'.repeat(501) }), TODAY).error, /longer/);
  assert.match(lib.validate(Object.assign({}, ok, { title: { a: 1 } }), TODAY).error, /not text/);
  assert.match(lib.validate({ type: 'other' }, TODAY).error, /unknown type/);
  assert.equal(lib.validate(Object.assign({}, ok, { title: '  two\nlines  ' }), TODAY).entry.title, 'two lines');
  assert.equal(lib.isUrl('http://localhost'), false);
});

test('merging by issue number: a re-approved issue replaces its entry', () => {
  const a = lib.fromIssue(issues[0], TODAY).entry;
  let data = lib.merge(lib.emptyData(), [a]);
  data = lib.merge(data, [Object.assign({}, a, { title: 'Fixed headline' }), lib.fromIssue(issues[1], TODAY).entry]);
  assert.equal(data.stories.length, 1);
  assert.equal(data.stories[0].title, 'Fixed headline');
  assert.equal(data.jobs.length, 1);
  assert.deepEqual(data.rounds, []);
});

test('report requests are never published, even if approved by mistake', () => {
  const r = lib.validate({ type: 'report', name: 'Jordan Lee', email: 'jordan@example.com', company: 'Acme', plan: 'Monthly' }, TODAY);
  assert.equal(r.entry, undefined);
  assert.match(r.error, /unknown type "report"/);
});

test('startups are left to the private Directory workflow', () => {
  assert.equal(lib.isStartup({ labels: [{ name: 'startup' }, { name: 'approved' }] }), true);
  assert.equal(lib.isStartup({ labels: [{ name: 'story' }] }), false);
  assert.equal(lib.isStartup({}), false);
});

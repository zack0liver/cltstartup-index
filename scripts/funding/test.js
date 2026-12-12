// Run with:  node --test scripts/funding/test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const lib = require('./lib.js');
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));

const tsv = (head, rows) => [head.join('\t'), ...rows.map(r => head.map(h => r[h] === undefined ? '' : r[h]).join('\t'))].join('\n');
const SUB = ['ACCESSIONNUMBER', 'FILING_DATE', 'SUBMISSIONTYPE', 'TESTORLIVE'];
const ISS = ['ACCESSIONNUMBER', 'IS_PRIMARYISSUER_FLAG', 'CIK', 'ENTITYNAME', 'CITY', 'STATEORCOUNTRY', 'ENTITYTYPE', 'YEAROFINC_VALUE_ENTERED'];
const OFF = ['ACCESSIONNUMBER', 'INDUSTRYGROUPTYPE', 'INVESTMENTFUNDTYPE', 'IS40ACT', 'ISAMENDMENT', 'SALE_DATE', 'TOTALOFFERINGAMOUNT', 'TOTALAMOUNTSOLD', 'TOTALNUMBERALREADYINVESTED', 'FEDERALEXEMPTIONS_ITEMS_LIST'];

// one filing = [accession, filed, form, name, city, state, industry, offered, sold, extra offering fields]
function filing(acc, filed, form, name, state, industry, offered, sold, extra) {
  return {
    sub: { ACCESSIONNUMBER: acc, FILING_DATE: filed, SUBMISSIONTYPE: form, TESTORLIVE: 'LIVE' },
    iss: { ACCESSIONNUMBER: acc, IS_PRIMARYISSUER_FLAG: 'YES', CIK: '000' + acc.slice(-4), ENTITYNAME: name, CITY: (extra && extra.CITY) || 'CHARLOTTE', STATEORCOUNTRY: state, ENTITYTYPE: 'Corporation', YEAROFINC_VALUE_ENTERED: '2024' },
    off: Object.assign({ ACCESSIONNUMBER: acc, INDUSTRYGROUPTYPE: industry, TOTALOFFERINGAMOUNT: offered, TOTALAMOUNTSOLD: sold, IS40ACT: 'false', ISAMENDMENT: form === 'D/A' ? 'true' : 'false', SALE_DATE: '01-AUG-2026', FEDERALEXEMPTIONS_ITEMS_LIST: '06b' }, extra || {})
  };
}
function tables(fs_) {
  return {
    FORMDSUBMISSION: lib.parseTSV(tsv(SUB, fs_.map(f => f.sub))),
    ISSUERS: lib.parseTSV(tsv(ISS, fs_.map(f => f.iss))),
    OFFERING: lib.parseTSV(tsv(OFF, fs_.map(f => f.off)))
  };
}

test('dates and amounts', () => {
  assert.equal(lib.parseDate('30-SEP-2026'), '2026-09-30');
  assert.equal(lib.parseDate('1-jan-2026'), '2026-01-01');
  assert.equal(lib.parseDate('2015-06-30 17:23:44'), '2015-06-30'); // data sets before 2020
  assert.equal(lib.parseDate('2015-06-30'), '2015-06-30');
  assert.equal(lib.parseDate('garbage'), '');
  assert.equal(lib.parseAmount('545000000'), 545000000);
  assert.equal(lib.parseAmount('Indefinite'), null);
  assert.equal(lib.parseAmount(''), null);
});

test('zip reader round-trips deflate and stored entries', () => {
  const entry = (name, data, method) => {
    const raw = Buffer.from(data), body = method === 8 ? zlib.deflateRawSync(raw) : raw, nb = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(method, 8); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
    return { name: nb, body, lh, method, size: raw.length };
  };
  const es = [entry('2026Q3_d/A.tsv', 'a\tb\n1\t2\n', 8), entry('B.tsv', 'x', 0)];
  let off = 0; const parts = [], cds = [];
  for (const e of es) {
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(e.method, 10); cd.writeUInt32LE(e.body.length, 20); cd.writeUInt32LE(e.size, 24); cd.writeUInt16LE(e.name.length, 28); cd.writeUInt32LE(off, 42);
    cds.push(cd, e.name); parts.push(e.lh, e.name, e.body); off += 30 + e.name.length + e.body.length;
  }
  const cdBuf = Buffer.concat(cds), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(es.length, 10); eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
  const files = lib.readZip(Buffer.concat([...parts, cdBuf, eocd]));
  assert.equal(files['A.tsv'].toString(), 'a\tb\n1\t2\n');
  assert.equal(files['B.tsv'].toString(), 'x');
  assert.throws(() => lib.readZip(Buffer.from('nope')), /not a zip/);
});

test('malformed TSV rows are skipped, not fatal', () => {
  assert.equal(lib.parseTSV('a\tb\n1\t2\nbad\n3\t4').length, 2);
});

test('region is the Charlotte metro across NC and SC, matched by city', () => {
  const f = (state, city) => ({ state, city });
  assert.ok(lib.inRegion(f('NC', 'CHARLOTTE'), config));
  assert.ok(lib.inRegion(f('NC', 'Mooresville'), config));
  assert.ok(lib.inRegion(f('SC', 'Fort Mill'), config));
  assert.ok(lib.inRegion(f('NC', 'Mt. Holly'), config));
  assert.ok(!lib.inRegion(f('NC', 'Durham'), config));
  assert.ok(!lib.inRegion(f('SC', 'Charlotte'), config));   // no Charlotte, SC
  assert.ok(!lib.inRegion(f('TX', 'Charlotte'), config));
});

test('keeps Charlotte-area operating companies; drops other cities, funds and property vehicles', () => {
  const t = tables([
    filing('0001-26-000001', '05-AUG-2026', 'D', 'Relay, Inc.', 'NC', 'Other Technology', '42060525', '42060525'),
    filing('0001-26-000002', '05-AUG-2026', 'D', 'Texas Robotics Inc.', 'TX', 'Other Technology', '1000000', '500000'),
    filing('0001-26-000003', '05-AUG-2026', 'D', 'Carolina Growth Fund LP', 'NC', 'Pooled Investment Fund', 'Indefinite', '0'),
    filing('0001-26-000004', '05-AUG-2026', 'D', 'WEM Club Plaza, LLC', 'NC', 'Other Real Estate', '360000', '360000'),
    filing('0001-26-000005', '05-AUG-2026', 'D', 'Skipper Pets, Inc.', 'NC', 'Other', 'Indefinite', '9029249'),
    filing('0001-26-000006', '05-AUG-2026', 'D', 'Quiet Capital Partners', 'NC', 'Other', '100', '0', { INVESTMENTFUNDTYPE: 'Venture Capital Fund' }),
    filing('0001-26-000007', '05-AUG-2026', 'D', 'Oak Ridge Townhomes, LLC', 'NC', 'Other', '100', '0'),
    filing('0001-26-000008', '05-AUG-2026', 'D', 'Levee Medical, Inc.', 'NC', 'Other Health Care', '12500000', '12500000'),
    filing('0001-26-000009', '05-AUG-2026', 'D', 'Durham Biotech, Inc.', 'NC', 'Biotechnology', '5000000', '5000000', { CITY: 'DURHAM' }),
    filing('0001-26-000013', '05-AUG-2026', 'D', 'Fort Mill Software, Inc.', 'SC', 'Other Technology', '1000000', '1000000', { CITY: 'FORT MILL' })
  ]);
  const { companies, vehiclesSkipped } = lib.toFeed(lib.buildFilings(t), config);
  assert.deepEqual(companies.map(c => c.name).sort(), ['Fort Mill Software, Inc.', 'Levee Medical, Inc.', 'Relay, Inc.', 'Skipper Pets, Inc.']);
  assert.equal(vehiclesSkipped, 4);
});

test('amendments group under one company, newest first, with amounts and filing links', () => {
  const t = tables([
    filing('0009-26-001234', '10-SEP-2026', 'D', 'Aclarity Genomics, Inc.', 'NC', 'Biotechnology', '4625000', '2000000'),
    filing('0009-26-001999', '02-NOV-2026', 'D/A', 'Aclarity Genomics, Inc.', 'NC', 'Biotechnology', '4625000', '4625000')
  ]);
  t.ISSUERS.forEach(r => { r.CIK = '0000123456'; });
  const { companies } = lib.toFeed(lib.buildFilings(t), config);
  assert.equal(companies.length, 1);
  const c = companies[0];
  assert.equal(c.cik, '123456');
  assert.equal(c.lastFiled, '2026-11-02');
  assert.deepEqual(c.filings.map(f => f.form), ['D/A', 'D']);
  assert.equal(c.filings[0].sold, 4625000);
  assert.equal(c.filings[0].url, 'https://www.sec.gov/Archives/edgar/data/123456/000926001999/0009-26-001999-index.htm');
});

test('history is kept: old filings stay; test filings are ignored; indefinite offering is null', () => {
  const t = tables([
    filing('0001-09-000010', '05-JAN-2009', 'D', 'Old Co Inc', 'NC', 'Other Technology', '1', '1'),
    filing('0001-26-000011', '05-OCT-2026', 'D', 'Ongoing Co Inc', 'NC', 'Other Technology', 'Indefinite', '250000')
  ]);
  const test3 = filing('0001-26-000012', '05-OCT-2026', 'D', 'Test Co Inc', 'NC', 'Other Technology', '1', '1');
  test3.sub.TESTORLIVE = 'TEST';
  assert.equal(lib.buildFilings(tables([test3])).length, 0);
  const { companies } = lib.toFeed(lib.buildFilings(t), config);
  assert.deepEqual(companies.map(c => c.name), ['Ongoing Co Inc', 'Old Co Inc']);
  assert.equal(companies[0].filings[0].offered, null);
});

test('a saved feed round-trips and merges new quarters by accession', () => {
  const q1 = lib.buildFilings(tables([
    filing('0001-25-000020', '05-MAR-2025', 'D', 'Hub Corp', 'NC', 'Manufacturing', '1000000', '400000')
  ]));
  const saved = JSON.parse(JSON.stringify(lib.toFeed(q1, config)));
  const back = lib.filingsFromFeed(saved);
  assert.deepEqual(lib.toFeed(back, config), saved);           // nothing lost in the saved file
  const q2 = lib.buildFilings(tables([
    filing('0001-25-000020', '05-MAR-2025', 'D', 'Hub Corp', 'NC', 'Manufacturing', '1000000', '600000'), // re-published, amounts corrected
    filing('0001-26-000021', '06-AUG-2026', 'D/A', 'Hub Corp', 'NC', 'Manufacturing', '1920000', '1920000')
  ]));
  q2.forEach(f => { f.cik = q1[0].cik; });
  const { companies } = lib.toFeed(lib.mergeFilings(back, q2), config);
  assert.equal(companies.length, 1);
  assert.deepEqual(companies[0].filings.map(f => [f.filed, f.sold]), [['2026-08-06', 1920000], ['2025-03-05', 600000]]);
  assert.equal(companies[0].firstFiled, '2025-03-05');
  assert.equal(lib.filingsFromFeed(null).length, 0);
});

test('data set links are read off the SEC page, irregular names and all', () => {
  const html = '<a href="/files/datastandardsinnovation/data/form-d-data-sets/2026q3_d.zip">x</a>' +
    '<a href="/files/structureddata/data/form-d-data-sets/2013q4_d_0.zip">x</a>' +
    '<a href="/files/structureddata/data/form-d-data-sets/2008q1_d.zip">x</a>' +
    '<a href="/files/other/readme.pdf">x</a>';
  const s = lib.parseDataSetLinks(html, 'https://www.sec.gov/data-research/x');
  assert.deepEqual(s.map(x => x.key), ['2026q3', '2013q4', '2008q1']);
  assert.equal(s[1].url, 'https://www.sec.gov/files/structureddata/data/form-d-data-sets/2013q4_d_0.zip');
});

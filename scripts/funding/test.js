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
const NOW = Date.parse('2026-12-11T00:00:00Z');

test('dates and amounts', () => {
  assert.equal(lib.parseDate('30-SEP-2026'), '2026-09-30');
  assert.equal(lib.parseDate('1-jan-2026'), '2026-01-01');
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
  const { companies, vehiclesSkipped } = lib.toFeed(lib.buildFilings(t), config, NOW);
  assert.deepEqual(companies.map(c => c.name).sort(), ['Fort Mill Software, Inc.', 'Levee Medical, Inc.', 'Relay, Inc.', 'Skipper Pets, Inc.']);
  assert.equal(vehiclesSkipped, 4);
});

test('amendments group under one company, newest first, with amounts and filing links', () => {
  const t = tables([
    filing('0009-26-001234', '10-SEP-2026', 'D', 'Aclarity Genomics, Inc.', 'NC', 'Biotechnology', '4625000', '2000000'),
    filing('0009-26-001999', '02-NOV-2026', 'D/A', 'Aclarity Genomics, Inc.', 'NC', 'Biotechnology', '4625000', '4625000')
  ]);
  t.ISSUERS.forEach(r => { r.CIK = '0000123456'; });
  const { companies } = lib.toFeed(lib.buildFilings(t), config, NOW);
  assert.equal(companies.length, 1);
  const c = companies[0];
  assert.equal(c.cik, '123456');
  assert.equal(c.lastFiled, '2026-11-02');
  assert.deepEqual(c.filings.map(f => f.form), ['D/A', 'D']);
  assert.equal(c.filings[0].sold, 4625000);
  assert.equal(c.filings[0].url, 'https://www.sec.gov/Archives/edgar/data/123456/000926001999/0009-26-001999-index.htm');
});

test('window drops old filings; test filings are ignored; indefinite offering is null', () => {
  const t = tables([
    filing('0001-26-000010', '05-JAN-2025', 'D', 'Old Co Inc', 'NC', 'Other Technology', '1', '1'),
    filing('0001-26-000011', '05-OCT-2026', 'D', 'Ongoing Co Inc', 'NC', 'Other Technology', 'Indefinite', '250000')
  ]);
  const test3 = filing('0001-26-000012', '05-OCT-2026', 'D', 'Test Co Inc', 'NC', 'Other Technology', '1', '1');
  test3.sub.TESTORLIVE = 'TEST';
  const t2 = tables([test3]);
  assert.equal(lib.buildFilings(t2).length, 0);
  const { companies } = lib.toFeed(lib.buildFilings(t), config, NOW);
  assert.deepEqual(companies.map(c => c.name), ['Ongoing Co Inc']);
  assert.equal(companies[0].filings[0].offered, null);
});

test('quarters counts back across a year boundary', () => {
  assert.deepEqual(lib.quarters(Date.parse('2026-02-10T00:00:00Z'), 3), [{ y: 2026, q: 1 }, { y: 2025, q: 4 }, { y: 2025, q: 3 }]);
});

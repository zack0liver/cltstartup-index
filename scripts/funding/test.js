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

test('names normalise across directory and Form D spellings', () => {
  assert.equal(lib.normName('Subsalt Inc.'), lib.normName('Subsalt'));
  assert.equal(lib.normName('Terrestrial Energy Inc. /DE/'), lib.normName('Terrestrial Energy'));
  assert.equal(lib.normName('Petfolk Inc.'), 'petfolk');
  assert.notEqual(lib.normName('Relay, Inc.'), lib.normName('Relay Payments'));
});

test('public companies and private holding companies are excluded, with a reason', () => {
  const t = tables([
    filing('0001-26-000030', '05-AUG-2026', 'D', 'Relay, Inc.', 'NC', 'Other Technology', '1', '1'),
    filing('0001-26-000031', '05-AUG-2026', 'D', 'Sonic Automotive Inc', 'NC', 'Retailing', '1', '1'),
    filing('0001-26-000032', '05-AUG-2026', 'D', 'Akoustis Technologies, Inc.', 'NC', 'Other Technology', '1', '1'),
    filing('0001-26-000033', '05-AUG-2026', 'D', 'New Precision Parent, LLC', 'NC', 'Manufacturing', '1', '1'),
    filing('0001-26-000034', '05-AUG-2026', 'D', 'Insource Holdings, LLC', 'NC', 'Other', '1', '1', { ISBUSINESSCOMBINATIONTRANS: 'true' }),
    filing('0001-26-000035', '05-AUG-2026', 'D', 'ServiceTrade Holdings, Inc.', 'NC', 'Other', '1', '1', { ISBUSINESSCOMBINATIONTRANS: 'true' }),
    filing('0001-26-000036', '05-AUG-2026', 'D', 'Tencarva Holdings, LLC', 'NC', 'Other', '1', '1')
  ]);
  t.FORMDSUBMISSION.find(r => r.ACCESSIONNUMBER === '0001-26-000032').SIC_CODE = '3674';
  t.ISSUERS.forEach(r => { if (/Insource|Tencarva/.test(r.ENTITYNAME)) r.ENTITYTYPE = 'Limited Liability Company'; });
  t.OFFERING.forEach(r => { r.ISBUSINESSCOMBINATIONTRANS = ['0001-26-000034', '0001-26-000035'].includes(r.ACCESSIONNUMBER) ? 'true' : 'false'; });
  const filings = lib.buildFilings(t);
  const sonicCik = filings.find(f => /Sonic/.test(f.name)).cik;
  const { companies, excluded } = lib.toFeed(filings, config, { publicCiks: new Set([sonicCik]) });
  assert.deepEqual(companies.map(c => c.name).sort(), ['Relay, Inc.', 'Tencarva Holdings, LLC']);
  const why = Object.fromEntries(excluded.map(c => [c.name, c.excludedBecause]));
  assert.deepEqual(why, {
    'Sonic Automotive Inc': 'public company', 'Akoustis Technologies, Inc.': 'public company',
    'New Precision Parent, LLC': 'holding company', 'Insource Holdings, LLC': 'holding company',
    'ServiceTrade Holdings, Inc.': 'holding company'   // a real startup: keep it via the directory or config.include
  });
  const st = filings.find(f => /ServiceTrade/.test(f.name));
  const kept = lib.toFeed(filings, Object.assign({}, config, { include: [{ cik: st.cik }] }), { publicCiks: new Set([sonicCik]) });
  assert.ok(kept.companies.some(c => c.name === 'ServiceTrade Holdings, Inc.'));
  // excluded companies survive a save and reload, so rule changes can bring them back
  const saved = JSON.parse(JSON.stringify(lib.toFeed(filings, config, { publicCiks: new Set([sonicCik]) })));
  assert.equal(lib.filingsFromFeed(saved).length, 7);
  assert.equal(lib.filingsFromFeed(saved).find(f => /Akoustis/.test(f.name)).sic, '3674');
});

test('the startup directory overrides every exclusion; manual excludes work by CIK', () => {
  const filings = lib.buildFilings(tables([
    filing('0001-26-000040', '05-AUG-2026', 'D', 'Terrestrial Energy Inc. /DE/', 'NC', 'Other Energy', '1', '1'),
    filing('0001-26-000041', '05-AUG-2026', 'D', 'Links Car Wash, LLC', 'NC', 'Other', '1', '1')
  ]));
  const te = filings.find(f => /Terrestrial/.test(f.name)), lw = filings.find(f => /Links/.test(f.name));
  const cfg = Object.assign({}, config, { exclude: [{ cik: lw.cik, why: 'car wash' }] });
  const ctx = { publicCiks: new Set([te.cik]), directory: new Set([lib.normName('Terrestrial Energy')]) };
  const { companies, excluded } = lib.toFeed(filings, cfg, ctx);
  assert.deepEqual(companies.map(c => [c.name, c.inDirectory]), [['Terrestrial Energy Inc. /DE/', true]]);
  assert.deepEqual(excluded.map(c => [c.name, c.excludedBecause]), [['Links Car Wash, LLC', 'manual: car wash']]);
});

test('companies over five years old at their first filing are flagged, not dropped', () => {
  const filings = lib.buildFilings(tables([
    filing('0001-26-000050', '05-AUG-2026', 'D', 'Finzly, Inc.', 'NC', 'Other Technology', '6000000', '6000000')
  ]));
  filings[0].incSpan = 'overFiveYears';
  const { companies } = lib.toFeed(filings, config, {});
  assert.equal(companies.length, 1);
  assert.equal(companies[0].matureAtFirstFiling, true);
});

test('singular holding names, numbered holdcos and professional practices are excluded', () => {
  const names = ['Cedar I Holding Company, Inc.', 'PTI-LMS Holding Corp.', 'SMS-THL Holdings I, Inc.', 'Scope Anesthesia of North Carolina, PLLC', 'Carolina Surgery Center, LLC', 'Petfolk Inc.'];
  const filings = lib.buildFilings(tables(names.map((n, i) => filing('0001-26-00006' + i, '05-AUG-2026', 'D', n, 'NC', 'Other', '1', '1'))));
  const { companies, excluded } = lib.toFeed(filings, config, {});
  assert.deepEqual(companies.map(c => c.name), ['Petfolk Inc.']);
  assert.equal(excluded.length, 5);
});

test('a Delaware registered-agent address is relocated by a Charlotte-area executive officer', () => {
  const t = tables([
    filing('0001-26-000070', '05-AUG-2026', 'D', 'Rollers Co.', 'DE', 'Other Technology', '500000', '500000', { CITY: 'WILMINGTON' }),
    filing('0001-26-000071', '05-AUG-2026', 'D', 'Board Seat Only Inc.', 'DE', 'Other Technology', '1', '1', { CITY: 'DOVER' }),
    filing('0001-26-000072', '05-AUG-2026', 'D', 'Dover Robotics Inc.', 'DE', 'Other Technology', '1', '1', { CITY: 'DOVER' })
  ]);
  t.RELATEDPERSONS = [
    { ACCESSIONNUMBER: '0001-26-000070', CITY: 'Charlotte', STATEORCOUNTRY: 'NC', RELATIONSHIP_1: 'Executive Officer', RELATIONSHIP_2: 'Director', RELATIONSHIP_3: '' },
    { ACCESSIONNUMBER: '0001-26-000071', CITY: 'Charlotte', STATEORCOUNTRY: 'NC', RELATIONSHIP_1: 'Director', RELATIONSHIP_2: '', RELATIONSHIP_3: '' },
    { ACCESSIONNUMBER: '0001-26-000072', CITY: 'Austin', STATEORCOUNTRY: 'TX', RELATIONSHIP_1: 'Executive Officer', RELATIONSHIP_2: '', RELATIONSHIP_3: '' }
  ];
  const filings = lib.buildFilings(t, config);
  const { companies } = lib.toFeed(filings, config, {});
  assert.deepEqual(companies.map(c => [c.name, c.city, c.filings[0].locatedBy]), [['Rollers Co.', 'Charlotte', 'executive officer']]);
  const again = lib.toFeed(lib.filingsFromFeed(JSON.parse(JSON.stringify({ companies }))), config, {});
  assert.equal(again.companies[0].filings[0].locatedBy, 'executive officer');   // survives a save
});

test('aliases give a renamed company its current name and match the directory by any name', () => {
  const filings = lib.buildFilings(tables([
    filing('0001-26-000080', '30-JUL-2026', 'D', 'Fifth Asset, Inc.', 'NC', 'Other Technology', '997177', '997177')
  ]), config);
  const cik = filings[0].cik;
  const cfg = Object.assign({}, config, { aliases: [{ cik, name: 'Monetary', also: ['DebtBook'] }] });
  const { companies } = lib.toFeed(filings, cfg, { directory: new Set([lib.normName('Monetary')]) });
  assert.equal(companies[0].name, 'Fifth Asset, Inc.');          // the legal name as filed
  assert.equal(companies[0].displayName, 'Monetary');
  assert.deepEqual(companies[0].alsoKnownAs, ['DebtBook']);
  assert.equal(companies[0].inDirectory, true);
});

test('directory companies skip the vehicle filter; a directory CIK keeps out-of-town filings', () => {
  const filings = lib.buildFilings(tables([
    filing('0001-26-000090', '03-APR-2023', 'D', 'Tradier Inc.', 'NC', 'Other Banking and Financial Services', '5000000', '5000000'),
    filing('0001-26-000091', '20-JUN-2024', 'D', 'Carewell Family, Inc.', 'FL', 'Other Technology', '9000000', '9000000', { CITY: 'CORAL GABLES' }),
    filing('0001-26-000092', '20-JUN-2024', 'D', 'Someone Else Inc.', 'FL', 'Other Technology', '1000000', '1000000', { CITY: 'MIAMI' })
  ]), config);
  const carewell = filings[1].cik;
  const without = lib.toFeed(filings, config, {});
  assert.equal(without.companies.length, 0);                       // banking industry + out of town
  const { companies } = lib.toFeed(filings, config, { directory: new Set([lib.normName('Tradier')]), directoryCiks: new Set([carewell]) });
  assert.deepEqual(companies.map(c => c.name).sort(), ['Carewell Family, Inc.', 'Tradier Inc.']);
  assert.ok(companies.every(c => c.inDirectory));
});

test('daily index lines and a Form D XML become the same filings the data sets give', () => {
  const idx = [
    'Company Name                                                  Form Type   CIK         Date Filed  File Name',
    '-----------------------------------------------------------------------------------------------------------',
    'Fifth Asset, Inc.                                             D/A              1793078     20261201    edgar/data/1793078/0001793078-26-000009.txt',
    'Some REIT, LLC                                                10-K             2165286     20261201    edgar/data/2165286/0002165286-26-000001.txt'
  ].join('\n');
  const lines = lib.parseCompanyIdx(idx);
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0], { name: 'Fifth Asset, Inc.', form: 'D/A', cik: '1793078', filed: '2026-12-01', accession: '0001793078-26-000009',
    xmlUrl: 'https://www.sec.gov/Archives/edgar/data/1793078/000179307826000009/primary_doc.xml' });
  const xml = `<?xml version="1.0"?><edgarSubmission><submissionType>D/A</submissionType><testOrLive>LIVE</testOrLive>
    <primaryIssuer><cik>0001793078</cik><entityName>Fifth Asset, Inc.</entityName><issuerAddress><street1>1 Main</street1><city>WILMINGTON</city><stateOrCountry>DE</stateOrCountry></issuerAddress>
    <entityType>Corporation</entityType><yearOfInc><overFiveYears>true</overFiveYears></yearOfInc></primaryIssuer>
    <relatedPersonsList><relatedPersonInfo><relatedPersonName><firstName>Erik</firstName><lastName>Traudt</lastName></relatedPersonName>
      <relatedPersonAddress><city>Charlotte</city><stateOrCountry>NC</stateOrCountry></relatedPersonAddress>
      <relatedPersonRelationshipList><relationship>Executive Officer</relationship><relationship>Director</relationship></relatedPersonRelationshipList></relatedPersonInfo></relatedPersonsList>
    <offeringData><industryGroup><industryGroupType>Other Technology</industryGroupType></industryGroup>
      <federalExemptionsExclusions><item>06b</item><item>3C</item></federalExemptionsExclusions>
      <typeOfFiling><newOrAmendment><isAmendment>true</isAmendment></newOrAmendment><dateOfFirstSale><value>2026-07-01</value></dateOfFirstSale></typeOfFiling>
      <businessCombinationTransaction><isBusinessCombinationTransaction>false</isBusinessCombinationTransaction></businessCombinationTransaction>
      <offeringSalesAmounts><totalOfferingAmount>Indefinite</totalOfferingAmount><totalAmountSold>1500000</totalAmountSold></offeringSalesAmounts>
      <investors><totalNumberAlreadyInvested>12</totalNumberAlreadyInvested></investors></offeringData></edgarSubmission>`;
  const [f] = lib.buildFilings(lib.formDXmlTables(xml, lines[0].filed, lines[0].accession), config);
  assert.equal(f.cik, '1793078');
  assert.equal(f.city, 'Charlotte');                     // Delaware agent address, Charlotte officer
  assert.equal(f.locatedBy, 'executive officer');
  assert.equal(f.filed, '2026-12-01');
  assert.equal(f.form, 'D/A');
  assert.equal(f.amendment, true);
  assert.equal(f.incSpan, 'overFiveYears');
  assert.equal(f.offered, null);
  assert.equal(f.sold, 1500000);
  assert.equal(f.investors, 12);
  assert.equal(f.exemptions, '06b, 3C');
  assert.equal(f.firstSale, '2026-07-01');
});

test('a d/b/a in the name or an address line, and previous names, match the directory', () => {
  assert.equal(lib.dbaName('Spakl Tech, Inc. d/b/a Craftwork'), 'Craftwork');
  assert.equal(lib.dbaName('Acme LLC DBA Rocket Co.'), 'Rocket Co');
  assert.equal(lib.dbaName('Doing business as: Widget'), 'Widget');
  assert.equal(lib.dbaName('2108 S Boulevard, Unit 213'), '');
  const t = tables([
    filing('0001-26-000095', '18-NOV-2026', 'D', 'Spakl Tech, Inc.', 'NC', 'Other Technology', '14726689', '14726689'),
    filing('0001-26-000096', '05-OCT-2023', 'D', 'Spakl Tech, Inc.', 'NC', 'Other Technology', '5000000', '5000000')
  ]);
  t.ISSUERS.forEach(r => { r.CIK = '0001995626'; });
  t.ISSUERS[0].STREET1 = 'Spakl Tech, Inc. d/b/a Craftwork';
  t.ISSUERS[1].ISSUER_PREVIOUSNAME_1 = 'SPAKL TECH INC';  // normalizes to the same name: ignored
  const filings = lib.buildFilings(t, config);
  assert.deepEqual(filings[0].dba, ['Craftwork']);
  assert.deepEqual(filings[1].previousNames, []);
  const { companies } = lib.toFeed(filings, config, { directory: new Set([lib.normName('Craftwork')]) });
  assert.equal(companies[0].displayName, 'Craftwork');
  assert.equal(companies[0].inDirectory, true);
  // survives a save and reload
  const again = lib.toFeed(lib.filingsFromFeed({ companies }), config, { directory: new Set([lib.normName('Craftwork')]) });
  assert.equal(again.companies[0].displayName, 'Craftwork');

  const p = tables([filing('0001-26-000097', '01-MAR-2018', 'D', 'Lucid Bots Inc.', 'NC', 'Other Technology', '1', '1')]);
  p.ISSUERS[0].ISSUER_PREVIOUSNAME_1 = 'Lucid Drone Technologies, Inc.';
  const pc = lib.toFeed(lib.buildFilings(p, config), config, { directory: new Set([lib.normName('Lucid Drone Technologies')]) });
  assert.deepEqual(pc.companies[0].alsoKnownAs, ['Lucid Drone Technologies, Inc.']);
  assert.equal(pc.companies[0].inDirectory, true);
});

test('progress updates: the amount raised, not the target', () => {
  assert.equal(lib.parseRaised('Total raised $36,250'), 36250);
  assert.equal(lib.parseRaised('The Offering closed successfully on 6/13/2024, having received investment commitments of $132,496, although a final accounting has not taken place.'), 132496);
  assert.equal(lib.parseRaised('HAF Holdings II LLC has exceeded the target amount for the offering. The target was $250,000 and a total of $261,000 was raised.'), 261000);
  assert.equal(lib.parseRaised('The final number is $1,008,943.80 in investments.'), 1008943.8);
  assert.equal(lib.parseRaised('We raised $1.2 million'), 1200000);
  assert.equal(lib.parseRaised('At the close of the offering, the issuer closed on $X.00 and 0 number of securities.'), null);
  assert.equal(lib.parseRaised('The issuer has reached 50% of its target.'), null);
});

test('Reg CF rounds join a company placed here by its Form D, even from a Delaware agent address', () => {
  const SUBC = ['ACCESSION_NUMBER', 'SUBMISSION_TYPE', 'FILING_DATE', 'CIK', 'FILE_NUMBER'];
  const ISSC = ['ACCESSION_NUMBER', 'NAMEOFISSUER', 'LEGALSTATUSFORM', 'DATEINCORPORATION', 'CITY', 'STATEORCOUNTRY', 'COMPANYNAME', 'PROGRESSUPDATE', 'ISSUERWEBSITE'];
  const DISC = ['ACCESSION_NUMBER', 'SECURITYOFFEREDTYPE', 'SECURITYOFFEREDOTHERDESC', 'OFFERINGAMOUNT', 'MAXIMUMOFFERINGAMOUNT', 'DEADLINEDATE'];
  const cf = lib.buildCrowdfunding({
    FORM_C_SUBMISSION: lib.parseTSV(tsv(SUBC, [
      { ACCESSION_NUMBER: 'a1', SUBMISSION_TYPE: 'C', FILING_DATE: '20240530', CIK: '0001994440', FILE_NUMBER: '020-34216' },
      { ACCESSION_NUMBER: 'a2', SUBMISSION_TYPE: 'C-U', FILING_DATE: '20250505', CIK: '0001994440', FILE_NUMBER: '020-34216' },
      { ACCESSION_NUMBER: 'a3', SUBMISSION_TYPE: 'C-AR', FILING_DATE: '20250505', CIK: '0001994440', FILE_NUMBER: '020-34216' },
      { ACCESSION_NUMBER: 'a4', SUBMISSION_TYPE: 'C', FILING_DATE: '20240601', CIK: '0000000777', FILE_NUMBER: '020-1' }
    ])),
    FORM_C_ISSUER_INFORMATION: lib.parseTSV(tsv(ISSC, [
      { ACCESSION_NUMBER: 'a1', NAMEOFISSUER: 'Linxy Inc', LEGALSTATUSFORM: 'Corporation', DATEINCORPORATION: '2023-01-27', CITY: 'Lewes', STATEORCOUNTRY: 'DE', COMPANYNAME: 'Wefunder Portal LLC', ISSUERWEBSITE: 'https://www.linxy.live' },
      { ACCESSION_NUMBER: 'a2', NAMEOFISSUER: 'Linxy Inc', CITY: 'Lewes', STATEORCOUNTRY: 'DE', COMPANYNAME: 'Wefunder Portal LLC', PROGRESSUPDATE: 'Total raised $61,240' },
      { ACCESSION_NUMBER: 'a3', NAMEOFISSUER: 'Linxy Inc', CITY: 'Lewes', STATEORCOUNTRY: 'DE' },
      { ACCESSION_NUMBER: 'a4', NAMEOFISSUER: 'Somewhere Else Inc', CITY: 'Lewes', STATEORCOUNTRY: 'DE', COMPANYNAME: 'StartEngine Capital' }
    ])),
    FORM_C_DISCLOSURE: lib.parseTSV(tsv(DISC, [
      { ACCESSION_NUMBER: 'a1', SECURITYOFFEREDTYPE: 'Other', SECURITYOFFEREDOTHERDESC: 'Simple Agreement for Future Equity (SAFE)', OFFERINGAMOUNT: '50000.0', MAXIMUMOFFERINGAMOUNT: '750000.0', DEADLINEDATE: '2025-04-30' }
    ]))
  }, config);
  assert.equal(cf.length, 3);                                   // C-AR is not a round
  assert.deepEqual([cf[0].filed, cf[0].offered, cf[0].maxOffered, cf[0].deadline, cf[0].platform, cf[0].security],
    ['2024-05-30', 50000, 750000, '2025-04-30', 'Wefunder Portal LLC', 'Simple Agreement for Future Equity (SAFE)']);
  assert.equal(cf[1].sold, 61240);

  const d = lib.buildFilings(tables([filing('0001-23-000001', '26-SEP-2023', 'D', 'Linxy Inc.', 'NC', 'Other Technology', '400000', '250000')]), config);
  d[0].cik = '1994440';
  const { companies } = lib.toFeed(d.concat(cf), config, {});
  assert.equal(companies.length, 1);                            // Somewhere Else has nothing tying it here
  const c = companies[0];
  assert.equal(c.city, 'CHARLOTTE');                            // not the Delaware agent
  assert.equal(c.industry, 'Other Technology');
  assert.deepEqual(c.filings.map(f => f.form), ['C-U', 'C', 'D']);
  assert.equal(c.filings[1].crowdfunding, true);
  assert.equal(c.filings[1].platform, 'Wefunder Portal LLC');
  const again = lib.toFeed(lib.filingsFromFeed({ companies }), config, {});
  assert.deepEqual(again.companies[0].filings, c.filings);
});

test('community rounds by local businesses and property deals stay in the feed, flagged', () => {
  const cf = (name, platform, security, extra) => Object.assign({ crowdfunding: true, accession: name, cik: name, name, city: 'Charlotte', state: 'NC',
    filed: '2024-01-01', form: 'C', offered: 10000, sold: null, exemptions: 'Reg CF', platform, security, website: '' }, extra);
  const { companies } = lib.toFeed([
    cf('Ghostface Brewing LLC', 'MainVest, Inc.', 'Debt'),
    cf('Corner Tavern LLC', 'Wefunder Portal LLC', 'SAFE'),
    cf('Film Co LLC', 'Wefunder Portal LLC', 'Revenue Participation Agreement'),
    cf('Gymble Inc', 'Wefunder Portal LLC', 'SAFE'),
    cf('Directory Brewing Inc', 'MainVest, Inc.', 'Debt')
  ], config, { directory: new Set([lib.normName('Directory Brewing')]) });
  const flagged = Object.fromEntries(companies.map(c => [c.name, !!c.localBusiness]));
  assert.deepEqual(flagged, { 'Ghostface Brewing LLC': true, 'Corner Tavern LLC': true, 'Film Co LLC': true, 'Gymble Inc': false, 'Directory Brewing Inc': false });
  assert.equal(companies.find(c => c.name === 'Corner Tavern LLC').filings[0].localBusiness, true);
});

test('directoryReport lists recent startups outside the directory and stale Pending rows', () => {
  const co = (cik, name, extra) => Object.assign({ cik, name, displayName: name, city: 'CHARLOTTE', entityType: 'Corporation', industry: 'Other Technology',
    lastFiled: '2026-10-01', inDirectory: false, matureAtFirstFiling: false, filings: [{ sold: 1000000, offered: 2000000 }] }, extra || {});
  const feed = { companies: [
    co(1, 'Alpha Inc.'),
    co(2, 'Beta Inc.', { inDirectory: true }),
    co(3, 'Gamma LLC', { entityType: 'Limited Liability Company' }),
    co(4, 'Delta Inc.', { lastFiled: '2024-01-01' }),
    co(5, 'Echo Grill Inc.', { industry: 'Restaurants' }),
    co(6, 'Foxtrot Inc.'),
    co(7, 'Golf Inc.'),
    co(8, 'Hotel Inc.', { filings: [{ sold: 5000000 }] })
  ] };
  const rows = [
    { title: 'Foxtrot', status: 'PENDING', sec_cik: '', submission_time: '2026-12-01' },
    { title: 'Old Idea', status: 'PENDING', submission_time: '2026-07-08' },
    { title: 'No Date', status: 'PENDING', submission_time: '' },
    { title: 'Golfers', status: 'APPROVED', sec_cik: '0000007' }
  ];
  const cfg = { report: { recentDays: 365, pendingDays: 30, skipIndustries: 'restaurant', ignore: { 8: 'test' } } };
  const rep = lib.directoryReport(feed, rows, cfg, '2026-12-13');
  assert.deepEqual(rep.candidates.map(c => c.name), ['Alpha Inc.']);
  assert.equal(rep.candidates[0].largest, 2000000);
  assert.deepEqual(rep.pending.map(p => p.title), ['Old Idea', 'No Date']);
  assert.equal(rep.pending[0].age, 158);
  const md = lib.reportMarkdown(rep);
  assert.match(md, /\| Alpha Inc\. \| CHARLOTTE \| Other Technology \| 2026-10-01 \| \$2\.0M \|/);
  assert.match(md, /- No Date \(no submission date\)/);
});

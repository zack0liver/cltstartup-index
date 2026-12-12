'use strict';
// Pure logic for the funding feed: read SEC Form D quarterly data sets, keep the
// North Carolina operating companies, and shape them into data/funding.json.
const zlib = require('zlib');

// ---- minimal zip reader (the data sets are plain deflate zips) -------------
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const lh = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(lh, lh + csize);
    files[name.split('/').pop()] = method === 0 ? raw : zlib.inflateRawSync(raw);
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

// ---- tab-separated tables ---------------------------------------------------
function parseTSV(text) {
  const lines = text.split(/\r?\n/);
  const head = lines.shift().split('\t').map(h => h.trim());
  const rows = [];
  for (const l of lines) {
    if (!l) continue;
    const c = l.split('\t');
    if (c.length !== head.length) continue; // a malformed row never poisons the rest
    const o = {};
    head.forEach((h, i) => { o[h] = c[i].trim(); });
    rows.push(o);
  }
  return rows;
}

const MONTHS = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
function parseDate(s) { // "30-SEP-2026" or "2015-06-30 17:23:44" (older data sets) -> "2026-09-30"
  const iso = /^(\d{4})-(\d{2})-(\d{2})(\b|T)/.exec(s || '');
  if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s || '');
  if (!m || !(m[2].toUpperCase() in MONTHS)) return '';
  return new Date(Date.UTC(+m[3], MONTHS[m[2].toUpperCase()], +m[1])).toISOString().slice(0, 10);
}
function parseAmount(s) { // "Indefinite" / blank -> null
  if (!/^\d+(\.\d+)?$/.test(s || '')) return null;
  return Math.round(parseFloat(s));
}

// ---- joining the tables -----------------------------------------------------
// Some companies give their Delaware registered agent (Dover, Wilmington) as their
// address. For those, an executive officer's address says where the company is.
function officerLocation(people, config) {
  for (const p of people || []) {
    const rel = [p.RELATIONSHIP_1, p.RELATIONSHIP_2, p.RELATIONSHIP_3].join(' ');
    if (/executive officer/i.test(rel) && inRegion({ state: p.STATEORCOUNTRY, city: p.CITY }, config)) return { state: p.STATEORCOUNTRY, city: p.CITY };
  }
  return null;
}

function buildFilings(tables, config) {
  const sub = {}, off = {}, people = {};
  if (tables.RELATEDPERSONS) tables.RELATEDPERSONS.forEach(r => { (people[r.ACCESSIONNUMBER] = people[r.ACCESSIONNUMBER] || []).push(r); });
  tables.FORMDSUBMISSION.forEach(r => { sub[r.ACCESSIONNUMBER] = r; });
  tables.OFFERING.forEach(r => { off[r.ACCESSIONNUMBER] = r; });
  const out = [];
  for (const r of tables.ISSUERS) {
    if (r.IS_PRIMARYISSUER_FLAG !== 'YES') continue;
    const a = r.ACCESSIONNUMBER, s = sub[a] || {}, o = off[a] || {};
    if (s.TESTORLIVE && s.TESTORLIVE !== 'LIVE') continue;
    let city = r.CITY, state = r.STATEORCOUNTRY, locatedBy = '';
    if (state === 'DE' && config) {
      const loc = officerLocation(people[a], config);
      if (loc) { city = loc.city; state = loc.state; locatedBy = 'executive officer'; }
    }
    out.push({ locatedBy,
      accession: a, cik: r.CIK.replace(/^0+/, ''), name: r.ENTITYNAME, city, state,
      entityType: r.ENTITYTYPE, yearOfInc: r.YEAROFINC_VALUE_ENTERED || '', incSpan: r.YEAROFINC_TIMESPAN_CHOICE || '',
      sic: (s.SIC_CODE || '').trim(), businessCombination: o.ISBUSINESSCOMBINATIONTRANS === 'true',
      industry: o.INDUSTRYGROUPTYPE || '', fundType: o.INVESTMENTFUNDTYPE || '', is40Act: o.IS40ACT === 'true',
      filed: parseDate(s.FILING_DATE), form: s.SUBMISSIONTYPE || '', amendment: o.ISAMENDMENT === 'true' || s.SUBMISSIONTYPE === 'D/A',
      firstSale: parseDate(o.SALE_DATE), offered: parseAmount(o.TOTALOFFERINGAMOUNT), sold: parseAmount(o.TOTALAMOUNTSOLD),
      investors: parseAmount(o.TOTALNUMBERALREADYINVESTED), exemptions: o.FEDERALEXEMPTIONS_ITEMS_LIST || ''
    });
  }
  return out;
}

// A funding vehicle is a fund, a property deal or an SPV — not a company that
// could be added to the directory. Industry group alone misses many of these.
function isVehicle(f, config) {
  if (config.fundIndustries.includes(f.industry)) return true;
  if (f.fundType || f.is40Act) return true;
  return new RegExp(config.vehicleNamePattern, 'i').test(f.name);
}

const normCity = s => (s || '').toLowerCase().replace(/\./g, '').replace(/^(mt|mount)\b/, 'mount').replace(/\s+/g, ' ').trim();
function inRegion(f, config) {
  const cities = (config.region[f.state] || []).map(normCity);
  return cities.includes(normCity(f.city));
}

// The feed keeps every filing it has ever seen (the "database"); a run only
// adds or replaces filings by accession number. filingsFromFeed turns a saved
// feed back into flat filings so new quarters can be merged in.
function filingsFromFeed(feed) {
  const out = [];
  const all = ((feed && feed.companies) || []).concat((feed && feed.excluded) || []);
  for (const c of all) {
    for (const f of c.filings) {
      out.push({
        accession: f.accession, cik: c.cik, name: c.name, city: c.city, state: c.state, entityType: c.entityType,
        yearOfInc: c.yearOfInc, industry: c.industry, fundType: '', is40Act: false,
        incSpan: f.incSpan || '', sic: f.sic || '', businessCombination: !!f.businessCombination, locatedBy: f.locatedBy || '',
        filed: f.filed, form: f.form, amendment: f.form === 'D/A', firstSale: f.firstSale,
        offered: f.offered, sold: f.sold, investors: f.investors, exemptions: f.exemptions
      });
    }
  }
  return out;
}
function mergeFilings(older, newer) {
  const byAcc = new Map();
  for (const f of older) byAcc.set(f.accession, f);
  for (const f of newer) byAcc.set(f.accession, f); // a fresh copy of a filing wins
  return [...byAcc.values()];
}

// Company names as the directory and Form D write them differ in suffixes and
// punctuation: "Subsalt" vs "Subsalt Inc.".
function normName(n) {
  return (n || '').toLowerCase().replace(/\/[a-z]{2}\/\s*$/, '').replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\b(inc|incorporated|llc|l l c|ltd|corp|corporation|co|company|pbc|pllc|pc|lp|l p|holdings?|technologies|labs)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// Why a Charlotte-area operating company is not a startup for this feed, or ''.
// ctx: { publicCiks: Set of CIKs with a stock ticker, directory: Set of normName(title) }
// All names a company goes by: its Form D name plus any aliases (renames the
// SEC filings don't show yet, e.g. Fifth Asset -> DebtBook -> Monetary).
function namesFor(cik, name, config) {
  const a = (config.aliases || []).find(x => String(x.cik) === String(cik));
  return [name].concat(a ? [a.name].concat(a.also || []) : []);
}
function aliasFields(cik, config) {
  const a = (config.aliases || []).find(x => String(x.cik) === String(cik));
  return a ? { displayName: a.name, alsoKnownAs: a.also || [] } : {};
}
// Spaces don't count: the directory's "RentReady" is Form D's "Rent Ready Holdings, Inc.".
const compactSets = new WeakMap();
function inDirectory(cik, name, config, ctx) {
  if (!ctx.directory) return false;
  if (!compactSets.has(ctx.directory)) compactSets.set(ctx.directory, new Set([...ctx.directory].map(n => n.replace(/ /g, ''))));
  const set = compactSets.get(ctx.directory);
  return namesFor(cik, name, config).some(n => set.has(normName(n).replace(/ /g, '')));
}

// A CIK the directory (its sec_cik column) or config.include names outright.
function knownCik(cik, config, ctx) {
  return !!((ctx.directoryCiks && ctx.directoryCiks.has(String(cik))) ||
    (config.include || []).some(e => String(e.cik) === String(cik)));
}

function exclusionReason(cik, name, entityType, filings, config, ctx) {
  if (inDirectory(cik, name, config, ctx) || knownCik(cik, config, ctx)) return '';  // the directory always wins
  if ((config.include || []).some(e => String(e.cik) === String(cik))) return '';  // kept by hand
  const manual = (config.exclude || []).find(e => String(e.cik) === String(cik));
  if (manual) return 'manual: ' + (manual.why || 'excluded by hand');
  if ((ctx.publicCiks && ctx.publicCiks.has(String(cik))) || filings.some(f => f.sic)) return 'public company';
  if (new RegExp(config.holdingCompanyPattern, 'i').test(name)) return 'holding company';
  if (/\bholdings?\b/i.test(name) && filings.some(f => f.businessCombination)) return 'holding company';
  if (config.practicePattern && new RegExp(config.practicePattern, 'i').test(name)) return 'professional practice';
  return '';
}

function toFeed(filings, config, ctx) {
  ctx = ctx || {};
  const byCik = {};
  let vehicles = 0;
  for (const f of filings) {
    if (!f.filed) continue;
    // A company the directory names by CIK keeps every filing, wherever it filed from
    // (some later filings use an out-of-town address); one it names by name skips the
    // vehicle filter (Form D's industry list puts Tradier under banking, Rent Ready under real estate).
    const known = knownCik(f.cik, config, ctx);
    if (!known && !inRegion(f, config)) continue;
    if (!known && !inDirectory(f.cik, f.name, config, ctx) && isVehicle(f, config)) { vehicles++; continue; }
    (byCik[f.cik] = byCik[f.cik] || []).push(f);
  }
  const companies = [], excluded = [];
  for (const cik of Object.keys(byCik)) {
    const fs_ = byCik[cik].sort((a, b) => b.filed.localeCompare(a.filed) || b.accession.localeCompare(a.accession));
    const latest = fs_[0], first = fs_[fs_.length - 1];
    const c = {
      cik, name: latest.name, ...aliasFields(cik, config), city: latest.city, state: latest.state, entityType: latest.entityType, yearOfInc: latest.yearOfInc,
      industry: latest.industry, firstFiled: first.filed, lastFiled: latest.filed,
      matureAtFirstFiling: first.incSpan === 'overFiveYears',   // over five years old at its first Form D here
      inDirectory: inDirectory(cik, latest.name, config, ctx) || !!(ctx.directoryCiks && ctx.directoryCiks.has(String(cik))),
      filings: fs_.map(f => ({
        accession: f.accession, filed: f.filed, form: f.form, offered: f.offered, sold: f.sold, investors: f.investors,
        firstSale: f.firstSale, exemptions: f.exemptions, incSpan: f.incSpan, sic: f.sic, businessCombination: f.businessCombination,
        ...(f.locatedBy ? { locatedBy: f.locatedBy } : {}),
        url: 'https://www.sec.gov/Archives/edgar/data/' + cik + '/' + f.accession.replace(/-/g, '') + '/' + f.accession + '-index.htm'
      }))
    };
    const why = exclusionReason(cik, c.name, c.entityType, fs_, config, ctx);
    if (why) excluded.push(Object.assign({ excludedBecause: why }, c)); else companies.push(c);
  }
  const order = (a, b) => b.lastFiled.localeCompare(a.lastFiled) || a.name.localeCompare(b.name);
  return { companies: companies.sort(order), excluded: excluded.sort(order), vehiclesSkipped: vehicles };
}

// The SEC's zip names are irregular (2013q4_d_0.zip, 2026q3_d.zip, two folders),
// so read them off the data sets page. Newest first: [{y, q, key:'2026q3', url}]
function parseDataSetLinks(html, origin) {
  const seen = {}, out = [];
  const re = /href="([^"]*\/form-d-data-sets\/(\d{4})q([1-4])_d[^"\/]*\.zip)"/gi;
  let m;
  while ((m = re.exec(html))) {
    const key = m[2] + 'q' + m[3];
    if (seen[key]) continue;
    seen[key] = 1;
    out.push({ y: +m[2], q: +m[3], key, url: new URL(m[1], origin).href });
  }
  return out.sort((a, b) => b.y - a.y || b.q - a.q);
}

module.exports = { normName, exclusionReason, inRegion, readZip, parseTSV, parseDate, parseAmount, buildFilings, isVehicle, toFeed, filingsFromFeed, mergeFilings, parseDataSetLinks };

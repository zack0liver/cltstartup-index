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
function parseDate(s) { // "30-SEP-2026" -> "2026-09-30"
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s || '');
  if (!m || !(m[2].toUpperCase() in MONTHS)) return '';
  return new Date(Date.UTC(+m[3], MONTHS[m[2].toUpperCase()], +m[1])).toISOString().slice(0, 10);
}
function parseAmount(s) { // "Indefinite" / blank -> null
  if (!/^\d+(\.\d+)?$/.test(s || '')) return null;
  return Math.round(parseFloat(s));
}

// ---- joining the tables -----------------------------------------------------
function buildFilings(tables) {
  const sub = {}, off = {};
  tables.FORMDSUBMISSION.forEach(r => { sub[r.ACCESSIONNUMBER] = r; });
  tables.OFFERING.forEach(r => { off[r.ACCESSIONNUMBER] = r; });
  const out = [];
  for (const r of tables.ISSUERS) {
    if (r.IS_PRIMARYISSUER_FLAG !== 'YES') continue;
    const a = r.ACCESSIONNUMBER, s = sub[a] || {}, o = off[a] || {};
    if (s.TESTORLIVE && s.TESTORLIVE !== 'LIVE') continue;
    out.push({
      accession: a, cik: r.CIK.replace(/^0+/, ''), name: r.ENTITYNAME, city: r.CITY, state: r.STATEORCOUNTRY,
      entityType: r.ENTITYTYPE, yearOfInc: r.YEAROFINC_VALUE_ENTERED || '',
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

function toFeed(filings, config, now) {
  const cutoff = new Date(now - config.windowDays * 86400000).toISOString().slice(0, 10);
  const byCik = {};
  let vehicles = 0;
  for (const f of filings) {
    if (!inRegion(f, config) || !f.filed || f.filed < cutoff) continue;
    if (isVehicle(f, config)) { vehicles++; continue; }
    (byCik[f.cik] = byCik[f.cik] || []).push(f);
  }
  const companies = Object.keys(byCik).map(cik => {
    const fs_ = byCik[cik].sort((a, b) => b.filed.localeCompare(a.filed) || b.accession.localeCompare(a.accession));
    const latest = fs_[0];
    return {
      cik, name: latest.name, city: latest.city, entityType: latest.entityType, yearOfInc: latest.yearOfInc,
      industry: latest.industry, lastFiled: latest.filed,
      filings: fs_.map(f => ({
        filed: f.filed, form: f.form, offered: f.offered, sold: f.sold, investors: f.investors,
        firstSale: f.firstSale, exemptions: f.exemptions,
        url: 'https://www.sec.gov/Archives/edgar/data/' + cik + '/' + f.accession.replace(/-/g, '') + '/' + f.accession + '-index.htm'
      }))
    };
  }).sort((a, b) => b.lastFiled.localeCompare(a.lastFiled) || a.name.localeCompare(b.name));
  return { companies, vehiclesSkipped: vehicles };
}

// quarters to fetch, newest first: [{y:2026,q:4}, ...]
function quarters(now, back) {
  const d = new Date(now); let y = d.getUTCFullYear(), q = Math.floor(d.getUTCMonth() / 3) + 1;
  const out = [];
  for (let i = 0; i < back; i++) { out.push({ y, q }); if (--q === 0) { q = 4; y--; } }
  return out;
}

module.exports = { inRegion, readZip, parseTSV, parseDate, parseAmount, buildFilings, isVehicle, toFeed, quarters };

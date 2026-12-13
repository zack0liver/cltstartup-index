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
function parseDate(s) { // "30-SEP-2026", "2015-06-30 17:23:44" (older data sets) or "20240530" (Reg CF) -> "2026-09-30"
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(s || '');
  if (compact) return compact[1] + '-' + compact[2] + '-' + compact[3];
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
    const other = otherNamesOf(r, people[a]);
    out.push({ locatedBy, dba: other.dba, previousNames: other.previous,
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

// A community round by a local small business (a brewery, a restaurant, a gym) or a
// property deal: real money raised here, but not a startup. Kept in the feed, flagged
// localBusiness, and hidden on the page. Portals that list only such deals are enough.
function isLocalBusiness(f, config) {
  const lb = config.localBusiness;
  if (!lb || !f.crowdfunding) return false;
  if ((lb.portals || []).includes(f.platform)) return true;
  if (lb.securityPattern && new RegExp(lb.securityPattern, 'i').test(f.security || '')) return true;
  return !!lb.namePattern && new RegExp(lb.namePattern, 'i').test([f.name, (f.website || '').replace(/[^a-z0-9]+/gi, ' ')].join(' '));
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
        offered: f.offered, sold: f.sold, investors: f.investors, exemptions: f.exemptions,
        dba: f.dba || [], previousNames: f.previousNames || [],
        ...(f.crowdfunding ? { crowdfunding: true, city: f.city || c.city, state: f.state || c.state, maxOffered: f.maxOffered, deadline: f.deadline,
          platform: f.platform, security: f.security, progress: f.progress || '', fileNumber: f.fileNumber, website: f.website || '' } : {})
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
function namesFor(cik, name, config, extra) {
  const a = (config.aliases || []).find(x => String(x.cik) === String(cik));
  return [name].concat(a ? [a.name].concat(a.also || []) : [], extra || []);
}

// "Spakl Tech, Inc. d/b/a Craftwork" -> "Craftwork". Form D has no field for a trade name,
// so filers put it in the name or an address line.
function dbaName(text) {
  const m = (text || '').match(/(?:\bd\s*\/\s*b\s*\/\s*a\b|\bdba\b|\bdoing business as\b)[\s:.,]*(.+)$/i);
  return m ? m[1].replace(/[\s,.;:]+$/, '').trim() : '';
}
// Same name up to spacing, suffixes or a typo or two ("QuintEvents, LL", "BLUE RIDGE ANALYTICS").
function sameName(a, b) {
  const x = normName(a).replace(/ /g, ''), y = normName(b).replace(/ /g, '');
  if (x === y) return true;
  if (Math.min(x.length, y.length) < 6 || Math.abs(x.length - y.length) > 2) return false;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length] <= 2;
}
// Other names a filing gives for its issuer: trade names (d/b/a) and previous names.
function otherNamesOf(issuer, people) {
  const dba = [], previous = [];
  const add = (list, n) => { n = (n || '').trim(); if (n && !/^none$/i.test(n) && normName(n) && !sameName(n, issuer.ENTITYNAME) && !list.some(x => sameName(x, n))) list.push(n); };
  [issuer.ENTITYNAME, issuer.STREET1, issuer.STREET2, ...(people || []).flatMap(p => [p.STREET1, p.STREET2])].forEach(t => add(dba, dbaName(t)));
  ['ISSUER_PREVIOUSNAME_1', 'ISSUER_PREVIOUSNAME_2', 'ISSUER_PREVIOUSNAME_3', 'EDGAR_PREVIOUSNAME_1', 'EDGAR_PREVIOUSNAME_2', 'EDGAR_PREVIOUSNAME_3']
    .forEach(k => add(previous, issuer[k]));
  return { dba, previous: previous.filter(n => !dba.some(d => sameName(d, n))) };
}
function aliasFields(cik, config) {
  const a = (config.aliases || []).find(x => String(x.cik) === String(cik));
  return a ? { displayName: a.name, alsoKnownAs: a.also || [] } : {};
}
// Spaces don't count: the directory's "RentReady" is Form D's "Rent Ready Holdings, Inc.".
const compactSets = new WeakMap();
function inDirectory(cik, name, config, ctx, extra) {
  if (!ctx.directory) return false;
  if (!compactSets.has(ctx.directory)) compactSets.set(ctx.directory, new Set([...ctx.directory].map(n => n.replace(/ /g, ''))));
  const set = compactSets.get(ctx.directory);
  return namesFor(cik, name, config, extra).some(n => set.has(normName(n).replace(/ /g, '')));
}

// A CIK the directory (its sec_cik column) or config.include names outright.
function knownCik(cik, config, ctx) {
  return !!((ctx.directoryCiks && ctx.directoryCiks.has(String(cik))) ||
    (config.include || []).some(e => String(e.cik) === String(cik)));
}

function exclusionReason(cik, name, entityType, filings, config, ctx) {
  const other = filings.flatMap(f => (f.dba || []).concat(f.previousNames || []));
  if (inDirectory(cik, name, config, ctx, other) || knownCik(cik, config, ctx)) return '';  // the directory always wins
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
  // Form C addresses are often a Delaware registered agent (Linxy files from Lewes, DE), so a
  // community round also counts when the company has a Charlotte-area Form D or is in the directory.
  const placed = new Set(filings.filter(f => !f.crowdfunding && inRegion(f, config)).map(f => f.cik));
  for (const f of filings) {
    if (!f.filed) continue;
    if (f.crowdfunding && !inRegion(f, config) && !placed.has(f.cik) && !knownCik(f.cik, config, ctx) &&
        !inDirectory(f.cik, f.name, config, ctx)) continue;
    if (f.crowdfunding) {
      if (!knownCik(f.cik, config, ctx) && !inDirectory(f.cik, f.name, config, ctx) && isVehicle(f, config)) { vehicles++; continue; }
      (byCik[f.cik] = byCik[f.cik] || []).push(f); continue;
    }
    // A company the directory names by CIK keeps every filing, wherever it filed from
    // (some later filings use an out-of-town address); one it names by name skips the
    // vehicle filter (Form D's industry list puts Tradier under banking, Rent Ready under real estate).
    const known = knownCik(f.cik, config, ctx);
    if (!known && !inRegion(f, config)) continue;
    if (!known && !inDirectory(f.cik, f.name, config, ctx, (f.dba || []).concat(f.previousNames || [])) && isVehicle(f, config)) { vehicles++; continue; }
    (byCik[f.cik] = byCik[f.cik] || []).push(f);
  }
  const companies = [], excluded = [];
  for (const cik of Object.keys(byCik)) {
    const fs_ = byCik[cik].sort((a, b) => b.filed.localeCompare(a.filed) || b.accession.localeCompare(a.accession));
    const latest = fs_[0], first = fs_[fs_.length - 1];
    const here = fs_.find(f => inRegion(f, config)) || latest;           // where to say the company is
    const withIndustry = fs_.find(f => f.industry) || latest;            // Form C has no industry
    const uniq = list => list.filter((n, i) => n && list.findIndex(x => sameName(x, n)) === i);
    const dba = uniq(fs_.flatMap(f => f.dba || [])), previous = uniq(fs_.flatMap(f => f.previousNames || []));
    // The brand a company trades under (its latest d/b/a) is the name people know; config aliases win.
    const names = aliasFields(cik, config);
    if (!names.displayName && dba.length) names.displayName = dba[0];
    const aka = uniq([...(names.alsoKnownAs || []), ...dba, ...previous]).filter(n => !sameName(n, names.displayName || latest.name) && !sameName(n, latest.name));
    if (aka.length) names.alsoKnownAs = aka; else delete names.alsoKnownAs;
    const directoryCo = inDirectory(cik, latest.name, config, ctx, dba.concat(previous)) || !!(ctx.directoryCiks && ctx.directoryCiks.has(String(cik)));
    const c = {
      cik, name: latest.name, ...names, city: here.city, state: here.state, entityType: latest.entityType, yearOfInc: latest.yearOfInc || first.yearOfInc,
      industry: withIndustry.industry, firstFiled: first.filed, lastFiled: latest.filed,
      matureAtFirstFiling: first.incSpan === 'overFiveYears',   // over five years old at its first Form D here
      inDirectory: directoryCo,
      filings: fs_.map(f => ({
        accession: f.accession, filed: f.filed, form: f.form, offered: f.offered, sold: f.sold, investors: f.investors,
        firstSale: f.firstSale, exemptions: f.exemptions, incSpan: f.incSpan, sic: f.sic, businessCombination: f.businessCombination,
        ...(f.locatedBy ? { locatedBy: f.locatedBy } : {}),
        ...(f.dba && f.dba.length ? { dba: f.dba } : {}),
        ...(f.previousNames && f.previousNames.length ? { previousNames: f.previousNames } : {}),
        ...(f.crowdfunding ? { crowdfunding: true, maxOffered: f.maxOffered, deadline: f.deadline, platform: f.platform, security: f.security,
          fileNumber: f.fileNumber, city: f.city, state: f.state, ...(f.progress ? { progress: f.progress } : {}), ...(f.website ? { website: f.website } : {}),
          ...(!directoryCo && isLocalBusiness(f, config) ? { localBusiness: true } : {}) } : {}),
        url: 'https://www.sec.gov/Archives/edgar/data/' + cik + '/' + f.accession.replace(/-/g, '') + '/' + f.accession + '-index.htm'
      }))
    };
    if (c.filings.every(f => f.localBusiness)) c.localBusiness = true;     // nothing left to show on the page
    const why = exclusionReason(cik, c.name, c.entityType, fs_, config, ctx);
    if (why) excluded.push(Object.assign({ excludedBecause: why }, c)); else companies.push(c);
  }
  const order = (a, b) => b.lastFiled.localeCompare(a.lastFiled) || a.name.localeCompare(b.name);
  return { companies: companies.sort(order), excluded: excluded.sort(order), vehiclesSkipped: vehicles };
}

// The SEC's zip names are irregular (2013q4_d_0.zip, 2026q3_d.zip, two folders),
// so read them off the data sets page. Newest first: [{y, q, key:'2026q3', url}]
// kind 'd': Form D data sets; 'cf': Reg CF (crowdfunding offerings) data sets.
function parseDataSetLinks(html, origin, kind) {
  const seen = {}, out = [];
  const re = kind === 'cf' ? /href="([^"]*\/crowdfunding-offerings-data-sets\/(\d{4})q([1-4])_cf[^"\/]*\.zip)"/gi
                           : /href="([^"]*\/form-d-data-sets\/(\d{4})q([1-4])_d[^"\/]*\.zip)"/gi;
  let m;
  while ((m = re.exec(html))) {
    const key = m[2] + 'q' + m[3];
    if (seen[key]) continue;
    seen[key] = 1;
    out.push({ y: +m[2], q: +m[3], key, url: new URL(m[1], origin).href });
  }
  return out.sort((a, b) => b.y - a.y || b.q - a.q);
}



// ---- Reg CF community rounds (Form C) ---------------------------------------
// A crowdfunding round files Form C (C/A amends it, C-U reports progress) on its own
// "020-" file number. Form C gives the target, maximum, deadline and the portal; the
// amount raised only appears in a progress update's free text, e.g. "Total raised
// $36,250" or "received investment commitments of $132,496".
const CF_FORMS = ['C', 'C/A', 'C-U'];
function parseRaised(text) {
  const amounts = [];
  const re = /\$\s?([\d,]+(?:\.\d+)?)\s*(million|m\b|k\b)?/gi;
  let m, lastEnd = 0;
  while ((m = re.exec(text || ''))) {
    // the words since the previous amount: "target was $250,000 and a total of $261,000"
    const before = text.slice(Math.max(lastEnd, m.index - 40), m.index).toLowerCase();
    lastEnd = m.index + m[0].length;
    if (/target|goal|minimum|maximum|max\b|min\b|up to|limit/.test(before)) continue;   // the ask, not the result
    let n = parseFloat(m[1].replace(/,/g, ''));
    const unit = (m[2] || '').toLowerCase();
    if (unit === 'million' || unit === 'm') n *= 1e6; else if (unit === 'k') n *= 1e3;
    if (n > 0) amounts.push(n);
  }
  return amounts.length ? Math.max(...amounts) : null;
}
function buildCrowdfunding(tables, config) {
  const iss = {}, dis = {};
  tables.FORM_C_ISSUER_INFORMATION.forEach(r => { iss[r.ACCESSION_NUMBER] = r; });
  (tables.FORM_C_DISCLOSURE || []).forEach(r => { dis[r.ACCESSION_NUMBER] = r; });
  const out = [];
  for (const s of tables.FORM_C_SUBMISSION) {
    if (!CF_FORMS.includes(s.SUBMISSION_TYPE)) continue;
    const a = s.ACCESSION_NUMBER, r = iss[a], d = dis[a] || {};
    if (!r || !s.CIK) continue;
    const progress = (r.PROGRESSUPDATE || '').replace(/\s+/g, ' ').trim();
    out.push({
      crowdfunding: true, accession: a, cik: s.CIK.replace(/^0+/, ''), name: r.NAMEOFISSUER, city: r.CITY, state: r.STATEORCOUNTRY,
      entityType: r.LEGALSTATUSFORM || '', yearOfInc: (r.DATEINCORPORATION || '').slice(0, 4), incSpan: '', sic: '', businessCombination: false,
      industry: '', fundType: '', is40Act: false, locatedBy: '', dba: [], previousNames: [],
      filed: parseDate(s.FILING_DATE), form: s.SUBMISSION_TYPE, amendment: s.SUBMISSION_TYPE !== 'C', firstSale: '',
      offered: parseAmount(d.OFFERINGAMOUNT), maxOffered: parseAmount(d.MAXIMUMOFFERINGAMOUNT), deadline: parseDate(d.DEADLINEDATE),
      sold: s.SUBMISSION_TYPE === 'C-U' ? parseRaised(progress) : null, investors: null, exemptions: 'Reg CF',
      platform: r.COMPANYNAME || '', security: d.SECURITYOFFEREDOTHERDESC || d.SECURITYOFFEREDTYPE || '',
      progress: progress.slice(0, 280), fileNumber: s.FILE_NUMBER || '', website: r.ISSUERWEBSITE || ''
    });
  }
  return out;
}

// ---- newer than the quarterly data sets ------------------------------------
// EDGAR's daily company index (Archives/edgar/daily-index/<year>/QTR<n>/company.<yyyymmdd>.idx)
// lists every filing by fixed-width columns. Returns the Form D and D/A lines.
function parseCompanyIdx(text) {
  const out = [];
  for (const line of (text || '').split(/\r?\n/)) {
    const m = line.match(/^(.+?)\s{2,}(D|D\/A)\s+(\d+)\s+(\d{8})\s+(edgar\/data\/\S+\.txt)\s*$/);
    if (!m) continue;
    const acc = m[5].split('/').pop().replace(/\.txt$/, '');
    out.push({ name: m[1].trim(), form: m[2], cik: m[3], filed: m[4].slice(0, 4) + '-' + m[4].slice(4, 6) + '-' + m[4].slice(6), accession: acc,
      xmlUrl: 'https://www.sec.gov/Archives/edgar/data/' + m[3] + '/' + acc.replace(/-/g, '') + '/primary_doc.xml' });
  }
  return out;
}

// A Form D's primary_doc.xml, turned into the same rows the quarterly data sets have,
// so buildFilings treats both alike. filed and accession come from the daily index.
function formDXmlTables(xml, filed, accession) {
  const dec = v => v.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'");
  const tag = (src, t) => { const m = (src || '').match(new RegExp('<' + t + '>([\\s\\S]*?)</' + t + '>')); return m ? dec(m[1].trim()) : ''; };
  const all = (src, t) => [...(src || '').matchAll(new RegExp('<' + t + '>([\\s\\S]*?)</' + t + '>', 'g'))].map(m => dec(m[1].trim()));
  const issuer = tag(xml, 'primaryIssuer'), addr = tag(issuer, 'issuerAddress'), yoi = tag(issuer, 'yearOfInc');
  const offering = tag(xml, 'offeringData'), fund = tag(offering, 'investmentFundInfo');
  const span = ['withinFiveYears', 'overFiveYears', 'yetToBeFormed'].find(t => tag(yoi, t) === 'true') || '';
  const amt = v => v === '' ? '' : v;
  const people = all(tag(xml, 'relatedPersonsList'), 'relatedPersonInfo').map(p => {
    const rel = all(tag(p, 'relatedPersonRelationshipList'), 'relationship'), a = tag(p, 'relatedPersonAddress');
    return { ACCESSIONNUMBER: accession, FIRSTNAME: tag(p, 'firstName'), LASTNAME: tag(p, 'lastName'), STREET1: tag(a, 'street1'), STREET2: tag(a, 'street2'), CITY: tag(a, 'city'), STATEORCOUNTRY: tag(a, 'stateOrCountry'),
      RELATIONSHIP_1: rel[0] || '', RELATIONSHIP_2: rel[1] || '', RELATIONSHIP_3: rel[2] || '' };
  });
  return {
    FORMDSUBMISSION: [{ ACCESSIONNUMBER: accession, FILING_DATE: filed, SUBMISSIONTYPE: tag(xml, 'submissionType'), TESTORLIVE: tag(xml, 'testOrLive') || 'LIVE', SIC_CODE: '' }],
    ISSUERS: [Object.assign({ ACCESSIONNUMBER: accession, IS_PRIMARYISSUER_FLAG: 'YES', CIK: tag(issuer, 'cik'), ENTITYNAME: tag(issuer, 'entityName'),
      STREET1: tag(addr, 'street1'), STREET2: tag(addr, 'street2'), CITY: tag(addr, 'city'), STATEORCOUNTRY: tag(addr, 'stateOrCountry'), ENTITYTYPE: tag(issuer, 'entityType'),
      YEAROFINC_VALUE_ENTERED: tag(yoi, 'value'), YEAROFINC_TIMESPAN_CHOICE: span },
      ...all(tag(issuer, 'issuerPreviousNameList'), 'value').slice(0, 3).map((v, i) => ({ ['ISSUER_PREVIOUSNAME_' + (i + 1)]: v })),
      ...all(tag(issuer, 'edgarPreviousNameList'), 'value').slice(0, 3).map((v, i) => ({ ['EDGAR_PREVIOUSNAME_' + (i + 1)]: v })))],
    OFFERING: [{ ACCESSIONNUMBER: accession, INDUSTRYGROUPTYPE: tag(tag(offering, 'industryGroup'), 'industryGroupType'),
      INVESTMENTFUNDTYPE: tag(fund, 'investmentFundType'), IS40ACT: tag(fund, 'is40Act') || 'false',
      ISAMENDMENT: tag(offering, 'isAmendment') || 'false', SALE_DATE: tag(tag(offering, 'dateOfFirstSale'), 'value'),
      TOTALOFFERINGAMOUNT: amt(tag(offering, 'totalOfferingAmount')), TOTALAMOUNTSOLD: amt(tag(offering, 'totalAmountSold')),
      TOTALNUMBERALREADYINVESTED: tag(tag(offering, 'investors'), 'totalNumberAlreadyInvested'),
      FEDERALEXEMPTIONS_ITEMS_LIST: all(tag(offering, 'federalExemptionsExclusions'), 'item').join(', '),
      ISBUSINESSCOMBINATIONTRANS: tag(offering, 'isBusinessCombinationTransaction') || 'false' }],
    RELATEDPERSONS: people
  };
}

// Weekly check for the directory's owner (printed in the job summary, never published):
// Charlotte-area companies that raised money recently and look like startups but aren't in
// the directory, and submissions left Pending too long. rows: the directory Sheet, every status.
function directoryReport(feed, rows, config, today) {
  const rc = config.report || {};
  const day = 86400000, now = new Date(today || Date.now()).getTime();
  const since = new Date(now - (rc.recentDays || 365) * day).toISOString().slice(0, 10);
  const skip = new RegExp(rc.skipIndustries || '^$', 'i');
  const ignore = rc.ignore || {};
  const sheetCiks = new Set(), sheetNames = new Set();
  rows.forEach(r => {
    String(r.sec_cik || '').split(/[,;\s]+/).map(c => c.replace(/^0+/, '')).filter(Boolean).forEach(c => sheetCiks.add(c));
    if (r.title) sheetNames.add(normName(r.title));
  });
  const largest = c => c.filings.reduce((m, f) => Math.max(m, f.sold || 0, f.offered || 0), 0);
  const candidates = ((feed && feed.companies) || []).filter(c =>
    !c.inDirectory && !c.localBusiness && !c.matureAtFirstFiling &&
    /corporation/i.test(c.entityType || '') && !skip.test(c.industry || '') &&
    (c.lastFiled || '') >= since && !ignore[String(c.cik)] &&
    !sheetCiks.has(String(c.cik)) && !sheetNames.has(normName(c.displayName || c.name)))
    .map(c => ({ cik: String(c.cik), name: c.displayName || c.name, city: c.city, industry: c.industry || '', lastFiled: c.lastFiled, largest: largest(c) }))
    .sort((a, b) => b.largest - a.largest || (b.lastFiled > a.lastFiled ? 1 : -1));
  const pendingDays = rc.pendingDays || 30;
  const pending = rows.filter(r => /pending/i.test(r.status || '')).map(r => {
    const t = Date.parse(r.submission_time || '');
    return { title: r.title, age: isNaN(t) ? null : Math.floor((now - t) / day) };
  }).filter(p => p.title && (p.age === null || p.age > pendingDays));
  return { candidates, pending, since, pendingDays };
}

function reportMarkdown(rep) {
  const money = n => n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? '$' + Math.round(n / 1e3) + 'K' : n ? '$' + n : '';
  const out = ['## Directory check', '', '### Raised money since ' + rep.since + ', not in the directory (' + rep.candidates.length + ')', ''];
  if (rep.candidates.length) {
    out.push('| Company | City | Industry | Last filed | Largest round | SEC |', '|---|---|---|---|---|---|');
    rep.candidates.forEach(c => out.push('| ' + [c.name, c.city, c.industry, c.lastFiled, money(c.largest),
      '[' + c.cik + '](https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=' + c.cik + '&type=D)'].join(' | ') + ' |'));
  } else out.push('None.');
  out.push('', '### Pending in the Sheet for more than ' + rep.pendingDays + ' days (' + rep.pending.length + ')', '');
  if (rep.pending.length) rep.pending.forEach(p => out.push('- ' + p.title + ' (' + (p.age === null ? 'no submission date' : p.age + ' days') + ')'));
  else out.push('None.');
  return out.join('\n') + '\n';
}

module.exports = { directoryReport, reportMarkdown, isLocalBusiness, parseRaised, buildCrowdfunding, dbaName, parseCompanyIdx, formDXmlTables, normName, exclusionReason, inRegion, readZip, parseTSV, parseDate, parseAmount, buildFilings, isVehicle, toFeed, filingsFromFeed, mergeFilings, parseDataSetLinks };

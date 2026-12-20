// ============================================================
// CLTStartups — Careers feed: what a posting says beyond its title.
// Pure functions, no network. Reads a posting's description and any structured
// pay the job system gives, and keeps only what the page and featured roles use:
//   pay      { min, max, period, annual_min, annual_max } — a range the posting states
//   equity   true when it offers equity or stock options
//   founding true for a founding or first-hire role
// Pay rules follow the private hiring scanner (cltstartup-index-private scan/extract.js),
// so both read a posting the same way.
// ============================================================
'use strict';

const first = (...v) => v.find(x => x !== undefined && x !== null && x !== '');

// ── Text ─────────────────────────────────────────────────────
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', bull: '•' };
function decode(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return isNaN(n) ? m : String.fromCodePoint(n); }
    return ENT[e.toLowerCase()] !== undefined ? ENT[e.toLowerCase()] : m;
  });
}
// HTML (possibly entity-escaped, as Greenhouse sends it) → plain text.
function toText(html) {
  let s = String(html || '');
  if (/&lt;\/?[a-z]/i.test(s)) s = decode(s);
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|li|div|h\d|tr)>/gi, '. ').replace(/<[^>]+>/g, ' ');
  return decode(s).replace(/\s*\.\s*(\.\s*)+/g, '. ').replace(/\s+/g, ' ').trim();
}

// ── Pay ──────────────────────────────────────────────────────
const PERIOD = [[/\b(hour|hr|hourly)\b/i, 'hour'], [/\b(year|yearly|yr|annual|annually|annum|salary)\b/i, 'year'], [/\b(month|monthly|mo)\b/i, 'month'], [/\b(week|weekly|wk)\b/i, 'week']];
const PER_YEAR = { hour: 2080, week: 52, month: 12, year: 1 };
function normPeriod(s) {
  const t = String(s || '').toLowerCase();
  for (const [re, p] of PERIOD) if (re.test(t)) return p;
  return '';
}
const num = (n, k) => { const v = Number(String(n).replace(/,/g, '')); return isNaN(v) ? NaN : (k ? v * 1000 : v); };
const guessPeriod = v => v >= 15000 ? 'year' : v >= 8 && v <= 400 ? 'hour' : '';
const annual = (v, p) => p && PER_YEAR[p] && !isNaN(v) ? Math.round(v * PER_YEAR[p]) : NaN;
const sane = (a, b) => !isNaN(a) && a >= 15000 && a <= 1500000 && (isNaN(b) || (b >= a && b <= 2000000));
const payOf = (min, max, period) => ({ min, max, period, annual_min: annual(min, period), annual_max: annual(max, period) });

// A structured range: { min, max, currency, period } (period in any vendor's words). USD only.
function payFromFields(f) {
  if (!f || (f.currency && !/^usd$/i.test(f.currency))) return null;
  let min = num(f.min), max = num(first(f.max, f.min));
  if (isNaN(min) && !isNaN(max)) min = max;
  if (isNaN(min) || min <= 0) return null;
  const p = payOf(min, isNaN(max) ? min : max, normPeriod(f.period) || guessPeriod(min));
  return sane(p.annual_min, p.annual_max) ? p : null;
}

// Ranges written in the description: "$120,000 - $150,000", "$55/hr", "$120K–$150K per year".
// Only amounts near pay words count. Where ranges are given by location, one naming North
// Carolina or Charlotte wins; ranges only for other places (Oakland, New York) don't count.
const PAY_CONTEXT = /\b(pay|salary|salaries|compensation|wage|base|range|rate|ote|earning|earn|hiring range|annual|hourly)\b/i;
const AMOUNT = '\\$\\s?(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)\\s?([kK])?';
const RANGE = new RegExp(AMOUNT + '(?:\\s*(?:USD)?\\s*(?:-|–|—|to|and)\\s*' + AMOUNT.replace('\\$', '\\$?') + ')?', 'g');
const PAY_WORDS = /^(range|salary|pay|base|usd|compensation|is|from|between|of|wage|rate|hourly|annual|annually|ote|target|total|minimum|maximum)$/i;
function namesPlace(before) {
  const m = /([A-Z][a-zA-Z.]+(?: [A-Z][a-zA-Z.]+)*)(?:,\s*[A-Z]{2})?\s*[:\-–]?\s*$/.exec(String(before || ''));
  return !!m && !m[1].split(' ').every(w => PAY_WORDS.test(w));
}
function payFromText(text) {
  const t = String(text || ''), found = [];
  let m;
  RANGE.lastIndex = 0;
  while ((m = RANGE.exec(t))) {
    const before = t.slice(Math.max(0, m.index - 160), m.index);
    const after = t.slice(RANGE.lastIndex, RANGE.lastIndex + 40);
    if (!PAY_CONTEXT.test(before + ' ' + after.slice(0, 20))) continue;
    const lo = num(m[1], m[2]), hi = m[3] ? num(m[3], m[4] || (m[2] && !m[4] && num(m[3]) < 1000 ? 'k' : '')) : lo;
    const p = payOf(lo, hi, normPeriod(after.slice(0, 25)) || guessPeriod(lo));
    if (!sane(p.annual_min, p.annual_max)) continue;
    p.local = /north carolina|charlotte|\bNC\b/i.test(before.slice(-60));
    p.before = before.slice(-40);
    found.push(p);
  }
  if (!found.length) return null;
  const pick = found.find(f => f.local) || found[0];
  if (!pick.local && (namesPlace(pick.before) || found.length > 1)) return null;
  delete pick.local; delete pick.before;
  return pick;
}

// ── Equity, founding roles ───────────────────────────────────
// "equity" alone is too loose: health equity, pay equity, DEI, home equity, private equity.
const EQUITY = /\b(stock options?|equity (?:package|grant|compensation|stake|ownership|award|incentive|options?)|(?:meaningful|competitive|generous|early|startup|significant|employee) equity|equity in (?:the|a|our) (?:company|business|startup)|rsus?|restricted stock|esop|employee (?:stock )?ownership|ownership (?:stake|in the company))\b/i;
const EQUITY_OFF = /\b(health|pay|racial|gender|digital|home|private|brand|sweat) equity|diversity,? equity|equity,? (?:and |& )?inclusion|equity research|equity analyst|equity markets?|equity capital|equity trading|equity derivatives?/i;
// Plain "equity" after pay words: "salary + equity", "Compensation: $150k–$180k plus equity".
const PAY_AND_EQUITY = /\b(?:salary|base|compensation|pay|cash)\b[^.]{0,40}?(?:\+|\bplus|\band|&|\bwith)\s*equity\b/i;
function offersEquity(text) {
  const t = String(text || '');
  return [EQUITY, PAY_AND_EQUITY].some(pattern => {
    const re = new RegExp(pattern.source, 'gi');
    let m;
    while ((m = re.exec(t))) {
      if (!EQUITY_OFF.test(t.slice(Math.max(0, m.index - 25), re.lastIndex + 25))) return true;
    }
    return false;
  });
}

const FOUNDING_TITLE = /\bfounding\b/i;
const FOUNDING_TEXT = /\b(?:our |the )?(?:first|founding) (?:\w+ ){0,2}hire\b|\bemployee (?:#|no\.?|number) ?(?:[1-9]|1\d|2[0-5])\b/i;
const isFounding = (title, text) => FOUNDING_TITLE.test(title || '') || FOUNDING_TEXT.test(text || '');

// ── One posting ──────────────────────────────────────────────
// p: { title, description (HTML or text), pay: { min, max, currency, period } | null }
// → { pay?, equity?, founding? } with only what was found.
function detailsOf(p) {
  const text = toText(p.description);
  const out = {};
  const pay = payFromFields(p.pay) || payFromText(text);
  if (pay) out.pay = pay;
  if (offersEquity(text)) out.equity = true;
  if (isFounding(p.title, text)) out.founding = true;
  return out;
}

// ── Where each job system keeps the description ──────────────
// fromList(ats, data) → Map(id → { description, pay }) when the board's list carries them
// (ids match lib.SYSTEMS[ats].parse). Others need the posting's own page: pageUrl / fromPage.
const LIST = {
  greenhouse: d => (d.jobs || []).map(j => [String(j.id), { description: j.content, pay: payFromMetadata(j.metadata) }]),
  ashby: d => (d.jobs || []).map(j => {
    const comps = (j.compensation || {}).summaryComponents || [];
    const c = comps.find(x => /salary|hourly/i.test(x.compensationType || '')) || null;
    const equity = comps.some(x => /equity/i.test(x.compensationType || ''));
    return [j.id, {
      description: [first(j.descriptionHtml, j.descriptionPlain), equity ? '<p>Stock options.</p>' : ''].join(' '),
      pay: c ? { min: c.minValue, max: c.maxValue, currency: c.currencyCode, period: c.interval } : null
    }];
  }),
  lever: d => (Array.isArray(d) ? d : []).map(j => {
    const s = j.salaryRange;
    return [j.id, {
      description: [j.descriptionPlain || j.description, (j.lists || []).map(l => l.text + ': ' + l.content).join(' '),
        j.additionalPlain || j.additional, j.salaryDescriptionPlain].filter(Boolean).join(' '),
      pay: s ? { min: s.min, max: s.max, currency: s.currency, period: s.interval } : null
    }];
  }),
  gem: d => (Array.isArray(d) ? d : []).map(j => [String(j.id), { description: first(j.content, j.content_plain) }]),
  workable: d => (d.jobs || []).filter(j => j.description).map(j => [j.shortcode || j.url, { description: j.description }])
};
const fromList = (ats, data) => new Map(LIST[ats] ? LIST[ats](data) : []);

// Greenhouse custom fields sometimes hold pay ({ name: 'Salary Range', value: … }).
function payFromMetadata(meta) {
  const m = (meta || []).find(x => /salary|pay|compensation/i.test(x.name || ''));
  if (!m || m.value === null || m.value === undefined) return null;
  if (typeof m.value === 'object') return { min: first(m.value.min_value, m.value.amount), max: m.value.max_value, currency: m.value.unit };
  return salaryString(m.value);
}
// "Base Pay Range: $22.00/hr - $30.00/hr", "$95,000 - $120,000"
function salaryString(s) {
  const t = String(s || '');
  const m = /\$?\s?(\d[\d,]*(?:\.\d+)?)\s?([kK])?[^\d$]{0,12}?(?:-|–|—|to)\s*\$?\s?(\d[\d,]*(?:\.\d+)?)\s?([kK])?/.exec(t) || /\$\s?(\d[\d,]*(?:\.\d+)?)\s?([kK])?/.exec(t);
  if (!m) return null;
  const n = (v, k) => v === undefined ? undefined : Number(v.replace(/,/g, '')) * (k ? 1000 : 1);
  return { min: n(m[1], m[2]), max: m[3] ? n(m[3], m[4]) : n(m[1], m[2]), period: t };
}

// The posting's own page (or detail API) to read when the list has no description; '' for none.
const NO_PAGE = /(^|\.)(wellfound\.com|angel\.co|linkedin\.com|indeed\.com|myworkdayjobs\.com|dover\.com|jazzhr\.com|applytojob\.com)\//;
function pageUrl(ats, job, slug) {
  if (LIST[ats] && ats !== 'workable') return '';
  const url = String(job.url || '');
  if (ats === 'smartrecruiters') return slug && job.id ? 'https://api.smartrecruiters.com/v1/companies/' + slug + '/postings/' + job.id : '';
  if (ats === 'rippling') return slug && job.id ? 'https://api.rippling.com/platform/api/ats/v1/board/' + slug + '/jobs/' + encodeURIComponent(job.id) : '';
  if (NO_PAGE.test(url.replace(/^https?:\/\//, ''))) return '';
  return /^https?:\/\//.test(url) ? url : '';
}

// A page (or detail API response) → { description, pay } or null.
function fromPage(ats, body) {
  const s = String(body || '');
  if (/^\s*\{/.test(s)) {
    let d; try { d = JSON.parse(s); } catch (e) { return null; }
    if (ats === 'smartrecruiters') {
      const sec = (d.jobAd && d.jobAd.sections) || {};
      return { description: ['jobDescription', 'qualifications', 'additionalInformation'].map(k => (sec[k] || {}).text).filter(Boolean).join(' '),
        pay: d.compensation ? { min: d.compensation.min, max: d.compensation.max, currency: d.compensation.currency, period: d.compensation.interval } : null };
    }
    return ripplingPost(d);
  }
  const next = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(s);
  if (next) { try { const r = ripplingPost(JSON.parse(next[1]).props.pageProps.apiData.jobPost); if (r) return r; } catch (e) { /* not Rippling */ } }
  const jp = jsonLdJobPosting(s);
  if (jp) {
    const sal = jp.baseSalary || jp.estimatedSalary;
    const v = sal && (Array.isArray(sal) ? sal[0] : sal);
    const val = v && (v.value || v);
    return { description: jp.description,
      pay: val && (val.minValue || val.value || val.maxValue)
        ? { min: first(val.minValue, val.value), max: first(val.maxValue, val.value), currency: v.currency || val.currency, period: val.unitText } : null };
  }
  const m = /<(div|span|section)[^>]+(?:class|id)="[^"]*(?:jobdescription|job-description|job_description|jobDescriptionText|ats-description|posting-description)[^"]*"[^>]*>([\s\S]{200,60000}?)<\/\1>/i.exec(s);
  return m ? { description: m[2] } : null;
}

// One Rippling posting, as the job board API (or the page's __NEXT_DATA__) gives it.
function ripplingPost(jp) {
  if (!jp || !jp.description) return null;
  const pr = (jp.payRangeDetails || [])[0];
  return { description: typeof jp.description === 'object' ? Object.values(jp.description).join(' ') : jp.description,
    pay: pr ? { min: first(pr.rangeStart, pr.min), max: first(pr.rangeEnd, pr.max), currency: pr.currency, period: first(pr.frequency, pr.payPeriod) } : null };
}

function jsonLdJobPosting(html) {
  const re = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    let d;
    try { d = JSON.parse(m[1].trim()); } catch (e) { continue; }
    const jp = [].concat(d['@graph'] || d).find(x => x && /JobPosting/.test([].concat(x['@type'] || []).join(' ')));
    if (jp) return jp;
  }
  return null;
}

module.exports = { toText, payFromFields, payFromText, offersEquity, isFounding, detailsOf, fromList, pageUrl, fromPage, salaryString };

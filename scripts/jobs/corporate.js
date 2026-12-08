// ============================================================
// CLTStartups — Corporate tech jobs, pure logic (no network, no disk).
// Key tech roles at Charlotte's large employers, shown in the Careers
// page's "Corporate tech" view. Kept apart from the startup feed: its
// own config (corporates.json), runner (fetch-corporate.js) and data file.
// See CORPORATE-JOBS-PLAN.md.
// ============================================================
'use strict';

const pulse = require('../pulse/lib.js');
const lib = require('./lib.js');

// ── Role filter ──────────────────────────────────────────────
// A role is shown only if its title matches one of these, checked in
// order (most specific first). There is deliberately no seniority level.

const ROLES = [
  ['Solutions & Forward-Deployed', /\bforward[- ]deployed\b|\bsolutions? (engineer|architect|consultant)\b|\bsolution engineering\b|\bsales engineer\b|\bimplementation (engineer|consultant)\b|\bcustomer engineer\b|\btechnical account manager\b|\baccount technologist\b/i],
  ['Data & AI', /\bdata (engineer|scientist|analyst|architect|science)\b|\bmachine learning\b|\bml (engineer|ops)\b|\bai\b|\bartificial intelligence\b|\banalytics engineer\b|\bapplied scientist\b|\bdecision scien/i],
  ['Security', /\bsecurity\b|\bcyber|\bappsec\b|\bidentity\b|\biam\b|\bred team\b/i],
  ['Product', /\bproduct (manager|owner|management|lead)\b|\b(principal|senior|staff|group|sr\.?) pm\b|^pm\b/i],
  ['Technical Program Management', /\btechnical program manager\b|\btpm\b|\bagile (delivery|project) (manager|lead)\b|\bscrum master\b/i],
  ['Customer Success', /\bcustomer success\b|\bclient success\b|\bcustomer experience (manager|lead|program manager|specialist)\b|\b(technical )?support engineer\b/i],
  ['Software Engineering', /\b(software|full[- ]?stack|front[- ]?end|back[- ]?end|mobile|ios|android|web|platform|devops|site reliability|cloud|infrastructure|embedded|java|\.net|python|test|qa|automation)\b[^,;]*\b(engineer|developer|architect)\b|\b(engineer|developer)\b[^,;]*\b(software|full[- ]?stack|front[- ]?end|back[- ]?end|mobile|platform|cloud)\b|^(sr\.? |senior |lead |staff |principal )?(software )?(engineer|developer)( i{1,3}| [1-3])?$|\bsre\b|\bsoftware engineering\b|\bapplication (development|developer|engineer)\b|\bdistinguished engineer\b/i],
  // Added 2026-12-08 (ENH-024).
  ['Design & UX', /\b(product|ux|ui|ui\/ux|user experience|interaction|visual|digital|web|content|service|experience) designer\b|\b(ux|ui|user experience) (design|research|researcher|writer|lead|strategist|architect)\b|\buser research(er)?\b|\bdesign systems?\b|\bdesign technologist\b|\bux\b|\bcontent design\b|\bdesigner\b[^,;]*\bdevelop/i]
];

// Tech internships whose title names no role type ("Intern, Digital Products", "Intern, IT"):
// their own role type (ENH-024, 2026-12-08). Engineering outside software stays out.
const INTERN = /\b(intern|internship|co-?op)\b/i;
const NOT_SOFTWARE = /\b(industrial|mechanical|electrical|civil|chemical|packaging|manufacturing|structural|hvac|facilities|environmental|quality|process)\b/i;

// Out regardless of the above (decided 2026-11-30).
const LEADERSHIP = /\b(director|vice president|vp|head of|chief|cto|cio|ciso|cpo)\b/i;
const VEHICLE = /\b(adas|cae|e\/e|complete vehicle|pre-series|vehicle (systems|engineering|integration|dynamics|sw)|powertrain|chassis|battery|homologation|calibration|fusa|functional safety|hil|sil|ecu|infotainment|body systems)\b/i;
const IT_BUSINESS = /\b(salesforce|sap|servicenow|workday|erp|crm|it business partner|business systems)\b/i;

function roleOf(title) {
  return classify(title).role;
}

// { role } for a kept title, else { role: '', reason } saying why it was left out:
// 'leadership', 'it-business', 'vehicle' (out by policy) or 'no-match' (no role type fits).
function classify(title) {
  const t = String(title || '');
  if (!t) return { role: '', reason: 'no-match' };
  if (LEADERSHIP.test(t)) return { role: '', reason: 'leadership' };
  if (IT_BUSINESS.test(t)) return { role: '', reason: 'it-business' };
  // Vehicle engineering is out, product roles about vehicle hardware included;
  // digital products that merely mention vehicles ("Vehicle Transaction Platform") stay.
  if (VEHICLE.test(t)) return { role: '', reason: 'vehicle' };
  const hit = ROLES.find(([, re]) => re.test(t));
  if (hit) return { role: hit[0] };
  if (INTERN.test(t) && TECHISH.test(t) && !NOT_SOFTWARE.test(t)) return { role: 'Tech Internships' };
  return { role: '', reason: 'no-match' };
}

// ── Near misses (ENH-009) ────────────────────────────────────
// Charlotte-area titles the role filter left out that still look technical, so the
// filter can be tuned from real misses ("Technology Analyst", "Engineer II").
const TECHISH = /\b(engineer(ing)?|developer|development|product|data|analyst|analytics|architect(ure)?|scien(ce|tist)|technolog(y|ist)|technical|software|cloud|digital|devops|systems?|programmer|cyber|security|ai|ml|automation)\b|\bIT\b/i;

// ── Readers ──────────────────────────────────────────────────
// Each returns { jobs: [{ id, title, url, locations, posted, inArea }], requests }.
// inArea: the employer's own search already limited results to the Charlotte area.

// "Posted 6 Days Ago" / "Posted Today" / "Posted 30+ Days Ago" → ISO date.
function workdayPosted(text, now) {
  const s = String(text || '').toLowerCase();
  const day = 86400000;
  if (/today/.test(s)) return new Date(now).toISOString();
  if (/yesterday/.test(s)) return new Date(now - day).toISOString();
  const m = /(\d+)\+?\s+days?/.exec(s);
  return m ? new Date(now - Number(m[1]) * day).toISOString() : '';
}

const READERS = {
  // Workday's public job search: POST with facet filters, 20 results per page.
  workday: {
    requests: (c, page) => ({
      url: 'https://' + c.host + '/wday/cxs/' + c.tenant + '/' + c.site + '/jobs',
      method: 'POST',
      body: JSON.stringify({ appliedFacets: c.facets || {}, limit: 20, offset: page * 20, searchText: c.searchText || '' })
    }),
    more: (data, page) => (data.jobPostings || []).length === 20 && (page + 1) * 20 < (data.total || 0),
    parse: (data, c, now) => (data.jobPostings || []).map(j => ({
      id: (j.bulletFields && j.bulletFields[0]) || j.externalPath,
      title: j.title,
      url: 'https://' + c.host + '/en-US/' + c.site + j.externalPath,
      locations: [j.locationsText],
      posted: workdayPosted(j.postedOn, now),
      inArea: !!(c.facets && c.facets.locationMainGroup)
    }))
  },

  // Eightfold (Microsoft): GET search, 50 per page. The location parameter ranks
  // rather than filters, so each role's own locations are checked.
  eightfold: {
    requests: (c, page) => ({
      url: 'https://' + c.host + '/api/pcsx/search?domain=' + encodeURIComponent(c.domain) +
        '&query=&location=' + encodeURIComponent(c.location) + '&start=' + (page * 50) + '&num=50'
    }),
    more: (data, page) => ((data.data && data.data.positions) || []).length === 50,
    parse: (data, c) => ((data.data && data.data.positions) || []).map(p => ({
      id: String(p.id),
      title: p.name,
      url: 'https://' + c.host + (p.positionUrl || '/careers/job/' + p.id),
      locations: p.locations || [],
      posted: p.postedTs ? new Date(p.postedTs * 1000).toISOString() : '',
      inArea: false
    }))
  },

  // Radancy (Intuit): the site's own results endpoint, searched by a location id
  // (from /search-jobs/locations?term=…). One request returns up to 100 roles as HTML.
  // Every result lists the city or "Multiple Locations" that include it. Do not page with
  // ?p= on /search-jobs/<city>: that silently drops the location filter.
  radancy: {
    requests: (c, page) => ({
      url: 'https://' + c.host + '/search-jobs/results?ActiveFacetID=0&CurrentPage=' + (page + 1) +
        '&RecordsPerPage=100&Distance=' + (c.distance || 50) + '&RadiusUnitType=0&Keywords=' +
        '&Location=' + encodeURIComponent(c.location) + '&Latitude=' + c.lat + '&Longitude=' + c.lon +
        '&ShowRadius=False&IsPagination=False&FacetType=0&SearchResultsModuleName=Search+Results' +
        '&SearchFiltersModuleName=Search+Filters&SortCriteria=0&SortDirection=0&SearchType=1' +
        '&LocationType=4&LocationPath=' + encodeURIComponent(c.locationPath) +
        '&OrganizationIds=' + encodeURIComponent(c.orgId) + '&ResultsType=0',
      headers: { 'X-Requested-With': 'XMLHttpRequest' }
    }),
    more: (data, page) => {
      const html = String((data && data.results) || '');
      const m = /(\d[\d,]*)\s+jobs? found/i.exec(html) || /data-total-job-results="(\d+)"/.exec(html);
      const total = m ? Number(m[1].replace(/,/g, '')) : 0;
      return (page + 1) * 100 < total;
    },
    parse: (data, c) => {
      const html = String((data && data.results) || '');
      const out = [];
      const re = /<a[^>]+href="(\/job\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
      let m;
      while ((m = re.exec(html))) {
        // Two layouts: the title in an <h2> inside the link (Intuit), or the link text itself
        // with the location in a span after it (Citi).
        const h2 = /<h2[^>]*>([\s\S]*?)<\/h2>/.exec(m[2]);
        const after = html.slice(re.lastIndex, re.lastIndex + 600).split(/<li[\s>]|<a\s/)[0];
        const loc = /class="job-location"[^>]*>([\s\S]*?)</.exec(m[2]) || /class="[^"]*job-location[^"]*"[^>]*>([\s\S]*?)</.exec(after);
        const text = h2 ? h2[1] : (/<h[1-6]|<div|<span/.test(m[2]) ? '' : m[2]);
        const title = pulse.decodeEntities(String(text).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
        if (!title) continue;
        out.push({
          id: m[1],
          title: title,
          url: 'https://' + c.host + m[1],
          locations: [loc ? pulse.decodeEntities(loc[1]).trim() : ''],
          posted: '',
          inArea: true          // the search itself is by the Charlotte location id
        });
      }
      return out;
    }
  },

  // Phenom career sites (Lowe's): each page embeds its search results as JSON in
  // phApp.ddo. Use a category landing page (/c/<category>-jobs) — paging a
  // /search-results?category=… URL with from= silently drops the category.
  phenom: {
    html: true,
    requests: (c, page) => ({ url: c.categoryUrl + (page ? (c.categoryUrl.indexOf('?') === -1 ? '?' : '&') + 'from=' + (page * 10) + '&s=1' : '') }),
    more: (html, page) => {
      const s = phenomSearch(html);
      return (page + 1) * 10 < ((s && s.totalHits) || 0);
    },
    parse: (html) => (((phenomSearch(html) || {}).data || {}).jobs || []).map(phenomJob)
  },

  // Phenom's own search endpoint (the one its pages call): several categories and cities in one
  // request of up to 100 roles, filtered on the employer's side. `filters` is
  // { category: [...], city: [...] } using the site's facet values.
  phenomsearch: {
    requests: (c, page) => ({
      url: 'https://' + c.host + '/widgets',
      method: 'POST',
      body: JSON.stringify({ lang: 'en_us', deviceType: 'desktop', country: 'us', pageName: 'search-results',
        ddoKey: 'refineSearch', from: page * 100, size: 100, jobs: true, counts: true,
        all_fields: Object.keys(c.filters || {}), clearAll: false, jdsource: 'facets',
        siteType: 'external', keywords: '', global: true, selected_fields: c.filters || {} })
    }),
    more: (data, page) => (page + 1) * 100 < ((data && data.refineSearch && data.refineSearch.totalHits) || 0),
    parse: (data) => (((data && data.refineSearch) || {}).data || {}).jobs ? data.refineSearch.data.jobs.map(phenomJob) : []
  },

  // Symphony Talent / m-cloud job search (Vanguard): the API behind the employer's careers site.
  // Its location parameter is ignored, so every role is read (100 per request) and filtered here.
  mcloud: {
    requests: (c, page) => ({
      url: 'https://jobsapi-google.m-cloud.io/api/job/search?companyName=' + encodeURIComponent(c.org) +
        '&query=&pageSize=100&offset=' + (page * 100)
    }),
    more: (data, page) => (page + 1) * 100 < ((data && data.totalHits) || 0),
    parse: (data) => ((data && data.searchResults) || []).map(r => r.job || {}).map(j => ({
      id: String(j.id),
      title: j.title,
      url: String(j.url || '').replace(/^http:/, 'https:'),
      locations: [[j.primary_city, j.primary_state].filter(Boolean).join(', ')]
        .concat((j.addtnl_locations || []).map(a => [a.addtnl_city, a.addtnl_state].filter(Boolean).join(', ')))
        .filter(Boolean),
      posted: j.open_date ? new Date(j.open_date + 'Z').toISOString() : '',
      inArea: false
    }))
  },

  // Career sites that render their search server-side and embed it as window.__PRELOAD_STATE__
  // (TIAA): 10 roles a page at /jobs/page/N. `filters` is { field: [values] } using the
  // site's facet values, e.g. { city: ['Charlotte'], category: ['Information Technology'] }.
  preloadstate: {
    html: true,
    requests: (c, page) => {
      const q = [];
      Object.keys(c.filters || {}).forEach(f => (c.filters[f] || []).forEach((v, i) =>
        q.push('filter%5B' + encodeURIComponent(f) + '%5D%5B' + i + '%5D=' + encodeURIComponent(v))));
      return { url: 'https://' + c.host + '/jobs' + (page ? '/page/' + (page + 1) : '') + (q.length ? '?' + q.join('&') : '') };
    },
    more: (html, page) => {
      const s = preloadState(html);
      return !!s && (page + 1) * 10 < (s.totalJob || 0);
    },
    parse: (html, c) => (((preloadState(html) || {}).jobs) || []).map(j => {
      const start = (j.customFields || []).find(f => f.cfKey === 'cf_job_posting_start_date');
      const day = start && /^\d{4}-\d{2}-\d{2}/.exec(start.value);
      return {
        id: j.uniqueID || j.requisitionID,
        title: j.title,
        url: 'https://' + c.host + '/' + String(j.originalURL || '').replace(/^\/+/, ''),
        locations: (j.locations || []).map(l => [l.city, l.stateAbbr || l.state].filter(Boolean).join(', ')),
        workplace: j.isRemote ? 'remote' : '',
        posted: day ? day[0] + 'T00:00:00.000Z' : '',
        inArea: false
      };
    })
  },

  // Jibe career sites (Novant Health): JSON search, 100 per request. `categories` uses the
  // site's category names; each role's own location is checked here.
  jibe: {
    requests: (c, page) => ({
      url: 'https://' + c.host + '/api/jobs?page=' + (page + 1) + '&limit=100' +
        (c.categories || []).map(x => '&categories=' + encodeURIComponent(x)).join('')
    }),
    more: (data, page) => (page + 1) * 100 < ((data && data.totalCount) || 0),
    parse: (data, c) => ((data && data.jobs) || []).map(x => x.data || {}).map(j => ({
      id: String(j.req_id || j.slug),
      title: j.title,
      url: 'https://' + c.host + '/jobs/' + encodeURIComponent(j.slug || j.req_id) + '?lang=en-us',
      locations: [j.full_location || j.location_name || ''],
      posted: j.posted_date ? new Date(j.posted_date.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).toISOString() : '',
      inArea: false
    }))
  },

  // SuccessFactors career sites (Brighthouse Financial): the HTML search page, 25 roles a page,
  // searched by location. Titles often end in their location, e.g. "(Charlotte, NC (Hybrid) or Remote)".
  successfactors: {
    html: true,
    requests: (c, page) => ({
      url: 'https://' + c.host + '/search/?q=&locationsearch=' + encodeURIComponent(c.location || '') +
        (page ? '&startrow=' + (page * 25) : '')
    }),
    more: (html, page) => {
      const m = /Results\s*<b>[^<]*<\/b>\s*of\s*<b>\s*([\d,]+)\s*<\/b>/i.exec(String(html || ''));
      return (page + 1) * 25 < (m ? Number(m[1].replace(/,/g, '')) : 0);
    },
    parse: (html, c) => {
      const out = [];
      String(html || '').split(/<tr class="data-row/).slice(1).forEach(row => {
        const a = /<a href="(\/job\/[^"]+)" class="jobTitle-link">([\s\S]*?)<\/a>/.exec(row);
        if (!a) return;
        const loc = /<span class="jobLocation">([\s\S]*?)<\/span>/.exec(row);
        const date = /class="jobDate[^"]*">\s*([^<]+?)\s*</.exec(row);
        const title = pulse.decodeEntities(a[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
        const posted = date ? Date.parse(date[1] + ' UTC') : NaN;
        out.push({
          id: (/\/(\d+)\/?$/.exec(a[1]) || [])[1] || a[1],
          title: stripPlaceSuffix(title),
          url: 'https://' + c.host + a[1],
          locations: [loc ? pulse.decodeEntities(loc[1]).replace(/\s+/g, ' ').trim() : '', title],
          posted: isNaN(posted) ? '' : new Date(posted).toISOString(),
          inArea: false
        });
      });
      return out;
    }
  },

  // Boards the startup feed already reads.
  greenhouse: {
    requests: c => ({ url: lib.SYSTEMS.greenhouse.feed(c.slug) }),
    more: () => false,
    parse: (data, c) => lib.SYSTEMS.greenhouse.parse(data, c.slug).map(j => Object.assign(j, { inArea: false }))
  },
  smartrecruiters: {
    requests: c => ({ url: lib.SYSTEMS.smartrecruiters.feed(c.slug) }),
    more: () => false,
    parse: (data, c) => lib.SYSTEMS.smartrecruiters.parse(data, c.slug).map(j => Object.assign(j, { inArea: false }))
  }
};

function phenomJob(j) {
  return {
    id: j.jobId || j.jobSeqNo,
    title: j.title,
    // The apply link minus "/apply" is the public posting on the employer's own job system.
    url: String(j.applyUrl || '').replace(/\/apply\/?$/, ''),
    locations: [j.cityStateCountry || j.location].concat((j.multi_location || []).filter(x => x !== j.location)),
    posted: j.postedDate ? new Date(j.postedDate).toISOString() : '',
    inArea: false
  };
}

// "Annuity Analyst (Charlotte, NC (Hybrid) or Remote)" → "Annuity Analyst". Only a final
// bracket that names a place or work arrangement goes: "Engineer (Java)" stays.
function stripPlaceSuffix(title) {
  const t = String(title || '').trim();
  if (!/\)$/.test(t)) return t;
  let depth = 0;
  for (let p = t.length - 1; p >= 0; p--) {
    if (t[p] === ')') depth++;
    else if (t[p] === '(' && --depth === 0) {
      const inner = t.slice(p + 1, -1);
      const head = t.slice(0, p).trim();
      return head && /\b(remote|hybrid|on-?site|[A-Z][a-z]+,\s*[A-Z]{2})\b/.test(inner) ? head : t;
    }
  }
  return t;
}

function preloadState(html) {
  const s = String(html || '');
  const k = 'window.__PRELOAD_STATE__ = ';
  const i = s.indexOf(k);
  if (i === -1) return null;
  // Find the end of the JSON object: match braces, skipping over strings.
  const start = s.indexOf('{', i);
  let depth = 0, inStr = false;
  for (let p = start; p !== -1 && p < s.length; p++) {
    const ch = s[p];
    if (inStr) {
      if (ch === '\\') p++;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try { return JSON.parse(s.slice(start, p + 1)).jobSearch || null; } catch (e) { return null; }
    }
  }
  return null;
}

function phenomSearch(html) {
  const m = /phApp\.ddo\s*=\s*(\{[\s\S]*?\});\s*phApp/.exec(String(html || ''));
  if (!m) return null;
  try { return JSON.parse(m[1]).eagerLoadRefineSearch || null; } catch (e) { return null; }
}

// ── Normalising ──────────────────────────────────────────────

// Charlotte-area key tech roles only, newest first, at most `cap` per employer.
// Remote roles outside the US are not "open to Charlotte residents".
const NON_US = /\b(canada|mexico|india|uk|united kingdom|ireland|germany|poland|philippines|brazil|costa rica|israel|emea|apac|latam)\b/i;

// opts.remoteOk: a Charlotte-headquartered employer whose US remote roles count too (ENH-017).
function inArea(j, opts) {
  const place = lib.placeOf({ locations: j.locations, workplace: j.workplace });
  if (place.charlotte || j.inArea) return true;
  return !!(opts && opts.remoteOk && place.remote && !NON_US.test((j.locations || []).join(' ')));
}

// [{ company, title, url, reason }], one per distinct title, sorted by title.
function nearMisses(raw, employer, opts) {
  const seen = new Set();
  const out = [];
  raw.forEach(j => {
    const title = String(j.title || '').replace(/\s+/g, ' ').trim();
    if (!title || !TECHISH.test(title) || !inArea(j, opts)) return;
    const c = classify(title);
    if (c.role) return;
    const k = title.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ company: employer, title: title, url: j.url || '', reason: c.reason });
  });
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

// Keeps a running record across runs: first and last day each near miss was seen,
// dropping titles not seen for `keepDays`. Employers not read this run (failed or
// left out with --only) keep their entries as they were.
function mergeNearMisses(fresh, previous, readCompanies, now, keepDays) {
  const today = new Date(now).toISOString().slice(0, 10);
  const cutoff = new Date(now - (keepDays || 120) * 86400000).toISOString().slice(0, 10);
  const key = m => (m.company + '|' + m.title).toLowerCase();
  const byKey = new Map();
  (previous || []).forEach(m => byKey.set(key(m), Object.assign({}, m)));
  fresh.forEach(m => {
    const old = byKey.get(key(m));
    byKey.set(key(m), { company: m.company, title: m.title, url: m.url, reason: m.reason,
      first_seen: (old && old.first_seen) || today, last_seen: today });
  });
  const read = new Set(readCompanies);
  return Array.from(byKey.values())
    .filter(m => m.last_seen >= cutoff)
    .map(m => Object.assign(m, { open: m.last_seen === today || (!read.has(m.company) && !!m.open) }))
    .sort((a, b) => a.company.localeCompare(b.company) || a.title.localeCompare(b.title));
}

// opts.maxAgeDays: roles posted longer ago than this are left out (evergreen postings such as
// LendingTree's from 2015), measured from opts.now. Roles with no posting date are kept.
// opts.hidden: if given, an array that receives the qualifying roles not shown, marked
// hidden: 'aged' or 'cap', so the private hiring history still sees every open role.
function selectJobs(raw, employer, cap, opts) {
  const seen = new Set();
  const out = [];
  raw.forEach(j => {
    const title = String(j.title || '').replace(/\s+/g, ' ').trim();
    if (!title || !j.url) return;
    const role = roleOf(title);
    if (!role) return;
    if (!inArea(j, opts)) return;
    const key = employer + ':' + (j.id || j.url);
    const dupe = (title + '|' + (j.locations || []).join(',')).toLowerCase();
    if (seen.has(key) || seen.has(dupe)) return;
    seen.add(key); seen.add(dupe);
    const locs = [];
    (j.locations || []).filter(Boolean).forEach(l => String(l).split(/\s*[;|]\s*/).forEach(x => x && locs.push(x)));
    const clt = locs.find(lib.inCharlotteArea);
    out.push({
      key: key, company: employer, title: title, url: j.url,
      location: clt || locs[0] || 'Charlotte area',
      role: role, posted: j.posted || '',
      remote: lib.placeOf({ locations: j.locations, workplace: j.workplace }).remote
    });
  });
  const hidden = opts && opts.hidden;
  const fresh = out.filter(j => {
    if (!lib.tooOld(j, opts && opts.maxAgeDays, opts && opts.now)) return true;
    if (hidden) hidden.push(Object.assign({}, j, { hidden: 'aged' }));
    return false;
  }).sort((a, b) => (b.posted || '').localeCompare(a.posted || ''));
  const shown = fresh.slice(0, cap || 25);
  if (hidden) fresh.slice(cap || 25).forEach(j => hidden.push(Object.assign({}, j, { hidden: 'cap' })));
  return shown;
}

module.exports = { ROLES, roleOf, classify, READERS, workdayPosted, selectJobs, nearMisses, mergeNearMisses };

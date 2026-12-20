// ============================================================
// CLTStartups — Careers feed, pure logic (no network, no disk).
// Zero dependencies; unit-tested in test.js against real responses.
//
// Jobs come only from a company's own job board: one listed in
// config.json, or one the company's own website links to. Board names
// are never guessed — a guess for "Passport" finds a different Passport.
// ============================================================
'use strict';

const pulse = require('../pulse/lib.js');

// ── Hiring systems ───────────────────────────────────────────
// Each: how to recognise a link to a board, where its public feed is,
// and how to turn the feed into jobs. `tested` = shape checked against a
// live response (fixtures/); the others follow the vendor's published format.

const SYSTEMS = {
  greenhouse: {
    tested: true,
    link: [/(?:job-)?boards(?:-api)?\.greenhouse\.io\/(?:embed\/job_board(?:\/js)?\?for=|v1\/boards\/)?([a-z0-9_-]+)/i],
    feed: s => 'https://boards-api.greenhouse.io/v1/boards/' + s + '/jobs?content=true',
    board: s => 'https://job-boards.greenhouse.io/' + s,
    parse: (d) => (d.jobs || []).map(j => ({
      id: String(j.id), title: j.title, url: j.absolute_url,
      locations: [j.location && j.location.name],
      team: (j.departments || []).map(x => x.name).filter(Boolean)[0] || '',
      type: '', posted: j.first_published || j.updated_at || ''
    }))
  },
  lever: {
    tested: true,
    link: [/jobs\.(?:eu\.)?lever\.co\/([a-z0-9_.-]+)/i],
    feed: s => 'https://api.lever.co/v0/postings/' + s + '?mode=json',
    board: s => 'https://jobs.lever.co/' + s,
    parse: (d) => (Array.isArray(d) ? d : []).map(j => {
      const c = j.categories || {};
      return {
        id: j.id, title: j.text, url: j.hostedUrl,
        locations: (c.allLocations && c.allLocations.length ? c.allLocations : [c.location]),
        team: c.department || c.team || '', type: c.commitment || '',
        workplace: j.workplaceType || '',
        posted: j.createdAt ? new Date(j.createdAt).toISOString() : ''
      };
    })
  },
  ashby: {
    tested: true,
    link: [/jobs\.ashbyhq\.com\/([a-z0-9_.%-]+)/i, /api\.ashbyhq\.com\/posting-api\/job-board\/([a-z0-9_.%-]+)/i],
    feed: s => 'https://api.ashbyhq.com/posting-api/job-board/' + s,
    board: s => 'https://jobs.ashbyhq.com/' + s,
    parse: (d) => (d.jobs || []).filter(j => j.isListed !== false).map(j => ({
      id: j.id, title: j.title, url: j.jobUrl,
      locations: [j.location].concat((j.secondaryLocations || []).map(x => x.location)),
      team: j.department || j.team || '', type: j.employmentType || '',
      workplace: j.workplaceType || '', posted: j.publishedAt || ''
    }))
  },
  smartrecruiters: {
    tested: true,
    link: [/(?:jobs|careers)\.smartrecruiters\.com\/([a-z0-9_-]+)/i],
    feed: s => 'https://api.smartrecruiters.com/v1/companies/' + s + '/postings?limit=100',
    board: s => 'https://jobs.smartrecruiters.com/' + s,
    parse: (d, slug) => (d.content || []).map(j => {
      const l = j.location || {};
      return {
        id: j.id, title: j.name, url: 'https://jobs.smartrecruiters.com/' + slug + '/' + j.id,
        locations: [l.fullLocation || [l.city, l.region].filter(Boolean).join(', ')],
        team: (j.department && j.department.label) || (j.function && j.function.label) || '',
        type: (j.typeOfEmployment && j.typeOfEmployment.label) || '',
        workplace: l.remote ? 'Remote' : l.hybrid ? 'Hybrid' : '',
        posted: j.releasedDate || ''
      };
    })
  },
  workable: {
    link: [/apply\.workable\.com\/(?!api\/)([a-z0-9_-]+)/i, /([a-z0-9-]+)\.workable\.com/i],
    feed: s => 'https://apply.workable.com/api/v1/widget/accounts/' + s,
    board: s => 'https://apply.workable.com/' + s,
    parse: (d) => (d.jobs || []).map(j => ({
      id: j.shortcode || j.url, title: j.title, url: j.url || j.shortlink,
      locations: (j.locations && j.locations.length ? j.locations : [j])
        .map(x => [x.city, x.region || x.state, x.country].filter(Boolean).join(', ')),
      team: j.department || '', type: j.employment_type || '',
      workplace: j.telecommuting ? 'Remote' : '', posted: j.published_on || j.created_at || ''
    }))
  },
  bamboohr: {
    link: [/([a-z0-9-]+)\.bamboohr\.com\/(?:careers|jobs)/i],
    feed: s => 'https://' + s + '.bamboohr.com/careers/list',
    board: s => 'https://' + s + '.bamboohr.com/careers',
    parse: (d, slug) => (d.result || []).map(j => {
      const l = j.location || j.atsLocation || {};
      return {
        id: String(j.id), title: j.jobOpeningName, url: 'https://' + slug + '.bamboohr.com/careers/' + j.id,
        locations: [[l.city, l.state || l.province].filter(Boolean).join(', ')],
        team: j.departmentLabel || '', type: j.employmentStatusLabel || '',
        workplace: j.isRemote ? 'Remote' : '', posted: ''
      };
    })
  },
  breezy: {
    link: [/([a-z0-9-]+)\.breezy\.hr/i],
    feed: s => 'https://' + s + '.breezy.hr/json',
    board: s => 'https://' + s + '.breezy.hr',
    parse: (d) => (Array.isArray(d) ? d : []).map(j => ({
      id: j.id || j.url, title: j.name, url: j.url,
      locations: [(j.location && j.location.name) || ''],
      team: j.department || '', type: (j.type && j.type.name) || '',
      workplace: j.location && j.location.is_remote ? 'Remote' : '', posted: j.published_date || ''
    }))
  },
  rippling: {
    tested: true,
    // The board page carries its job list as JSON in __NEXT_DATA__.
    html: true,
    link: [/ats\.rippling\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([a-z0-9_-]+)/i],
    feed: s => 'https://ats.rippling.com/' + s + '/jobs',
    board: s => 'https://ats.rippling.com/' + s + '/jobs',
    parse: (html) => {
      const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(String(html || ''));
      if (!m) return [];
      const items = [];
      const walk = o => {
        if (Array.isArray(o)) {
          if (o.length && o[0] && typeof o[0] === 'object' && o[0].name && /\/jobs\//.test(o[0].url || '')) o.forEach(x => items.push(x));
          else o.forEach(walk);
        } else if (o && typeof o === 'object') Object.keys(o).forEach(k => walk(o[k]));
      };
      walk(JSON.parse(m[1]));
      return items.map(j => {
        const locs = j.locations || [];
        return {
          id: j.id, title: j.name, url: j.url,
          locations: locs.map(l => l.name || [l.city, l.stateCode].filter(Boolean).join(', ')),
          team: (j.department && (j.department.displayName || j.department.name)) || '',
          type: j.employmentType && (j.employmentType.label || j.employmentType) || '',
          workplace: locs.some(l => /REMOTE/.test(l.workplaceType || '')) ? 'Remote' : '',
          posted: ''
        };
      });
    }
  },
  yc: {
    tested: true,
    // ycombinator.com/companies/<name>/jobs carries its postings as JSON in data-page.
    html: true,
    link: [/(?:www\.)?ycombinator\.com\/companies\/([a-z0-9-]+)/i, /workatastartup\.com\/companies\/([a-z0-9-]+)/i],
    feed: s => 'https://www.ycombinator.com/companies/' + s + '/jobs',
    board: s => 'https://www.ycombinator.com/companies/' + s + '/jobs',
    parse: (html) => {
      const m = /data-page="([^"]+)"/.exec(String(html || ''));
      if (!m) return [];
      const props = (JSON.parse(pulse.decodeEntities(m[1])) || {}).props || {};
      return (props.jobPostings || []).map(j => ({
        id: String(j.id), title: j.title,
        url: /^https?:/.test(j.url || '') ? j.url : 'https://www.ycombinator.com' + (j.url || ''),
        locations: [j.location || ''], team: j.role || '', type: j.type || '',
        workplace: /remote/i.test(j.location || '') ? 'Remote' : '', posted: ''
      }));
    }
  },
  adp: {
    // ADP Workforce Now's public career center; the board is identified by its cid.
    link: [/workforcenow\.adp\.com\/mascsr\/default\/mdf\/recruitment\/recruitment\.html\?cid=([a-f0-9-]{36})/i],
    feed: s => 'https://workforcenow.adp.com/mascsr/default/careercenter/public/events/staffing/v1/job-requisitions?cid=' + s +
      '&ccId=19000101_000001&lang=en_US&locale=en_US&$top=100',
    board: s => 'https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=' + s + '&ccId=19000101_000001&lang=en_US',
    parse: (d, slug) => (d.jobRequisitions || []).map(j => ({
      id: j.itemID || j.requisitionTitle,
      title: j.requisitionTitle,
      url: 'https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=' + slug +
        '&ccId=19000101_000001&jobId=' + encodeURIComponent(j.itemID || '') + '&lang=en_US',
      locations: (j.requisitionLocations || []).map(l => {
        const a = l.address || {};
        return [a.cityName, a.countrySubdivisionLevel1 && a.countrySubdivisionLevel1.codeValue].filter(Boolean).join(', ') ||
          (l.nameCode && (l.nameCode.shortName || l.nameCode.longName)) || '';
      }),
      team: '', type: (j.workLevelCode && j.workLevelCode.shortName) || '',
      workplace: '', posted: j.postDate || ''
    }))
  },
  gem: {
    tested: true,
    // Gem's public job board API (the same list jobs.gem.com/<board> shows).
    link: [/jobs\.gem\.com\/([a-z0-9_-]+)/i, /api\.gem\.com\/job_board\/v0\/([a-z0-9_-]+)/i],
    feed: s => 'https://api.gem.com/job_board/v0/' + s + '/job_posts/',
    board: s => 'https://jobs.gem.com/' + s,
    parse: (d) => (Array.isArray(d) ? d : []).map(j => ({
      id: String(j.id), title: j.title, url: j.absolute_url,
      locations: Array.from(new Set((j.offices || []).map(o => o.location && o.location.name)
        .concat([j.location && j.location.name]).filter(Boolean))),
      team: ((j.departments || [])[0] || {}).name || '',
      type: String(j.employment_type || '').replace(/_/g, '-'),
      workplace: /remote/i.test(j.location_type || '') ? 'Remote' : /hybrid/i.test(j.location_type || '') ? 'Hybrid' : '',
      posted: j.first_published_at || j.created_at || ''
    }))
  },
  teamtailor: {
    tested: true,
    // Every Teamtailor career site publishes its openings as RSS at /jobs.rss.
    html: true,
    link: [/(?<![a-z0-9-])(?!(?:app|www|api|career|scripts|assets|cdn)\.)([a-z0-9-]+)\.teamtailor\.com/i],
    feed: s => 'https://' + s + '.teamtailor.com/jobs.rss',
    board: s => 'https://' + s + '.teamtailor.com/jobs',
    parse: (xml) => {
      const tag = (t, x) => { const m = new RegExp('<' + t + '>([\\s\\S]*?)</' + t + '>').exec(x); return m ? pulse.decodeEntities(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')).trim() : ''; };
      const out = [];
      const re = /<item>([\s\S]*?)<\/item>/g;
      let m;
      while ((m = re.exec(String(xml || '')))) {
        const it = m[1].replace(/<description>[\s\S]*?<\/description>/, '');
        const locs = [];
        const lr = /<tt:location>([\s\S]*?)<\/tt:location>/g;
        let l;
        while ((l = lr.exec(it))) locs.push([tag('tt:city', l[1]) || tag('tt:name', l[1]), tag('tt:country', l[1])].filter(Boolean).join(', '));
        const remote = tag('remoteStatus', it);
        const pub = tag('pubDate', it);
        out.push({
          id: tag('guid', it) || tag('link', it), title: tag('title', it), url: tag('link', it),
          locations: locs, team: tag('tt:department', it), type: '',
          workplace: /fully|remote/i.test(remote) && !/hybrid|none/i.test(remote) ? 'Remote' : /hybrid/i.test(remote) ? 'Hybrid' : '',
          posted: pub && !isNaN(Date.parse(pub)) ? new Date(pub).toISOString() : ''
        });
      }
      return out;
    }
  },
  recruitee: {
    link: [/([a-z0-9-]+)\.recruitee\.com/i],
    feed: s => 'https://' + s + '.recruitee.com/api/offers/',
    board: s => 'https://' + s + '.recruitee.com',
    parse: (d) => (d.offers || []).map(j => ({
      id: String(j.id), title: j.title, url: j.careers_url,
      locations: [j.location || [j.city, j.country].filter(Boolean).join(', ')],
      team: j.department || '', type: j.employment_type_code || '',
      workplace: j.remote ? 'Remote' : '', posted: j.published_at || ''
    }))
  }
};

// Boards we can recognise but cannot read for free — the company is
// still listed as hiring, with a link to its careers page.
const LINK_ONLY = [
  /app\.dover\.com\/(?:jobs|apply)\/[a-z0-9_-]+/i,
  /wellfound\.com\/company\/[a-z0-9_-]+/i, /angel\.co\/company\/[a-z0-9_-]+/i,
  /[a-z0-9-]+\.applytojob\.com/i, /recruiting\.paylocity\.com\/[^"'\s<>]+/i,
  /[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com\/[^"'\s<>]+/i, /jobs\.jobvite\.com\/[a-z0-9_-]+/i,
  // Not read (ENH-014, 2026-12-04): Dover and Paycom load their job lists in the browser from
  // internal APIs; JazzHR (applytojob) and Pinpoint have no public feed confirmed against a live board.
  /[a-z0-9-]+\.pinpointhq\.com/i, /jobs\.dover\.com\/[a-z0-9_-]+/i,
  /recruiting\.ultipro\.com\/[^"'\s<>]+/i,
  /www\.paycomonline\.net\/v4\/ats\/[^"'\s<>]+/i,
  /careers-[a-z0-9-]+\.icims\.com/i
];

// Slugs that appear in board links but are not a company's board.
const NOT_A_BOARD = /^(embed|jobs|v1|api|static|assets|js|css|images?|careers|www|apply|job_board|undefined|null)$/i;

// ── Discovery from a company's own website ───────────────────

// Every recognisable board link in a page, readable systems first.
function findBoards(html) {
  const text = pulse.decodeEntities(String(html || '')).replace(/\\\//g, '/');
  const found = [], seen = new Set();
  Object.keys(SYSTEMS).forEach(ats => {
    SYSTEMS[ats].link.forEach(re => {
      const g = new RegExp(re.source, 'gi');
      let m;
      while ((m = g.exec(text))) {
        const slug = decodeURIComponent(m[1]).replace(/[.\/]+$/, '').toLowerCase();
        if (!slug || NOT_A_BOARD.test(slug) || seen.has(ats + ':' + slug)) continue;
        seen.add(ats + ':' + slug);
        found.push({ ats: ats, slug: slug });
      }
    });
  });
  LINK_ONLY.forEach(re => {
    const m = new RegExp(re.source, 'i').exec(text);
    if (m && !seen.has(m[0])) { seen.add(m[0]); found.push({ ats: 'link', url: 'https://' + m[0].replace(/^https?:\/\//, '') }); }
  });
  return found;
}

const CAREERS_LABEL = /^(see )?(careers?|jobs|join (us|our team|the team)|we'?re hiring|now hiring|hiring|open (roles|positions)|current openings|job openings|work (at|for) [a-z0-9 .]+)( →| ->|!)?$/i;
const CAREERS_PATH = /\/(careers?|jobs|join-us|join-our-team|join-the-team|we-are-hiring|hiring|open-(roles|positions)|openings|job-openings)\/?$/i;

// Does a fetched page look like a careers page (and not a soft 404 or the home page again)?
function looksLikeCareersPage(html, homeHtml) {
  const h = String(html || '');
  if (!h || (homeHtml && h === homeHtml)) return false;
  const title = ((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h) || [])[1] || '');
  const heads = (h.match(/<h[12][^>]*>[\s\S]*?<\/h[12]>/gi) || []).slice(0, 6).join(' ');
  const text = pulse.decodeEntities((title + ' ' + heads).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
  if (/\b(404|not found|page doesn'?t exist)\b/i.test(title)) return false;
  return /\bcareers?\b|\bjobs?\b|\bhiring\b|join (our|the) team|open (roles|positions)|\bopenings\b|work (at|with) us/i.test(text);
}

// Same-site links that look like a careers page, best first.
function findCareersLinks(html, baseUrl) {
  const out = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const host = pulse.hostOf(baseUrl);
  let m;
  while ((m = re.exec(String(html || '')))) {
    const href = m[1].trim();
    const label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    let abs, pathname;
    try { const u = new URL(href, baseUrl); abs = u.toString(); pathname = u.pathname.toLowerCase(); } catch (e) { continue; }
    if (!/^https?:/.test(abs)) continue;
    // Whole words only: "/articles/path-joins-nvidia", "/features/jobboard" and a
    // "Join" newsletter button are not careers pages.
    const byLabel = label.length <= 40 && CAREERS_LABEL.test(label);
    const byPath = CAREERS_PATH.test(pathname);
    if (!byLabel && !byPath) continue;
    const h = pulse.hostOf(abs);
    if (h !== host && !h.endsWith('.' + host)) continue;            // board links are handled by findBoards
    const rank = (byPath ? 0 : 1) + (/careers?|jobs/.test(label + pathname) ? 0 : 1);
    if (!out.some(o => o.url === abs)) out.push({ url: abs, rank: rank });
  }
  return out.sort((a, b) => a.rank - b.rank).map(o => o.url);
}

// ── Plain careers pages (no hiring system) ───────────────────
// Many small companies list each opening as a link to its own page under the
// careers page: /company/careers/customer-service-representative. Navigation
// pages that live there too (benefits, culture…) are left out by name.

const NOT_A_JOB = /^(benefits|perks|culture|our culture|life at\b.*|our (team|values|story|mission)|values|team|about( us)?|faq|faqs|apply( now)?|view (all|more|jobs|openings|positions|roles)|see (all|more|openings|open positions)|learn more|read more|careers?|jobs|open (positions|roles)|openings|internships?|students|university|diversity.*|inclusion|equal opportunity|privacy.*|terms.*|back|next|previous|home|contact( us)?|search|explore|join (us|our team))$/i;

const GENERIC_LINK = /^(read more|learn more|view( (role|job|position|details))?|details|more( info)?|apply( now)?|see (role|job|details))\s*(→|->|›)?$/i;

function cleanText(s) {
  return pulse.decodeEntities(String(s || '').replace(/<svg[\s\S]*?<\/svg>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// A card hidden on every screen size is a role taken down but left in the page (Elementor's
// hidden-desktop/tablet/mobile classes; Left Main REI, 2026-12-20).
function hiddenEverywhere(chunk) {
  return (String(chunk).match(/class\s*=\s*["'][^"']*["']/gi) || []).some(c =>
    /elementor-hidden-desktop/.test(c) && /elementor-hidden-tablet/.test(c) && /elementor-hidden-mobile/.test(c));
}

// The role card around a link whose own text is generic or empty ("Read more", an arrow icon):
// the last heading before the link (after the previous link) is the title, and the short
// lines between them ("Full Time", "Remote") describe it.
function cardBefore(html, index) {
  let before = String(html).slice(Math.max(0, index - 3000), index);
  before = before.slice(before.lastIndexOf('</a>') + 1);
  const re = /<h([1-5])[^>]*>([\s\S]*?)<\/h\1>/gi;
  let m, last = null;
  while ((m = re.exec(before))) last = m;
  if (!last) return { title: '', pieces: [], hidden: hiddenEverywhere(before) };
  const pieces = before.slice(last.index + last[0].length).replace(/<br\s*\/?>/gi, '<i>').split(/<[^>]+>/).map(cleanText).filter(Boolean);
  return { title: cleanText(last[2]), pieces: pieces, hidden: hiddenEverywhere(before) };
}

function findJobPageLinks(html, pageUrl) {
  let base;
  try { base = new URL(pageUrl); } catch (e) { return []; }
  const basePath = base.pathname.replace(/\/+$/, '');
  const out = [], seen = new Set();
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    let u;
    try { u = new URL(m[1].trim(), base); } catch (e) { continue; }
    if (pulse.hostOf(u.href) !== pulse.hostOf(base.href)) continue;
    const p = u.pathname.replace(/\/+$/, '');
    const child = basePath && p.indexOf(basePath + '/') === 0 && p.length > basePath.length + 3;
    const jobPath = /\/(jobs?|careers?|positions?|openings?|roles?|opportunities)\/[a-z0-9][a-z0-9-]{2,}$/i.test(p) ||
      // One page per role at the top of the site: /career-marketing-manager (Wellzesta, Webflow).
      /^\/(careers?|jobs?|positions?|openings?)-[a-z0-9][a-z0-9-]{2,}$/i.test(p);
    if (!child && !jobPath) continue;
    const heading = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(m[2]);
    let title = cleanText(heading ? heading[1] : m[2]);
    const card = cardBefore(html, m.index);
    if (card.hidden) continue;
    // A "Read more" link or bare icon under the role's card: the card's own heading is the title.
    if (!title || GENERIC_LINK.test(title)) title = card.title;
    if (title.length < 3 || title.length > 120 || NOT_A_JOB.test(title)) continue;
    const url = u.origin + u.pathname;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url: url, title: title });
  }
  return out;
}

const LOOKS_LIKE_PLACE = new RegExp([
  ',\\s*[A-Z]{2}\\b', ',\\s*(north|south) carolina\\b',
  '^(remote|hybrid|on-?site|in[- ]office|anywhere)\\b', '\\b(remote|hybrid)\\b',
  // Countries and regions small companies commonly hire in, written on their own.
  '^(united states|usa|us|canada|mexico|brazil|colombia|argentina|costa rica|latam|latin america|' +
    'united kingdom|uk|ireland|europe|emea|poland|ukraine|portugal|spain|germany|' +
    'india|nepal|pakistan|philippines|vietnam|sri lanka|bangladesh|apac|asia|australia|south africa|nigeria|kenya|egypt)$'
].join('|'), 'i');

// "US - Charlotte", "IN - Pune"
const COUNTRY_CITY = /^[A-Z]{2,3}\s*[-–:]\s*[A-Z][A-Za-z .'-]{2,30}$/;

// One job's own page: the main heading, and the short location line under it.
function parseJobDetail(html, url) {
  const h = String(html || '');
  const ld = parseJsonLdJobs(h, url);
  if (ld.length) return ld[0];
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>([\s\S]{0,1500})/i.exec(h);
  if (!h1) return null;
  // Only the short lines between the heading and the description: "Full time · Nepal",
  // then badges just above the heading ("Charlotte, NC · Full-time" over the title), after any nav.
  const header = h1[2].split(/<h[2-6]\b/i)[0];
  let above = h.slice(Math.max(0, h1.index - 3000), h1.index);
  above = above.slice(Math.max(above.lastIndexOf('</nav>'), above.lastIndexOf('</h1>'), above.lastIndexOf('</h2>'), 0));
  let location = '', type = '', workplace = '';
  const re = /<(p|span|div|li)[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  // Above the heading, only innermost elements: a badge row's wrapper would run them together.
  const leaf = /<(p|span|div|li)[^>]*>((?:(?!<(?:p|span|div|li)\b)[\s\S])*?)<\/\1>/gi;
  for (const [part_, rx] of [[header, re], [above, leaf]]) { rx.lastIndex = 0;
  while ((m = rx.exec(part_))) {
    const line = cleanText(m[2]);
    if (!line || line.length > 80) continue;
    // One line can hold several facts: "On-site Full-time · W-2 $50–70".
    for (const part of line.split(/\s*[·•|]\s*/)) {
      if (!part || /\$|\bw-?2\b|\b1099\b|salary|per hour|\/hr\b/i.test(part)) continue;
      if (!type && part.length <= 30 && typeOf(part)) type = typeOf(part);
      const wp = /\b(remote|hybrid|on-?site|in[- ]office)\b/i.exec(part);
      if (!workplace && wp) workplace = /remote/i.test(wp[1]) ? 'Remote' : /hybrid/i.test(wp[1]) ? 'Hybrid' : 'On-site';
      const place = part.replace(/\b(on-?site|in[- ]office|full[- ]?time|part[- ]?time|contract(or)?|internship|temporary)\b/gi, ' ')
        .replace(/\s+/g, ' ').replace(/^[\s,–-]+|[\s,–-]+$/g, '');
      if (!location && place && (LOOKS_LIKE_PLACE.test(place) || COUNTRY_CITY.test(place) || (place.length <= 40 && CHARLOTTE_AREA.test(place)))) location = place;
    }
  }
  }
  // Labelled rows at the top of the description: "Location: Greenville, SC", "Employment Type: Full-time".
  const body = h.slice(h1.index, h1.index + 5000);
  const lab = /<(p|li|div)[^>]*>\s*(?:<(?:strong|b|span)[^>]*>)?\s*(location|job location|location type|workplace|work type|employment type|job type|type)\s*:?\s*(?:<\/(?:strong|b|span)>)?\s*:?\s*([^<]{2,80})<\/\1>/gi;
  while ((m = lab.exec(body))) {
    const label = m[2].toLowerCase(), value = cleanText(m[3]).replace(/^:\s*/, '');
    if (!value) continue;
    if (label === 'location' || label === 'job location') { if (!location) location = value; }
    else if (/location type|workplace|work type/.test(label)) {
      if (!workplace) workplace = /hybrid/i.test(value) ? 'Hybrid' : /remote/i.test(value) ? 'Remote' : /on-?site|in[- ]office/i.test(value) ? 'On-site' : '';
    } else if (!type) type = typeOf(value);
  }
  // A directory company's on-site or hybrid role with no city named is in Charlotte.
  if (!location && (workplace === 'On-site' || workplace === 'Hybrid')) location = 'Charlotte area (' + workplace.toLowerCase() + ')';
  return { id: url, title: cleanText(h1[1].replace(/<br\s*\/?>/gi, ' ')), url: url, locations: [location], team: '', type: type, workplace: workplace === 'Remote' ? 'Remote' : '', posted: '' };
}

// A careers site that is one role's page (config `jobPage`): the role counts only while the
// page has a real role title and an apply button, so a page that drops the role shows nothing.
function parseSingleJobPage(html, url) {
  const d = parseJobDetail(html, url);
  if (!d || !d.title || d.title.length > 120 || NOT_A_JOB.test(d.title)) return [];
  if (!/>\s*apply\b/i.test(String(html || ''))) return [];
  return [d];
}

// ── Careers pages that list roles but link out to a board we can't read ──
// Some companies list each opening on their own careers page (title and location)
// but the role link goes to Wellfound, LinkedIn or another board that refuses
// automated reads (Tada AI: Framer page → wellfound.com/jobs/…). The page itself
// is the company's word on what is open, so the roles are taken from it.
const ROLE_LINK = [
  /^https?:\/\/(www\.)?wellfound\.com\/jobs\/\d+/i, /^https?:\/\/(www\.)?angel\.co\/[^/]+\/jobs\/\d+/i,
  /^https?:\/\/([a-z]+\.)?linkedin\.com\/jobs\/view\/[^/?#]+/i,
  /^https?:\/\/app\.dover\.com\/apply\/[^/]+\/[0-9a-f-]{8,}/i, /^https?:\/\/jobs\.dover\.com\/[^/]+\/[0-9a-f-]{8,}/i,
  /^https?:\/\/[a-z0-9-]+\.applytojob\.com\/apply\/[a-z0-9]+/i,
  /^https?:\/\/(www\.)?indeed\.com\/(viewjob|job)\b/i
];

function findListedRoles(html, pageUrl) {
  const out = [], seen = new Set();
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const href = pulse.decodeEntities(m[1].trim());
    if (!ROLE_LINK.some(r => r.test(href))) continue;
    // The card's text pieces, in order: the first is the title, a later one that reads
    // as a place is the location.
    let pieces = m[2].replace(/<svg[\s\S]*?<\/svg>/gi, ' ').split(/<[^>]+>/).map(cleanText).filter(Boolean);
    const card = cardBefore(html, m.index);
    if (card.hidden) continue;
    // A bare icon or "Apply" link: the card's heading and the lines under it describe the role.
    if (!pieces.length || GENERIC_LINK.test(pieces.join(' '))) pieces = card.title ? [card.title].concat(card.pieces) : [];
    const title = (pieces[0] || '').replace(/\s*(→|->|›)\s*$/, '');
    if (title.length < 3 || title.length > 120 || NOT_A_JOB.test(title) || LOOKS_LIKE_PLACE.test(title)) continue;
    const location = pieces.slice(1).find(p => p.length <= 60 && (LOOKS_LIKE_PLACE.test(p) || CHARLOTTE_AREA.test(p))) || '';
    // Two roles can share one link (a copied card), so a role is its title on this page.
    const id = String(pageUrl).replace(/[#?].*$/, '') + '#' + title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (seen.has(id)) continue;                                      // desktop and mobile copies of a card
    seen.add(id);
    out.push({
      id: id, title: title, url: href.replace(/^http:/, 'https:'), locations: [location], team: '',
      type: pieces.slice(1).map(typeOf).find(Boolean) || '',
      workplace: pieces.slice(1).some(p => /^remote\b/i.test(p)) ? 'Remote' : '', posted: ''
    });
  }
  return out;
}

// schema.org JobPosting entries embedded in a careers page.
function parseJsonLdJobs(html, pageUrl) {
  const jobs = [];
  const re = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch (e) { continue; }
    const stack = [data];
    while (stack.length) {
      const x = stack.pop();
      if (!x || typeof x !== 'object') continue;
      if (Array.isArray(x)) { x.forEach(y => stack.push(y)); continue; }
      if (x['@graph']) stack.push(x['@graph']);
      if (x.itemListElement) stack.push(x.itemListElement);
      if (x.item) stack.push(x.item);
      const type = [].concat(x['@type'] || []);
      if (type.indexOf('JobPosting') === -1 || !x.title) continue;
      const locs = [].concat(x.jobLocation || []).map(l => {
        const a = (l && l.address) || {};
        return typeof a === 'string' ? a : [a.addressLocality, a.addressRegion].filter(Boolean).join(', ');
      });
      jobs.push({
        id: x.identifier && (x.identifier.value || x.identifier) || x.url || x.title,
        title: pulse.decodeEntities(String(x.title)).trim(),
        url: x.url || pageUrl,
        locations: locs,
        team: '', type: [].concat(x.employmentType || [])[0] || '',
        workplace: /TELECOMMUTE/i.test(String(x.jobLocationType || '')) ? 'Remote' : '',
        posted: x.datePosted || ''
      });
    }
  }
  return jobs;
}

// ── Normalising jobs ─────────────────────────────────────────

const CHARLOTTE_AREA = /\b(charlotte|clt|fort mill|rock hill|tega cay|mooresville|davidson|cornelius|huntersville|matthews|mint hill|concord|kannapolis|gastonia|pineville|indian trail|waxhaw|monroe|belmont|ballantyne|lake norman|lake wylie|harrisburg|stallings)\b/i;

const GENERAL_APPLICATION = /\b(general (interest|application|applications|consideration)|open application|talent (pool|community|network)|future (opportunities|openings|roles)|don'?t see (a|the|your)|spontaneous|join our talent|expression of interest|always hiring)\b/i;

// On-site jobs left off the page (ENH-030, decided 2026-12-08): work done at a storefront,
// clinic or on a route (groomers, attendants, cleaners, drivers, store staff), and hands-on
// clinical roles (vets, doctors, nurses, techs). Clinical leadership stays: chief medical or
// clinical officers, medical directors, heads and VPs of clinical teams.
const STOREFRONT = /\b(groomers?|grooming|bathers?|kennel|dog (daycare|handler|walker|sitter)|pet (sitter|handler)|daycare attendant|(laundry|customer service|front desk|lobby|pool|parking|store|retail|sales floor) (attendant|associate|clerk)|attendant|clothing care|cleaning (position|technician|crew)|cleaners?|custodian|janitor|housekeep\w*|(route|delivery|cdl|truck|courier) drivers?|store (manager|associate|lead)|(assistant )?shift (lead|leader|supervisor)|cashiers?|baristas?|bartenders?|line cook|dishwasher|stock associate|warehouse associate|(front|support) desk (position|associate|agent)|receptionist)\b/i;
const CLINICIAN = /\b(veterinarians?|dvm|(veterinary|vet) (technician|tech|assistant|nurse)|physicians?|doctors?|surgeons?|hospitalists?|nurses?|rn|lpn|cna|nurse practitioner|np|physician assistant|pa-c|dentists?|dental (hygienist|assistant)|hygienist|pharmacists?|pharmacy technician|medical assistant|phlebotomist|paramedic|emt|(physical|occupational|speech|respiratory|massage) therapist|radiolog\w*|sonographer|psychiatrist|clinician)\b/i;
// Office roles that name a clinical field ("Nurse Informatics Product Manager") are not clinicians.
const CLINICAL_DESK = /\b(product|program|project|software|engineer\w*|developer|data|analyst|informatics|implementation|success|sales|marketing|recruit\w*|account|operations manager)\b/i;
const CLINICAL_LEAD = /\b(chief|cmo|cno|cco|medical director|clinical director|director of (clinical|medical|nursing)|vp|vice president|head of)\b/i;

// '' for a job to show, else why it is left out: 'storefront' or 'clinician'.
function onSiteReason(title) {
  const t = String(title || '');
  if (STOREFRONT.test(t)) return 'storefront';
  if (CLINICIAN.test(t) && !CLINICAL_LEAD.test(t) && !CLINICAL_DESK.test(t)) return 'clinician';
  return '';
}

function placeOf(job) {
  const locs = (job.locations || []).filter(Boolean).map(String);
  const all = locs.join(' | ');
  const remote = /remote/i.test(job.workplace || '') || /\bremote\b|\banywhere\b|\bvirtual\b/i.test(all);
  const charlotte = locs.some(inCharlotteArea);
  return { charlotte: charlotte, remote: remote };
}

// A Charlotte-area town name, unless a state other than NC/SC follows it ("Concord, NH",
// "Monroe, LA", "Charlotte, MI"). Locations may hold several places ("A; B | C").
const OTHER_STATE = new RegExp('^\\s*,\\s*(?!(NC|SC|North Carolina|South Carolina)\\b)(' +
  'A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[DEHJMVY]|O[HKR]|PA|RI|S[D]|T[NX]|UT|V[AT]|W[AIVY]|' +
  'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|' +
  'Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|' +
  'Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Dakota|Ohio|Oklahoma|Oregon|' +
  'Pennsylvania|Rhode Island|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|' +
  'Wisconsin|Wyoming)\\b');
function inCharlotteArea(loc) {
  return String(loc || '').split(/\s*[;|]\s*/).some(part => {
    const re = new RegExp(CHARLOTTE_AREA.source, 'gi');
    let m;
    while ((m = re.exec(part))) {
      if (!OTHER_STATE.test(part.slice(m.index + m[0].length))) return true;
    }
    return false;
  });
}

function typeOf(raw) {
  const t = String(raw || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!t) return '';
  if (/intern/.test(t)) return 'Internship';
  if (/contract|freelance|consult/.test(t)) return 'Contract';
  if (/parttime/.test(t)) return 'Part-time';
  if (/temp|seasonal/.test(t)) return 'Temporary';
  if (/fulltime|permanent|regular/.test(t)) return 'Full-time';
  return '';
}

// Broad team buckets for the page's filter, from the board's department and the title.
const TEAMS = [
  ['Engineering', /engineer|developer|software|devops|sre\b|data scien|machine learning|\bml\b|\bai\b|architect|qa\b|quality assurance|it support|security|technical|firmware|robotics|hardware|mechanical|electrical/i],
  ['Product & Design', /product|design|ux|ui\b|research/i],
  ['Sales', /sales|account executive|business development|\bbdr\b|\bsdr\b|partnerships|account manager/i],
  ['Marketing', /marketing|brand|content|communications|growth|social media|seo|demand gen/i],
  ['Customer', /customer|support|success|implementation|onboarding|service|client|clinical/i],
  ['Operations', /operations|ops\b|logistics|supply|field|technician|warehouse|manufacturing|production|pilot|driver|crew|groomer|bather|care|daycare|kennel|attendant|cleaning|store manager|associate/i],
  ['Finance & People', /financ|accountant|accounting|fp&a|bookkeep|controller|legal|counsel|people|hr\b|human resources|recruit|talent|payroll|admin|office|assistant/i]
];
function teamOf(job) {
  const dept = String(job.team || ''), title = String(job.title || '');
  for (const src of [dept, title]) {
    for (const [name, re] of TEAMS) if (re.test(src)) return name;
  }
  return 'Other';
}

// dropped (optional): an array that receives { company, title, reason } for on-site jobs left out.
function normalizeJobs(raw, company, source, dropped) {
  const out = [], seen = new Set();
  raw.forEach(j => {
    const title = String(j.title || '').replace(/\s+/g, ' ').trim().replace(/(\w{3,})\.$/, '$1');
    const url = String(j.url || '').trim();
    if (!title || !url || GENERAL_APPLICATION.test(title)) return;
    const why = onSiteReason(title);
    if (why) { if (dropped) dropped.push({ company: company, title: title, reason: why }); return; }
    const key = source + ':' + (j.id || url);
    if (seen.has(key)) return;
    seen.add(key);
    const place = placeOf(j);
    const locs = (j.locations || []).filter(Boolean).map(s => String(s).trim()).filter(Boolean);
    const posted = j.posted && !isNaN(new Date(j.posted)) ? new Date(j.posted).toISOString() : '';
    let location = Array.from(new Set(locs)).slice(0, 3).join(' · ');
    if (place.remote && !/remote/i.test(location)) location = location ? 'Remote · ' + location : 'Remote';
    out.push({
      key: key, company: company, title: title, url: url,
      location: location,
      charlotte: place.charlotte, remote: place.remote,
      team: teamOf(j), type: typeOf(j.type), posted: posted
    });
  });
  return out;
}

// Posted longer ago than maxAgeDays (when set). Roles with no posting date are never too old.
function tooOld(job, maxAgeDays, now) {
  if (!maxAgeDays || !job || !job.posted) return false;
  const t = Date.parse(job.posted);
  return !isNaN(t) && t < (now || Date.now()) - maxAgeDays * 86400000;
}

// ── Merge with the stored feed ───────────────────────────────

// Current openings only: a job that left the board is gone. first_seen
// survives, and a company whose board could not be read this run keeps
// its stored jobs rather than appearing to stop hiring.
function mergeJobs(fresh, previous, failedCompanies, now) {
  const prev = new Map((previous || []).map(j => [j.key, j]));
  const failed = new Set(failedCompanies || []);
  const iso = new Date(now || Date.now()).toISOString();
  const out = fresh.map(j => Object.assign({}, j, { first_seen: (prev.get(j.key) || {}).first_seen || iso }));
  (previous || []).forEach(j => { if (failed.has(j.company)) out.push(j); });
  return out.sort((a, b) =>
    (b.first_seen || '').localeCompare(a.first_seen || '') || a.company.localeCompare(b.company) || a.title.localeCompare(b.title));
}

// Daily open-role counts per company, for trends later. Kept to `days`.
function updateHistory(history, jobs, now, days) {
  const h = Object.assign({}, history || {});
  const day = new Date(now || Date.now()).toISOString().slice(0, 10);
  const counts = {};
  jobs.forEach(j => { counts[j.company] = (counts[j.company] || 0) + 1; });
  h[day] = counts;
  const keep = Object.keys(h).sort().slice(-(days || 120));
  const out = {};
  keep.forEach(k => { out[k] = h[k]; });
  return out;
}

module.exports = {
  tooOld,
  SYSTEMS, LINK_ONLY, findBoards, findCareersLinks, parseJsonLdJobs,
  looksLikeCareersPage, findJobPageLinks, findListedRoles, parseJobDetail, parseSingleJobPage, inCharlotteArea, placeOf, typeOf, teamOf, normalizeJobs, onSiteReason, mergeJobs, updateHistory, GENERAL_APPLICATION
};

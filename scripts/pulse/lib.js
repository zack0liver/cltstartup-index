// ============================================================
// CLTStartups — Pulse feed, pure logic (no network, no disk).
// Zero dependencies. Everything here is unit-tested in test.js.
//
// The idea in one paragraph: Google News only hands back a headline
// and a publisher, which is not enough to tell the Charlotte startup
// "REBEL" from Rebel Wilson. So instead of judging the headline alone,
// each company is searched several ways — name + its own domain,
// name + words from its description, name + Charlotte/N.C. phrases,
// and the bare name — and an article is scored by WHICH searches
// surfaced it. Google matches those extra words against the full
// article text, so "found by the domain search" is evidence the
// headline cannot give. The bare-name search earns trust only in
// proportion to how often its results are confirmed by the others.
// ============================================================
'use strict';

// ── Text helpers ─────────────────────────────────────────────

function escapeRegex(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

function normalizeTitle(t) {
  return String(t || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function titleSimilarity(a, b) {
  const sa = new Set(normalizeTitle(a).split(' ').filter(Boolean));
  const sb = new Set(normalizeTitle(b).split(' ').filter(Boolean));
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  sa.forEach(w => { if (sb.has(w)) inter++; });
  return inter / (sa.size + sb.size - inter);
}

function hostOf(url) {
  const m = String(url || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '').split(/[/?#]/)[0];
  return m.toLowerCase();
}

// Same article, different tracking parameters ⇒ same key.
function canonicalUrl(url) {
  let u = String(url || '').trim();
  if (!u) return '';
  u = u.replace(/#.*$/, '');
  const q = u.indexOf('?');
  if (q !== -1) {
    const keep = u.slice(q + 1).split('&').filter(p =>
      p && !/^(utm_[a-z]+|oc|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|cmpid|ncid|sref|igshid|csrc)=/i.test(p));
    u = u.slice(0, q) + (keep.length ? '?' + keep.join('&') : '');
  }
  return u.replace(/\/$/, '');
}

// ── CSV (quoted fields, embedded commas and newlines) ────────

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  if (!rows.length) return [];
  const headers = rows[0].map(h => h.trim().toLowerCase());
  return rows.slice(1)
    .filter(r => r.some(v => v.trim() !== ''))
    .map(r => {
      const o = {};
      headers.forEach((h, i) => { if (h) o[h] = (r[i] || '').trim(); });
      return o;
    });
}

// ── Google News RSS ──────────────────────────────────────────

function parseRSS(xml) {
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const block = m[1];
    const tag = name => {
      const t = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>').exec(block);
      return t ? decodeEntities(t[1]).trim() : '';
    };
    const rawTitle = tag('title');
    const link = tag('link') || tag('guid');
    if (!rawTitle || !link) continue;
    const src = /<source(?:\s+url="([^"]*)")?[^>]*>([\s\S]*?)<\/source>/.exec(block);
    const source = src ? decodeEntities(src[2]).trim() : '';
    const sourceUrl = src && src[1] ? decodeEntities(src[1]).trim() : '';
    const published = new Date(tag('pubDate'));
    if (isNaN(published.getTime())) continue;
    items.push({
      title: cleanTitle(rawTitle, source),
      url: canonicalUrl(link),
      source: source,
      sourceUrl: sourceUrl,
      published: published.toISOString()
    });
  }
  return items;
}

// Google appends " - Publisher" to every headline.
function cleanTitle(rawTitle, source) {
  const t = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (source && t.endsWith(' - ' + source)) return t.slice(0, -(' - ' + source).length).trim();
  return t;
}

// ── Company profiles ─────────────────────────────────────────

// Words that say nothing about what a specific company does.
const STOPWORDS = new Set(('the a an and or but in on at to for of with by from as is are was were be been have has ' +
  'had do does did will would could should may might can that this these those we you they it its our your their ' +
  'who which what how when where why all any each every both few more most other some such not only own same so ' +
  'than too very just about into never always across up out off over under less while through get gets make ' +
  'makes build builds building built use uses used using help helps helping find new big small first next best ' +
  'top one two three leading innovative seamless powerful world modern simple smart fast faster free time real ' +
  'platform software solution solutions company companies startup startups tech technology technologies inc llc ' +
  'corp app apps tool tools service services product products team teams work works business businesses firm ' +
  'firms organization organizations customers customer clients client users people based driven focused powered ' +
  'led backed committed dynamic stunning future experience experiences data digital online mobile cloud ai ' +
  'management manage system systems process processes resource resources perfect great quality high heights ' +
  'everyday entire including around between together anywhere anytime support supporting connecting connects ' +
  'connect bringing brings giving gives think feel good made most-wanted finds prices price sales insights ' +
  'local community program programs week monthly early stage growth growing hub hq charlotte clt carolina ' +
  'carolinas north south region regional greater area surrounding').split(/\s+/));

function tokenize(text) {
  return String(text || '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9+&]+/).filter(Boolean);
}

// "brewers" ≈ "brewery", "bank" ≈ "banking": shared stem, cheap and dependency-free.
function stem(w) {
  let s = w;
  for (let pass = 0; pass < 2; pass++) {
    // Short stems are left alone so "parking" never collapses into "park".
    const m = /^(.{5,}?)(ies|ers|ery|ing|er|es|ed|y)$/.exec(s) || /^(.{4,}?)s$/.exec(s);
    if (!m) break;
    s = m[1];
  }
  return s;
}
function sameStem(a, b) { return a === b || (a.length >= 4 && b.length >= 4 && stem(a) === stem(b)); }

function splitList(s) {
  return String(s || '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean);
}

// Build the list of things an article could say that tie it to this company.
// Phrases (two adjacent meaningful words, or a multi-word pulse_keywords entry)
// are far more specific than single words, so they are preferred in searches.
function contextTerms(description, category, keywords, nameTokens) {
  const words = [], phrases = [], ownerTerms = [], seen = new Set();
  const add = (list, t) => { if (!seen.has(t)) { seen.add(t); list.push(t); } };
  const meaningful = w => w.length >= 4 && !STOPWORDS.has(w) && !nameTokens.has(w) && !/^\d+$/.test(w);

  splitList(keywords).forEach(k => {
    const kl = k.toLowerCase();
    if (/[\s-]/.test(kl)) { add(phrases, kl); ownerTerms.push(kl); }
    else if (kl.length >= 3 && !nameTokens.has(kl)) { add(words, kl); ownerTerms.push(kl); }
  });

  String(description || '').split(/[.!?;:()|—–\n]+/).forEach(sentence => {
    const toks = tokenize(sentence);
    for (let i = 0; i < toks.length; i++) {
      if (meaningful(toks[i])) add(words, toks[i]);
      if (i + 1 < toks.length && meaningful(toks[i]) && meaningful(toks[i + 1])) {
        add(phrases, toks[i] + ' ' + toks[i + 1]);
      }
    }
  });
  tokenize(category).forEach(w => { if (meaningful(w)) add(words, w); });
  return { words: words, phrases: phrases, ownerTerms: ownerTerms };
}

// "Lucid Bots" also appears as "LucidBots"; "FastBreak.ai" as "FastBreak AI".
function nameForms(name) {
  const forms = new Set();
  String(name || '').split('/').map(s => s.trim()).filter(Boolean).forEach(n => {
    forms.add(n);
    if (/\s/.test(n)) forms.add(n.replace(/\s+/g, ''));
    const dot = /^(.+)\.(ai|io|co|app)$/i.exec(n);
    if (dot) forms.add(dot[1] + ' ' + dot[2].toUpperCase());
  });
  return Array.from(forms);
}

function buildProfiles(rows, config) {
  const overrides = (config && config.companies) || {};
  const profiles = [], seen = new Set();
  rows.forEach(r => {
    const name = (r.title || '').trim();
    if (!name || (r.status || '').toUpperCase().trim() !== 'APPROVED') return;
    if (seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    const o = overrides[name] || {};
    if (o.skip) return;

    // Settings in config.json win over the sheet's pulse_* columns, so tuning has one home.
    const searches = Array.isArray(o.searches) ? o.searches.slice()
      : ((r.pulse_query || '').trim() ? [(r.pulse_query || '').trim()] : []);
    // A former name is searched for too, so coverage from before a rename still matches.
    const aliases = [].concat(splitList(r.pulse_aliases), o.aliases || [], o.formerly || [])
      .filter(a => a && a.toLowerCase() !== name.toLowerCase());
    const forms = nameForms(name);
    aliases.forEach(a => { if (!forms.some(f => f.toLowerCase() === a.toLowerCase())) forms.push(a); });

    const nameTokens = new Set(tokenize(forms.join(' ')));
    const keywords = Array.isArray(o.keywords) ? o.keywords.join(',') : (r.pulse_keywords || '');
    const terms = contextTerms(r.description, r.category, keywords, nameTokens);

    profiles.push({
      name: name,
      forms: forms,
      domain: hostOf(o.domain || r.domain || r.link || ''),
      // Skip the name+domain search when the domain reads like ordinary words ("polymer.co").
      domainSearch: o.domainSearch !== false,
      // "unique": an invented name, trusted on sight. "shared": always needs proof. Unset: measured each run.
      nameKind: o.name === 'unique' || o.name === 'shared' ? o.name : '',
      category: (r.category || '').trim(),
      isEcosystem: (r.category || '').trim().toLowerCase() === 'ecosystem',
      nameHasCharlotte: /\b(charlotte|clt)\b/i.test(name),
      // For statewide or national organisations: show only stories tied to Charlotte.
      charlotteOnly: o.charlotteOnly === true || /^(yes|true|1)$/i.test((r.pulse_charlotte_only || '').trim()),
      words: terms.words,
      phrases: terms.phrases,
      // Keywords a person chose (config.json, or the sheet's pulse_keywords). Only these
      // count as proof of identity; terms pulled from the description only steer searches.
      ownerTerms: terms.ownerTerms,
      excludeKeywords: [].concat(splitList(r.pulse_exclude_keywords), o.exclude_keywords || []).map(k => k.toLowerCase()),
      searches: searches
    });
  });
  return profiles;
}

// ── Searches ─────────────────────────────────────────────────

function buildQueries(profile, config, now) {
  const after = new Date((now || Date.now()) - config.windowDays * 86400000).toISOString().slice(0, 10);
  const quoted = profile.forms.slice(0, 4).map(f => '"' + f + '"');
  const who = quoted.length > 1 ? '(' + quoted.join(' OR ') + ')' : quoted[0];
  const tail = ' after:' + after;
  // Google returns a sample, and a different one with and without a date filter — ask both ways.
  const queries = [{ type: 'bare', q: who }, { type: 'bare', q: who + tail }];
  if (profile.domain && profile.domainSearch) queries.push({ type: 'domain', q: who + ' "' + profile.domain + '"' + tail });
  const ctx = profile.phrases.slice(0, 4).map(p => '"' + p + '"').concat(profile.words.slice(0, 5));
  if (ctx.length) queries.push({ type: 'context', q: who + ' (' + ctx.join(' OR ') + ')' + tail });
  if (!profile.nameHasCharlotte) {
    const phrases = profile.charlotteOnly ? config.charlottePhrases : config.localPhrases;
    queries.push({ type: 'local', q: who + ' (' + phrases.map(p => '"' + p + '"').join(' OR ') + ')' + tail });
  }
  profile.searches.forEach(q => queries.push({ type: 'user', q: q + tail }));
  return queries;
}

// ── How the name is used in a headline ───────────────────────

// Words that can sit next to a company name without being part of a longer name.
const FUNCTION_WORDS = new Set(('a an the and or but nor so yet in on at to for of with by from as into onto over ' +
  'after before amid amidst during through via per vs versus is are was were be been being has have had will ' +
  'would could should may might can not no its their his her our your this that these those it they we you he ' +
  'she who which what how when where why than then now just also still again more most new up out off about ' +
  'ahead behind between among against without within under near inside outside following despite because while ' +
  'if once until since both either neither all any some each every other another such only own same too very ' +
  'here there today tomorrow yesterday says said').split(/\s+/));

const VERB_BASES = ('acquire add adopt advance aim announce appoint approve arrive ask award back bag bank beat ' +
  'become begin bet boost break bring build buy call celebrate change charge chart choose claim close co-found ' +
  'collaborate come complete confirm connect continue create cut debut deliver deploy detail double draw drive ' +
  'drop earn eliminate emerge enable end enhance enter expand explain extend eye face fall file fill find finish ' +
  'form found fuel gain get give go grab grow help highlight hire hit hold host improve include increase ' +
  'integrate introduce invest join keep kick land launch lay lead leave let lift look lose make mark meet merge ' +
  'move name near need net offer open operate partner pick pilot pivot plan post power prepare present promote ' +
  'push put raise reach receive recognize redefine release rename report reveal roll run scale score secure ' +
  'see seek select sell set share shift show shut sign simplify snag speed spin start stay step strengthen ' +
  'surpass take tap target team tell top triple turn unveil upgrade use want welcome win work accelerate accuse ' +
  'achieve headline notify reach earn kick deliver debut ' +
  'attend automate certify climb combine consider cost deepen demo embrace empower establish exceed expect ' +
  'explore feature fine focus forecast forge generate handle harness hike honor inspire issue jump leverage ' +
  'link list lower maintain manage map match measure miss modernize monitor mull navigate notch order outline ' +
  'own pass pause pay perform pioneer place play pledge plot pour predict probe project prove provide publish ' +
  'pull pursue quit ramp rank rate rebrand recall recruit reduce refine register reinvent reject relocate ' +
  'remain renew reopen replace require reshape resolve respond restore restructure resume retain retire ' +
  'return revamp review ride rise rush save say schedule send serve settle shape ship showcase shrink shutter ' +
  'slash slide slip slow soar solve spark speak spend split sponsor spot spur stall stand stop streamline ' +
  'strike struggle submit succeed sue supply surge survey suspend swap switch tackle talk test thrive tie ' +
  'tighten tout track train transfer transform transition treat trim try tumble undergo unite unlock update ' +
  'urge value visit vote vow wait warn watch weigh withdraw write').split(/\s+/);
const VERBS = new Set();
VERB_BASES.forEach(v => {
  VERBS.add(v); VERBS.add(v + 's'); VERBS.add(v + 'es'); VERBS.add(v + 'ed'); VERBS.add(v + 'd'); VERBS.add(v + 'ing');
  if (v.endsWith('e')) VERBS.add(v.slice(0, -1) + 'ing');
  if (v.endsWith('y')) { VERBS.add(v.slice(0, -1) + 'ies'); VERBS.add(v.slice(0, -1) + 'ied'); }
});
('bought brought built came chose drew drove fell found gave gets got grew held kept led left lost made met ' +
 'paid ran rose saw sold sent took told went won wins').split(/\s+/).forEach(v => VERBS.add(v));

// Descriptors that legitimately precede a company name ("fintech startup Finzly").
const DESCRIPTORS = new Set(('startup company firm fintech platform provider maker giant unicorn developer vendor ' +
  'venture brand app marketplace accelerator incubator fund investor nonprofit newsletter outlet operator ' +
  'retailer manufacturer business group ceo founder co-founder cofounder president cto coo cfo by').split(/\s+/));

function isCapitalized(tok) { return /^[^A-Za-z0-9]*[A-Z]/.test(tok); }
function bareToken(tok) { return tok.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''); }

function isTitleCase(title) {
  const toks = title.split(/\s+/).slice(1).filter(t => /[A-Za-z]/.test(t) && bareToken(t).length >= 4);
  if (toks.length < 3) return false;
  return toks.filter(isCapitalized).length / toks.length >= 0.6;
}

// Find the company's name in a headline and describe HOW it is used.
// Returns null when the name is absent, else the most favourable occurrence:
//   commonNoun     — written in lowercase ("a path to profitability")
//   partOfOtherName— glued to another proper noun ("Rebel Wilson", "EKOS Dental Group", "Honda Rebel")
//   subject        — opens the headline or is possessive ("Finzly appoints…", "Passport's sale…")
//   exactBrandCase — matches a stylised brand spelling exactly ("LeanTaaS", "REBEL")
function analyzeName(title, profile) {
  const titleCase = isTitleCase(title);
  const upperTitle = title === title.toUpperCase();
  const known = new Set(tokenize(profile.words.join(' ') + ' ' + profile.phrases.join(' ')));
  let best = null;

  profile.forms.forEach(form => {
    const pattern = escapeRegex(form).replace(/\s+/g, '[\\s-]+');
    const re = new RegExp('(?<![A-Za-z0-9])' + pattern + '(?![A-Za-z0-9])', 'gi');
    let m;
    while ((m = re.exec(title))) {
      const text = m[0];
      const before = title.slice(0, m.index);
      const after = title.slice(m.index + text.length);
      // Compare capitals word by word: "Charlotte fund" is not "Charlotte Fund",
      // and "PET screening" / "EKOS" are not "Pet Screening" / "ekos".
      const formWords = form.split(/\s+/), textWords = text.split(/[\s-]+/);
      let commonNoun = false, differentCapitals = false;
      if (formWords.length === textWords.length) {
        formWords.forEach((fw, i) => {
          const tw = textWords[i];
          if (FUNCTION_WORDS.has(fw.toLowerCase())) return;
          if (/^[A-Z]/.test(fw) && /^[a-z]/.test(tw)) commonNoun = true;
          if (!upperTitle && tw.length >= 3 && /[A-Z]/.test(tw) && tw === tw.toUpperCase() && fw !== fw.toUpperCase()) differentCapitals = true;
        });
      } else {
        commonNoun = form !== form.toLowerCase() && text === text.toLowerCase();
      }

      const possessive = /^['’]s\b/.test(after);
      const nextTok = (/^\s+(\S+)/.exec(after) || [])[1] || '';
      const prevTok = (/(\S+)\s+$/.exec(before) || [])[1] || '';
      const nb = bareToken(nextTok), pb = bareToken(prevTok);
      const benign = (bare, extra) => !bare || FUNCTION_WORDS.has(bare) || VERBS.has(bare) ||
        known.has(bare) || (extra && extra.has(bare)) || /^\d/.test(bare);
      const numericModel = /^\d+[a-z]{0,2}$/i.test(nb);

      // A capitalised neighbour with no punctuation between is another name's other half.
      // In a Title Case Headline every word is capitalised, so there a neighbour that
      // looks like a verb ("Certified", "Expands") is not taken as part of a name.
      const verbish = titleCase && (VERBS.has(nb) || /ed$/.test(nb));
      // "Star-Polymer", "tau-PET screening", "Passport-style" — hyphenated into another word.
      const hyphenated = /[A-Za-z0-9][-‐‑]$/.test(before) ||
        (/^[-‐‑][A-Za-z0-9]/.test(after) && !/^[-‐‑](backed|owned|led|based|powered|funded|built|acquired)\b/i.test(after));
      const gluedNext = !!nextTok && !possessive && /^\s+[A-Za-z0-9]/.test(after) &&
        (numericModel || (isCapitalized(nextTok) && !benign(nb, DESCRIPTORS) && !verbish));
      const gluedPrev = !!prevTok && !/[,:;|)"”’\]—–-]$/.test(prevTok) && isCapitalized(prevTok) &&
        !benign(pb, DESCRIPTORS) && !/['’]s$/.test(prevTok) && !/-based$/i.test(prevTok) &&
        !(titleCase && (VERBS.has(pb) || /ed$/.test(pb)));
      const certainOther = hyphenated || differentCapitals;
      const partOfOtherName = gluedNext || gluedPrev || certainOther;
      // In a Title Case Headline a capitalised neighbour proves much less.
      const weakGlue = partOfOtherName && !certainOther && titleCase;

      const lead = bareToken(before.replace(/[^A-Za-z0-9\s-]/g, ' ').trim().split(/\s+/).pop() || '');
      const atStart = before.trim() === '' || (before.trim().split(/\s+/).length <= 3 &&
        (DESCRIPTORS.has(lead) || /-based$/.test(lead)));
      const subject = !partOfOtherName && !commonNoun && (possessive || atStart);

      // "LeanTaaS", "FastBreak.ai", "Msg2ai" spelled exactly are unmistakable; "REBEL" in capitals less so.
      const exact = !upperTitle && text.replace(/[\s-]+/g, ' ') === form;
      const distinctSpelling = exact && /[a-z0-9.][A-Z]|\d|\./.test(form);
      const exactBrandCase = exact && (distinctSpelling || /^[A-Z0-9]{3,}$/.test(form));

      const rank = (commonNoun ? 0 : 4) + (partOfOtherName ? 0 : 2) + (subject ? 1 : 0) + (exactBrandCase ? 0.5 : 0);
      if (!best || rank > best.rank) {
        best = { rank, form, text, commonNoun, partOfOtherName, weakGlue, subject, exactBrandCase, distinctSpelling };
      }
    }
  });
  return best;
}

// ── Scoring ──────────────────────────────────────────────────

function titleTermHits(title, profile) {
  const low = ' ' + normalizeTitle(title) + ' ';
  const toks = tokenize(title);
  const hits = [];
  profile.phrases.forEach(p => { if (normalizeTitle(p) && low.indexOf(' ' + normalizeTitle(p) + ' ') !== -1) hits.push(p); });
  profile.words.forEach(w => {
    if (hits.some(h => h.split(' ').some(part => sameStem(part, w)))) return;
    if (toks.some(t => sameStem(t, w))) hits.push(w);
  });
  return hits;
}

function localityInTitle(title) {
  if (/\bcharlotte-based\b|\bcharlotte[’']s\b|\bcharlotte,? n\.?c\.?(?![a-z])|\bqueen city\b/i.test(title) || /\bCLT\b/.test(title)) return true;
  // "Charlotte" followed by a capitalised word is usually a person ("Charlotte MacInnes").
  const m = /\bCharlotte\b(\s+(\S+))?/.exec(title);
  if (!m) return false;
  const next = m[2] || '';
  if (!next) return true;
  const nb = bareToken(next);
  return !isCapitalized(next) || FUNCTION_WORDS.has(nb) || VERBS.has(nb) || DESCRIPTORS.has(nb) || DESCRIPTORS.has(nb.replace(/s$/, '')) ||
    /^(tech|area|region|metro|market|office|hq|headquarters|firm|bank|hospital)$/.test(nb);
}

function sourceMatches(article, domains) {
  const host = hostOf(article.sourceUrl);
  return domains.some(d => {
    const bare = d.split('/')[0];
    return host === bare || host.endsWith('.' + bare);
  });
}

function isJunk(article, profile, config) {
  if (sourceMatches(article, config.junkSources)) return 'junk-source';
  const t = article.title;
  if (profile.forms.some(f => normalizeTitle(f) === normalizeTitle(t))) return 'junk-title';
  if ((config.junkTitlePatterns || []).some(p => new RegExp(p, 'i').test(t))) return 'junk-title';
  const low = t.toLowerCase();
  const hit = profile.excludeKeywords.find(k => low.indexOf(k) !== -1);
  if (hit) return 'exclude-keyword:' + hit;
  return '';
}

// Proof of identity, as opposed to a merely related topic: the company's own
// domain in the article, a custom search, a Charlotte outlet or "Charlotte" in
// the headline, a hand-picked keyword in the headline, an unmistakable brand
// spelling, or two independent full-text searches agreeing.
function hasProof(c, profile) {
  // A keyword does not rescue a name that is part of another name ("Honda Passport … parking").
  const strongTerm = !c.name.partOfOtherName && c.termHits.some(h => profile.ownerTerms.indexOf(h) !== -1);
  return (c.name.distinctSpelling && !c.name.partOfOtherName) || c.queries.has('domain') || c.queries.has('user') ||
    c.ownSite || c.localPublisher || strongTerm || (!profile.nameHasCharlotte && c.locality) ||
    (c.queries.has('context') && c.queries.has('local'));
}

// Share of a company's bare-name results that anything at all corroborates —
// another search, the headline's own wording, a Charlotte outlet. Deliberately
// looser than hasProof: this asks "is the name usually ours?", not "is this one ours?".
// 0 ⇒ the name is a common word or shared with others; 1 ⇒ it is unmistakable.
// Smoothed toward a cautious 0.35 so two or three results do not swing it.
// Only stories inside the window count: the confirming searches are date-limited,
// so an older bare-name result could never be confirmed.
function distinctiveness(candidates, profile, cutoff) {
  const bare = candidates.filter(c => c.queries.has('bare') && c.name && (!cutoff || c.article.published >= cutoff));
  const confirmed = bare.filter(c => !c.name.commonNoun && !c.name.partOfOtherName &&
    (hasProof(c, profile) || c.queries.has('context') || c.queries.has('local') || c.termHits.length > 0));
  const PRIOR = 0.35, PRIOR_WEIGHT = 4;
  return (confirmed.length + PRIOR * PRIOR_WEIGHT) / (bare.length + PRIOR_WEIGHT);
}

function scoreCandidate(c, profile, d, config) {
  const w = config.weights;
  const why = [];
  let score = w.base + Math.round(w.distinctiveName * d);
  why.push('name:' + Math.round(d * 100) + '%');

  let prov = 0;
  if (c.queries.has('domain'))  { prov += w.domainQuery;  why.push('domain-search'); }
  if (c.queries.has('user'))    { prov += w.userQuery;    why.push('custom-search'); }
  if (c.queries.has('context')) { prov += w.contextQuery; why.push('context-search'); }
  if (c.queries.has('local'))   { prov += w.localQuery;   why.push('local-search'); }
  score += Math.min(prov, w.provenanceCap);

  if (c.termHits.length) {
    // A hand-picked keyword beside the name says far more than a word lifted from the description.
    const picked = c.termHits.some(h => profile.ownerTerms.indexOf(h) !== -1);
    const first = picked ? w.keywordFirst : w.titleTermFirst;
    score += Math.min(first + (c.termHits.length - 1) * w.titleTermNext, picked ? w.keywordCap : w.titleTermCap);
    why.push((picked ? 'keyword:' : 'about:') + c.termHits.slice(0, 3).join('+'));
  }
  if (c.ownSite) { score += w.ownSite; why.push('own-site'); }
  if (!profile.nameHasCharlotte && c.locality) { score += w.localityInTitle; why.push('charlotte-in-title'); }
  if (c.localPublisher) { score += w.localPublisher; why.push('local-publisher'); }
  if (c.name.distinctSpelling) { score += w.distinctSpelling; why.push('brand-spelling'); }
  else if (c.name.exactBrandCase) { score += w.exactBrandCase; why.push('brand-capitals'); }
  if (c.name.subject) { score += w.nameIsSubject; why.push('headline-subject'); }
  if (c.name.partOfOtherName) {
    score += c.name.weakGlue ? Math.round(w.partOfOtherName / 2) : w.partOfOtherName;
    why.push(c.name.weakGlue ? 'maybe-other-name' : 'part-of-other-name');
  }
  if (c.name.commonNoun) { score += w.commonNounUse; why.push('lowercase-word'); }

  // A name shared with other things needs proof of identity, not just a related topic.
  // A statewide organisation's story must be tied to Charlotte by its headline, by a
  // Charlotte city outlet, or by naming a company in the directory. Being returned by
  // the Charlotte search is not enough: that only means the city is mentioned somewhere.
  if (profile.charlotteOnly) {
    if (c.namesOther) why.push('names:' + c.namesOther);
    if (!c.locality && !c.charlottePublisher && !c.namesOther && score >= config.showScore) {
      score = config.showScore - 1;
      why.push('not-charlotte');
    }
  }

  if (d < config.ambiguousBelow && !hasProof(c, profile) && score >= config.showScore) {
    score = config.showScore - 1;
    why.push('needs-proof');
  }

  return { score: Math.max(0, Math.min(100, score)), why: why };
}

// Score everything one company's searches returned.
// results: [{ type: 'bare'|'domain'|'context'|'local'|'user', articles: [...] }]
// others: every profile in the directory, used only by charlotteOnly companies.
function scoreCompany(profile, results, config, now, others) {
  const cutoff = new Date((now || Date.now()) - config.windowDays * 86400000).toISOString();
  const byUrl = new Map();
  results.forEach(r => r.articles.forEach(a => {
    let c = byUrl.get(a.url);
    if (!c) { c = { article: a, queries: new Set() }; byUrl.set(a.url, c); }
    c.queries.add(r.type);
  }));

  const candidates = [], rejected = [];
  byUrl.forEach(c => {
    c.name = analyzeName(c.article.title, profile);
    if (!c.name) return;                       // company not named in the headline
    const junk = isJunk(c.article, profile, config);
    if (junk) { rejected.push({ title: c.article.title, source: c.article.source, reason: junk }); return; }
    c.termHits = titleTermHits(c.article.title, profile);
    c.locality = localityInTitle(c.article.title);
    c.localPublisher = sourceMatches(c.article, config.localPublishers);
    c.ownSite = !!profile.domain && sourceMatches(c.article, [profile.domain]);
    if (profile.charlotteOnly) {
      c.charlottePublisher = sourceMatches(c.article, config.charlottePublishers);
      const other = (others || []).find(o => {
        if (o.name === profile.name) return false;
        const n = analyzeName(c.article.title, o);
        return n && !n.commonNoun && !n.partOfOtherName;
      });
      c.namesOther = other ? other.name : '';
    }
    candidates.push(c);
  });

  const measured = distinctiveness(candidates, profile, cutoff);
  const d = profile.nameKind === 'unique' ? 1 : profile.nameKind === 'shared' ? Math.min(measured, 0.1) : measured;
  const scored = candidates.filter(c => c.article.published >= cutoff).map(c => {
    const s = scoreCandidate(c, profile, d, config);
    return Object.assign({ company: profile.name, score: s.score, why: s.why, localPublisher: c.localPublisher }, c.article);
  });
  return { distinctiveness: d, scored: scored, rejected: rejected };
}

// ── Merge, dedup, prune ──────────────────────────────────────

const WIRE_HOSTS = ['prnewswire.com', 'businesswire.com', 'globenewswire.com', 'einpresswire.com', 'accesswire.com'];

// Which copy of a syndicated story to keep: local outlet, then the original wire, then a
// full headline over a cut-off one ("…"), then the higher score, then the earliest.
function preferCopy(a, b) {
  const rank = x => (x.localPublisher ? 2 : 0) + (WIRE_HOSTS.indexOf(hostOf(x.sourceUrl)) !== -1 ? 1 : 0);
  if (rank(a) !== rank(b)) return rank(a) > rank(b) ? a : b;
  const cut = x => /(\.\.\.|…)\s*$/.test(x.title || '');
  if (cut(a) !== cut(b)) return cut(a) ? b : a;
  if (a.score !== b.score) return a.score > b.score ? a : b;
  return a.published <= b.published ? a : b;
}

// The same outlet's headline edited after publishing ("…info session on business startup
// grants" / "…info session on Spring 2027 s..."): same site, within a day, mostly the same words.
function editedHeadline(a, b) {
  const ha = hostOf(a.sourceUrl !== undefined ? a.sourceUrl : a.source_url), hb = hostOf(b.sourceUrl !== undefined ? b.sourceUrl : b.source_url);
  if (!ha || ha !== hb) return false;
  if (Math.abs(new Date(a.published) - new Date(b.published)) > 86400000) return false;
  return titleSimilarity(String(a.title).replace(/(\.\.\.|…)\s*$/, ''), String(b.title).replace(/(\.\.\.|…)\s*$/, '')) >= 0.5;
}

// One card per story: fold the same URL scored for several companies into one
// entry tagged with all of them, then collapse syndicated copies by headline.
function mergeArticles(scored, config, opts) {
  opts = opts || {};
  const threshold = opts.titleThreshold != null ? opts.titleThreshold : 0.85;
  const byUrl = new Map();
  scored.filter(a => a.score >= config.storeScore).forEach(a => {
    const cur = byUrl.get(a.url);
    if (!cur) { byUrl.set(a.url, Object.assign({}, a, { companies: [a.company] })); return; }
    if (cur.companies.indexOf(a.company) === -1 && a.score >= config.showScore) cur.companies.push(a.company);
    if (a.score > cur.score) {
      const companies = [a.company].concat(cur.companies.filter(c => c !== a.company));
      byUrl.set(a.url, Object.assign({}, a, { companies: companies }));
    }
  });

  const kept = [];
  Array.from(byUrl.values())
    .sort((a, b) => a.published < b.published ? -1 : a.published > b.published ? 1 : (a.url < b.url ? -1 : 1))
    .forEach(a => {
      const norm = normalizeTitle(a.title);
      for (let i = 0; i < kept.length; i++) {
        const k = kept[i];
        const days = Math.abs(new Date(a.published) - new Date(k.published)) / 86400000;
        if (days > 14) continue;
        if (normalizeTitle(k.title) === norm || titleSimilarity(a.title, k.title) >= threshold || editedHeadline(a, k)) {
          const win = preferCopy(k, a);
          const companies = k.companies.slice();
          a.companies.forEach(c => { if (companies.indexOf(c) === -1) companies.push(c); });
          const primary = win.company;
          kept[i] = Object.assign({}, win, {
            score: Math.max(k.score, a.score),
            companies: [primary].concat(companies.filter(c => c !== primary))
          });
          return;
        }
      }
      kept.push(a);
    });
  return kept;
}

// A company renamed in the directory keeps its stored stories: anything filed
// under a former name (config.json "formerly") is re-filed under the new one.
function renameCompanies(articles, config) {
  const to = {};
  Object.keys((config && config.companies) || {}).forEach(name => {
    (config.companies[name].formerly || []).forEach(old => { to[old] = name; });
  });
  if (!Object.keys(to).length) return articles;
  return (articles || []).map(a => {
    const companies = Array.from(new Set((a.companies || [a.company]).map(c => to[c] || c)));
    return Object.assign({}, a, { company: to[a.company] || a.company, companies: companies });
  });
}

function applyOverrides(articles, overrides) {
  const urls = new Set(((overrides && overrides.excludeUrls) || []).map(canonicalUrl));
  const titles = ((overrides && overrides.excludeTitles) || []).map(normalizeTitle).filter(Boolean);
  return articles.filter(a => {
    if (urls.has(canonicalUrl(a.url))) return false;
    const n = normalizeTitle(a.title);
    return !titles.some(t => n === t || n.indexOf(t) !== -1);
  });
}

// Combine this run with the stored feed. Stories that have scrolled out of
// Google's results stay until they age out; companies no longer in the
// directory drop out; first_seen survives.
function mergeWithPrevious(fresh, previous, activeCompanies, config, now) {
  const cutoff = new Date((now || Date.now()) - config.windowDays * 86400000).toISOString();
  const active = new Set(activeCompanies);
  const prevByUrl = new Map((previous || []).map(a => [a.url, a]));
  const nowIso = new Date(now || Date.now()).toISOString();
  const out = new Map();
  fresh.forEach(a => {
    const p = prevByUrl.get(a.url);
    out.set(a.url, Object.assign({}, a, { first_seen: p && p.first_seen ? p.first_seen : nowIso }));
  });
  const freshTitles = fresh.map(a => normalizeTitle(a.title));
  (previous || []).forEach(p => {
    if (out.has(p.url) || !active.has(p.company)) return;
    if (freshTitles.indexOf(normalizeTitle(p.title)) !== -1 || fresh.some(f => editedHeadline(f, p))) return;
    out.set(p.url, p);
  });
  return Array.from(out.values())
    .filter(a => a.published >= cutoff)
    .sort((a, b) => a.published > b.published ? -1 : a.published < b.published ? 1 : (a.url < b.url ? -1 : 1));
}

function toOutput(a) {
  return {
    company: a.company,
    companies: a.companies || [a.company],
    title: a.title,
    url: a.url,
    source: a.source,
    source_url: a.sourceUrl !== undefined ? a.sourceUrl : a.source_url,
    published: a.published,
    score: a.score,
    why: a.why,
    first_seen: a.first_seen
  };
}

// ── Local newsletter feeds ───────────────────────────────────
// Google News hands back headlines only, and Pulse requires the headline to name
// the company. Local newsletters (The Charlotte Ledger, The Charlotte Optimist)
// write feature headlines that don't ("A Charlotte startup is calling the plays…"),
// so their own RSS feeds are read too, with the full story text, and companies are
// found in that text. config.localFeeds lists them.

function htmlToText(html) {
  return decodeEntities(String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

// An RSS 2.0 feed (Substack, Beehiiv, WordPress) with the story body.
function parseFeed(xml, feed) {
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  const site = 'https://' + (feed.site || hostOf(feed.url));
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const block = m[1];
    const raw = name => {
      const t = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>').exec(block);
      return t ? t[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1') : '';
    };
    const title = decodeEntities(raw('title')).replace(/\s+/g, ' ').trim();
    let link = decodeEntities(raw('link')).trim();
    if (!/^https?:\/\//.test(link)) link = decodeEntities(raw('guid')).trim();
    // A podcast episode with no page of its own: link to its audio.
    if (!/^https?:\/\//.test(link)) link = decodeEntities((/<enclosure\b[^>]*\burl=["']([^"']+)["']/i.exec(block) || [])[1] || '').trim();
    // Buzzsprout's audio sits at the episode page's address plus ".mp3": link to the page.
    link = link.replace(/^(https:\/\/www\.buzzsprout\.com\/\d+\/episodes\/[^/?#]+)\.mp3(?:[?#].*)?$/, '$1');
    const published = new Date(decodeEntities(raw('pubDate')).trim());
    if (!title || !/^https?:\/\//.test(link) || isNaN(published.getTime())) continue;
    const html = raw('content:encoded') || decodeEntities(raw('description')) || decodeEntities(raw('itunes:summary'));
    items.push({
      title: title, url: canonicalUrl(link), source: feed.name, sourceUrl: site,
      published: published.toISOString(), html: html, text: htmlToText(html)
    });
  }
  return items;
}

// A site's home page names its feed in <link rel="alternate" type="application/rss+xml">.
function discoverFeedUrl(html, baseUrl) {
  const tags = String(html || '').match(/<link\b[^>]*>/gi) || [];
  for (const t of tags) {
    if (!/rel=["']?alternate/i.test(t) || !/type=["']?application\/(rss|atom)\+xml/i.test(t)) continue;
    const h = /href=["']([^"']+)["']/i.exec(t);
    if (h) { try { return new URL(decodeEntities(h[1]), baseUrl).toString(); } catch (e) { /* bad href */ } }
  }
  return '';
}

function splitSentences(text) {
  return String(text || '').split(/\n+|(?<=[.!?]["”’)]?)\s+(?=[A-Z"“‘(])/).map(s => s.trim()).filter(Boolean);
}

// Where and how a newsletter story names a company. A mention counts only when the
// name is used as a name: not lowercase ("a path forward"), not half of another
// name ("Rebel Wilson"). Hand-picked keywords count as proof only in a sentence
// that names the company, or the one after it.
function findInStory(item, profile, config) {
  const sentences = splitSentences(item.text);
  const lede = (config.localFeedLedeChars || 600);
  let pos = 0, mentions = 0, inLede = false;
  const near = new Set();
  sentences.forEach((s, i) => {
    const n = analyzeName(s, profile);
    if (n && !n.commonNoun && !n.partOfOtherName) {
      mentions += (s.match(new RegExp(n.form.split(/\s+/).map(escapeRegex).join('[\\s-]+'), 'gi')) || [1]).length;
      if (pos < lede) inLede = true;
      near.add(i); near.add(i + 1);
    }
    pos += s.length + 1;
  });
  const inTitle = (() => { const n = analyzeName(item.title, profile); return !!(n && !n.commonNoun && !n.partOfOtherName); })();
  const keywords = [];
  near.forEach(i => {
    if (!sentences[i]) return;
    titleTermHits(sentences[i], profile).forEach(h => {
      if (profile.ownerTerms.indexOf(h) !== -1 && keywords.indexOf(h) === -1) keywords.push(h);
    });
  });
  const domainLink = !!profile.domain && new RegExp('href=["\']?https?://(www\\.)?' + escapeRegex(profile.domain), 'i').test(item.html || '');
  return { mentions, inTitle, inLede, keywords, domainLink };
}

// Score one newsletter story for one company. d: how distinctive the name is
// (from this run's Google searches; 1 for names marked unique).
function scoreStory(item, profile, d, config) {
  const w = config.weights;
  const f = findInStory(item, profile, config);
  if (!f.mentions && !f.inTitle) return null;
  const why = [item.kind || 'newsletter', 'name:' + Math.round(d * 100) + '%'];
  let score = w.base + Math.round(w.distinctiveName * d) + w.localPublisher + w.localQuery;
  if (f.inTitle) { score += w.nameIsSubject; why.push('in-headline'); }
  score += Math.min(10 + 5 * Math.max(0, f.mentions - 1), 25);
  why.push('mentions:' + f.mentions);
  if (f.domainLink) { score += w.domainQuery; why.push('links-to-site'); }
  if (f.keywords.length) { score += w.keywordFirst; why.push('keyword:' + f.keywords.slice(0, 3).join('+')); }
  // Podcast titles are in Title Case, so a common-word name ("A Founder's Path") in one proves nothing.
  const titleProves = f.inTitle && !(item.kind === 'podcast' && profile.nameKind === 'shared');
  const proof = titleProves || f.domainLink || f.keywords.length > 0 || profile.nameKind === 'unique' ||
    (profile.forms.some(x => /[a-z0-9.][A-Z]|\d|\./.test(x)) && d >= config.ambiguousBelow);
  score = Math.max(0, Math.min(100, score));
  // A roundup that names a company once, deep in the text, is not a story about it.
  if (!f.inTitle && !f.inLede && f.mentions < 2 && score >= config.showScore) { score = config.showScore - 1; why.push('passing-mention'); }
  if (d < config.ambiguousBelow && !proof && score >= config.showScore) { score = config.showScore - 1; why.push('needs-proof'); }
  return { score, why };
}

// Every directory company each newsletter story names. distinct: name → d.
function scoreFeedItems(items, profiles, distinct, config, now) {
  const cutoff = new Date((now || Date.now()) - config.windowDays * 86400000).toISOString();
  const out = [];
  items.filter(it => it.published >= cutoff).forEach(it => {
    profiles.forEach(p => {
      if (isJunk(it, p, config)) return;
      const d = p.nameKind === 'unique' ? 1 : p.nameKind === 'shared' ? Math.min(distinct[p.name] != null ? distinct[p.name] : 0.35, 0.1)
        : (distinct[p.name] != null ? distinct[p.name] : 0.35);
      const s = scoreStory(it, p, d, config);
      if (!s) return;
      out.push({ company: p.name, score: s.score, why: s.why, localPublisher: true,
        title: it.title, url: it.url, source: it.source, sourceUrl: it.sourceUrl, published: it.published });
    });
  });
  return out;
}

// ── Podcasts ─────────────────────────────────────────────────
// Startup podcasts (config.podcasts) are read from their RSS feeds like the newsletters,
// and an episode is kept only when it is about Charlotte:
//  - it names a directory company, by the newsletter rules above, in its title or show
//    notes (the show's own organisation, `skip`, doesn't count: Ecosysteming always names
//    NC IDEA), or
//  - it names Charlotte or a nearby town in its title or the opening of its notes, and
//    the show is about startups (`startupShow: true`) or the episode names a startup
//    topic (config.scene.topics). Those are filed under the Charlotte startup scene.
// Lines a show repeats in 4+ episodes (its sign-off, sponsors, its description) are
// dropped first, and so are the `ignore` phrases ("Triangle, Wilmington, and Charlotte"),
// so boilerplate never counts as a mention.

function boilerplateKey(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

// Each item's text without sentences found in 4 or more of the feed's items (a two-part
// interview shares a line across 2 or 3; a sign-off, sponsor read or partner blurb, more).
function stripBoilerplate(items, feed) {
  const ignore = ((feed && feed.ignore) || []).map(p => new RegExp(p, 'gi'));
  const split = items.map(it => splitSentences(ignore.reduce((t, re) => t.replace(re, ' '), it.text || '')));
  const count = new Map();
  split.forEach(ss => new Set(ss.map(boilerplateKey)).forEach(k => { if (k) count.set(k, (count.get(k) || 0) + 1); }));
  const limit = 4;
  return items.map((it, i) => Object.assign({}, it, {
    text: split[i].filter(s => (count.get(boilerplateKey(s)) || 0) < limit).join('\n')
  }));
}

// Why an episode is about the Charlotte startup scene, or '' when it isn't.
function podcastSceneMatch(item, feed, config) {
  const scene = config.scene;
  if (!scene || !scene.name || !item) return '';
  const re = sceneRegexes(scene);
  if (re.exclude && re.exclude.test(item.title)) return '';
  const lede = String(item.text || '').slice(0, config.localFeedLedeChars || 600);
  const placeIn = s => localityInTitle(s) ? 'charlotte' : ((re.places.exec(s) || [])[1] || '').toLowerCase();
  let place = placeIn(item.title), where = 'title';
  if (!place) {
    for (const s of splitSentences(lede)) { place = placeIn(s); if (place) { where = 'notes'; break; } }
  }
  if (!place) return '';
  const topics = (feed && feed.topics && feed.topics.length)
    ? new RegExp('\\b(' + (scene.topics || []).concat(feed.topics).join('|') + ')\\b', 'i') : re.topics;
  // A general-interest show (not a startup show) must put the startup topic in the episode
  // title: its notes name Charlotte and business words in nearly every episode.
  const topic = feed && feed.startupShow ? 'startup-show'
    : ((topics.exec(item.title) || [])[1] || '').toLowerCase();
  if (!topic) return '';
  return 'place:' + place + ',in:' + where + ',topic:' + topic;
}

// A show that names the same company again and again (a sponsor, a partner, a regular
// guest) would fill its feed: keep one episode per company per `days`, the best scored.
function onePerCompany(list, days) {
  const kept = [];
  list.slice().sort((a, b) => b.score - a.score || (a.published < b.published ? 1 : -1)).forEach(a => {
    const near = kept.some(k => k.company === a.company &&
      Math.abs(new Date(k.published) - new Date(a.published)) < days * 86400000);
    if (!near) kept.push(a);
  });
  return kept.sort((a, b) => a.published < b.published ? 1 : -1);
}

// One podcast feed's episodes: { companies: [...], scene: [...] }, scored like newsletter stories.
function scorePodcastItems(items, feed, profiles, distinct, config, now) {
  const skip = new Set(((feed && feed.skip) || []).map(s => s.toLowerCase()));
  const local = !!(feed && feed.local);
  // `dropTitles`: a show's recurring series that are not news (an events calendar) are left out.
  const drop = ((feed && feed.dropTitles) || []).map(p => new RegExp(p, 'i'));
  const clean = stripBoilerplate(items || [], feed).filter(it => !drop.some(re => re.test(it.title)))
    .map(it => Object.assign(it, { kind: 'podcast' }));
  // A show's weekly recap (`recapTitles`) previews its other episodes, so there only a company
  // named in the episode title counts.
  const recap = ((feed && feed.recapTitles) || []).map(p => new RegExp(p, 'i'));
  const isRecap = url => recap.length && clean.some(it => it.url === url && recap.some(re => re.test(it.title)));
  const companies = scoreFeedItems(clean, profiles.filter(p => !skip.has(p.name.toLowerCase())), distinct, config, now)
    .filter(a => !isRecap(a.url) || a.why.includes('in-headline'))
    .map(a => Object.assign(a, { localPublisher: local }));
  companies.splice(0, companies.length, ...onePerCompany(companies, config.podcastRepeatDays || 30));
  const scene = [];
  const cutoff = new Date((now || Date.now()) - config.windowDays * 86400000).toISOString();
  clean.filter(it => it.published >= cutoff).forEach(it => {
    if ((config.junkTitlePatterns || []).some(p => new RegExp(p, 'i').test(it.title))) return;
    const why = podcastSceneMatch(it, feed, config);
    if (!why) return;
    scene.push({ company: config.scene.name, score: config.scene.score || 70, why: ['scene', 'podcast'].concat(why.split(',')),
      localPublisher: local, title: it.title, url: it.url, source: it.source, sourceUrl: it.sourceUrl, published: it.published });
  });
  return { companies, scene };
}

// ── The Charlotte startup scene ──────────────────────────────
// Stories about Charlotte's startups in general ("35 startups pitch investors at a
// Charlotte fintech conference") name no single directory company, so the company
// searches never find them. A few broad searches (config.scene.queries) collect
// them, and a headline counts when it names a Charlotte-area place AND a startup
// topic. They are filed under one stand-in name (config.scene.name), which the
// page shows in the Ecosystem view.

function sceneRegexes(scene) {
  const words = list => new RegExp('\\b(' + (list || []).join('|') + ')\\b', 'i');
  return {
    places: words((scene.places || []).map(escapeRegex)),
    topics: words(scene.topics || []),
    exclude: (scene.excludeTitle || []).length ? words(scene.excludeTitle) : null
  };
}

// Why a headline is about the Charlotte startup scene, or '' when it isn't.
function sceneMatch(title, scene) {
  if (!scene || !title) return '';
  const re = sceneRegexes(scene);
  const place = localityInTitle(title) ? 'Charlotte' : ((re.places.exec(title) || [])[1] || '');
  if (!place) return '';
  const topic = (re.topics.exec(title) || [])[1];
  if (!topic) return '';
  if (re.exclude && re.exclude.test(title)) return '';
  return 'place:' + place.toLowerCase() + ',topic:' + topic.toLowerCase();
}

function sceneQueries(config, now) {
  const scene = config.scene;
  if (!scene || !scene.name) return [];
  const after = new Date((now || Date.now()) - (scene.days || 30) * 86400000).toISOString().slice(0, 10);
  return (scene.queries || []).map(q => q + ' after:' + after);
}

// Headlines (from the scene searches or a local feed) that pass sceneMatch.
function scoreScene(items, config, now) {
  const scene = config.scene;
  if (!scene || !scene.name) return [];
  const cutoff = new Date((now || Date.now()) - config.windowDays * 86400000).toISOString();
  const out = [];
  (items || []).forEach(it => {
    if (!it || it.published < cutoff) return;
    if (sourceMatches(it, config.junkSources || [])) return;
    if ((config.junkTitlePatterns || []).some(p => new RegExp(p, 'i').test(it.title))) return;
    const why = sceneMatch(it.title, scene);
    if (!why) return;
    out.push({ company: scene.name, score: scene.score || 70, why: ['scene'].concat(why.split(',')),
      localPublisher: !!it.localPublisher || sourceMatches(it, config.localPublishers || []) ||
        (config.localPublishers || []).some(d => { const h = hostOf(it.url); return h === d || h.endsWith('.' + d); }),
      title: it.title, url: it.url, source: it.source, sourceUrl: it.sourceUrl, published: it.published });
  });
  return out;
}

// A scene story that is also filed under a directory startup belongs to that
// startup (the Startups view), so it loses the scene tag; one filed under an
// ecosystem organisation keeps both.
function settleScene(articles, sceneName, startupNames) {
  if (!sceneName) return articles;
  const startups = new Set(startupNames || []);
  return articles.map(a => {
    const companies = a.companies || [a.company];
    if (companies.indexOf(sceneName) === -1 || !companies.some(c => startups.has(c))) return a;
    const rest = companies.filter(c => c !== sceneName);
    return Object.assign({}, a, { company: a.company === sceneName ? rest[0] : a.company, companies: rest });
  });
}

// Stories added by hand (data/pulse-overrides.json "add"): always shown, filed under the
// company named, kept until they age out like any other story. Each needs url, title and
// published (YYYY-MM-DD); company is a directory name, or left out for a story about the
// Charlotte startup scene in general (config.scene.name). source is taken from localFeeds
// or the link's site.
function manualArticles(overrides, config, companies) {
  const sceneName = config.scene && config.scene.name;
  const known = new Set((companies || []).concat(sceneName ? [sceneName] : []));
  const out = [];
  ((overrides && overrides.add) || []).forEach(a => {
    if (a && !a.company && sceneName) a = Object.assign({}, a, { company: sceneName });
    if (!a || !a.company || !a.url || !a.title || !a.published || isNaN(Date.parse(a.published))) return;
    const host = hostOf(a.url);
    const feed = (config.localFeeds || []).find(f => hostOf(f.site || f.url) === host);
    const story = {
      score: 100, why: ['added-by-hand'],
      localPublisher: (config.localPublishers || []).some(d => host === d || host.endsWith('.' + d)),
      title: a.title, url: canonicalUrl(a.url), source: a.source || (feed ? feed.name : host),
      sourceUrl: (/^(https?:\/\/[^/?#]+)/i.exec(a.url) || [])[1] || '',
      published: new Date(a.published).toISOString()
    };
    // One entry per company; mergeArticles folds them into one card tagged with each.
    Array.from(new Set([a.company].concat(a.companies || []))).forEach(c => {
      if (!companies || known.has(c)) out.push(Object.assign({ company: c }, story));
    });
  });
  return out;
}

// Approved community stories (data/submissions.json "stories") in the shape of hand-added
// ones. The company is matched to the directory ignoring case; a story whose company is
// blank or not in the directory is filed under the Charlotte startup scene.
function submittedStories(subs, companies) {
  const byLower = new Map((companies || []).map(c => [c.toLowerCase(), c]));
  return ((subs && subs.stories) || []).filter(s => s && s.url && s.title && s.date).map(s => {
    const name = byLower.get(String(s.company || '').trim().toLowerCase());
    return Object.assign({ url: s.url, title: s.title, published: s.date }, name ? { company: name } : {});
  });
}

module.exports = {
  manualArticles, submittedStories, sceneMatch, sceneQueries, scoreScene, settleScene,
  htmlToText, parseFeed, discoverFeedUrl, splitSentences, findInStory, scoreStory, scoreFeedItems,
  stripBoilerplate, podcastSceneMatch, scorePodcastItems,
  escapeRegex, decodeEntities, normalizeTitle, titleSimilarity, hostOf, canonicalUrl,
  parseCSV, parseRSS, cleanTitle,
  tokenize, stem, sameStem, contextTerms, nameForms, buildProfiles, buildQueries,
  isTitleCase, analyzeName, titleTermHits, localityInTitle, isJunk,
  hasProof, distinctiveness, scoreCandidate, scoreCompany,
  mergeArticles, editedHeadline, renameCompanies, applyOverrides, mergeWithPrevious, toOutput
};

# Plan: Corporate tech jobs on the Careers page

**Status:** Phase 1 built 2026-11-30 — `scripts/jobs/corporate.js`, `fetch-corporate.js`, `corporates.json`, `data/corporate-jobs.json`, and the **Startups | Corporate tech** switch on `jobs.html`. See "Built" at the end.
**Date:** 2026-11-30
**Builds on:** `scripts/jobs/` (Careers feed), `jobs.html`

Adds a second view to the Careers page, **Corporate tech**: key tech roles at Charlotte's
most tech-heavy corporate employers. Same rules as the
startup feed: free public job feeds only, no API keys, one daily GitHub Actions run.

## What the survey found (2026-11-30)

Seven employers surveyed live; nothing was built.

| Employer | Job system | Charlotte-area roles | Key tech roles among them |
|---|---|---|---|
| Credit Karma / Intuit | Radancy (server-rendered pages) | 71 | 3 forward-deployed engineers, 6 software, 4 product, 4 customer success / TAM, 2 security, 1 TPM |
| Scout Motors | Greenhouse | 111 | 7 data & AI, 5 software, 4 product, 8 vehicle engineering, **10 internships** |
| LendingTree | Greenhouse + SmartRecruiters (two boards, different roles) | 19 | software and front-end, product, data science, QA, Salesforce |
| Lowe's | Workday (behind a Phenom site) | 17 at the Charlotte Tech Hub, 169 at the Mooresville HQ | full-stack and mobile engineers, product managers, security |
| Microsoft | Eightfold | ~23 postings list Charlotte | mostly principal-level data science, solution engineering, customer experience |
| Honeywell | Oracle Recruiting Cloud | 14+ (location filter ignored) | none in software — **drop** |
| Bank of America, Ally | — | not reached (403 / unreachable redirect) | revisit later |

Across all 232 Charlotte roles: about a third are tech roles; most are senior; internships
are the real entry point. Red Ventures is excluded by request.

## Scope

**Employers, phase 1:** Credit Karma / Intuit, Scout Motors, LendingTree, Lowe's, Microsoft; Vanguard added from phase 2.
**Phase 2 (decided 2026-11-30: worth adding):** Bank of America, Wells Fargo, Truist, Ally,
Vanguard, TIAA — each needs its job system confirmed first, banks need the tightest filters,
and Bank of America blocked automated visits in the survey.

**Name:** the section is **Corporate tech**, kept separate from Startups everywhere
(page switch, data file, config).

**Roles** (title-based, case-insensitive; a role must match one):

| Filter | Matches | Notes |
|---|---|---|
| Software Engineering | software / full-stack / front-end / back-end / mobile / platform / cloud / DevOps / SRE engineer or developer | |
| Product | product manager, product owner, PM | banks say "Product Owner" |
| Solutions & Forward-Deployed | forward-deployed, solutions engineer/architect/consultant, sales engineer, implementation engineer, technical account manager | FDE exists at Credit Karma |
| Customer Success | customer success, client success, customer experience (program) manager | |
| Data & AI | data engineer/scientist/analyst, ML, AI engineer/scientist, analytics engineer | 2nd-largest group |
| Security | security / cyber / identity / fraud red team | |
| Technical Program Management | technical program manager, TPM, agile delivery | |

**Excluded:** engineering leadership (director, VP, head of), vehicle/hardware engineering
(decided 2026-11-30: out for now), IT business-systems roles, everything non-tech.

**Location:** Charlotte area only (existing `CHARLOTTE_AREA` list, which includes Mooresville).
A role listing several cities counts when one is in the Charlotte area.

**Cap:** 25 roles per employer after filtering, newest first.

## Build

1. **Config** — `scripts/jobs/corporates.json`, separate from the startup directory so corporates
   never reach Pulse or the directory: per employer, its system and search parameters
   (Workday tenant/site and facet ids, Eightfold domain, Greenhouse/SmartRecruiters boards,
   Radancy search URL).
2. **Readers** in `scripts/jobs/lib.js`, each with a fixture from a live response:
   - **Workday** (Lowe's; most big employers): `POST …/wday/cxs/<tenant>/<site>/jobs` with
     `appliedFacets` for location and job family, so filtering happens on Workday's side.
   - **Eightfold** (Microsoft): `GET /api/pcsx/search?domain=…&location=…`.
   - **Radancy** (Intuit): server-rendered search pages, `/search-jobs/Charlotte?p=N`.
   - Greenhouse and SmartRecruiters already exist.
3. **Filter** — `roleOf(title)` as a pure function with tests built from the survey's real
   titles (all 232 kept as a fixture so every rule change is checked against them). There is
   no seniority or early-career level: a role is in if its title matches one of the seven
   role filters, internships included only when they do.
4. **Runner** — a corporate pass in `scripts/jobs/fetch.js` writing a separate
   `data/corporate-jobs.json`, so a corporate failure can never break the startup feed.
   **Request budget: at most 3 requests per employer per day**, 2–3 s apart; on HTTP 429
   stop that employer for the day and keep yesterday's roles. (Lowe's and Microsoft both
   rate-limited the survey after about a dozen requests.)
5. **Workflow** — a step in `.github/workflows/jobs.yml` after the startup build; same commit step.
6. **Page** — `jobs.html` gets a top switch, **Startups | Corporate tech**, like Pulse's
   Startups/Ecosystem toggle. Startups stays the default. The corporate view has:
   role chips (the seven filters above, with counts), search, and the same job cards with
   the employer name. Hero stats follow the active view.

## Verification

- Unit tests for each reader (live fixtures) and for the role rules against the 232 titles.
- Dry run on the pull request (full fetch on GitHub's servers, nothing written).
- First live run reviewed by hand, employer by employer, before announcing it.
- Watch the first week of runs for 429s and empty results.

## Decided (2026-11-30)

- Vehicle engineering roles: out for now.
- Banks: worth adding, as phase 2.
- Name: **Corporate tech**, separate from Startups.
- No early-career or level filter: the concept is dropped for now.
- Microsoft stays in phase 1 (its customer success, solution engineering and data roles fit).
- Analytics and digital-business roles (pricing, SEO, digital commerce, operations analytics):
  scope decision deferred, to be made once across all employers (ENH-029).
- Waystar (bought Digitize.AI): excluded for now, 2026-11-30. No Charlotte office found (offices
  shown: Atlanta, Duluth, Lehi), and careers.waystar.com draws its job list in the browser, so Charlotte
  roles couldn't be confirmed. Add it if a Charlotte office or Charlotte-tagged roles turn up (same
  setup as the others: identify its job system, Charlotte area only, same role filters). US-remote
  roles would fall under ENH-017. Digitize.AI stays skipped in the startup feed meanwhile.

## Effort

Phase 1 (five employers, three new readers, role filter, page view, tests): about one working session.
No cost: all sources are free public job pages; the run grows by about a minute.

## Built (phase 1, 2026-11-30)

- Readers: Workday (Lowe's), Eightfold (Microsoft), Radancy (Intuit), plus the existing
  Greenhouse (Scout Motors, LendingTree) and SmartRecruiters (LendingTree). Tests:
  `node --test scripts/jobs/corporate-test.js`, fixtures from the survey's live responses.
- **Radancy correction:** paging `/search-jobs/Charlotte?p=N` silently drops the city filter
  (the survey's Intuit numbers, including three "Charlotte" forward-deployed engineers, came
  from those pages and were wrong). The reader now uses the site's results endpoint with the
  Charlotte location id: one request, 50 roles, all Charlotte or "Multiple Locations".
- First build: 43 roles — Intuit / Credit Karma 13, Scout Motors 16, LendingTree 9,
  Microsoft 5. Lowe's was rate-limiting the dev sandbox; GitHub's servers start fresh.
- Page: corporate roles alternate by employer (some employers give no dates); the location
  switch and "More careers pages" belong to the startup view; `jobs.html#corporate` opens
  the corporate view directly.
- Workflow: a separate `continue-on-error` step, so a corporate failure never blocks the
  startup feed.
- **Lowe's correction (first live run):** its Workday board answers HTTP 429 to the very first
  request from GitHub's servers, so Lowe's is read through talent.lowes.com (Phenom), whose pages
  embed their search results: the Technology category landing page, `/c/technology-jobs`, two
  requests, 12 Charlotte roles. Paging `/search-results?category=…` with `from=` silently drops the
  category; the landing page pages correctly. The Workday reader stays for phase 2 (banks).
- Microsoft's 429 in the first main run came from running right after the PR's dry run; it read
  fine in the dry run and should on the daily run.
- **Lowe's widened (2026-11-30, ENH-008):** the Technology category alone missed tech roles filed
  under Corporate (e.g. Summer 2027 tech internships, Mooresville data roles). Lowe's is now read
  through `talent.lowes.com/widgets`, the search its own pages call: categories Technology,
  Corporate and Merchandising, cities Charlotte and Mooresville, 100 per request (166 roles, two
  requests) → 15 kept.
- **Vanguard added (2026-11-30):** vanguardjobs.com runs on Symphony Talent; its job search
  (`jobsapi-google.m-cloud.io`) ignores location, so all ~311 roles are read (four requests of 100)
  and filtered here. Many roles list Charlotte as a second or third location, so the reader keeps
  every location. 28 qualify; the 25 newest are shown (mostly data & AI and security).
- **Filter fixes found on the way:** "Cybersecurity" now counts as Security; "Application
  Development" titles (Vanguard's tech leadership program and IT internships) count as Software
  Engineering; a Charlotte-area town name followed by another state ("Concord, NH", "Monroe, LA")
  no longer counts as Charlotte (startup feed too; no current startup role changed).
- **Phase 2 added (2026-12-08):** Truist, TIAA, Citi, Belk, Novant Health and Brighthouse
  Financial (Spectrum tried, then dropped by request) (ENH-016 has the table and the employers that can't be read). New readers:
  `preloadstate` (TIAA's site embeds its search as `window.__PRELOAD_STATE__`, 10 a page, filters
  as `filter[field][i]=value`), `jibe` (`/api/jobs`, 100 a page, by category) and `successfactors`
  (HTML search rows, 25 a page). The Radancy reader now also reads the layout where the title is
  the link text and the location follows it (Citi), and takes the result count from
  `data-total-job-results`. A Workday board answers its 429 page for a wrong site name as well as
  for a refused request, so a 429 alone doesn't prove the board exists.

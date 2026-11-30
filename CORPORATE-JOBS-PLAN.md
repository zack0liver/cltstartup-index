# Plan: Corporate tech jobs on the Careers page

**Status:** Planned, not implemented
**Date:** 2026-11-30
**Builds on:** `scripts/jobs/` (Careers feed), `jobs.html`

Adds a second view to the Careers page: key tech roles at Charlotte's most tech-heavy
corporate employers, aimed at people looking for experience. Same rules as the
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

**Employers, phase 1:** Credit Karma / Intuit, Scout Motors, LendingTree, Lowe's, Microsoft.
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

**Level** (from the title, then tuned against real listings):

- **Internship** — intern, co-op, apprentice, summer analyst/associate. An internship counts
  when its title names a tech area (Digital Products, Engineering, IT, Products, Data…):
  "Intern, Digital Products" in, "Intern, Legal" out.
- **Early career** — junior, associate, new grad, graduate program, Engineer I / 1 / II.
  Known traps: Intuit's "Tax Associate" is seasonal tax work; a bank "Analyst" can be mid-career.
- **Experienced** — everything else that passes the role filter.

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
3. **Filters** — `roleOf(title)`, `levelOf(title)` as pure functions with tests built from the
   survey's real titles (all 232 kept as a fixture so every rule change is checked against them).
4. **Runner** — a corporate pass in `scripts/jobs/fetch.js` writing a separate
   `data/corporate-jobs.json`, so a corporate failure can never break the startup feed.
   **Request budget: at most 3 requests per employer per day**, 2–3 s apart; on HTTP 429
   stop that employer for the day and keep yesterday's roles. (Lowe's and Microsoft both
   rate-limited the survey after about a dozen requests.)
5. **Workflow** — a step in `.github/workflows/jobs.yml` after the startup build; same commit step.
6. **Page** — `jobs.html` gets a top switch, **Startups | Corporate tech**, like Pulse's
   Startups/Ecosystem toggle. Startups stays the default. The corporate view has:
   role chips (the seven filters above, with counts), a level switch
   (All · Internships · Early career), search, and the same job cards with the employer name
   and a level badge. Hero stats follow the active view.

## Verification

- Unit tests for each reader (live fixtures) and for the role/level rules against the 232 titles.
- Dry run on the pull request (full fetch on GitHub's servers, nothing written).
- First live run reviewed by hand, employer by employer, before announcing it.
- Watch the first week of runs for 429s and empty results.

## Decided (2026-11-30)

- Vehicle engineering roles: out for now.
- Banks: worth adding, as phase 2.
- Name: **Corporate tech**, separate from Startups.

## Open questions

1. **Startup roles in "early career" too?** Today: Craftwork's Brand Design Intern, Botsplash's
   entry-level SDR, Monetary's associate roles. Showing them under the same Internship /
   Early-career filter would make it "experience anywhere", not only at corporates.
2. **Microsoft** — mostly principal-level roles in Charlotte; keep for customer success and
   solution engineering, or drop until it posts more early-career roles here?

## Effort

Phase 1 (five employers, three new readers, filters, page view, tests): about one working session.
No cost: all sources are free public job pages; the run grows by about a minute.

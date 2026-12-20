# CLT Startup Index — Session Log

## Session 1 — 2026-02-28

### Changes Made

**UX & data fixes (index.html):**
- Replaced "View Profile" (coming soon stub) with LinkedIn button — renders only when `r.linkedin` is present, styled `#0A66C2`
- Added funding stage badge on cards between title row and description — renders only when `r.lastfunding` is present
- Hero neighborhood stat now computed dynamically from `buildLocationClusters()` instead of hardcoded "10+"
- Mobile location chip row added above `#activeFilterBanner` — scrollable, hidden on ≥1280px; mirrors sidebar filter behavior on mobile
- Submit modal: added optional Location + LinkedIn fields; both included in POST payload to Google Sheet
- Filter scroll behavior: all `window.scrollTo({ top: 0 })` calls replaced with `window.scrollTo({ top: el.offsetTop })` targeting `#explore` (sticky element — `scrollIntoView` was unreliable)
- `setLocationFilter()` also scrolls to `#explore` on click (sidebar + mobile chips)
- Card buttons renamed: "Visit →" → "Website →", "LinkedIn" → "LinkedIn →"
- "Add your startup" → "Add a startup" in hero
- Submit modal compacted for desktop: reduced padding, inputs tightened, Industry+Website and Location+LinkedIn paired in 2-col grid

**Logo accent color (index.html):**
- Canvas-based logo color extraction replacing static category-based colors
- Approach: load logo via `new Image()` with `crossOrigin='anonymous'`, draw to 48×48 canvas, extract dominant color via HSL hue-bucket algorithm (12 buckets × 30°)
- Weight by saturation only (`w = s`) — dark brand colors (e.g. `#030f59`) count equally to bright ones
- Fallback: `#0a0f1e` (dark) when no confident color found
- Industry label badge restyled to neutral (`var(--muted)` / `var(--bg)` / `var(--border)`) — no more category color coding

**Pulse feature (new page):**
- `pulse.html` — full feed UI: single-column article cards, company filter chips, hero stats (article count, source count, last updated), sticky chip bar, loading/empty states
- `gas-pulse.gs` — standalone GAS news engine:
  - Reads approved companies from directory sheet by header name (resilient to column reordering)
  - Two RSS queries per company: `"{name}" Charlotte` and `"{name}" site:{domain}`
  - Relevance scoring: name in title (+50), snippet (+25), domain in URL (+20), domain in snippet (+10), CLT in title (+15), CLT in snippet (+8), recency bonus (+10/+5)
  - Word-boundary regex for company name matching (prevents "Arc" matching "Monarch")
  - `<link>` element extracted by iterating children — GAS XmlService quirk
  - Deduplication by URL, 1-year article purge, daily trigger via `setupTrigger()`
  - ISO date output with `Utilities.formatDate` for consistent frontend parsing
- Nav: "Pulse" link with animated green dot added to `index.html`; `pulse.html` nav shows "Directory" link back + active Pulse state

**Tracking files created:**
- `BUGS.md` — BUG-001: logo accent color extraction (wrong colors for ~20% of companies)
- `ENHANCEMENTS.md` — ENH-001: Reddit social layer for Pulse feed (deferred)

### Commits Pushed

| hash | description |
|---|---|
| `e9d9610` | UX fixes: LinkedIn button, funding badge, dynamic neighborhood count, mobile location chips, submit form fields |
| `96b5c62` | Fix filter scroll: scroll to search bar instead of page top |
| `f316f51` | Rename card buttons: "Visit →" → "Website →", add arrow to LinkedIn |
| `c14fea8` | Fix filter scroll: use offsetTop instead of scrollIntoView |
| `ece192f` | Card accents from logo dominant color; neutral industry label styling |
| `417654c` | Improve logo color extraction: HSL hue-bucket approach, dark fallback |
| `dae8899` | Hero copy fix + submit modal fits one screen on desktop |
| `bbad0de` | Fix logo color extraction bias against dark brand colors |
| `bbc9841` | Add BUGS.md with BUG-001: logo accent color extraction |
| `357e625` | Add Pulse nav link + placeholder page + ENHANCEMENTS.md |
| `3d4db0b` | Build Pulse feed: full pulse.html UI + gas-pulse.gs news engine |

### Bugs Found
- **BUG-001** (open): Logo accent color extraction still incorrect for ~20% of companies. Known bad cases: Finzly, Rent Ready, Polymer (orange), Battery Exchange, LucidBots (pink), Craftwork (green, should be deep purple), TopBin (should be `#030f59`). Three algorithm iterations attempted — HSL hue-bucket + saturation-only weighting still not resolving all cases. Likely root cause: Clearbit returning placeholder icons for unresolved domains, and/or bright secondary elements outweighing dark brand colors.

### Enhancements Logged
- **ENH-001**: Reddit social layer for Pulse feed — deferred until core news feed is stable
- **ENH-002**: More intelligent search for ambiguous company names (Polymer, Path) — per-company `pulse_query` column override implemented in gas-pulse.gs; user needs to populate for known problem companies

---

## Session 2 — 2026-02-28

### Changes Made

**Pulse feed — algorithm improvements (gas-pulse.gs):**
- Removed `site:{domain}` query — was pulling company's own blog/product pages as "news"
- Added hard requirement: company name must appear in article title or snippet (word-boundary regex) — blocks unrelated Charlotte stories from passing MIN_SCORE
- Raised `MIN_SCORE` from 40 → 50
- Added second query per company targeting CLT local publications: Charlotte Observer, Charlotte Business Journal, QCity Metro, WFAE, WCNC, WBTV, Charlotte Agenda
- Added `CLT_SOURCE` score bonus (+20) for articles from those CLT publications
- Added `pulse_query` column support in `getApprovedCompanies()` — per-company query overrides for ambiguous names (e.g. Path, Polymer)

**Pulse feed — filter bug fix (pulse.html):**
- Company filter chips were broken — `innerText` was returning uppercase text due to CSS `text-transform: uppercase`, making name comparison always fail
- Fixed by adding `data-company` attribute to each chip; `setCompanyFilter()` now compares `el.dataset.company` instead of `el.innerText`

**Pulse CSV URL:**
- `PULSE_SHEET_CSV_URL` in `pulse.html` set to live Google Sheets CSV

### Commits Pushed

| hash | description |
|---|---|
| `e2a40f5` | Connect Pulse feed to live Google Sheet CSV |
| `c887664` | Fix Pulse filters; tighten article scoring algorithm |

### Current State of Pulse Feed
- ~30 clean articles live after re-seed with improved algorithm
- Path company excluded via manual sheet cleanup — needs `pulse_query` override
- FastBreak underrepresented — suspected name mismatch (`FastBreak` vs `FastBreak.ai`) or national coverage without Charlotte mention — needs `pulse_query` override

### Pending — Next Session
1. **Drop Charlotte from primary query** — change default query from `"{name}" Charlotte` to just `"{name}"`. Charlotte was too restrictive; national press covering CLT companies rarely mentions the city. Let scoring handle relevance: CLT_IN_TITLE (+15), CLT_IN_SNIPPET (+8), CLT_SOURCE (+20) already favor local articles. Common-word companies (Path, Polymer) still need `pulse_query` overrides that include Charlotte to stay clean.
2. Add `pulse_query` column to "Live Startups" sheet
3. Set overrides for known problem companies:
   - **Path**: `"Path" Charlotte startup software`
   - **FastBreak**: `"FastBreak.ai" OR "FastBreak" fintech` (drop Charlotte here too — national coverage is the point)
   - **Polymer**: TBD
4. Consider raising `MIN_SCORE` to 55-60 to compensate for broader queries producing more noise
5. Clear Pulse tab data rows, re-run `runPulseFetch()` with updated script (CLT sources + pulse_query support)
6. The updated `gas-pulse.gs` is in the repo but NOT yet pasted into GAS editor — must do in incognito

### Bugs Found
- None new this session

### Enhancements Logged
- **ENH-002**: Per-company `pulse_query` override (partially implemented — code done, sheet column not yet added)

### Pulse — Setup Complete
- GAS script live and connected to Google Sheet (container-bound via Extensions → Apps Script)
- `SOURCE_SHEET_NAME`: `Live Startups`, `PULSE_SHEET_NAME`: `Pulse`
- Daily trigger installed via `setupTrigger()` — runs at 6 AM UTC
- Pulse tab published as CSV → URL pasted into `pulse.html` → live on GitHub Pages
- **Important**: Run GAS script from incognito window — multiple Chrome accounts cause "unknown error"

---

## Session 3 — 2026-03-01

### Changes Made

**Bug fix — mobile card width (index.html):**
- Cards were not fitting mobile viewport width — horizontal overflow caused layout to break on small screens
- Root cause: `<main class="flex-1">` was missing `min-w-0`. In flexbox, flex children default to `min-width: auto`, so the element expanded to fit its widest content (long location chip names like "Dilworth/Myers Park/Montford/Park Rd") rather than constraining to the viewport
- Fix: added `min-w-0` to `<main>` → `<main class="flex-1 min-w-0">`
- Side effect resolved: mobile location chips' `overflow-x-auto` now works correctly since `main` is properly constrained

### Commits Pushed

| hash | description |
|---|---|
| `98a9ed6` | Fix mobile card width: add min-w-0 to main flex child |

### Bugs Found
- None new

### Enhancements Logged
- None

---

## Session 4 — 2026-07-06

### Changes Made

**Pulse evaluation (PULSE-EVALUATION.md, new):**
- Diagnosed the dead schedule: old `setupTrigger()` deleted existing triggers *before* creating the new one, and `.everyMinutes(20)` throws (GAS accepts only 1/5/10/15/30) — so running it left ZERO triggers. The 15-min fix in the repo was never re-pasted into the GAS editor.
- Diagnosed false positives: the business-signal OR-gate passes any business article containing a generic name ("Polymer producers expand…" scored 85); word-boundary regex can't disambiguate dictionary words; Google News RSS snippets are title echoes, inflating every score +25 and starving the context-keyword filter of text.
- Compared free alternatives (NewsAPI, NewsData, GDELT, Bing, Google Alerts) — none fit ~700 companies or fix name ambiguity. Verdict: keep Google News RSS, fix the filters.

**Pulse fetcher — tiered relevance gates (gas-pulse.gs):**
- New `passesRelevanceGates()` replaces `hasLocationOrBusinessSignal` + context filter in `runPulseFetch` (`hasLocationOrBusinessSignal` retained for `cleanExistingPulse`)
- Non-strict companies (distinctive names): strong-or-business signal, context-keyword filter REMOVED (was wrongly blocking e.g. "LucidBots raises $9M to scale drone manufacturing" — `'drones'` ≠ "drone")
- Strict companies (generic names, via new `pulse_strict` column or `CONFIG.GENERIC_NAMES` fallback): require strong signal (Charlotte/CLT-source/domain) AND business signal; bare Charlotte mention also needs a context keyword
- National-press escape hatches for strict companies: `pulse_aliases` column (e.g. `FastBreak.ai` — distinctive alias match passes on business signal alone) and phrase keywords (multi-word `pulse_keywords` like `data loss prevention` + business signal)
- Scoring: `NAME_IN_SNIPPET` skipped when snippet contains the title (Google News echo)
- `setupTrigger()`: create-before-delete so a throw can never strand zero triggers
- `runPulseFetch()`: heartbeat script properties (`pulseLastRun`, `pulseLastAdded`), errors written to `pulseLastError` and RE-THROWN so GAS failure emails fire (old catch swallowed everything)
- WARNING logged for strict companies with no aliases/keywords (residual FP risk)

**Test harness (pulse-logic-test.js, new):**
- Evals the actual gas-pulse.gs functions, runs 17 checks (9 FP, 7 TP, 1 scoring) old-vs-new: 5 FPs eliminated, 3 FNs fixed, 0 regressions — `node pulse-logic-test.js`

### Pending — deploy steps (GAS is the runtime, not the repo)
1. Add `pulse_strict` + `pulse_aliases` columns to Live Startups; populate keywords/aliases for Path, Polymer, Passport, FastBreak
2. Paste updated gas-pulse.gs into sheet-bound GAS editor (incognito)
3. Run `setupTrigger()` once; confirm 15-min trigger in Triggers panel
4. Run `runPulseFetch()` manually; check Executions + `pulseLastRun`/`pulseLastError` properties

### Bugs Found
- Dead trigger root cause (delete-then-crash in old setupTrigger) — fixed in code, needs redeploy
- Context-keyword filter was silently blocking legitimate articles for unique-name companies — fixed

### Enhancements Logged
- None new (ENH-007's per-company blocklist remains a good follow-up)

---

## Session 5 — 2026-07-09

### Changes Made

**Cross-page filtering overhaul (frontend only — no GAS changes):**
- New shared assets `assets/filters.js` + `assets/filters.css`, included by both
  `index.html` and `pulse.html` so the filter UX stays consistent instead of diverging.
  Exposes `PulseFilters`: `isEcosystem`, `escHtml`, title-dedup (`normalizeTitle`,
  `titleSimilarity` (Jaccard), `dedupeByTitle`), and a segmented `buildToggle`. Also
  exports for Node so the dedup logic is unit-testable.
- **Startups ↔ Ecosystem toggle** on both pages. Support orgs = records whose `category`
  is "Ecosystem" (per user); startups = everything else.
  - `index.html`: toggle scopes the population; category pills, counts, hero number + noun
    ("startups"/"organizations"), and location clusters all recompute. Category pills hide
    when the population has a single category. `uniqueCategories` (submit modal) stays the
    full list.
  - `pulse.html`: fetches the directory CSV (gid=0) in parallel to build a
    company→isEcosystem map, then filters articles by the active toggle; unknown companies
    default to startup.
- **Unified search + consistent clear-filter + active-filter banner** ported to `pulse.html`
  (previously company-chips only) using the shared `.pf-*` styles, matching `index.html`.
  Pulse search filters both the chip list and the feed (company or headline).
- **Pulse title-similarity dedup (≥90%)** added after the existing URL dedup in `fetchPulse`
  (ENH-006) — same story under different syndication URLs collapses to one card, highest
  score kept.
- `.pf-search` uses `box-sizing: border-box` so the shared component doesn't rely on the
  host page's CSS reset (prevents mobile overflow when Tailwind's reset is absent).

### Verification
- `assets/filters.js` dedup/similarity unit-tested in Node.
- Both pages driven end-to-end in headless Chromium (playwright-core) against local CSV
  fixtures with routed CSV responses: 22/22 checks — toggle repopulates counts/pills/noun,
  search narrows chips + results, clear resets toggle+search+category identically, title
  dedup collapses near-duplicates, company→category join + startup fallback correct, no
  horizontal overflow at 375px, no page JS errors.

### Deferred (explicitly out of scope this pass)
- Relevance redesign (`computeRelevanceScore`, `GENERIC_NAME_PENALTY`,
  `pulse_exclude_keywords`, shadow-logging) — `gas-pulse.gs` pass, later.
- Pulse per-card hide button — needs a GAS `doPost` write-back endpoint; deferred with the
  backend work so it isn't shipped non-functional.

### Bugs Found
- None new

### Enhancements Logged
- ENH-006 (title-similarity dedup) partially delivered — client-side display dedup done;
  server-side/cross-company tagging still open.

---

## Session 6 — 2026-11-30

### What was actually wrong
- The GAS fetcher **was** running (last write 2026-11-28) — the schedule was not the problem.
- The directory has **75 approved companies**, not ~700.
- Of 1,219 rows in the Pulse tab, **577 were filed under REBEL** (Rebel Wilson, Honda Rebel, rebel groups). RYSE, ekos, The Pearl, Path, Zinnia and Passport had the same disease. A hand-kept list of four "generic names" could never cover it: almost any name is shared with something.
- Google News RSS returns only headline + publisher, and its links are opaque redirects, so the old domain-in-URL and snippet signals never fired.

### Changes Made

**New Pulse pipeline, independent of gas-pulse.gs (`scripts/pulse/`):**
- `lib.js` (pure logic), `fetch.js` (runner), `config.json` (tunables), `test.js` + `fixtures/`, `README.md` (how it works, how to tune).
- Scores a story by *which searches surfaced it* (name+domain, name+description terms, name+Charlotte phrases, `pulse_query`, bare name) plus how the name is used in the headline. Name confidence is measured per company per run instead of hand-listed; low-confidence names need proof of identity.
- Built in: junk sources/headline patterns, `pulse_exclude_keywords`, `pulse_aliases`, tracking-parameter stripping, syndicated-copy dedup (prefers Charlotte outlet, then the wire original), one card per story tagged with every company it names, `data/pulse-overrides.json` for hand exclusions. Delivers ENH-006 and most of ENH-007.
- Score now means relevance only; recency is the page's job.

**GitHub Actions (`.github/workflows/pulse.yml`):** tests → build → commit `data/pulse.json` if changed, once a day + manual run. Failures turn the run red and email the owner; the live feed is left untouched. Run summary lists per-company counts and near-misses.

**pulse.html:** reads `data/pulse.json` instead of the Pulse sheet tab; multi-company tags; Startups feed re-enabled and made the default (`STARTUPS_FEED_LIVE` flag restores the notice).

### Verification
- `node --test scripts/pulse/test.js` — 16/16, including 83 real wrong-company headlines from the Pulse tab that must stay hidden.
- Live searches against Google News for all 75 companies (results saved and reused across tuning passes; about 360 searches in total, none failed): 163 stories shown. REBEL 137 headlines named → 1 shown (the real one); Path 175 → 0; Polymer 176 → 0; Passport 153 → 8, all real.
- pulse.html driven in headless Chromium at 1280px and 375px: both tabs, company filter, search, no JS errors, no overflow.

### Not verified from the dev sandbox
- The fetch of the published directory CSV (docs.google.com was unreachable there; the run used the same data exported through the Sheets connector).
- Whether Google throttles GitHub's runners. Watch the first scheduled runs.

### Known limits
- A story must name the company in its headline.
- Google returns a sample per search, so the first build has less history than a year of polling; the feed fills in as runs accumulate.
- Companies with no domain and a thin description get few or no stories until `pulse_keywords` is filled in (Franzy, Zinnia, Path, RYSE).
- Same story from several outlets with different headlines still shows as several cards.

### After merging
1. Actions tab → Pulse feed → Run workflow; check the summary.
2. Once happy, remove the `runPulseFetch` trigger in the Apps Script editor — the page no longer reads the Pulse tab. `gas-pulse.gs` and `pulse-logic-test.js` are left in the repo for reference.

### Follow-ups, same session
- Schedule reduced to once a day (10:17 UTC).
- **NC IDEA** added to Ecosystem: sheet row 100 changed from `Startup Ecosystem` / `PENDING` to `Ecosystem` / `APPROVED`. New `charlotteOnly` option (config override, or a `pulse_charlotte_only` sheet column) shows a statewide organisation's stories only when tied to Charlotte by headline, a Charlotte city outlet, or a directory company named in the headline. Live check: 15 headlines named NC IDEA, 2 shown (both Charlotte grant stories), statewide and Wilmington/Triangle stories hidden.
- **Per-company tuning moved into `scripts/pulse/config.json`** and rewritten rather than copied from the sheet (the sheet's `pulse_query` values were keyword lists Google treats as AND-everything, and returned nothing; its `pulse_keywords` mixed in generic terms like "AI" and "seed funding"). All 76 approved companies and 17 pending ones with sheet settings now have a config line; config wins over the sheet for listed companies.
- Logic changes from the tuning pass: names can be marked `unique` / `shared`; only hand-picked keywords count as proof (description-derived phrases such as "second life" or "short term" no longer do) and they weigh more; a keyword does not rescue a name glued to another name ("Honda Passport", "Hokie Passport"); Charlotte in the headline weighs more; `domainSearch: false` for word-like domains (polymer.co matched "Shin-Etsu Polymer Co."); more headline verbs; junk patterns for shareholder alerts and franchise-cost pages.
- Result on the same saved searches: 165 → 201 stories shown, 37 → 42 companies. Gains are real coverage that sampling had hidden (Finzly, FastBreak AI, Frontier Growth, Skiptown, Stork Exchange's acquisition, Whip Around, The Pearl, Franzy, REBEL's app launch). All 19 stories shown for shared names outside The Pearl were checked by hand.
- Worth knowing: DebtBook has rebranded as **Monetary** — a common word. Future coverage will need a `shared` entry with keywords (treasury, public finance) once the directory name changes.
- Workflow actions updated to v7 (PR #8); pull requests that change the Pulse workflow now get a test run.

### Careers page (new, same session)
- `jobs.html` + `scripts/jobs/` + `.github/workflows/jobs.yml` (daily 10:43 UTC): current openings read from each company's own job board through the hiring system's public feed (Greenhouse, Lever, Ashby, SmartRecruiters tested; Workable, BambooHR, Breezy, Recruitee written to their published formats).
- Boards are confirmed in `scripts/jobs/config.json` or discovered from a link on the company's own website, never guessed: a probe that guessed board names found a different "Zinnia" (insurance) and a different "Passport" (shipping).
- Six boards confirmed by hand: Aiwyn, Field Materials, LeanTaaS, Lucid Bots, Old Well Labs, Siftwell Analytics. Initial `data/jobs.json` covers only these (16 roles, 5 companies); the first run on GitHub's servers discovers the rest.
- Careers link added to the nav on the directory and Pulse pages.
- First live Careers run (PR #9 merged): 61 roles at 9 companies; boards discovered from company sites for AvidXchange (Greenhouse), Skiptown and Laundry2U (Breezy), FastBreak.ai and Whip Around (Workable) — all checked against their roles and now confirmed in config. Fixed careers-page false links (a news article, a product page, a newsletter sign-up, a vendor form): links must now be a whole careers word or path, and the page must look like a careers page. Defiance Ventures skipped (portfolio boards). 8 company sites block automated visits (Carolina Fintech Hub, ekos, Finzly, NC IDEA, Rabbu, StreetFair, Subsalt, Zinnia).
- Tradier read from its plain careers page (new generic reader for job pages under a careers page). DebtBook → **Monetary**: Greenhouse board `monetary` (15 Charlotte roles) confirmed under both names; Pulse gets a `formerly` setting so the old name is still searched and stored DebtBook stories move to Monetary (checked: all 5 kept, plus 1 new). Directory rename in the sheet to follow the merge; then drop the `DebtBook` entries from both configs.
- Botsplash read from its plain careers page (5 roles: 3 onsite in Charlotte, 2 in Nepal). Job-page reader now takes the job type and location from the short lines under the heading ("Full time · US - Charlotte", "Full time · Nepal"). Stork Exchange marked "Acquired 💰 / Acquired by Good Buy Gear" in the sheet and skipped in the careers feed.
- PR #10 merged; full re-check of every company site: 104 roles at 14 companies. Fixed after review: TinyMoney skipped (its /jobs page lists other employers' roles), combined header lines split ("On-site Full-time · W-2 $50–70" → on-site, full-time; on-site with no city → "Charlotte area (on-site)"). New readers: **Rippling** (job list in the board page's data; Pet Screening, 2 roles) and **ADP Workforce Now** (public job-requisitions feed; Passport, 0 roles today). Paycom (NextGlass) renders in the browser only → link. StreetFair and ekos skipped (acquired). DebtBook renamed to Monetary in the sheet (row 7, website monetaryhq.com); DebtBook config entries removed. Sites that block automated visits: Rabbu (Cloudflare), NC IDEA (server error), Finzly / Subsalt / Carolina Fintech Hub (redirect, blocked), Zinnia / PairPEO (empty until rendered).
- Craftwork: office roles on its YC page (new **YC** reader: data-page JSON) — Head of Marketing ($175K–$200K) and Brand Design Intern, both Charlotte. Its site's "View Open Roles" goes to LinkedIn (not readable) and "Become a Painter" to an always-open Notion form (not listed, like other general applications).
- Acquired companies are no longer skipped: new `localOnly` setting keeps only Charlotte-area roles and shows no careers link otherwise. StreetFair reads Thumbtack's Ashby board (43 roles, all remote today → 0 shown); Stork Exchange (Good Buy Gear blocks automated visits) and ekos (Next Glass's Paycom board is unreadable) show nothing until a readable local role exists.
- **Corporate tech** view built (CORPORATE-JOBS-PLAN.md): survey of seven employers, then phase 1 for Intuit / Credit Karma, Scout Motors, LendingTree, Lowe's and Microsoft. Decisions: no vehicle engineering, no early-career/level filter, Microsoft in, banks in phase 2, Red Ventures and Honeywell out. New readers for Workday, Eightfold and Radancy; role filter tested against the survey's 232 real titles. First build 43 roles (Lowe's rate-limited the sandbox). Fixed during the build: Intuit's paged search was not Charlotte-only.
- Job cards show "Posted 3d ago" when the board gives a date, otherwise "Listed 3d ago" from when the feed first saw the role (not for roles first seen on the feed's first day). Directory cards get a green "Hiring · N roles" badge (from data/jobs.json) linking to jobs.html?company=<name>, which opens the Careers page searched for that company.
- First live Corporate tech run: Lowe's Workday refused GitHub's servers (429 on the first request) → new **Phenom** reader via talent.lowes.com's Technology category page (12 Charlotte roles). Feed now 55 roles at 5 employers.
- #14 merged: Lowe's reads from GitHub's servers via Phenom (9 Charlotte roles; 3 of the earlier 12 have closed). Microsoft's Eightfold search refuses intermittently (429 on the first request from GitHub in two runs; answered from the sandbox later). Corporate feed now keeps an unreadable employer's last roles for at most 7 days (`last_ok` per employer), then drops them and flags it in the run summary.
- Scheduled runs: none has fired yet for either workflow (no 10:17 / 10:43 runs on 2026-11-30); both workflows are active. To be checked on 2026-12-01.

## Session 7 — 2026-12-20

### Careers feed: more company integrations

- **Tada AI (3 roles), Wellzesta (1), Left Main REI (1)** now read from their own careers pages (`listing` in `scripts/jobs/config.json`). Roles that link out to Wellfound, LinkedIn, Indeed, Dover or JazzHR are taken from the page's list; "Read more" and icon-only links take the card's heading as the title; cards hidden on every screen size (Elementor) are skipped. Discovery version 4 finds such pages on its own.
- **No openings right now:** CivicEye, Wayhaven, Spidr, Frenos (their careers pages say so). NextGlass stays a link (Paycom).
- **BUG-002:** Rippling boards (Pet Screening, Petfolk) refuse reads with HTTP 403 since 2026-12-18.
- **Checked by hand, no careers page or job board on the site (2026-12-20):** Dinkr, Storybutton, ROLARA, BarTopTV, Linxy, Polymer, BatteryXchange, RentReady, Topbins, Skillpop, Path, FlightSuite.ai, Botsi, Phoozy, SetSale, Sevii, Genesis 1 Technologies, LS Adaptive, Dualboot Partners, REBEL, RoboLeanX, RYSE, Graphene Integrations, Ubora Thrive AI, Build-A-Bookie, WheelPrice, 24HRPR, Infinant, Momtech (mōmi). Weekly discovery will find them once they post roles.
- **Sites that turn automated visits away or didn't load:** Rabbu (403), Amissa (429), Roam AI (404), Msg2ai (now msg2.ai), Foro, Fortified Insight, InfraSight Software. Not checked: funds, accelerators and community orgs; Fixxr (App Store link only); Vectari (no website in the directory).

# CLT Startup Index — Enhancements

## Submissions (ENH-037)

## ENH-037: Private triage page for community submissions

**Status (2026-12-15): underway.** Built and tested offline (fake GitHub inbox and a browser
mock-up of the page) on branch `claude/triage-app-179730724323659`; not merged, no PR yet.

Reviewing submissions today means opening each issue in the private inbox on GitHub, editing the
json block by hand and adding the `approved` label. `scripts/submissions/triage.gs` is a second
Apps Script web app, deployed "Only myself", that does the same from one page: tabs for new
entries, ones the publishing job sent back, approved ones waiting for the hourly run, and report
requests; editable fields checked with the same rules as `lib.js`; Approve / Reject / Undo /
Answered buttons; J / K / A / R / O keys. The GitHub token stays in Script Properties.

**Left to do:**
- Deploy it (steps at the top of `triage.gs`) and work a few real submissions through it.
- Watch one approved entry go live after the hourly run, and one rejected entry stay off the site.
- Then merge the branch. Keep `triage.gs`'s rules in step with `lib.js` whenever either changes.

---

## Funding page (ENH-032 to ENH-036)

## ENH-032: Build the funding feed automatically every week

The Funding workflow (`.github/workflows/funding.yml`) runs every Monday and after changes to
`scripts/funding/`, but it skips the build: the SEC turns away automated downloads without a
contact email in the User-Agent, and the repository has no `SEC_CONTACT` secret. So far every
update to `data/funding.json` has been rebuilt by hand and merged in a PR (latest: #29, 2026-12-13).
Run log: "Build the feed: skipped".

**Fix (owner, about 2 minutes):** GitHub → repository Settings → Secrets and variables → Actions →
New repository secret, name `SEC_CONTACT`, value a real email the SEC can reach (a dedicated
address is fine; never a made-up one, and never in a committed file). Then run the workflow by
hand once (Actions → Funding feed → Run workflow) and check that "Build the feed" runs and the
bot commits "Update Funding feed".

**What it gives:** new filings from directory companies (and any CIK added in the Sheet) within a
week; new Charlotte-area companies when each quarter's SEC data set comes out; Sheet changes
(approvals, CIKs) reach the funding page with no PR. The weekly directory check (`report.js`)
already runs without the secret.

---

## ENH-033: SBIR/STTR grants as a funding event

Federal Small Business Innovation Research and Technology Transfer awards are the most common
non-dilutive money for Charlotte tech and health startups, and they never appear in Form D data
(e.g. Amissa's NIH SBIR).

- **Sources:** the SBIR.gov awards API (all agencies; filter by state NC/SC and the Charlotte-area
  town list in `scripts/funding/config.json`), with NIH RePORTER and the NSF award search as
  fallbacks or for detail. All free and public. Check each API's uptime first: SBIR.gov's has had
  outages, so keep the last good copy when a run fails.
- **Matching:** by company name (`normName`) and city; directory companies first. Record the
  awardee's UEI so later awards match exactly, and allow a `sbir_name` override in the Sheet
  for companies that file under a legal name.
- **Feed:** filings of a new type (`form: "SBIR"` / `"STTR"`, `grant: true`) with agency, phase
  (I / II), amount, award date, title and link, merged into each company in `data/funding.json`.
- **Page:** a "Grant" tag in its own color, counted apart from equity raised (keep "raised"
  totals equity-only), and on the history chart as a distinct marker.
- **Effort:** medium. New fetcher plus lib functions and tests; the page change is small.

---

## ENH-034: Funding news from the Pulse feed

Pulse already reads news about every directory company daily. Articles announcing a round
("raises $12M Series A led by …") can fill in what Form D lacks: the round name, lead investor
and announcement date. They also catch rounds whose Form D was filed late, under another name, or
not at all.

- **Detect:** in `scripts/pulse/lib.js`, flag articles whose title matches a funding pattern
  (raises / closes / secures / lands + an amount, or seed / pre-seed / Series X). Extract the
  amount, round name and "led by" investor where the title or summary states them.
- **Join:** attach each funding article to the company's matching Form D round when the dates
  are within about 60 days and the amounts agree; otherwise show it as a news-only round,
  marked "reported".
- **Page:** show the round name and lead investor on the round, with the source link. SEC
  figures stay the reference when the two disagree.
- **Review:** list new funding articles in the weekly directory check (`report.js`) so wrong
  matches are caught before they settle in; allow hiding one by URL in config.
- **Effort:** medium. Parsing is the hard part; start with titles only.

---

## ENH-035: Reg A+ offerings (Form 1-A)

Regulation A+ lets companies raise up to $75M from the public, a step above Reg CF. It's rare
for Charlotte startups, but completes the public-offering picture next to community rounds.

- **Source:** the SEC's Regulation A data sets (quarterly, same pattern as the Form D and Reg CF
  sets already read by `scripts/funding/fetch.js`), filtered to the Charlotte-area list.
- **Feed:** `form: "1-A"` filings with offering size, qualification date and status (qualified /
  withdrawn / abandoned); amount sold where a Form 1-K or 1-Z reports it.
- **Page:** a "Reg A+ offering" tag next to "Community round"; the same local-business and
  property filters apply.
- **Effort:** small to medium. Reuses the data-set download and zip reading.

---

## ENH-036: NC IDEA grants and other local awards

NC IDEA SEED (up to $50K) and MICRO grants go to early North Carolina startups, several of them in
Charlotte each cycle. NC Biotech Center loans and grants are similar for life sciences. No data
service exists; the awards come out in press releases a few times a year.

- **Simplest version:** a "Grants" tab in the directory Sheet (company, program, amount, date,
  link) filled in by hand when a cycle is announced, read by the funding build like the
  directory.
- **Later:** a scraper for the NC IDEA and NC Biotech news pages that proposes new rows in the
  weekly directory check, for approval, instead of writing them directly.
- **Page:** the same "Grant" tag as ENH-033, with the program name.
- **Effort:** small for the Sheet tab; medium with the scraper.

**Suggested order:** ENH-033 and ENH-036 together (both add the "Grant" event type), then ENH-034,
then ENH-035 next time the SEC code is open.

---

## Careers page — closing gaps in coverage (ENH-008 to ENH-031)

Filed 2026-11-30 after the Careers page (Startups + Corporate tech) went live. Each entry is
a known way the feed misses real openings, with the fix. How the feed works:
`scripts/jobs/README.md` and `CORPORATE-JOBS-PLAN.md`.

**Suggested first:** ENH-008, ENH-009, ENH-011, ENH-013 (all small), plus ENH-010's
one-time lookup. Biggest long-term lever: ENH-020.

---

## ENH-008: Read Lowe's other job categories (Corporate tech)

Lowe's is read from its **Technology** category only (talent.lowes.com/us/en/c/technology-jobs).
Product, data and digital roles filed under **Corporate**, and many Mooresville HQ roles, are
missed. Add the other relevant category pages as extra sources, filtered by the same role and
Charlotte-area rules, within the request limit (Phenom shows 10 per page). Likely the biggest
single gain in the corporate view.

**Done 2026-11-30:** Lowe's is read through Phenom's own search (`phenomsearch`): Technology,
Corporate and Merchandising roles in Charlotte and Mooresville, 100 per request, two requests.
9 → 15 roles, plus a fix so "Cybersecurity" titles count as Security.

---

## ENH-009: Near-miss list for corporate titles

The role filter matches titles against seven role types, so unusual titles are dropped silently
("Technology Analyst", "Applications Engineer", "Engineer II" with no software word). Each run
should list excluded Charlotte titles that contain words like engineer, developer, product, data,
analyst or architect in the run summary, so the filter can be tuned from real misses, not guesses.

**Done 2026-12-04:** each corporate run lists, in its summary, Charlotte-area titles that look
technical but match no role type, by employer, plus counts of titles left out by policy (leadership,
vehicle, IT business systems). The running record is saved in `data/corporate-near-misses.json`
(first and last day seen, whether still open, why it was left out; kept 120 days after last seen),
committed with the feed. First run: 87 near misses, 22 left out by policy. ("Engineer II" was
already kept.) Clear misses to consider: "Principal Engineer - Credit Karma", "Quality Assurance
Engineer", "Network Engineer, Specialist", "Lead Data Loss Prevention (DLP) Engineer", "Senior
Purple Team Analyst", "Vulnerability Management Analyst", "Manager, Embedded Platform Engineering".
Most of the rest are Lowe's business analysts (ENH-029's question).

---

## ENH-010: Confirm job boards for sites that block automated visits

Seven company sites refuse the feed: Finzly, Zinnia, Rabbu, Subsalt, NC IDEA, PairPEO, Carolina
Fintech Hub. One-time manual fix: look up each careers page in a browser, note the job board link,
and confirm it in `scripts/jobs/config.json`. About 10 minutes; permanent.

Progress (2026-11-30): Zinnia has shut down (skipped). Finzly lists roles on its own pages, not a
hiring system, so it is linked under "More careers pages" with `{link: url}` instead of read.
Where a site has no hiring system, use `link`; reading the site anyway would get around its block.
Rabbu: no careers page found by hand either (2026-11-30); left as is, so nothing is shown.
Subsalt was never blocking: the directory's getsubsalt.com no longer loads. Its openings are at the
bottom of subsalt.ai/about, now named in config (a careers page named in config is trusted even
when it doesn't look like one). Its sheet website should change to subsalt.ai.
PairPEO hires through careers.pairpeo.com, a one-role page not linked from its site; read with
`{jobPage: url}`.
NC IDEA: its site turns the feed away (error 520), and ncidea.org/now-hiring says it has no openings;
it is Durham-based, so it is skipped.
Left: Carolina Fintech Hub (refuses connections), an ecosystem org.

---

## ENH-011: Widen the website check and the Charlotte-area town list

- Discovery looks at the home page, its careers links and a few addresses (`/careers`, `/jobs`…).
  Monetary's board was on `/current-openings`, which was missed. Add `/current-openings`,
  `/open-positions`, `/openings`, `/team`, `/about`, `/company`.
- The Charlotte-area town list misses places like Statesville, Salisbury, Shelby, Lincolnton and
  Lake Wylie. Widen it (`CHARLOTTE_AREA` in `scripts/jobs/lib.js`).

---

## ENH-012: Companies whose careers page isn't linked from their website

About 30 directory companies have no careers page the feed can find. Many post only on LinkedIn,
Wellfound or Indeed, which can't be read automatically. Mitigations:
- ENH-013's submission field.
- Ask companies directly (newsletter / outreach) to link a job board from their website.
- Add confirmed boards to `scripts/jobs/config.json` as they're found.

Manual pass (2026-11-30), from an outside research list checked against the directory:
- Added: Franzy (Breezy board, none open today); VRV Athletics (link only: part-time equity roles
  drawn in by the browser); PairPEO and Subsalt (see ENH-010).
- Skipped: Digitize.AI (acquired by Waystar; no Charlotte office).
- Rejected as the wrong company with the same name: Polymer (polymerhq.io), Path (path.engineer),
  RYSE (theryseteam.com). REBEL's Rowan job-board profile is unconfirmed.
- No careers page found: Botsi, RentReady, BatteryXchange, FlightSuite.ai, Msg2ai, Ubora Thrive AI,
  Dinkr, Linxy, SkillPop (Techstars board, empty), RoboLeanX, BarTopTV, Graphene Integrations,
  LS Adaptive, Phoozy, ROLARA, Storybutton, Topbins, REBEL. The weekly website check keeps
  looking for these.

---

## ENH-013: "Job board link" field on the directory submission form

Add an optional field to the submit modal in `index.html` (and the sheet), so companies can give
their job board when they submit. Copy it into `scripts/jobs/config.json` on approval, or read it
straight from the sheet in `scripts/jobs/fetch.js`.

---

## ENH-014: Readers for more hiring systems

Companies on systems the feed can't read show only as links under "More careers pages" (today:
NextGlass on Paycom, whose page renders in the browser only). Add readers as systems become common
among directory companies: Paycom, JazzHR, Dover, Gem, Pinpoint, Teamtailor. A Workday reader
already exists (`scripts/jobs/corporate.js`) and could serve startups too.

**Partly done 2026-12-04:** readers for **Gem** (public job board API) and **Teamtailor** (each
career site's `jobs.rss`), both checked against live boards (fixtures in `scripts/jobs/fixtures/`);
a company whose website links to either is now read, not just linked. Not read, and still listed as
"More careers pages":
- **Paycom**: the board page builds its job list in the browser from an internal API; no public
  feed. NextGlass's board link works but can't be read this way (ENH-023 for ekos).
- **Dover**: boards moved to `jobs.dover.com`, and its pages load jobs in the browser.
- **JazzHR** (`applytojob.com`) and **Pinpoint**: no live board found to confirm a feed against.
No directory company uses Gem or Teamtailor today: the gain is for companies found later (ENH-020).

---

## ENH-015: "Always hiring" note for standing applications

General-interest and always-open applications are dropped on purpose (e.g. Craftwork's painter
form at crft.link/apply). They could appear as an "Always hiring: Painters" note on the company's
card or on the Careers page, rather than as a job.

---

## ENH-016: Corporate tech phase 2 — banks and other large employers

Add Bank of America, Wells Fargo, Truist, Ally, TIAA (CORPORATE-JOBS-PLAN.md). **Vanguard added
2026-11-30** (`mcloud` reader, 25 roles). Each needs
its job system confirmed. Banks post hundreds of generic titles ("Software Engineer II",
"Technology Analyst"), so expect to tighten the role filter and raise the 25-per-employer cap.
Bank of America blocked automated visits in the survey; the Workday reader may serve Wells Fargo,
Truist and Ally.

**Done in part 2026-12-08** (scope widened by request to Duke Energy, Atrium/Advocate Health, Novant
Health, Brighthouse Financial, Premier, Citi, LPL Financial, Belk and the Charlotte sports teams;
Spectrum was tried and dropped at the user's request: its Charlotte roles are mostly retail and field jobs). First live read:

| Employer | System / reader | Listed | Kept |
|---|---|---|---|
| Truist | Phenom (`phenomsearch`), Technology + Marketing, Communications and Digital, Charlotte | 89 | 25 (cap) |
| TIAA | own site, results embedded in the page (`preloadstate`, new), 4 tech categories, Charlotte | 36 | 16 |
| Citi | Radancy (second page layout now handled) | 28 | 4 |
| Belk | Phenom (`phenomsearch`), Information Technology + Corporate, `remoteOk` | 12 | 1 |
| Novant Health | Jibe (`jibe`, new), Information Technology | 3 | 0 (none in Charlotte today) |
| Brighthouse Financial | SuccessFactors (`successfactors`, new), Charlotte, `remoteOk` | 7 | 0 (analyst titles) |

**Not readable for now** (no workaround attempted; ENH-018 policy):
- Workday-only, and Workday's wd1/wd115 boards answer HTTP 429 to automated requests (as Lowe's
  did): Wells Fargo, LPL Financial, Premier, Atrium/Advocate Health. Advocate's own site searches
  through a WordPress plugin script, not a public feed.
- Refuse automated visits (HTTP 403): Wells Fargo's own site, Duke Energy, LPL's site.
- Bank of America: its search is a private site service; reading it was refused as unauthorized.
- Ally: careers.ally.com and ally.avature.net don't answer through the network proxy.
- Panthers, Charlotte FC, Hornets, Knights, Checkers: all post on TeamWork Online, which refuses
  automated visits (HTTP 403). Most team roles are non-tech and would be filtered out anyway.

Truist fills the 25 cap from 89 listings, so the cap question stands.

---

## ENH-017: Remote roles open to Charlotte residents (Corporate tech)

The corporate view requires a Charlotte-area location, so US-remote roles at Charlotte-based
employers are excluded. Policy choice: include "Remote (US)" roles at employers headquartered in
Charlotte, labelled as remote.


**Done 2026-12-08:** decided yes. Employers headquartered in the Charlotte area are marked
`remoteOk` in `scripts/jobs/corporates.json` (Scout Motors, LendingTree, Lowe's), and their US
remote roles now count, shown with a Remote chip. Remote roles naming another country stay out.
The startup view already included remote roles.
---

## ENH-018: Employers that refuse requests

Lowe's Workday blocks GitHub's servers outright (worked around via its Phenom site); Microsoft's
Eightfold search refuses on and off. Roles are kept up to 7 days through refusals. If Microsoft
keeps failing: try its request at a different time of day, add one delayed retry, or drop it.

---

## ENH-019: Freshness and alerting

- Scheduled daily runs had not fired as of 2026-11-30; until they do, feeds only update on merges.
  If they stay unreliable, add a second schedule or an external trigger.
- Add a "roles dropped sharply since yesterday" line to the run summary, so a company whose board
  quietly moved is noticed instead of silently disappearing.

---

## ENH-020: Startups not in the directory (the biggest limit)

The Careers page only covers approved directory companies, so the directory's coverage is the
ceiling on the startup view. Growing the directory (outreach, the submit form, sweeping ecosystem
lists such as NC IDEA grant recipients, accelerator cohorts and GrepBeat's coverage for Charlotte
companies not yet listed) grows the Careers page automatically.


**Started 2026-12-04:** first sweep in `DIRECTORY-CANDIDATES.md`: 8 Charlotte startups with a
source for the location (SetSale, Sevii, Petfolk, Amissa, Genesis 1 Technologies, 24HRPR, Capwave,
Inolyt), 9 more to confirm, and the lists still to sweep. Approve in the sheet; the feeds follow.
---

## ENH-021: Limits of the plain careers-page reader

For companies without a hiring system (Tradier, Botsplash, CLT Startup House), the reader takes
links to job pages under the careers page, then each job page's heading and location line. It
misses:
- listings built in the browser by JavaScript (the page source has no job links);
- roles with no page of their own: pop-ups, accordions, PDFs, Notion or Google Docs postings;
- roles beyond 30 job pages per company (`MAX_JOB_PAGES` in `scripts/jobs/fetch.js`).
Mitigation: per-company config pointing at the right source; list companies whose careers page
looks like it has openings ("Open positions" heading, "Apply" buttons) but yields none, in the run
summary, for a manual look.

---

## ENH-022: Limits of the website check (discovery)

- Runs once a week per company (`rediscoverDays: 7`), so a company that adds a job board waits up to
  a week; a newly approved company is checked on the next run.
- Visits at most 5 pages per company and follows only 2 careers links from the home page.
- Treats the first readable board found as the company's; other boards linked from the site are
  only listed in the run summary.
Mitigation: re-check immediately when a company is newly approved or its website changes in the
sheet; raise the page limit modestly; review the "also linked" boards in the run summary.

---

## ENH-023: Acquired companies whose buyer's board can't be read

Acquired companies show only Charlotte-area roles from their own or the buyer's board (`localOnly`).
Two show nothing because the buyer's board can't be read: Stork Exchange (Good Buy Gear's site
blocks automated visits) and ekos (Next Glass's Paycom page renders in the browser). StreetFair reads
Thumbtack's board, which has no Charlotte roles today. Fix with ENH-010's manual lookup and ENH-014's
Paycom reader.

---

## ENH-024: Role types left out of Corporate tech on purpose

The corporate role filter keeps seven role types. Out by design (decided 2026-11-30):
- design and UX roles (product designer, UX researcher);
- leadership at director and above;
- vehicle and hardware engineering (Scout Motors);
- IT business-systems roles (Salesforce, SAP, ServiceNow);
- internships whose title names no role type ("Intern, Digital Products", "Intern, IT") — 10 at
  Scout Motors today.
Revisit as a policy question; adding Design & UX or tech internships is a one-line change each
in `scripts/jobs/corporate.js`.


**Decided 2026-12-08:** Design & UX and tech internships are in. New role types **Design & UX**
(product, UX/UI, interaction, visual and content designers, user researchers, design systems) and
**Tech Internships** (internships with a tech word in the title and no other role type; industrial,
mechanical, electrical and similar engineering internships stay out). Leadership at director and
above, vehicle engineering and IT business systems stay out. A career-level filter is ENH-031.
---

## ENH-025: Location edge cases in Corporate tech

- Roles whose location reads "Multiple Locations" or "2 Locations" without naming Charlotte are
  dropped, except at Intuit (whose search is by Charlotte location id) and where a Workday location
  facet is applied.
- Microsoft's search ranks by location rather than filtering, and is read 50 results per request
  for at most 2 requests; Charlotte roles ranked beyond the first 100 would be missed (23 matched in
  the survey, so not yet).
- Each employer shows at most 25 roles (`capPerEmployer`) and is read with at most 3 requests
  (Phenom 10 roles per request, Workday 20). No employer hits either limit today; the run
  summary says "stopped at the request limit" when one does.
- Roles at sites just outside the Charlotte-area list (Blythewood SC for Scout Motors, Winston-Salem
  for Lowe's) are dropped on purpose.
Mitigation: for multi-location roles, read the role's own page for its full location list when the
summary line doesn't name a city.

---

## ENH-026: Find directory companies with a Y Combinator page

YC company job pages (`ycombinator.com/companies/<name>/jobs`) are public and already read by
the `yc` reader, but only when a company's website links to them (Craftwork). Check each
directory company for a YC page, accept it only when YC lists the same website (names alone
match unrelated companies: "Path", "Polymer" and "Ryse" all have YC pages that aren't ours), and
add confirmed ones to `scripts/jobs/config.json`. Repeat when companies are approved.

---

## ENH-027: "Hiring on Wellfound" link-out

Wellfound has no public API, forbids automated collection and blocks bots, so its listings
can't be read under the project's rules. For startups that hire only there, show a
"Hiring on Wellfound" link on the directory card and the Careers page, with no role list.
Same mechanism as ENH-013's "Job board link" field, which also covers LinkedIn job posts and
Notion or Google Docs postings.

---

## ENH-028: Hacker News "Who is hiring?" threads

A monthly thread with a free public search API (hn.algolia.com). Search each month's thread
for Charlotte and for directory company names, and show matches as roles that link to the
comment. Low volume; worth it only after ENH-013 and ENH-014.

---

## ENH-029: Decide the scope for analytics roles (all Corporate tech employers)

Open policy question, deferred 2026-11-30. Corporate tech keeps data analysts, scientists and
engineers ("Data & AI"), but not business-side analytics and digital roles, e.g. at Lowe's:
"Lead Analyst-Digital Commerce (Marketplace)", "Sr Analyst-Digital SEO", "Lead Analyst-Digital
Engagement", "Analyst - Pricing Analytics", "Risk Finance & Analytics Lead"; at Vanguard:
"Senior Analyst, Operations Analytics". Decide once for every employer (banks in ENH-016 will
add many more such titles): leave out, add to Data & AI, or add a separate "Analytics & Digital"
role chip. ENH-009's near-miss list would show how many roles each choice adds.



**Decided 2026-12-08:** leave business-side analytics roles out for now; revisit later using the
near-miss record (`data/corporate-near-misses.json`), which keeps counting them.
---

## ENH-030: Startups with storefronts: on-site location jobs vs. company jobs

Some directory companies run physical locations: Skiptown (dog daycare campuses in Charlotte and
Atlanta) and, from 2026-12-04, Petfolk (vet clinics in several states). Their boards mix company
roles (marketing, product, engineering, operations leadership) with on-site location jobs (groomers,
bathers, daycare attendants, cleaners, veterinarians, vet techs). Today the Careers page shows them
all alike:
- Skiptown: 7 roles, 5 of them on-site (Dog Bather, Groomer, Daycare Attendant, Overnight
  Cleaning, Support Desk), 4 of the 7 in Atlanta. Only the Field Marketing Manager is a
  company role.
- Petfolk: read with `localOnly` (Charlotte-area roles only): 3 of its 20 roles today, all
  veterinarians at clinics (Charlotte, Concord, Fort Mill). Its headquarters roles will show
  when posted. Side effect of `localOnly`: no careers link is shown when there are no Charlotte
  roles, because the setting was built for acquired companies.

Options, to decide once for every company like this:
1. **Tag, don't drop:** label on-site jobs "On-site / location" (a new team value from titles
   such as groomer, bather, attendant, technician, veterinarian, cashier, cleaner, driver, or the
   board's own department), and add a filter chip so job seekers can hide them. Nothing is lost.
2. **Company roles only:** a per-company `storefront: true` setting in `scripts/jobs/config.json`
   that keeps company roles and drops on-site ones, with an "Also hiring at its locations" link to
   the board. This fits the site's startup focus best.
3. **Charlotte only, everything:** what Petfolk does now (`localOnly`). Simple, but it keeps
   on-site jobs and drops out-of-town company roles that are often remote-friendly.
Suggested: 2, plus a `localOnly`-style switch that keeps Charlotte-area **and** remote roles, and
a careers link regardless. Count first: ENH-009's near-miss idea (a list in the run summary of
what would be dropped) would show what each choice removes before anything is hidden.


**Done 2026-12-08:** storefront, route and hands-on clinical jobs are left out of the startup view
for every company: groomers, attendants, cleaners, drivers, store staff, and vets, doctors, nurses
and other clinicians. Clinical leadership (chief medical or clinical officer, medical director,
heads and VPs of clinical teams) stays, as do office roles that name a clinical field ("Nurse
Informatics Product Manager"). Each run's summary lists what was left out, by company. First
result: 14 jobs left out (Skiptown 5, Laundry2U 5, Petfolk 4); Skiptown's Field Marketing Manager and
Laundry2U's Commercial Sales Representative stay. Rules: `STOREFRONT`, `CLINICIAN`, `CLINICAL_LEAD` in
`scripts/jobs/lib.js`. Not yet done: Petfolk's `localOnly` side effect (no careers link when it has
no Charlotte roles).

---

## ENH-031: Career-level filter (early, mid, late career)

Suggested 2026-12-08. Let job seekers narrow both views by level. Infer it from the title:
- **Early career:** intern, internship, co-op, new grad, graduate, apprentice, associate, junior,
  entry level, "I" / "1" (Software Engineer I, Analyst 1), development and leadership programs
  (Vanguard's Technology Leadership Program).
- **Mid career:** no level word, "II" / "2" / "III", senior (debatable: some employers use senior
  for 3–5 years).
- **Late career:** staff, principal, lead, manager, senior manager, architect, distinguished,
  director and up (startup view only; the corporate view leaves out director and above).
Add a `level` field to each job in both feeds and a third chip row in `jobs.html`. Check it against
the near-miss record and the current feeds before showing it: titles alone mislabel some roles
("Associate Veterinarian", "Associate Director").
---

## ENH-007: Smarter exclusion criteria

**Status (2026-11-30):** per-company blocklist (`pulse_exclude_keywords`), domain blocklist (`junkSources`) and per-story exclusion (`data/pulse-overrides.json`) shipped in `scripts/pulse/`. UI-side exclude button still open.

The current exclusion model is binary — a row is either flagged `exclude` or it isn't. Improvements to consider:

- **Per-company blocklist** — a `pulse_exclude_keywords` column in the Live Startups sheet; any article whose title contains one of those terms gets dropped at ingest. Useful for companies like "Passport" where specific false-positive topics (travel, immigration) recur.
- **Domain blocklist** — a global list of source domains known to produce junk (aggregator spam, SEO farms). Articles from these domains are rejected regardless of score.
- **Score floor by source type** — require a higher minimum score for non-CLT sources to reduce noise from national publications that loosely mention a company name.
- **UI-side exclusion** — add an "exclude" button on each Pulse card in `pulse.html` that writes back to the sheet via a lightweight GAS web app endpoint (`doPost`), so bad articles can be flagged without opening the sheet.

---

## ENH-006: Stronger deduplication

**Status (2026-11-30):** all three shipped in `scripts/pulse/` (server-side title dedup, cross-company tagging, tracking-parameter stripping).

Current dedup catches identical URLs but misses near-duplicates. Improvements:

- **Title similarity dedup** — detect articles with near-identical titles (same story, different syndication URLs) using a simple token overlap check. Keep the highest-scoring version.
- **Cross-company dedup** — the same article can legitimately appear under multiple companies if it mentions both. Currently `pulse.html` deduplicates by URL client-side, keeping the highest score. A better model: keep one copy per article but tag all companies it covers, so it appears once in "All" but shows up when filtering by either company.
- **Canonical URL normalization** — strip tracking params (`?utm_source=...`) before URL comparison so the same article with different query strings doesn't slip through as two entries.

---

## ENH-005: Easy manual article intake

Streamline adding articles manually to the Pulse sheet so all required fields are filled correctly without looking up the data dictionary. Options:

**Option A — Google Form:** Create a Google Form (Company, Title, URL, Published Date) that writes to a dedicated intake range in the Pulse sheet. GAS auto-populates `score=100`, `source_type=manual`, `fetched=now`, and derives `source` + `source_url` from the URL domain. User fills 4 fields, GAS handles the rest.

**Option B — GAS helper function:** A `addManualArticle(company, title, url, published)` function in the script editor that auto-fills all columns correctly when run with parameters. Less convenient on mobile.

**Option C — Apps Script sidebar/dialog:** A simple HTML form injected into the Sheet UI via `SpreadsheetApp.getUi().showModalDialog()`. One-click from the Sheet without leaving Google Sheets.

**Recommended:** Option A (Google Form) for mobile convenience + Option C (sidebar) for desktop speed.

---

## ENH-004: Automated funding stage updates

Auto-detect and update the `lastfunding` column (values: Pre-seed, Seed, Series A, Series B, Series C, PE Growth, etc.) by scanning Pulse articles for funding-related keywords. A GAS function runs after each `runPulseFetch()` and checks new articles for signals like "raises", "secures", "closes", "funding round", "Series A", "seed round", etc. If a match is found, update the company's `lastfunding` cell in the Live Startups sheet.

**Approach:**
- Regex patterns to detect funding stage and round type from article title/snippet
- Only update if detected stage is newer/higher than current value (e.g. don't overwrite "Series B" with "Seed")
- Log all auto-updates with article URL as source for auditability
- Could also populate a `lastfunding_date` column and `lastfunding_source` URL column for transparency

**Notes:**
- Requires a funding stage ordering/hierarchy to prevent regressions
- Edge case: some articles mention a competitor's funding, not the company's own — context keyword check helps filter this

---

## ENH-003: Manual article submissions tab

Add a `Manual` tab to the Google Sheet (columns: company, title, url, published) as a permanent record for manually found articles. GAS reads this tab on every `runPulseFetch()` run and injects any unrecognized URLs into the Pulse tab with `score = 100`, ensuring they always pass the ≥60 display filter. Manual entries survive Pulse tab re-seeds since the Manual tab is the source of truth.

Implementation: ~20 lines of GAS — `injectManualArticles(pulseSheet, existingUrls)` called at the start of `runPulseFetch()`.

---

## ENH-002: More intelligent search for ambiguous company names

Some company names are common words that produce noisy results even with word-boundary matching (e.g. "Polymer" returns articles about the material, "Path" returns unrelated path/trail articles). Possible approaches:
- Allow per-company search query overrides in the sheet (e.g. a "pulse_query" column)
- Combine company name with a known keyword alias (e.g. `"Polymer" "Charlotte" software`)
- Detect low-signal companies and flag them for manual query tuning

## ENH-001: Reddit layer for Pulse feed

Add Reddit as a social signal source alongside Google News in the Pulse feed.

**Approach:**
- No API key required for basic Reddit search
- Query: `https://www.reddit.com/search.json?q="{CompanyName}"+Charlotte`
- Filter to relevant subreddits: r/Charlotte, r/startups, r/entrepreneur, r/smallbusiness
- Apply same relevance scoring as news articles
- Tag in the feed UI differently from news articles (Reddit icon/pill vs. source logo)

**Notes:**
- Reddit posts tend to be more conversational and community-driven vs. formal news
- Signal-to-noise may be low for smaller/newer companies
- Deferred until core news feed is stable

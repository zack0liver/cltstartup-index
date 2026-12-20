# Careers feed

The Careers page has two views. **Startups** (this file) and **Corporate tech**
(`corporate.js`, `fetch-corporate.js`, `corporates.json` → `data/corporate-jobs.json`;
see `CORPORATE-JOBS-PLAN.md`): key tech roles at large Charlotte employers, filtered
by role title to Charlotte-area software, product, solutions/forward-deployed,
customer success, data & AI, security and technical program management, at most 25
per employer, within a request limit of a few calls per employer per day.
Charlotte-headquartered employers (`remoteOk`) also show their US remote roles.
Titles the role filter leaves out that still look technical are listed in each
run's summary and kept in `data/corporate-near-misses.json`, for tuning the filter.

Roles posted more than 6 months ago (`maxAgeDays`, both views) and corporate roles over
the 25-per-employer cap are not shown, but stay in each feed's `hidden` list (marked
`aged` or `cap`) so the hiring history sees every open role. Corporate employer rows
say whether the read was `complete`.

Builds `data/jobs.json`, which `jobs.html` displays. Runs once a day on GitHub
Actions (`.github/workflows/jobs.yml`, 10:43 UTC). No dependencies, no API keys.

```
node --test scripts/jobs/test.js        # unit tests
node scripts/jobs/fetch.js --dry-run    # build and report, write nothing
node scripts/jobs/fetch.js --only "Aiwyn" --dry-run --report report.md
```

## Where jobs come from

Only from a company's own job board, read through the hiring system's public
feed:

| System | Feed | Checked against a live response |
|---|---|---|
| Greenhouse | `boards-api.greenhouse.io/v1/boards/{board}/jobs` | yes |
| Lever | `api.lever.co/v0/postings/{board}` | yes |
| Ashby | `api.ashbyhq.com/posting-api/job-board/{board}` | yes |
| SmartRecruiters | `api.smartrecruiters.com/v1/companies/{board}/postings` | yes |
| Rippling | `api.rippling.com/platform/api/ats/v1/board/{board}/jobs` (public job board API; the board page refuses automated reads) | yes |
| YC (ycombinator.com/companies/…/jobs) | the job list in the page's own data | yes |
| Workable, Breezy | their public job lists | yes (live boards in use) |
| ADP Workforce Now | `…/careercenter/public/events/staffing/v1/job-requisitions` | empty board only |
| BambooHR, Recruitee | their public job lists | not yet |
| Gem | `api.gem.com/job_board/v0/{board}/job_posts/` | yes |
| Teamtailor | `{board}.teamtailor.com/jobs.rss` | yes |

The board for each company is found one of two ways:

1. **Confirmed** in `config.json` (`"Aiwyn": { "ats": "ashby", "slug": "aiwyn" }`).
2. **Discovered from the company's own website**, once a week: the home page,
   any careers/jobs link on it, and common paths such as `/careers`. A link or
   embed pointing at one of the systems above is trusted, because the company
   put it there. If there is none, job listings marked up with schema.org
   `JobPosting` on the careers page are used instead.

Board names are **never guessed**. A guessed board for "Passport" or "Zinnia"
finds a different company with the same name.

Companies that list openings on their own site, with no hiring system (Tradier),
are read too: on a confirmed careers page, links to pages underneath it
(`/company/careers/<role>`, `/jobs/<role>`) are taken as jobs, skipping navigation
such as "Benefits", and each job page gives the title (its main heading) and the
location line under it. At most 30 job pages per company per run.

Some careers pages list each opening (title and location) but link the role to a board
that can't be read: Wellfound, LinkedIn, Dover, JazzHR, Indeed (Tada AI, Left Main REI). The
roles are taken from the page's own list, one per title (a desktop and a mobile copy of a card
count once), and link to the posting on that board. A page can mix both kinds of link. Where a
role's link is only "Read more" or an arrow icon, the card's heading is its title. Cards hidden
on every screen size (Elementor) are roles taken down and are skipped. Discovery finds these
pages too.

A company whose careers page we can find but not read (Workday,
Wellfound, a plain web page…) is listed under "More careers pages" with a link.

## What is shown

- Current openings only: a role that leaves the board leaves the page.
- "General interest" / talent-pool postings are dropped.
- On-site jobs are dropped: storefront, route and hands-on clinical roles (groomers, attendants,
  drivers, store staff, vets, doctors, nurses), but not clinical leadership. The run summary lists them.
- Each role is tagged Charlotte area and/or Remote, a broad team, and a type.
- "New" means posted in the last week (or first seen in the last week, where the
  board gives no date).
- If a board cannot be read on a given day, the company keeps yesterday's roles.
- `history` in the JSON keeps a daily count of open roles per company for 120
  days, for hiring trends later.

## Tuning

`config.json` → `companies`:

- `{ "ats": "...", "slug": "..." }` — confirm a board (skips discovery).
- `{ "careers": "https://…" }` — point discovery at a specific careers page.
- `{ "link": "https://…" }` — for a site that refuses automated visits or lists roles only in
  the browser: list its careers page under "More careers pages" without reading it.
- `{ "listing": "https://…" }` — the company's own careers page, read for its list of roles: links
  to role pages on the site (each read for details) and to boards that can't be read (Wellfound,
  LinkedIn, Indeed…).
- `{ "jobPage": "https://…" }` — a careers site that is one role's page: the role shows while
  the page still has a role title and an Apply button.
- `{ "localOnly": true }` — for an acquired company: keep only Charlotte-area roles
  (from its own board or the buyer's), and show no careers link otherwise.
- `{ "none": true }` — leave a company out (e.g. a media outlet whose site links
  to other companies' boards).

Each run's summary on the Actions page lists every company, how its board was
found, and any extra boards its site links to.

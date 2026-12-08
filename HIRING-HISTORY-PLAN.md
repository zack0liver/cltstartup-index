# Plan: Hiring history (store job postings over time)

**Status:** Phase 1 (store) built 2026-12-08, in the private repository (posting history plus a change log per listing); `daily.csv` not built yet. **Date:** 2026-11-30
**Builds on:** `scripts/jobs/` (startup feed), `scripts/jobs/fetch-corporate.js` (Corporate tech)

Today each daily run overwrites `data/jobs.json` and `data/corporate-jobs.json` with the roles open
*right now*. When a role closes it disappears, and only a per-company count per day survives (`history`, 120
days). This plan keeps every posting ever seen, when it opened and closed, so activity can be tracked
and searched over time. Same rules as the rest of the project: free, no new accounts or keys, built by the
existing daily GitHub Actions run.

## Size check: no hosted database needed

About 170 open roles a day across both views. Stored as **one row per posting** (not one row per posting
per day), that's a few thousand rows a year, well under 1 MB. Plus one row per company per day for
counts: ~40 rows a day, ~15,000 a year. Plain files in the repo hold years of this, and the free tools
that query files directly (DuckDB, SQLite) handle millions of rows.

**Not chosen, and why:**
- **Google Sheets:** the Action would need a Google service-account key (a new secret).
- **Supabase, BigQuery, Cloudflare D1:** new accounts and keys for data that fits in a file.
- **A SQLite file committed to the repo:** a binary that changes daily adds its full size to git
  history every day. Text files only add the lines that changed.

## Where it lives: detail private, summaries public

The long-term aim is to tell stories about the region and possibly charge for access (decided
2026-11-30). This repository is public, so anything committed here can be downloaded by anyone. The split:

- **Private repository** (e.g. `cltstartup-data`, created by the owner): `postings.csv`, the
  posting-level history that is the valuable, potentially paid asset. Its own daily workflow reads the
  public feeds (`data/jobs.json`, `data/corporate-jobs.json`, already published by this site) and updates
  the history. **No secrets or tokens needed:** it only reads public files and writes to itself. Private
  repositories get 2,000 free Actions minutes a month; this needs about 30.
- **This public repository:** `daily.csv`, the per-company counts the site's trend charts need. These are
  summary numbers like the 120-day `history` already published, and are what the public stories quote.

Start collecting now even if paid access is years away: **the value is the length of the history**, and
it can't be backfilled later.

## What gets stored

**`postings.csv` (private repository): one row per posting, ever**

| Column | Example | Notes |
|---|---|---|
| `key` | `greenhouse:monetary:4012345` | the feed's existing unique key |
| `view` | `startup` / `corporate` | |
| `company` | `Monetary` | the directory's current name; a rename should carry history over (as Pulse's `formerly` does) |
| `title`, `url`, `location` | | latest values |
| `charlotte`, `remote` | `true` / `false` | |
| `group` | `Engineering` / `Data & AI` | team (startups) or role (corporate) |
| `type` | `Full-time` | |
| `posted` | `2026-11-24` | the employer's own date, when given |
| `first_seen` | `2026-11-30` | first day the feed saw it |
| `last_seen` | `2026-12-14` | last day it was open |
| `closed_on` | `2026-12-15` or empty | empty = still open |
| `reopened` | `0` | times it came back after closing |

**`daily.csv` (this repository, public): one row per company per day**

`date, view, company, open, new, closed, median_age_days`. This is what charts and trends read. The
public run computes it from today's feed and yesterday's committed feed, with no posting-level store.

## Rules that keep the numbers honest

- **A role closes only after a successful read without it.** If a board fails to load (an error, or
  Microsoft's rate limit), its roles stay open and that day is marked unknown, never counted as closings.
  The feeds already record each company's read status, so this is a lookup.
- **Two missed days before closing.** Boards occasionally drop a role for a day. The role closes on the
  second consecutive successful read without it; `closed_on` is the first missing day.
- **Reopening:** a closed key that returns gets `closed_on` cleared and `reopened` + 1, so it isn't
  counted as a new posting.
- **Same role, new key:** some boards re-post under a new id. A new key with the same company, title and
  location as a role closed in the last 7 days is treated as a repost.
- **No deletes.** Companies removed from the directory or skipped keep their history, with a `removed`
  note on their last `daily.csv` row.

## Indexing: how it gets searched and used

1. **Ad hoc queries (no setup):** DuckDB reads the CSVs directly from a local clone of the private
   repository: `SELECT company, count(*) FROM 'postings.csv' WHERE first_seen >= '2027-01-01' GROUP BY 1`.
   A short `QUERIES.md` there keeps ready-made queries: openings per month, median days open,
   most active hirers, roles by team.
2. **On the site (Phase 2):** a **Hiring trends** strip on the Careers page:
   - open roles over time and new vs. closed per week;
   - median age of open roles (from each role's `first_seen`, already in the public feed);
   - most active companies this month.
   The page loads `daily.csv` (small) the way it loads the job feeds now. A **Past roles** search would
   need `postings.csv`, which is private: see "Decisions for later".
3. **Directory cards (Phase 2):** the existing "Hiring · N roles" badge gains a tiny 90-day sparkline from
   `daily.csv`.
4. **A headline Charlotte hiring index (optional, Phase 3):** one weekly number, such as open roles across
   startups relative to the first full month, shown on Careers and fed to Pulse as a story when it moves
   sharply. Decide after a few months of data show how noisy it is.

## Long-term use

**Stories about the region (free, on the site and Pulse).** Examples the data supports after a few months:
- Charlotte startups opened N roles this quarter, up or down from last.
- Which teams are growing: engineering vs. sales vs. operations; the share of AI and data roles.
- How long roles stay open, by company size and team (a proxy for how hard hiring is).
- Corporate tech: Charlotte's share of an employer's openings (e.g. Vanguard Charlotte vs. Malvern).
- After funding rounds or acquisitions (from Pulse): did hiring follow?
A monthly "Charlotte hiring report" post on Pulse, quoting `daily.csv` numbers, is the simplest format.

**Paid access, later.** Options in rising order of effort:
1. Sponsored monthly report or newsletter (the free stories build the audience).
2. Paid reports or custom pulls for investors, recruiters and economic development groups.
3. Subscriber access to the posting-level history (search, exports, alerts).
Before charging, check the job boards' terms on commercial reuse and get a short legal review. The
history stores facts and links (title, company, location, dates, URL), not job descriptions, and selling
analysis and aggregates is lower risk than selling raw listings.

## Build

**Phase 1: store (about half a session)**
- The owner creates the private repository; it holds `update.js`'s runner and a daily workflow.
- `scripts/history/update.js` (shared code, kept in this repository and copied or fetched by the private
  one): pure functions (merge today's roles into `postings.csv`, compute
  `daily.csv` rows, apply the rules above) plus a small runner. Zero dependencies, like the feeds.
- Tests with fixtures covering a close, a failed read, a one-day flap, a reopen and a repost.
- In this repository, a step in `.github/workflows/jobs.yml` after both feeds writes `daily.csv`. The
  pull request dry run checks it without writing.
- First run seeds `postings.csv` from today's open roles (`first_seen` as recorded) and `daily.csv` from
  the 120-day `history` counts already in `data/jobs.json`.

**Phase 2: show it (about one session):** the Careers trends strip, Past roles search and directory
sparklines.

**Growth:** when a file nears 25 MB (years away), split by year: `postings-2027.csv`. GitHub's limit is
100 MB per file; DuckDB reads several files with one wildcard.

## Depends on

- **Daily runs actually firing (ENH-019).** No scheduled run has fired yet; history needs one run a day.
  Gaps are tolerated (a missed day just isn't counted), but the run should be fixed or replaced first.
- **Stable keys.** The feeds already key roles by system and id; the repost rule covers boards that don't.

## Decisions for later

- Past roles search: public, subscriber-only, or internal (it reads the private `postings.csv`).
- When to start charging, and for what (after several months of history and stories).
- The definition of the headline index (Phase 3).

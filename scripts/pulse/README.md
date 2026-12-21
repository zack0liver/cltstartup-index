# Pulse feed

Builds `data/pulse.json`, which `pulse.html` displays. Runs once a day on
GitHub Actions (`.github/workflows/pulse.yml`). No dependencies, no API keys.

```
node --test scripts/pulse/test.js       # unit tests
node scripts/pulse/fetch.js --dry-run   # score everything, write nothing
node scripts/pulse/fetch.js --only "Passport,ekos" --dry-run --report report.md
```

## How a story gets in

Google News returns only a headline and a publisher, so a headline alone cannot
tell the Charlotte startup REBEL from Rebel Wilson. Each company is therefore
searched several ways, and a story is scored by **which searches found it**:

| Search | Example | What a hit means |
|---|---|---|
| name + its domain | `"ekos" "goekos.com"` | the article cites the company's site |
| name + words from its description | `"ekos" (breweries OR distilleries …)` | the article is on the company's topic |
| name + Charlotte / N.C. phrases | `"ekos" ("Charlotte, N.C." OR …)` | the article places it here |
| `pulse_query`, if set | whatever the sheet says | the owner's own search |
| name alone | `"ekos"` | nothing by itself |

The headline must name the company. How the name is used also counts: lowercase
("a path to profitability"), glued to another name ("Rebel Wilson", "EKOS Dental
Group", "Star-Polymer") or written in different capitals ("PET screening") all
count against it.

**Name confidence** decides how much a bare mention is worth. In `config.json`
each company's name is marked `unique` (an invented word such as Finzly or
LeanTaaS: any clean mention in a headline is shown), `shared` (also a common word
or another brand, such as Passport or REBEL: every story needs proof), or left
unmarked, in which case it is measured each run from how often the bare-name
results are corroborated.

**Proof** for a shared name is any one of: found by the name+domain search,
"Charlotte" in the headline, a Charlotte outlet, a hand-picked keyword in the
headline, an unmistakable brand spelling, or two different full-text searches
agreeing. Words lifted automatically from the description steer the searches but
never count as proof.

Stories scoring 60+ are shown. Every story carries a `why` list in the JSON, and
each run's summary on the Actions page lists the near-misses.

## Local newsletters

Local newsletters write feature headlines that don't name the company ("A Charlotte startup
is calling the plays in global sports"), so the headline rule above would drop them. Their
own RSS feeds are therefore read as well, story text included (`localFeeds` in
`config.json`: The Charlotte Ledger and The Charlotte Optimist). Each story is checked for
every directory company, sentence by sentence, with the same name rules as headlines
(lowercase words and halves of other names don't count). A story is shown for a company when:

- the company is in the headline, in the opening (`localFeedLedeChars`), or named twice or more
  (a single mention deep in a roundup is stored but not shown: `passing-mention`), and
- for names that are common words, there is proof: a link to the company's own site, or a
  hand-picked keyword in the sentence that names it or the next one (`needs-proof` otherwise).

`url` can be the feed itself or a home page that links to its feed. A feed that can't be read
is noted in the run summary and doesn't stop the run; stories already stored stay. Paid-only
posts may carry only their opening in the feed. To add an outlet, add a line to `localFeeds`
and its domain to `localPublishers` and `charlottePublishers`.

## Podcasts

Startup podcasts are read from their RSS feeds the same way (`podcasts` in `config.json`: The
GrepBeat Podcast, Ecosysteming from NC IDEA, NC Tweener Talks, The Charlotte Ledger Podcast and
Venture in the South). Most episodes aren't about Charlotte, so one is kept only when:

- **it names a directory company** in its title or show notes, by the newsletter rules above.
  The show's own organisation (`skip`: GrepBeat, NC IDEA) never counts. It is filed under that
  company, with `podcast` first in its reasons; or
- **it is about Charlotte**: its title, or a sentence in the opening of its notes, names
  Charlotte ("Charlotte-based", "Queen City", "CLT"; not "Charlotte Smith") or a `scene.places`
  town, and the show is a startup show (`startupShow: true`) or the episode names a
  `scene.topics` word or one of the show's own `topics`. These are filed under the Charlotte
  startup scene, like scene stories. The Charlotte Ledger Podcast covers all of Charlotte, so it
  isn't a startup show: its episodes need a startup or tech topic **in the episode title**. Its
  notes name Charlotte and business words in nearly every episode, so they don't count.

Before matching, show notes lose the show's `ignore` phrases (GrepBeat's "Triangle, Wilmington,
and Charlotte") and every sentence repeated in 4 or more of the feed's episodes (sign-offs,
sponsor reads, partner blurbs), so boilerplate never counts as a mention. Also:

- A recurring series that isn't news (`dropTitles`: GrepBeat's Monday Mix events calendar) is
  left out.
- A show keeps at most one episode per company per 30 days (`podcastRepeatDays`), the best
  scored, so a sponsor, partner or regular guest doesn't fill the feed. An episode that names
  several companies is one card with a pill for each.
- In a show's weekly recap (`recapTitles`: Venture in the South's "The Week In Venture"), which
  previews its other episodes, a company counts only when the episode title names it.
- Podcast titles are in Title Case, so a title is no proof for a name marked as a common word
  (`"name": "shared"`, like Path).
- An episode with no page of its own links to its audio; on Buzzsprout, to its episode page.
- `local: true` marks a Charlotte outlet; `site` sets the source link and favicon.

Feed addresses come from Apple's lookup (`https://itunes.apple.com/lookup?id=<show id>`, field
`feedUrl`). The run summary has a Podcasts section listing every episode kept and why. On the
page, episodes carry a 🎧 Podcast label.

## The Charlotte startup scene

Some stories are about Charlotte's startups in general, not one directory company ("Charlotte
fintech conference sells out again as 35 startups pitch investors from other markets"). A few
broad searches (`scene.queries` in `config.json`, over the last `scene.days` days) collect
them, and the local newsletters' headlines are checked too. A headline counts when it names:

- Charlotte (the same test as everywhere else, so "Charlotte MacInnes" doesn't count) or a
  nearby town in `scene.places`, and
- a startup topic in `scene.topics`: startup, venture capital, accelerator, incubator,
  entrepreneurship, seed round, angel investors, innovation district, and so on. "Founder" and
  "entrepreneur" are left out on purpose: they mostly bring restaurant and personal stories.

Headlines with a word from `scene.excludeTitle` (restaurant, bakery, chef…) are dropped.
Matching stories are shown at `scene.score` under one name, "Charlotte startup scene", which the
Pulse page puts in the Ecosystem view with its own filter button. A story that is also filed
under a directory startup stays with that startup only; one filed under an ecosystem
organisation (RevTech Labs, NC IDEA…) is tagged with both. The run summary lists what the scene
searches found.

## Adding a story by hand

For a story the searches miss, add it to `add` in `data/pulse-overrides.json` (edit the file on
GitHub and commit to `main`; the Pulse build runs on every change and once a day):

```json
{ "company": "FastBreak.ai", "url": "https://…", "title": "Headline as published", "published": "2026-12-04" }
```

- `company`: the name exactly as in the directory, or leave it out for a story about the
  Charlotte startup scene in general. `companies` (a list) files it under more than one.
- `source` is optional: it comes from `localFeeds` or the link's site.

A hand-added story scores 100, so it is always shown until it is older than the 365-day window.
To remove a story, put its link in `excludeUrls`.

## Featured stories

The top of each Pulse view shows its featured stories, **two in each of Startups and Ecosystem**,
under "Featured this month", with any stories that were featured earlier in the month listed
below them. `scripts/pulse/featured.js` picks them each time the feed is built, from the stories
on the page, with its own score (0–100). Pulse's score only says whether a story is about the company;
this one says whether it is worth putting first.

| Adds | Takes away |
|---|---|
| a local outlet (Business Journal, Ledger, Observer, GrepBeat…) or a national one | a press-release wire, or a site that republishes releases |
| a profile or feature headline ("A Charlotte startup is…", "How…", "Inside…", "Best Places to Work") | press-release language (announces, appoints, award, finalist, webinar, info session…) |
| a milestone (raises, acquires, expands, hires, opens…) | the company writing about itself on its own site |
| a person picked it (added by hand, or approved from the Submit form) | |
| other outlets covering the same news within a few days | |

Bad news (breaches, lawsuits, layoffs…), roundups (Opening Bell, gift guides) and café or
restaurant openings are never featured. The score holds for three weeks, fades through the
fourth and is near zero after, so a story is featured for at most about a month.

- **A floor.** A story needs 50 to be featured; if nothing qualifies, the slot stays empty
  rather than featuring a press release.
- **Different companies.** The two Startups picks come from different companies unless no other
  company has a story above the floor, and never two copies of the same news.
- **Stable.** A featured story keeps its place until it fades or a story beats it by 10 points.
- **Rotation.** Each earlier feature of a company in the past year costs its next story 10 points,
  one that ended in the last 45 days costs 40 more, and three in a year is the limit. With about
  two features a month, most companies get a turn and a busy one two or three a year.
- **Standout stories.** Stories in the feed with a feature score of 60 or more, at any age, get a
  warm card with a stronger outline and a faint star; the star's tooltip says why (several outlets
  covered it, a profile, a raise or acquisition, or simply a strong story). Only the best copy of
  the same news is marked, and a company at most once a week. The 0–100 score stored with each story is a different
  one: how sure Pulse is that the story is about the company, which is why most stories show 100.

**The private archive.** Each build also updates an archive of every story Pulse has stored,
kept even after the story leaves the feed: its Pulse score and reasons, its feature score, kind
and reasons, its highest feature score, the other outlets that ran the same news, its badge, every
time it was featured, and when it was first and last seen. It lives in the private repo named
in `config.json` `archive` (not this public one), as `pulse/archive.json`;
`archive-sync.js` reads and writes it with the `SUBMISSIONS_TOKEN` secret, which needs
**Contents: Read and write** on that repo. Without that, the build skips the archive with a
warning and the public feed is unaffected. Fields are listed at the top of `archive.js`.

**To feature a story yourself**, put its link, or part of its headline, in `feature` in
`data/pulse-overrides.json`: it is featured whatever its score or age, for 30 days from the day it
first is (it must be in the feed; add it with `add` first if it isn't). Remove it from the list to
end it sooner. **To keep one out**, put its link, or part of its headline, in `noFeature`.

The log of what was featured and when is `data/pulse-featured.json`, written by the build; it
drives the rotation, "Featured this month" and the archive page, `featured.html`. It keeps every
feature for good; the rotation only looks at the last year of it, and `featured.html` shows the last
12 months (`SHOW_MONTHS` in the page), each month's stories highest score first (`score` in the log:
the feature score before the age fade, the highest it reached while featured). Every number above is in `config.json` under
`featured`, and each run's summary lists the picks and the next stories in line.

## Tuning

Per-company settings live in **`scripts/pulse/config.json`** under `companies`,
one line each:

- `name` — `"unique"` or `"shared"` (see above).
- `keywords` — hand-picked terms that prove a headline is about this company
  (`"parking"`, `"open-box"`, `"fleet maintenance"`). Pick words the wrong
  matches would not use.
- `aliases` — other spellings (`"Next Glass"`, `"TryPath"`).
- `exclude_keywords` — drop any headline containing one of these.
- `searches` — extra Google News queries to run as written.
- `domainSearch: false` — skip the name+domain search when the domain reads like
  ordinary words (`polymer.co`).
- `formerly` — previous names after a rename (`"Monetary": {"formerly": ["DebtBook"]}`):
  they are searched too, and stored stories filed under them move to the new name.
- `charlotteOnly: true` — for a statewide or national organisation (NC IDEA):
  show a story only when the headline says Charlotte, a Charlotte city outlet
  published it, or the headline names a company in the directory.

A company listed there ignores the sheet's `pulse_query` / `pulse_keywords`
columns. A company not listed still reads them, plus `pulse_aliases`,
`pulse_exclude_keywords` and `pulse_charlotte_only`, so a newly approved company
works before anyone tunes it. The sheet's `domain` / `link` always matter.

Also in the repo:

- `data/pulse-overrides.json` — `excludeUrls` / `excludeTitles` to remove a
  specific story for good; `add` to always show a story the search misses
  (see "Adding a story by hand"); `feature` / `noFeature` to pin or block a
  featured story (see "Featured stories").
- `data/pulse-featured.json` — the log of featured stories (written by the build).
- The rest of `config.json` — weights, the display score, Charlotte outlets,
  junk sources and headline patterns.

To check a change before it ships: `node scripts/pulse/fetch.js --only "Name" --dry-run --report r.md`.

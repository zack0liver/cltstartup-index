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

**Name confidence** is measured each run: the share of a company's bare-name
results that anything else corroborates. LeanTaaS scores about 90%, Passport 1%.
Below 30%, topic alone is not enough — a story needs proof of identity (domain
search, Charlotte in the headline, a Charlotte outlet, a phrase from the
description or an owner keyword in the headline, or two searches agreeing).

Stories scoring 60+ are shown. Every story carries a `why` list in the JSON, and
each run's summary on the Actions page lists the near-misses.

## Tuning without touching code

In the **Live Startups sheet** (columns are optional and read by header name):

- `domain` or `link` — the strongest signal there is; fill it in.
- `pulse_keywords` — comma-separated. Phrases (`parking compliance`) and single
  words listed here count as proof when they appear in a headline.
- `pulse_aliases` — other names the company goes by (`Next Glass`).
- `pulse_exclude_keywords` — drop any headline containing one of these.
- `pulse_query` — an extra search to run as written.
- `pulse_charlotte_only` — `yes` for a statewide or national organisation (NC IDEA).
  Its stories are shown only when the headline says Charlotte, a Charlotte city
  outlet published it, or the headline names a company in the directory.

In the repo:

- `data/pulse-overrides.json` — `excludeUrls` / `excludeTitles` to remove a
  specific story for good.
- `scripts/pulse/config.json` — weights, the display score, Charlotte outlets,
  junk sources and headline patterns, and per-company keywords/aliases.

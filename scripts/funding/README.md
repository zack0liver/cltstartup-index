# Funding feed (SEC Form D)

Startups must file a **Form D** with the SEC when they raise money through a private stock
offering. Many never reach the news or the company directory. `fetch.js` reads the SEC's
quarterly [Form D data sets](https://www.sec.gov/data-research/sec-markets-data/form-d-data-sets),
keeps Charlotte-metro issuers (city lists for NC and SC in `config.json`), drops funds and property deals, and writes `data/funding.json`.

    SEC_CONTACT="you@example.com" node scripts/funding/fetch.js [--dry-run] [--cache-dir d]
    SEC_CONTACT="you@example.com" node scripts/funding/fetch.js --from 2008q1   # backfill
    node --test scripts/funding/test.js

- **SEC_CONTACT** is required: the SEC blocks automated requests without a contact in the
  User-Agent. In Actions it is the repository secret `SEC_CONTACT`. Never commit it.
- **What is skipped as a "vehicle":** investment-fund industry groups, anything with an
  investment-fund type or Investment Company Act flag, and names that read like property
  or fund deals (`vehicleNamePattern` in `config.json`). The count is in the feed as `vehiclesSkipped`.
- **History:** `data/funding.json` is the database: it keeps every filing it has seen, back to
  2008 Q1 (the first data set). A normal run re-reads only the latest `quartersBack` quarters
  and merges them in by accession number; `--from <quarter>` re-reads everything since then.
  Zip links are read off the data sets page because the SEC's file names are irregular.
- **Lag:** the data sets publish after each quarter ends (Q3 covered through Sep 30; Q4 appears
  in early 2027). Filings newer than the latest data set are not in the feed yet. The daily
  EDGAR index (`Archives/edgar/daily-index/<year>/QTR<n>/company.<date>.idx`) lists them;
  reading each filing's `primary_doc.xml` is the follow-up for same-week freshness.
- **Not in Form D:** investor names. Related persons (officers, directors) are in the data set
  but not yet in the feed.
- **Temporary:** `data/funding.json` is a working copy of the NC startup list (Charlotte area) while the feed is
  built out. Longer term, keep the curated list private (see the owner's note on IP).

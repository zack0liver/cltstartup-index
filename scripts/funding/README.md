# Funding feed (SEC Form D and Reg CF)

Startups must file a **Form D** with the SEC when they raise money through a private stock
offering. Many never reach the news or the company directory. `fetch.js` reads the SEC's
quarterly [Form D data sets](https://www.sec.gov/data-research/sec-markets-data/form-d-data-sets),
keeps Charlotte-metro issuers (city lists for NC and SC in `config.json`), drops funds and property deals, and writes `data/funding.json`.

Community rounds (Regulation Crowdfunding, where anyone can invest through a portal such as
Wefunder or StartEngine) are filed on **Form C** instead, and come from the SEC's
[crowdfunding data sets](https://www.sec.gov/data-research/sec-markets-data/crowdfunding-offerings-data-sets)
(`cfDataSetsPage`, from 2016 Q2). Those filings carry `crowdfunding: true`, `exemptions: "Reg CF"`,
the goal (`offered`), the most the company may raise (`maxOffered`), `deadline`, `platform`
(the portal) and `security`. Form C reports no amount raised: `sold` is set only from a
progress update (C-U), read out of its free text by `parseRaised`, so most community rounds
have no amount. Annual reports (C-AR) and terminations are not read. A Form C counts when its
address is here, or when the company is already placed here by a Form D or is in the directory
(crowdfunding issuers often list a Delaware agent's address). The vehicle filter applies to
Form C too. On the page, a C opens a community round and its C/A and C-U filings join it.
Community rounds by local small businesses and property deals (small-business portals such as
Honeycomb and Mainvest, revenue-share or profit-participation securities, and brewery /
restaurant / gym style names: `localBusiness` in `config.json`) stay in the feed with
`localBusiness: true` on the filing, and on the company when nothing else is left; the page
hides them. Directory companies are never flagged.

    SEC_CONTACT="you@example.com" node scripts/funding/fetch.js [--dry-run] [--cache-dir d]
    SEC_CONTACT="you@example.com" node scripts/funding/fetch.js --from 2008q1   # backfill
    node --test scripts/funding/test.js

- **SEC_CONTACT** is required: the SEC blocks automated requests without a contact email in
  the User-Agent. Pass it as an environment variable when running by hand; never commit it.
  The weekly Action uses the repository secret `SEC_CONTACT` if one exists, and otherwise only
  runs the tests (the feed is then refreshed by hand, at least once a quarter).
- **What is skipped as a "vehicle":** investment-fund industry groups, anything with an
  investment-fund type or Investment Company Act flag, and names that read like property
  or fund deals (`vehicleNamePattern` in `config.json`). The count is in the feed as `vehiclesSkipped`.
- **History:** `data/funding.json` is the database: it keeps every filing it has seen, back to
  2008 Q1 (the first data set). A normal run re-reads only the latest `quartersBack` quarters
  and merges them in by accession number; `--from <quarter>` re-reads everything since then.
  Zip links are read off the data sets page because the SEC's file names are irregular.
- **Location** is the issuer's business address, not its state of incorporation, so Delaware
  corporations based here are included. When the address is a Delaware registered agent
  (Dover, Wilmington), a Charlotte-area executive officer's address places the company here
  instead (`locatedBy: "executive officer"` on the filing).
- **Not startups:** public companies (CIK on the SEC ticker list, or a SIC code on any filing,
  which only reporting companies get), private holding companies (Parent / Topco / Holdco /
  Acquisition / "Holding Company" names, or "Holdings" with a business-combination filing) and
  professional practices (PLLC, PC, surgery centers) go to `excluded` with `excludedBecause`.
  Companies in the startup directory are always kept, and so is any CIK in `config.include`;
  `config.exclude` drops a CIK by hand. After changing these rules, re-run with `--from 2008q1`.
- **Renamed companies:** Form D keeps the legal name, which can lag a rebrand (DebtBook still
  files as Fifth Asset, Inc., now Monetary). `config.aliases` maps a CIK to its current name
  (`displayName`) and other names (`alsoKnownAs`); directory matching uses all of them.
- **Trade and previous names:** Form D has no field for a d/b/a, so filers write it into the
  name or an address line ("Spakl Tech, Inc. d/b/a Craftwork"); those become the company's
  `displayName`. Previous names from the filing (`ISSUER_PREVIOUSNAME_*`, `EDGAR_PREVIOUSNAME_*`)
  go in `alsoKnownAs`, skipping spellings within two letters of the current name. Both count
  for directory matching.
- **Directory matching:** names match without suffixes or spaces ("RentReady" = "Rent Ready
  Holdings, Inc."). Directory companies skip the fund/property-vehicle filter (Form D lists
  Tradier under banking). Rows whose `category` says Ecosystem (angel funds, accelerators) are
  left out. An optional `sec_cik` column in the Sheet (one or more CIKs, comma-separated) ties a
  company to its filings outright, including ones filed from an out-of-town address (Carewell,
  Petfolk); after adding CIKs, re-run with `--from 2008q1` to pick up their older filings.
- **Flag, not filter:** `matureAtFirstFiling` marks companies already over five years old at their
  first Form D here. Many real startups (Finzly, T1V, Alpha Theory) raise first after year five.
- **Lag:** the data sets publish after each quarter ends (Q3 covered through Sep 30; Q4 appears
  in early 2027). For anything newer, each run reads the daily EDGAR index
  (`Archives/edgar/daily-index/<year>/QTR<n>/company.<date>.idx`) and fetches the
  `primary_doc.xml` of each Form D filed by a company already in the feed or named by CIK in
  the directory (the index has no addresses, so new companies wait for their quarter's data
  set). The feed records `dataSetsThrough` and `recentThrough`; `--no-recent` skips this step.
- **Not in Form D:** investor names. Related persons (officers, directors) are in the data set
  but not yet in the feed.
- **Temporary:** `data/funding.json` is a working copy of the NC startup list (Charlotte area) while the feed is
  built out. Longer term, keep the curated list private (see the owner's note on IP).

## Weekly directory check

`report.js` runs after the build in the Funding workflow and adds a short report to the job
summary. Anyone can open job summaries in this public repo, so the report uses only public data
(`data/funding.json` and the published Sheet CSV). It lists:

- Charlotte-area **corporations** that filed a Form D in the last `report.recentDays` days, are not
  marked as funds, local businesses or mature companies, are not in an industry matching
  `report.skipIndustries`, and are not in the Sheet under any status (by CIK or name). These are
  candidates to add to the directory.
- Sheet rows still **Pending** after `report.pendingDays` days (or with no submission date).

Add a CIK to `report.ignore` (with a note on why) to stop it being listed. Run it locally with
`node scripts/funding/report.js --directory sheet.csv`.

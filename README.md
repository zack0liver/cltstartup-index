# CLT Startup Index

A community-built index of startups in Charlotte, NC and the surrounding region: a directory, news (Pulse), jobs, funding and reports. Static site served from this repository.

**Live:** https://cltstartups.com

## How it works

- Pages: `index.html` (directory), `pulse.html`, `jobs.html`, `funding.html`, `reports.html`.
- Data files in `data/` are refreshed by scheduled GitHub Actions workflows in `.github/workflows/` (pulse, jobs, funding, logos, submissions).
- Community submissions arrive in a private inbox repository and are published only after manual approval.
- Visits are counted with Cloudflare Web Analytics; the site token is set in `assets/analytics.js`. See [`ANALYTICS.md`](ANALYTICS.md).
- Anything strategic or monetizable (plans, paid-data work, hiring reports) lives in the private companion repository, not here.

## Tracking

- [`BUGS.md`](BUGS.md): things that are broken.
- [`ENHANCEMENTS.md`](ENHANCEMENTS.md): numbered enhancements (ENH-0NN) with a status line.
- [`SESSION-LOG.md`](SESSION-LOG.md): working log.

## Early notes (kept from the original README)

Additional improvements: when searching, reset filters; shorten the height of the location sidebar; more compelling design elements; alpha sort and randomize with one click; smooth transition when scrolled down and a filter is selected; "we are hiring" badge; a request-change / submit-feedback button.

## License

All rights reserved. This code is published for viewing; it is not licensed for reuse or redistribution.

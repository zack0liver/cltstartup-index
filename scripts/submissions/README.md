# Community submissions

Pulse, Careers and Funding each have a **+ Submit** button (`assets/submit.js`), in the same
style as the directory's "Submit a Startup" form:

| Page | Form | Fields |
|---|---|---|
| Pulse | Submit a Story | link, headline, published date, company (blank = general Charlotte startup news) |
| Careers | Submit a Job | company, job title, link to the posting, on-site / hybrid / remote, type |
| Funding | Report a Funding Round | company, round, amount, announced date, source link, lead investors |

## Where entries go

The forms post to a Google Apps Script web app (`apps-script.gs`, its own project, separate
from the directory form's script). It adds each entry to the **Submissions** tab of the
directory Sheet with status `PENDING`. To publish one, set its status to `APPROVED`; to turn
it down, `REJECTED` (or delete the row).

Guards: a hidden box bots fill in (silently dropped), required fields and link format checked
in the browser and again in the script, 500 characters per field, cell text that can't run
as a formula, and at most 60 entries an hour across everyone.

The forms collect no names or email addresses, so the tab holds nothing private.

## Setting it up

1. Follow the steps at the top of `apps-script.gs` (new project, Sheet id, deploy as a web app).
2. Put the `/exec` address in `SUBMIT_URL` at the top of `assets/submit.js`. Until then the
   forms open but say submissions aren't open yet.

## Still to build

Each page's update reading the approved rows: Pulse (`scripts/pulse/`), Careers
(`scripts/jobs/`) and Funding (`scripts/funding/`). Submitted jobs come down after 60 days;
submitted rounds are labelled as reported by the community, with their source link.

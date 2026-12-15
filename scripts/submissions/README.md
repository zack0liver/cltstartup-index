# Community submissions

Pulse, Careers and Funding each have a **+ Submit** button (`assets/submit.js`), in the same
style as the directory's "Submit a Startup" form:

| Page | Form | Fields |
|---|---|---|
| Pulse | Submit a Story | link, headline, published date, company (blank = general Charlotte startup news) |
| Careers | Submit a Job | company, job title, link to the posting, on-site / hybrid / remote, type |
| Funding | Report a Funding Round | company, round, amount, announced date, source link, lead investors |

## How an entry reaches the site

1. **Submit.** The form posts to a small relay (`apps-script.gs`, a Google Apps Script web
   app). It files the entry as an issue in a **private** inbox repository
   (`config.json` "repo"), labelled with its type and `pending`, and emails the script's owner
   a link. Nobody else can see entries waiting for review.
2. **Review.** Open the issue and check the link. To publish it, add the `approved` label
   (fix any field in the json block at the end of the issue first). To turn it down, close it.
3. **Publish.** Every hour, `.github/workflows/submissions.yml` reads the open issues labelled
   `approved`, checks each again (`lib.js`: required fields, real web links, dates not in the
   future, fixed choices for round / workplace / type, 500 characters per field), and writes
   them to `data/submissions.json`. After the commit it closes each issue with a note and the
   `published` label. An entry that fails the checks is sent back: a comment with the reason,
   the `approved` label removed and `needs-fix` added. New stories start a Pulse build.
4. **Shown.**
   - Pulse: the build files each story under its company (matched to the directory ignoring
     case), or under "Charlotte startup scene" when the company is blank or not in the directory.
   - Careers: jobs are shown in the Startups view for 60 days after approval, with a
     "Community post" chip, unless the company's own job board already lists the same link.
   - Funding: rounds lead the Recent raises view under "Reported by readers", with their source.
     They aren't added to the SEC totals.

To take an entry down after it's published, delete it from `data/submissions.json`.

### Triage page (optional, faster than GitHub)

`triage.gs` is a second Apps Script web app, open to you alone ("Who has access: Only myself").
It lists the inbox in tabs: **To review**, **Needs fix** (with the job's reason), **Approved**
(waiting for the hourly run, with Undo) and **Report requests** (an "Email them" button, then
"Answered" closes the issue). Fields can be edited before approving; Approve saves them into the
issue's json block, checks them with the same rules as `lib.js` and adds `approved`. Reject closes
the issue as not planned, with an optional private note. Keys: J / K move, A approve, R reject,
O open the link. Setup steps are at the top of the file; the relay's token works for it. The token
stays in the script's properties and never reaches the browser.

## Report requests (Reports page)

`reports.html` has a "Request the quarterly report" form (free during beta). It posts to the same
relay with `type: "report"`: name, work email, company, `role` (the job title, required on the page),
`plan: "Quarterly"` and `note` (which insights they're most excited about). The relay
files it as an issue labelled `report` (not `pending`) and emails you. Answer by email, then close
the issue. Report requests are private: never add the `approved` label (if you do, the publishing
job refuses the unknown type and nothing is published). The form stays closed until the deployed
relay lists `report` in what it accepts (open the `/exec` URL in a browser to check), so no request
is lost while the relay is out of date.

The Submit forms collect no names or email addresses; only the report request form does, and those stay in the private inbox. Guards against junk: a hidden box only bots fill
in, checks in the browser, in the relay and again before publishing, and at most 60 entries an
hour across everyone.

## Setting it up (once)

1. **Inbox repository.** On GitHub, New repository: the name in `config.json`
   (`cltstartup-submissions`), **Private**, nothing else needed.
2. **Token.** GitHub → Settings → Developer settings → Fine-grained tokens → Generate. Repository
   access: only the inbox repository. Permissions: Issues → Read and write. Nothing else.
3. **Publishing job.** Add the token to this repository as the Actions secret
   `SUBMISSIONS_TOKEN` (Settings → Secrets and variables → Actions), then run the "Community
   submissions" workflow once by hand (Actions → Community submissions → Run workflow). It
   creates the inbox labels (`config.json` "labelSet") and finds nothing to publish yet.
   Without the secret the workflow only runs its tests.
4. **Relay.** Follow the steps at the top of `apps-script.gs`: a new Apps Script project, the
   same token in its Script Properties, deployed as a web app. Put its `/exec` address in
   `SUBMIT_URL` in `assets/submit.js`. Until then the forms open but say submissions aren't
   open yet.

When the directory moves to GitHub, its "Submit a Startup" form can use the same inbox.

## Development

    node --test scripts/submissions/test.js
    node scripts/submissions/collect.js --issues scripts/submissions/fixtures/issues.json --dry-run

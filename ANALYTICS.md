# CLT Startup Index — Web Analytics

Cloudflare Web Analytics counts visits to the five public pages. It runs from a script tag, so
hosting (GitHub Pages), DNS and the workflows are unchanged.

## Where the token is set

`SITE_TOKEN`, at the top of [`assets/analytics.js`](assets/analytics.js). That is the only setting.
While it is empty, nothing is loaded from Cloudflare.

1. Cloudflare dashboard → Web Analytics → Add a site → enter `cltstartups.com`.
2. Copy the `token` value out of the JS snippet it shows (only the value, not the whole snippet).
3. Paste it into `SITE_TOKEN`, commit to `main`, and wait for GitHub Pages to publish.

The token is not a secret: every visitor's browser receives it. It isn't in "View Page Source",
because the script adds it after the page loads; look in `assets/analytics.js`, or use Inspect and
search for `data-cf-beacon`.
A Cloudflare **API** token is a secret and must never go in this repository.

## How it works

There is no shared page template, so each page ends with the same line, just before `</body>`:

    <script src="assets/analytics.js" defer></script>

A new public page needs that line too. The script then adds Cloudflare's beacon:

- **Once per page.** It stops if a beacon tag is already there. Don't also paste Cloudflare's own
  snippet into a page; only one is supported.
- **After the page has loaded.** `index.html` fetches the directory on `window.onload`, and a slow
  or blocked beacon must not hold that up.
- **With `spa: false`.** Each page is a real page load. Cloudflare's default also counts address
  changes within a page, so switching tabs on `jobs.html` (`#corporate`) would add a pageview.

## Leaving out your own visits

Open https://cltstartups.com/?notrack=1 once in each browser and device you use. That browser is no
longer counted, on any page. `?notrack=0` turns counting back on. Views already counted stay.

The choice is saved in the browser, so it goes when site data is cleared, and private windows don't
keep it. Safari can also clear it after about a week without a visit; bookmark the `?notrack=1` link
there. Anyone can use the link; it affects only their own browser.

## Checking that it works

1. Open https://cltstartups.com with ad blockers off (many block the beacon) and the browser's
   developer tools on the Network tab. Filter for `cloudflareinsights`.
2. Expect one `beacon.min.js`, then a POST to `cloudflareinsights.com/cdn-cgi/rum` with a 2xx status.
   Leaving the page can send a second POST: that is performance data, not another pageview.
3. Repeat on `pulse.html`, `jobs.html`, `funding.html` and `reports.html`.
4. Look for the visits in the dashboard under Web Analytics. Allow some minutes.

| Symptom | Likely cause |
|---|---|
| No `beacon.min.js` request | `SITE_TOKEN` is empty, Pages hasn't published yet, or an old `analytics.js` is cached |
| No `beacon.min.js` request in your own browser only | You opted out: open the page with `?notrack=0` |
| Request blocked | Ad blocker or browser tracking protection |
| CORS error on `/cdn-cgi/rum` | The page's hostname isn't the one set up in Cloudflare (expected on localhost) |

## Later: collecting the numbers (not built)

Researched 2026-12-15. Source: Cloudflare's GraphQL Analytics API, `https://api.cloudflare.com/client/v4/graphql`.

### Which datasets

Web Analytics data is in three **account**-level datasets, filtered by `siteTag`:

| Dataset | Contents |
|---|---|
| `rumPageloadEventsAdaptiveGroups` | Pageviews and visits. The one this roadmap needs. |
| `rumPerformanceEventsAdaptiveGroups` | Page load timings |
| `rumWebVitalsEventsAdaptiveGroups` | Core Web Vitals |

**Don't use the `httpRequests*` datasets.** They count requests passing through Cloudflare's network
(including images, scripts, data files and bots) for a proxied zone. This site's DNS is at GoDaddy
and points straight at GitHub Pages, so Cloudflare never sees those requests.

### Roadmap metrics

| Metric | Available? | Field in `rumPageloadEventsAdaptiveGroups` |
|---|---|---|
| Pageviews | Yes | `count` |
| **Unique visitors** | **No** | None found. The nearest is visits, `sum.visits` |
| Top landing pages | Yes, by visits | `requestPath`, ordered by `sum.visits` (ordering by `count` gives top pages, not landing pages) |
| Referral sources | Yes | `refererHost`, `refererPath`; leave out `cltstartups.com` itself |
| Geographic traffic | Yes, by country | `countryName`; no city or state found |
| Daily snapshots | Yes, if we store them | `date` |

A **visit** is a pageview that arrived from another site or a direct link. One person who comes back
three times is three visits, so never label visits "unique visitors". Real unique visitors would
need a different tool, or a decision to report visits instead.

### Before building

- **Confirm the schema.** Cloudflare's docs list the datasets but not their fields; the field names
  here come from published third-party code. Check them by introspection, and read the account's real
  limits (`notOlderThan`, `maxDuration`, `maxPageSize`) from the API's `settings` node.
- **Collect daily.** Cloudflare keeps full data for 7 days, then about 10% of it, and shows up to six
  months. A day collected late is an estimate; store `avg.sampleInterval` with each row.
- **Exclude bots** with `bot: 0` in the filter, matching the dashboard's "Exclude bots" option.
- **Two identifiers.** The snippet uses the site *token*; API queries filter by the site *tag*. They
  are separate fields in Cloudflare's API.
- **Credentials.** An API token limited to Account Analytics: Read, as a repository secret.
- **Where snapshots go.** Everything in this repository is public, including `data/`. If traffic
  numbers shouldn't be, store them in the private companion repository.
- **Query strings are dropped** by the beacon, so `utm_` tags and `jobs.html?company=` aren't reported.

Draft query, untested:

    query Daily($account: string!, $site: string!, $day: Date!) {
      viewer {
        accounts(filter: { accountTag: $account }) {
          rumPageloadEventsAdaptiveGroups(
            limit: 1000
            orderBy: [sum_visits_DESC]
            filter: { siteTag: $site, date: $day, bot: 0 }
          ) {
            count
            sum { visits }
            avg { sampleInterval }
            dimensions { requestPath refererHost countryName }
          }
        }
      }
    }

References: [Web Analytics](https://developers.cloudflare.com/web-analytics/) ·
[FAQ](https://developers.cloudflare.com/web-analytics/faq/) ·
[Settings node](https://developers.cloudflare.com/analytics/graphql-api/features/discovery/settings/)

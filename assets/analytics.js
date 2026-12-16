// ============================================================
// CLTStartups — Cloudflare Web Analytics, loaded on every page.
//
//   <script src="assets/analytics.js" defer></script>   // last line before </body>
//
// SITE_TOKEN is the only setting. It is public by design (every visitor's browser
// receives it), not a credential. While it is empty nothing loads. See ANALYTICS.md.
//
// To leave your own visits out, open any page with ?notrack=1 once in each browser;
// ?notrack=0 turns counting back on.
// ============================================================
(function () {
    'use strict';

    // Cloudflare dashboard → Web Analytics → Manage site → the "token" value in the JS snippet.
    const SITE_TOKEN = '1f01f98ba26448989a57049064be3e48';

    // True if this browser opted out. The choice is kept in localStorage, which can be
    // unavailable (private windows, blocked site data); then it lasts for this page only.
    function optedOut() {
        const choice = new URLSearchParams(location.search).get('notrack');
        try {
            if (choice === '1') localStorage.setItem('notrack', '1');
            if (choice === '0') localStorage.removeItem('notrack');
            return localStorage.getItem('notrack') === '1';
        } catch (e) {
            return choice === '1';
        }
    }

    function loadBeacon() {
        if (document.querySelector('script[data-cf-beacon]')) return;   // one beacon per page
        const s = document.createElement('script');
        s.type = 'module';
        s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
        // spa: false — otherwise switching tabs on jobs.html (#corporate) counts as another pageview.
        s.setAttribute('data-cf-beacon', JSON.stringify({ token: SITE_TOKEN, spa: false }));
        document.body.appendChild(s);
    }

    if (!SITE_TOKEN || optedOut()) return;
    // After the load event, because index.html fetches the directory on window.onload
    // and a slow third-party script must not hold that up.
    if (document.readyState === 'complete') loadBeacon();
    else window.addEventListener('load', loadBeacon);
})();

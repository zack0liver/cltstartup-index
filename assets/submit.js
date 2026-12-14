// ============================================================
// CLTStartups — community submissions for Pulse, Careers and Funding.
//
//   <script src="assets/submit.js"></script>
//   <button onclick="CommunitySubmit.open('story')">+ Submit</button>   // 'story' | 'job' | 'funding'
//   CommunitySubmit.setCompanies(['FastBreak.ai', …])                    // optional: suggestions for the company box
//
// Same look as the directory's "Submit a Startup" modal (index.html). Entries
// are posted to a small relay (scripts/submissions/apps-script.gs) that files
// each one as an issue in a PRIVATE inbox repository and emails the owner.
// Nothing appears on the site until the owner labels the issue "approved";
// see scripts/submissions/README.md.
// ============================================================
(function () {
    'use strict';

    // The deployed relay's /exec address (Deploy → Manage deployments in the Apps Script editor).
    // While empty, the + Submit buttons are hidden (and a form opened by hand says submissions aren't open yet).
    const SUBMIT_URL = 'https://script.google.com/macros/s/AKfycbzzkST57vPqTD2QbVfE-e81Ta8DLpjY87nd6MCc3Y1xcdUz3BJG96Oj6GTfwBeE2IQDgg/exec';

    let companies = [];

    const pick = list => list[Math.floor(Math.random() * list.length)];
    const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const today = () => new Date().toISOString().slice(0, 10);

    // ── Field builders (same classes and colours as index.html) ─────────────
    const INPUT_CLASS = 'w-full px-3 py-2.5 rounded-xl outline-none transition-all text-sm font-medium';
    const INPUT_STYLE = 'background: var(--bg); border: 1.5px solid var(--border); color: var(--dark);';
    const FOCUS = `onfocus="this.style.borderColor='var(--dark)'" onblur="this.style.borderColor='var(--border)'"`;

    function label(text, optional) {
        return `<label class="text-[10px] font-black uppercase tracking-widest" style="color: var(--muted);">${text}` +
            (optional ? ` <span class="font-medium normal-case tracking-normal" style="color: var(--muted);">(optional)</span>` : '') +
            `</label>`;
    }

    function input(f) {
        return `<div class="space-y-1">
            ${label(f.label, !f.required)}
            <input type="${f.type || 'text'}" name="${f.name}" ${f.required ? 'required' : ''} ${f.max ? `max="${f.max}"` : ''}
                   ${f.list ? 'list="csCompanies" autocomplete="off"' : ''} placeholder="${esc(f.placeholder || '')}"
                   class="${INPUT_CLASS}" style="${INPUT_STYLE}" ${FOCUS}>
            ${f.hint ? `<p class="text-[11px] font-medium" style="color: var(--muted);">${f.hint}</p>` : ''}
        </div>`;
    }

    function select(f) {
        return `<div class="space-y-1">
            ${label(f.label, !f.required)}
            <select name="${f.name}" ${f.required ? 'required' : ''} class="${INPUT_CLASS} appearance-none" style="${INPUT_STYLE}">
                <option value="" disabled selected>${esc(f.placeholder || 'Choose one')}</option>
                ${f.options.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join('')}
            </select>
        </div>`;
    }

    // Pill toggle, like the directory form's HQ / Hub switch.
    function toggle(f) {
        return `<div class="space-y-1">
            ${label(f.label, false)}
            <div class="flex gap-2" data-toggle="${f.name}">
                ${f.options.map((o, i) => `
                <label class="flex-1 text-center py-2.5 rounded-xl text-sm font-bold cursor-pointer transition-all" data-opt
                       style="${i === 0 ? 'background: var(--dark); color: white; border: 1.5px solid var(--dark);' : 'background: var(--bg); color: var(--muted); border: 1.5px solid var(--border);'}">
                    <input type="radio" name="${f.name}" value="${esc(o)}" class="hidden" ${i === 0 ? 'checked' : ''}> ${esc(o)}
                </label>`).join('')}
            </div>
        </div>`;
    }

    const row = (...cells) => `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${cells.join('')}</div>`;

    // ── The three forms ─────────────────────────────────────────────────────
    const FORMS = {
        story: {
            title: 'Submit a Story',
            noun: 'story',
            subtitles: [
                "Our robots read a lot of news. Not all of it. That's where you come in.",
                "Spotted a Charlotte startup in the wild? Send us the receipts.",
                "Help us beat the algorithm. It once thought Rebel Wilson was a startup."
            ],
            body: () => [
                input({ name: 'url', label: 'Link to the Story', type: 'url', required: true,
                        placeholder: 'https://the-article-you-keep-sending-the-group-chat.com' }),
                input({ name: 'title', label: 'Headline', required: true,
                        placeholder: 'As published. No clickbait remixes.' }),
                row(
                    input({ name: 'company', label: "Who It's About", list: true,
                            placeholder: 'A startup in the directory',
                            hint: 'Leave blank for general Charlotte startup news.' }),
                    input({ name: 'date', label: 'Published', type: 'date', required: true, max: today() })
                )
            ].join(''),
            footnote: 'A human reads every link before it goes live. Paywalled is fine; press releases are fine; your cousin\'s blog is a maybe.',
            button: 'Submit Story',
            thanks: 'Your story is in the review pile. If it checks out, it joins the Pulse feed.'
        },
        job: {
            title: 'Submit a Job',
            noun: 'job',
            subtitles: [
                "Hiring in the 704? Post it here. No recruiter fees, no LinkedIn humblebrag required.",
                "Great people are looking. Point them at your opening.",
                "Your next hire is probably already in Charlotte. Let's introduce you."
            ],
            body: () => [
                row(
                    input({ name: 'company', label: "Who's Hiring", required: true, list: true,
                            placeholder: 'Insert Startup Here' }),
                    input({ name: 'title', label: 'Job Title', required: true,
                            placeholder: 'Founding Engineer, Chief Vibes Officer…' })
                ),
                input({ name: 'url', label: 'Link to the Posting', type: 'url', required: true,
                        placeholder: 'Where people actually apply',
                        hint: 'Already on Greenhouse, Lever, Ashby or Workable? Tell us the board and we\'ll pull every role automatically.' }),
                row(
                    toggle({ name: 'workplace', label: 'Where', options: ['On-site', 'Hybrid', 'Remote'] }),
                    select({ name: 'jobtype', label: 'Type', required: true, placeholder: 'Choose one',
                             options: ['Full-time', 'Part-time', 'Contract', 'Internship'] })
                )
            ].join(''),
            footnote: 'Roles come down after 60 days unless you send them again. Nobody likes a ghost posting.',
            button: 'Submit Job',
            thanks: 'Your job is in the review pile. Once approved, it shows up on Careers.'
        },
        funding: {
            title: 'Report a Funding Round',
            noun: 'round',
            subtitles: [
                "Somebody closed a round? We'll pop the (sparkling, it's a weekday) champagne.",
                "Money moved in Charlotte. Tell us where it landed.",
                "Term sheet signed? Wire cleared? Brag responsibly, right here."
            ],
            body: () => [
                row(
                    input({ name: 'company', label: 'Company', required: true, list: true,
                            placeholder: 'Insert Startup Here' }),
                    select({ name: 'round', label: 'Round', required: true, placeholder: 'Select Round',
                             options: ['Pre-seed', 'Seed', 'Series A', 'Series B', 'Series C+', 'Grant', 'Debt', 'Other'] })
                ),
                row(
                    input({ name: 'amount', label: 'Amount', placeholder: "$2.5M, or 'undisclosed'. We don't judge." }),
                    input({ name: 'date', label: 'Announced', type: 'date', required: true, max: today() })
                ),
                input({ name: 'url', label: 'Source', type: 'url', required: true,
                        placeholder: "Press release, article, or the founder's very excited LinkedIn post" }),
                input({ name: 'investors', label: 'Lead Investors',
                        placeholder: 'Who wrote the checks?' })
            ].join(''),
            footnote: "Every round needs a public source. \"Trust me bro\" is not a source.",
            button: 'Submit Round',
            thanks: "Your round is in the review pile. Once we've checked the source, it goes on the Funding page."
        }
    };

    // ── Modal shell (same markup as index.html's #uiModal) ──────────────────
    function ensureModal() {
        if (document.getElementById('csModal')) return;
        if (!document.getElementById('csStyle')) {
            const st = document.createElement('style');
            st.id = 'csStyle';
            st.textContent = '.cs-overlay{background:rgba(10,15,30,0.65);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);}' +
                '.cs-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;}';
            document.head.appendChild(st);
        }
        const wrap = document.createElement('div');
        wrap.innerHTML = `
        <div id="csModal" class="fixed inset-0 z-[100] hidden overflow-y-auto" role="dialog" aria-modal="true">
            <div class="fixed inset-0 cs-overlay" data-close></div>
            <div class="relative min-h-screen flex items-center justify-center p-4 sm:p-8">
                <div class="bg-white w-full max-w-2xl rounded-3xl p-8 md:p-10 shadow-2xl relative z-10">
                    <button data-close aria-label="Close"
                            class="absolute top-6 right-6 w-10 h-10 flex items-center justify-center rounded-full transition-all hover:opacity-70"
                            style="background: var(--bg); color: var(--muted);">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12"/>
                        </svg>
                    </button>
                    <div id="csContent"></div>
                </div>
            </div>
        </div>`;
        document.body.appendChild(wrap.firstElementChild);
        document.getElementById('csModal').addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
        document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    }

    function close() {
        const m = document.getElementById('csModal');
        if (!m || m.classList.contains('hidden')) return;
        m.classList.add('hidden');
        document.body.style.overflow = '';
    }

    function open(type) {
        const form = FORMS[type];
        if (!form) return;
        ensureModal();
        document.body.style.overflow = 'hidden';
        document.getElementById('csModal').classList.remove('hidden');
        const content = document.getElementById('csContent');
        content.innerHTML = `
            <div class="space-y-5">
                <div>
                    <h2 class="text-2xl font-black tracking-tight" style="color: var(--dark);">${form.title}</h2>
                    <p class="font-medium mt-1 text-sm" style="color: var(--muted);">${esc(pick(form.subtitles))}</p>
                </div>
                <form id="csForm" class="space-y-3" novalidate>
                    ${form.body()}
                    <datalist id="csCompanies">${companies.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
                    <div class="cs-hp" aria-hidden="true"><label>Leave this empty <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
                    <p class="text-[11px] font-medium pt-1" style="color: var(--muted);">${esc(form.footnote)}</p>
                    <div id="csError" class="hidden p-3 rounded-xl text-sm font-bold" style="background: #fef2f2; color: #ef4444;"></div>
                    <button type="submit" id="csSubmit"
                            class="w-full py-3 rounded-2xl font-black text-sm transition-all hover:opacity-90 active:scale-[0.98]"
                            style="background: var(--dark); color: white;">
                        ${form.button}
                    </button>
                </form>
            </div>`;

        // Pill toggles repaint on change.
        content.querySelectorAll('[data-toggle]').forEach(group => {
            group.addEventListener('change', () => group.querySelectorAll('[data-opt]').forEach(l => {
                const on = l.querySelector('input').checked;
                l.style.background = on ? 'var(--dark)' : 'var(--bg)';
                l.style.color = on ? 'white' : 'var(--muted)';
                l.style.borderColor = on ? 'var(--dark)' : 'var(--border)';
            }));
        });

        const el = document.getElementById('csForm');
        el.onsubmit = e => { e.preventDefault(); send(type, el); };
        const first = el.querySelector('input:not([type=hidden]):not([name=website])');
        if (first) first.focus({ preventScroll: true });
    }

    function fail(msg) {
        const box = document.getElementById('csError');
        box.textContent = msg;
        box.classList.remove('hidden');
    }

    async function send(type, el) {
        const form = FORMS[type];
        const data = Object.fromEntries(new FormData(el).entries());
        Object.keys(data).forEach(k => { data[k] = String(data[k]).trim(); });

        // Our own checks, so the messages can have some personality.
        const missing = Array.from(el.querySelectorAll('[required]')).find(i => !String(i.value || '').trim());
        if (missing) { missing.focus(); return fail('A few required boxes are still empty. We believe in you.'); }
        if (data.url && !/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(data.url)) {
            return fail('That link needs to start with http:// or https://. Copy it straight from the address bar.');
        }
        if (data.date && data.date > today()) return fail("That date is in the future. We love the optimism, but no.");
        if (data.website) return thanks(form); // a bot filled the hidden box: pretend all is well

        if (!SUBMIT_URL) return fail("Submissions aren't open quite yet. We're putting the finishing touches on the mailbox.");

        const btn = document.getElementById('csSubmit');
        btn.disabled = true;
        btn.textContent = 'Sending...';
        const payload = Object.assign({ type: type, page: location.pathname.split('/').pop() || 'index.html',
            submitted: new Date().toISOString() }, data);
        delete payload.website;

        for (let attempt = 0, delay = 1000; attempt < 4; attempt++, delay *= 2) {
            try {
                // no-cors: Apps Script answers with a redirect the browser can't read, so success = no network error.
                await fetch(SUBMIT_URL, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify(payload) });
                return thanks(form);
            } catch (err) {
                await new Promise(r => setTimeout(r, delay));
            }
        }
        btn.disabled = false;
        btn.textContent = form.button;
        fail('Submission failed. Check your connection and try again.');
    }

    function thanks(form) {
        document.getElementById('csContent').innerHTML = `
            <div class="text-center py-12">
                <div class="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-5" style="background: #f0fdf4;">
                    <svg class="w-8 h-8" style="color: #10b981;" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/>
                    </svg>
                </div>
                <h2 class="text-3xl font-black" style="color: var(--dark);">Submitted!</h2>
                <p class="mt-2 font-medium" style="color: var(--muted);">${esc(form.thanks)}</p>
                <button data-close
                        class="mt-8 px-8 py-3 rounded-full font-bold text-sm hover:opacity-70 transition-all"
                        style="background: var(--bg); color: var(--dark);">Close</button>
            </div>`;
    }

    // Until the relay is deployed, the pages' + Submit buttons stay hidden.
    function hideButtonsIfClosed() {
        if (SUBMIT_URL) return;
        document.querySelectorAll('[onclick*="CommunitySubmit.open"]').forEach(b => { b.style.display = 'none'; });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hideButtonsIfClosed);
    else hideButtonsIfClosed();

    window.CommunitySubmit = {
        open: open,
        close: close,
        setCompanies: list => { companies = Array.from(new Set((list || []).filter(Boolean))).sort((a, b) => a.localeCompare(b)); },
        forms: FORMS,
        url: SUBMIT_URL   // reports.html posts report requests to the same relay
    };
})();

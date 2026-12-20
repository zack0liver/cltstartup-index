/* ============================================================
 * CLTStartups — shared filter bar (Directory, News, Careers, Funding)
 *
 * Phones (< 768px): one row (search + a "Filters" button with a count),
 * removable chips for what is applied, and a bottom sheet holding every
 * filter as wrapping chips with counts. The sticky bar hides while you
 * scroll down and comes back when you scroll up.
 * Wider screens: one row: segmented toggles, a dropdown chip per filter,
 * then search.
 *
 * The page owns its state. It describes its filters in groups() and
 * changes its own state in each group's onChange, then calls refresh().
 *
 *   const bar = FilterBar.create(document.getElementById('filterBar'), {
 *     search: { placeholder: 'Search…', onInput: q => {…} },
 *     groups: () => [
 *       { id: 'view', kind: 'segment', label: 'Show', value: view, reset: 'startups',
 *         options: [{ value: 'startups', label: 'Startups' }, …], onChange: v => {…} },
 *       { id: 'team', kind: 'single', label: 'Team', value: team, reset: 'all', allLabel: 'All teams',
 *         options: [{ value: 'Sales', label: 'Sales', count: 27 }, …], onChange: v => {…} },
 *       { id: 'company', kind: 'single', …, searchable: { placeholder: 'Find a company…', top: 8 } },
 *       { id: 'extras', kind: 'multi', label: 'More', values: ['pay'],
 *         options: [{ value: 'pay', label: 'Lists pay' }, …], onChange: (v, on) => {…} },
 *     ],
 *     count: () => ({ shown: 18, total: 73, noun: 'roles' }),
 *     onClear: () => {…},
 *     sticky: document.getElementById('chipBar'),   // the element to hide on scroll (phones)
 *     slot: element,                                  // optional, wide screens only (e.g. Map/List)
 *   });
 *   bar.refresh();
 * ============================================================ */
(function (global) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  var SEARCH_ICON = '<svg class="fb-search-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">' +
    '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>';
  var SLIDERS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">' +
    '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>';
  var isPhone = function () { return global.matchMedia('(max-width: 767px)').matches; };

  // Is a group set to something other than its default?
  function isOn(g) {
    if (g.kind === 'multi') return (g.values || []).length > 0;
    return g.value !== g.reset;
  }
  function optionLabel(g, v) {
    if (g.kind !== 'multi' && v === g.reset && g.allLabel) return g.allLabel;
    var o = (g.options || []).filter(function (x) { return x.value === v; })[0];
    return o ? o.label : v;
  }
  // The chips that say what is applied: one per non-default value.
  function applied(groups) {
    var out = [];
    groups.forEach(function (g) {
      if (g.hidden) return;
      if (g.kind === 'multi') (g.values || []).forEach(function (v) { out.push({ g: g, v: v, label: optionLabel(g, v) }); });
      else if (isOn(g)) out.push({ g: g, v: g.value, label: optionLabel(g, g.value) });
    });
    return out;
  }
  // A single/segment group's options with its "all" option first.
  function choices(g) {
    var list = (g.options || []).slice();
    if (g.kind === 'single' && g.allLabel && !list.some(function (o) { return o.value === g.reset; })) {
      list.unshift({ value: g.reset, label: g.allLabel });
    }
    return list;
  }
  // For a searchable group: the top N (plus the current pick) when the box is empty, else every match.
  function shortlist(g, text) {
    var list = choices(g);
    var q = (text || '').trim().toLowerCase();
    if (q) return list.filter(function (o) { return o.value !== g.reset && String(o.label).toLowerCase().indexOf(q) !== -1; });
    var top = (g.searchable && g.searchable.top) || 8;
    var head = list.filter(function (o) { return o.value === g.reset; });
    var rest = list.filter(function (o) { return o.value !== g.reset; });
    var picked = rest.slice(0, top);
    if (g.value !== g.reset && !picked.some(function (o) { return o.value === g.value; })) {
      picked = picked.concat(rest.filter(function (o) { return o.value === g.value; }));
    }
    return head.concat(picked);
  }
  function selected(g, v) {
    return g.kind === 'multi' ? (g.values || []).indexOf(v) !== -1 : g.value === v;
  }
  function pick(g, v) {
    if (g.kind === 'multi') g.onChange(v, !selected(g, v));
    else if (g.kind === 'single' && g.value === v && v !== g.reset) g.onChange(g.reset);   // tap again to clear
    else if (g.value !== v) g.onChange(v);
  }
  function countHtml(o) { return o.count != null ? ' <span class="fb-n">' + esc(o.count) + '</span>' : ''; }

  function create(root, cfg) {
    var groups = [];
    var sheetSearch = {}, popSearch = '';
    var popFor = null, sheetOpen = false, quietUntil = 0;
    var byId = function (id) { return groups.filter(function (g) { return g.id === id; })[0]; };

    root.classList.add('fb');
    root.innerHTML =
      '<div class="fb-row">' +
        '<div class="fb-wide-groups"></div>' +
        '<label class="fb-search">' + SEARCH_ICON +
          '<input type="search" class="fb-input" autocomplete="off" placeholder="' + esc(cfg.search.placeholder) + '"' +
          ' aria-label="' + esc(cfg.search.placeholder.replace(/[.…]+$/, '')) + '">' +
        '</label>' +
        '<button type="button" class="fb-open" aria-haspopup="dialog">' + SLIDERS + '<span>Filters</span><span class="fb-badge"></span></button>' +
        '<div class="fb-slot"></div>' +
      '</div>' +
      '<div class="fb-applied"></div>' +
      '<div class="fb-result"><span class="fb-result-text"></span><button type="button" class="fb-clear">Clear</button></div>';
    var input = root.querySelector('.fb-input');
    input.value = cfg.search.value || '';
    input.addEventListener('input', function () { cfg.search.onInput(input.value); refresh(); });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && cfg.search.onEnter) cfg.search.onEnter(input.value); });
    if (cfg.slot) root.querySelector('.fb-slot').appendChild(cfg.slot);
    root.querySelector('.fb-clear').onclick = function () { input.value = ''; cfg.onClear(); refresh(); };
    root.querySelector('.fb-open').onclick = openSheet;

    // ── Wide screens: segmented toggles and dropdown chips ──
    function renderWide() {
      root.querySelector('.fb-wide-groups').innerHTML = groups.filter(function (g) { return !g.hidden; }).map(function (g) {
        if (g.kind === 'segment') {
          return '<div class="pf-toggle fb-seg" role="tablist" aria-label="' + esc(g.label) + '">' + choices(g).map(function (o) {
            return '<button type="button" role="tab" class="pf-toggle-btn' + (o.value === g.value ? ' active' : '') +
              '" aria-selected="' + (o.value === g.value) + '" data-g="' + esc(g.id) + '" data-v="' + esc(o.value) + '">' + esc(o.label) + '</button>';
          }).join('') + '</div>';
        }
        var on = isOn(g), text = g.label;
        if (g.kind === 'single' && on) text = (g.prefix === false ? '' : g.label + ': ') + optionLabel(g, g.value);
        if (g.kind === 'multi' && on) text = g.label + ' · ' + g.values.length;
        return '<button type="button" class="fb-dd' + (on ? ' on' : '') + '" data-dd="' + esc(g.id) + '" aria-haspopup="listbox" aria-expanded="' +
          (popFor === g.id) + '">' + esc(text) + '<span class="fb-caret" aria-hidden="true">▾</span></button>';
      }).join('');
      Array.prototype.forEach.call(root.querySelectorAll('.fb-seg .pf-toggle-btn'), function (b) {
        b.onclick = function () { pick(byId(b.dataset.g), b.dataset.v); refresh(); };
      });
      Array.prototype.forEach.call(root.querySelectorAll('.fb-dd'), function (b) {
        b.onclick = function () { popFor === b.dataset.dd ? closePop() : openPop(b.dataset.dd); };
      });
    }

    // ── Dropdown menu (wide screens) ──
    var pop = document.createElement('div');
    pop.className = 'fb-pop';
    pop.setAttribute('role', 'listbox');
    document.body.appendChild(pop);
    function popRows() {
      var g = byId(popFor);
      if (!g) return '';
      var list = g.searchable ? shortlist(g, popSearch) : choices(g);
      var rows = list.map(function (o) {
        var sel = selected(g, o.value);
        return '<button type="button" role="option" aria-selected="' + sel + '" class="fb-opt' + (sel ? ' on' : '') + '" data-v="' + esc(o.value) + '">' +
          (g.kind === 'multi' ? '<span class="fb-box" aria-hidden="true">' + (sel ? '✓' : '') + '</span>' : '') +
          '<span class="fb-opt-label">' + esc(o.label) + '</span>' +
          '<span class="fb-opt-end">' + (o.count != null ? '<span class="fb-n">' + esc(o.count) + '</span>' : '') +
          (sel && g.kind !== 'multi' ? '<span class="fb-check">✓</span>' : '') + '</span></button>';
      }).join('');
      if (!list.length) rows = '<div class="fb-none">No matches</div>';
      var more = g.searchable && !popSearch.trim() && choices(g).length - 1 > g.searchable.top
        ? '<div class="fb-hint">Type to find any of ' + (choices(g).length - 1) + '</div>' : '';
      return rows + more;
    }
    function fillPop() {
      var g = byId(popFor);
      pop.querySelector('.fb-pop-list').innerHTML = popRows();
      Array.prototype.forEach.call(pop.querySelectorAll('.fb-opt'), function (b) {
        b.onclick = function () {
          pick(g, b.dataset.v);
          if (g.kind !== 'multi') closePop();
          refresh();
        };
      });
    }
    function openPop(id) {
      var g = byId(id);
      popFor = id; popSearch = '';
      pop.innerHTML = (g.searchable ? '<label class="fb-search fb-pop-search">' + SEARCH_ICON +
        '<input type="search" class="fb-input" autocomplete="off" placeholder="' + esc(g.searchable.placeholder || 'Search…') + '"></label>' : '') +
        '<div class="fb-pop-list"></div>';
      fillPop();
      var si = pop.querySelector('.fb-pop-search input');
      if (si) si.addEventListener('input', function () { popSearch = si.value; fillPop(); });
      pop.classList.add('show');
      pop.style.width = '';
      renderWide();
      pop.style.width = Math.max(220, Math.min(300, pop.offsetWidth)) + 'px';
      placePop();
      if (si) si.focus({ preventScroll: true });
    }
    // Keep the menu under its chip (also while the page scrolls); close it if the chip leaves the screen.
    function placePop() {
      var btn = popFor && root.querySelector('.fb-dd[data-dd="' + popFor + '"]');
      if (!btn) return;
      var b = btn.getBoundingClientRect(), w = pop.offsetWidth;
      if (b.bottom < 0 || b.top > global.innerHeight) { closePop(); return; }
      pop.style.left = Math.max(12, Math.min(global.innerWidth - w - 12, b.left)) + 'px';
      pop.style.top = (b.bottom + 8) + 'px';
      pop.style.maxHeight = Math.max(200, global.innerHeight - b.bottom - 24) + 'px';
    }
    function closePop() {
      if (!popFor) return;
      popFor = null;
      pop.classList.remove('show');
      renderWide();
    }

    // ── Phones: applied chips, the Filters button and the sheet ──
    function renderPhone() {
      var a = applied(groups);
      var badge = root.querySelector('.fb-badge');
      badge.textContent = a.length || '';
      badge.style.display = a.length ? '' : 'none';
      root.querySelector('.fb-open').setAttribute('aria-label', 'Filters' + (a.length ? ', ' + a.length + ' applied' : ''));
      var box = root.querySelector('.fb-applied');
      box.innerHTML = a.map(function (x, i) {
        return '<button type="button" class="fb-chip on" data-i="' + i + '" aria-label="Remove ' + esc(x.label) + '">' +
          esc(x.label) + '<span class="fb-x" aria-hidden="true">✕</span></button>';
      }).join('');
      box.classList.toggle('has', a.length > 0);
      Array.prototype.forEach.call(box.querySelectorAll('.fb-chip'), function (b) {
        b.onclick = function () {
          var x = a[+b.dataset.i];
          if (x.g.kind === 'multi') x.g.onChange(x.v, false); else x.g.onChange(x.g.reset);
          refresh();
        };
      });
    }

    var sheetWrap = document.createElement('div');
    sheetWrap.className = 'fb-sheet-wrap';
    sheetWrap.innerHTML = '<div class="fb-scrim"></div><div class="fb-sheet" role="dialog" aria-modal="true" aria-label="Filters">' +
      '<div class="fb-grab" aria-hidden="true"></div><div class="fb-sheet-head"><b>Filters</b><button type="button" class="fb-reset">Reset</button></div>' +
      '<div class="fb-sheet-body"></div><div class="fb-sheet-foot"><button type="button" class="fb-show"></button></div></div>';
    document.body.appendChild(sheetWrap);
    sheetWrap.querySelector('.fb-scrim').onclick = closeSheet;
    sheetWrap.querySelector('.fb-show').onclick = closeSheet;
    sheetWrap.querySelector('.fb-reset').onclick = function () {
      groups.forEach(function (g) {
        if (g.hidden) return;
        if (g.kind === 'multi') (g.values || []).slice().forEach(function (v) { g.onChange(v, false); });
        else if (g.value !== g.reset) g.onChange(g.reset);
      });
      sheetSearch = {};
      refresh();
    };
    function chipsFor(g) {
      var list = g.searchable ? shortlist(g, sheetSearch[g.id]) : choices(g);
      if (!list.length) return '<div class="fb-none">No matches</div>';
      return list.map(function (o) {
        var sel = selected(g, o.value);
        return '<button type="button" class="fb-chip' + (sel ? ' on' : '') + '" aria-pressed="' + sel + '" data-g="' + esc(g.id) + '" data-v="' + esc(o.value) + '">' +
          esc(o.label) + countHtml(o) + '</button>';
      }).join('');
    }
    function bindChips(scope) {
      Array.prototype.forEach.call(scope.querySelectorAll('.fb-chip[data-g]'), function (b) {
        b.onclick = function () { pick(byId(b.dataset.g), b.dataset.v); refresh(); };
      });
    }
    function renderSheet() {
      var body = sheetWrap.querySelector('.fb-sheet-body');
      var focused = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.sg;
      body.innerHTML = groups.filter(function (g) { return !g.hidden; }).map(function (g) {
        var title = g.searchable && g.searchable.title ? g.searchable.title : g.label;
        var hint = g.searchable && !(sheetSearch[g.id] || '').trim() && choices(g).length - 1 > g.searchable.top
          ? '<div class="fb-hint">Type to find any of ' + (choices(g).length - 1) + '</div>' : '';
        return '<section class="fb-group"><h3>' + esc(title) + '</h3><div class="fb-wrap" data-wrap="' + esc(g.id) + '">' + chipsFor(g) + '</div>' +
          (g.searchable ? '<label class="fb-search fb-group-search">' + SEARCH_ICON + '<input type="search" class="fb-input" autocomplete="off" data-sg="' +
            esc(g.id) + '" placeholder="' + esc(g.searchable.placeholder || 'Search…') + '"></label>' + hint : '') + '</section>';
      }).join('');
      bindChips(body);
      Array.prototype.forEach.call(body.querySelectorAll('input[data-sg]'), function (si) {
        var g = byId(si.dataset.sg);
        si.value = sheetSearch[g.id] || '';
        si.addEventListener('input', function () {
          sheetSearch[g.id] = si.value;
          var wrap = body.querySelector('[data-wrap="' + g.id + '"]');
          wrap.innerHTML = chipsFor(g);
          bindChips(wrap);
        });
        if (focused === g.id) { si.focus(); si.setSelectionRange(si.value.length, si.value.length); }
      });
      var c = cfg.count ? cfg.count() : null;
      sheetWrap.querySelector('.fb-show').innerHTML = c ? 'Show <span>' + esc(c.shown) + '</span> ' + esc(c.shown === 1 ? c.one || c.noun : c.noun) : 'Done';
    }
    // While the sheet is open the page is pinned where it was (position: fixed keeps the
    // sticky bar and scroll position intact, iOS included) and put back on close.
    var lastFocus = null, savedY = 0, pendingTop = false;
    function openSheet() {
      lastFocus = document.activeElement;
      sheetOpen = true; sheetSearch = {}; pendingTop = false;
      savedY = global.scrollY;
      var b = document.body.style;
      b.position = 'fixed'; b.top = -savedY + 'px'; b.left = '0'; b.right = '0'; b.width = '100%';
      renderSheet();
      sheetWrap.classList.add('open');
      setTimeout(function () { sheetWrap.querySelector('.fb-show').focus({ preventScroll: true }); }, 50);
    }
    function closeSheet() {
      if (!sheetOpen) return;
      var target = pendingTop ? Math.min(savedY, naturalTop()) : savedY;
      sheetOpen = false; pendingTop = false;
      sheetWrap.classList.remove('open');
      var b = document.body.style;
      b.position = ''; b.top = ''; b.left = ''; b.right = ''; b.width = '';
      global.scrollTo({ top: target, behavior: 'instant' });
      quietUntil = Date.now() + 900;
      if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    }

    // Where the sticky bar sits in the page when not stuck: just under the element before it.
    function naturalTop() {
      var el = cfg.sticky;
      if (!el) return 0;
      var prev = el.previousElementSibling;
      var y = sheetOpen ? savedY : global.scrollY;
      return prev ? Math.round(prev.getBoundingClientRect().bottom + y) : el.offsetTop;
    }
    // After a filter change: bring the top of the results into view if the page is past it.
    function toTop() {
      if (sheetOpen) { pendingTop = true; return; }
      var top = naturalTop();
      if (global.scrollY > top) global.scrollTo({ top: top, behavior: 'smooth' });
    }

    // ── Result line ──
    function renderResult() {
      var res = root.querySelector('.fb-result');
      var filtered = applied(groups).length > 0 || input.value.trim() !== '';
      res.classList.toggle('show', filtered && !!cfg.count);
      if (!cfg.count) return;
      var c = cfg.count();
      root.querySelector('.fb-result-text').innerHTML = '<b>' + esc(c.shown) + '</b> of ' + esc(c.total) + ' ' + esc(c.noun);
    }

    function refresh() {
      groups = cfg.groups();
      renderWide();
      if (popFor) { if (byId(popFor) && !byId(popFor).hidden) fillPop(); else closePop(); }
      renderPhone();
      if (sheetOpen) renderSheet();
      renderResult();
      quietUntil = Math.max(quietUntil, Date.now() + 600);
    }

    // Close menus on outside taps, Esc and resize.
    document.addEventListener('pointerdown', function (e) {
      if (popFor && !pop.contains(e.target) && !(e.target.closest && e.target.closest('.fb-dd'))) closePop();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (popFor) { var id = popFor; closePop(); var b = root.querySelector('.fb-dd[data-dd="' + id + '"]'); if (b) b.focus(); }
      closeSheet();
    });
    global.addEventListener('resize', function () { closePop(); if (!isPhone()) closeSheet(); });

    // Phones: hide the sticky bar while scrolling down, bring it back on the way up.
    var lastY = global.scrollY;
    global.addEventListener('scroll', function () {
      if (popFor) placePop();
      var y = global.scrollY, dy = y - lastY;
      lastY = y;
      var el = cfg.sticky;
      if (!el) return;
      if (!isPhone() || sheetOpen || Date.now() < quietUntil || document.activeElement === input) { el.classList.remove('fb-hide'); return; }
      var stuck = el.getBoundingClientRect().top <= 1 && y > el.offsetHeight + 40;
      if (dy > 6 && stuck) el.classList.add('fb-hide');
      else if (dy < -6 || !stuck) el.classList.remove('fb-hide');
    }, { passive: true });

    return {
      refresh: refresh,
      toTop: toTop,
      setSearch: function (q) { input.value = q || ''; },
      close: function () { closePop(); closeSheet(); }
    };
  }

  global.FilterBar = { create: create };
})(typeof window !== 'undefined' ? window : this);

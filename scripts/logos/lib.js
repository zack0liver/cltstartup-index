// ============================================================
// CLTStartups — Directory logos, pure logic (no network, no disk).
// The directory Sheet links each company's logo on another site (LinkedIn,
// Google image thumbnails, company sites), and those links break without
// warning. fetch.js downloads each one into assets/logos/ and records it in
// data/logos.json, which the directory page prefers over the Sheet's link.
// ============================================================
'use strict';

const MAX_BYTES = 1024 * 1024;

// A stable file name from the company name: "FastBreak.ai" → "fastbreak-ai".
function slug(title) {
  return String(title || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'logo';
}

function domainOf(row) {
  const raw = (row.link || row.domain || '').trim();
  if (!raw) return '';
  try { return new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw).hostname.replace(/^www\./, ''); }
  catch (e) { return ''; }
}

// Where to download the logo from: the Sheet's link, with Google's favicon
// service asked for its largest size; with no link, the site's favicon.
function sourceUrl(row) {
  const logo = (row.logo || '').trim();
  if (/^https?:\/\//i.test(logo)) {
    try {
      const u = new URL(logo);
      if (u.hostname === 'www.google.com' && u.pathname === '/s2/favicons') { u.searchParams.set('sz', '128'); return u.toString(); }
    } catch (e) { return ''; }
    return logo;
  }
  return siteIcon(row);
}
// The site's own icon, via Google's favicon service: the fallback when the Sheet has no usable logo.
function siteIcon(row) {
  const d = domainOf(row);
  return d ? 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(d) + '&sz=128' : '';
}

// What the bytes are, from their first bytes (servers often send the wrong type).
function sniff(buf) {
  if (!buf || buf.length < 4) return '';
  const b = buf;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00) return 'ico';
  if (b.length >= 12 && /^ftypavi[fs]$/.test(b.toString('ascii', 4, 12))) return 'avif';
  const head = b.toString('utf8', 0, Math.min(b.length, 1024)).trim().toLowerCase();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/.test(head)) return 'svg';
  return '';
}

// An SVG is saved only if it cannot run anything when opened directly on the
// site (an <img> never runs it, but the file is also reachable by its URL).
function safeSvg(text) {
  // Links may only point inside the file (#id) or at an embedded image (data:image/...).
  return !/<script|<foreignobject|\son[a-z]+\s*=|javascript:|<iframe|<embed|<object|href\s*=\s*["']?(?!#|data:image\/)[^"'\s>]/i.test(text);
}

// Check a download; returns { ext } or { error }.
function accept(buf) {
  if (!buf || !buf.length) return { error: 'empty' };
  if (buf.length > MAX_BYTES) return { error: 'over 1 MB' };
  const ext = sniff(buf);
  if (!ext) return { error: 'not an image' };
  if (ext === 'svg' && !safeSvg(buf.toString('utf8'))) return { error: 'SVG with scripts or links' };
  if (buf.length < 120 && ext !== 'svg') return { error: 'too small to be a logo' };
  return { ext };
}

// The companies to fetch: approved rows of the directory, startups and ecosystem alike.
function rowsToFetch(rows) {
  return rows.filter(r => (r.title || '').trim() && (r.status || '').trim().toUpperCase() === 'APPROVED')
    .map(r => {
      const url = sourceUrl(r), icon = siteIcon(r);
      return Object.assign({ title: r.title.trim(), key: r.title.trim().toLowerCase(), slug: slug(r.title), url }, icon && icon !== url ? { fallback: icon } : {});
    });
}

module.exports = { MAX_BYTES, slug, domainOf, sourceUrl, siteIcon, sniff, safeSvg, accept, rowsToFetch };

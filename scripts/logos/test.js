// Run with:  node --test scripts/logos/test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('./lib.js');

test('slug: stable, file-safe names', () => {
  assert.equal(lib.slug('FastBreak.ai'), 'fastbreak-ai');
  assert.equal(lib.slug('Laundry2U/Laundrolabs'), 'laundry2u-laundrolabs');
  assert.equal(lib.slug('The Hurt Hub@Davidson'), 'the-hurt-hub-davidson');
  assert.equal(lib.slug('Sports & Co'), 'sports-and-co');
  assert.equal(lib.slug('!!!'), 'logo');
});

test('sourceUrl: the Sheet link, a bigger Google favicon, or the site favicon', () => {
  assert.equal(lib.sourceUrl({ logo: 'https://craftwork.com/logo.png' }), 'https://craftwork.com/logo.png');
  assert.equal(lib.sourceUrl({ logo: 'https://www.google.com/s2/favicons?domain=grepbeat.com' }),
    'https://www.google.com/s2/favicons?domain=grepbeat.com&sz=128');
  assert.equal(lib.sourceUrl({ logo: '', link: 'https://www.setsale.ai/about' }),
    'https://www.google.com/s2/favicons?domain=setsale.ai&sz=128');
  assert.equal(lib.sourceUrl({ logo: '', domain: 'ncidea.org' }), 'https://www.google.com/s2/favicons?domain=ncidea.org&sz=128');
  assert.equal(lib.sourceUrl({ logo: '', link: '' }), '');
});

test('accept: real images in, web pages and unsafe SVGs out', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300)]);
  assert.deepEqual(lib.accept(png), { ext: 'png' });
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300)]);
  assert.deepEqual(lib.accept(jpg), { ext: 'jpg' });
  const avif = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypavif'), Buffer.alloc(300)]);
  assert.deepEqual(lib.accept(avif), { ext: 'avif' });
  assert.equal(lib.accept(Buffer.from('<!DOCTYPE html><html><body>Not found</body></html>' + ' '.repeat(200))).error, 'not an image');
  assert.equal(lib.accept(Buffer.alloc(0)).error, 'empty');
  assert.equal(lib.accept(Buffer.alloc(lib.MAX_BYTES + 1, 0x89)).error, 'over 1 MB');

  const svg = s => Buffer.from(s);
  assert.deepEqual(lib.accept(svg('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#a"/><image href="data:image/png;base64,AAAA"/></svg>')), { ext: 'svg' });
  assert.equal(lib.accept(svg('<svg><script>alert(1)</script></svg>')).error, 'SVG with scripts or links');
  assert.equal(lib.accept(svg('<svg onload="alert(1)"></svg>')).error, 'SVG with scripts or links');
  assert.equal(lib.accept(svg('<svg><a href="https://evil.example">x</a></svg>')).error, 'SVG with scripts or links');
  assert.equal(lib.accept(svg('<svg><a xlink:href="javascript:alert(1)">x</a></svg>')).error, 'SVG with scripts or links');
});

test('rowsToFetch: approved companies only', () => {
  const rows = lib.rowsToFetch([
    { title: 'Linxy', status: 'APPROVED', logo: 'https://x.test/l.png' },
    { title: 'VentureSouth', status: 'PENDING', logo: 'https://x.test/v.png' },
    { title: '', status: 'APPROVED' }
  ]);
  assert.deepEqual(rows, [{ title: 'Linxy', key: 'linxy', slug: 'linxy', url: 'https://x.test/l.png' }]);
  // A logo link plus a website: the site's icon is the fallback.
  const [ls] = lib.rowsToFetch([{ title: 'LS Adaptive', status: 'APPROVED', logo: 'https://www.lsadaptive.com', link: 'https://www.lsadaptive.com' }]);
  assert.equal(ls.fallback, 'https://www.google.com/s2/favicons?domain=lsadaptive.com&sz=128');
});

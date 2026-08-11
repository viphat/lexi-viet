import { describe, expect, it } from 'vitest';
import { isLinkableSource, sanitizeOccurrence } from '../src/lib/source';

const surrounding = 'A running account of the day.';

describe('sanitizeOccurrence', () => {
  it('keeps an https source whole and trims its title', () => {
    const occurrence = sanitizeOccurrence({
      title: '  Article  ',
      url: 'https://example.com/a?q=1',
      surrounding,
    });

    expect(occurrence).toMatchObject({
      sourceTitle: 'Article',
      sourceUrl: 'https://example.com/a?q=1',
      sourceDomain: 'example.com',
      surrounding,
    });
  });

  it('records a local file source, which has no domain', () => {
    const occurrence = sanitizeOccurrence({
      title: 'Guide.pdf',
      url: 'file:///Users/reader/Documents/Guide.pdf',
      surrounding,
    });

    expect(occurrence).toMatchObject({
      sourceTitle: 'Guide.pdf',
      sourceUrl: 'file:///Users/reader/Documents/Guide.pdf',
      sourceDomain: '',
      surrounding,
    });
  });

  it('blanks browser-page metadata but keeps surrounding text', () => {
    const occurrence = sanitizeOccurrence({
      title: 'New Tab',
      url: 'chrome://newtab/',
      surrounding: 'Read this.',
    });

    expect(occurrence).toMatchObject({
      sourceTitle: '',
      sourceUrl: '',
      sourceDomain: '',
      surrounding: 'Read this.',
    });
  });

  // A `data:` URI is the whole document inlined into its own address. Stored as
  // a citation it is both useless and unbounded in length.
  it('blanks an inline data URI', () => {
    const occurrence = sanitizeOccurrence({
      title: 'Inline',
      url: 'data:text/html,<p>hi</p>',
      surrounding,
    });

    expect(occurrence).toMatchObject({
      sourceTitle: '',
      sourceUrl: '',
      sourceDomain: '',
      surrounding,
    });
  });

  // These are the schemes that most cleanly show why this is an allowlist:
  // none is a browser-internal page by name, so no blocklist would have
  // caught them. `blob:` is the scheme the design spec names as motivation for
  // this change; a blob URL dies with its origin's session, so a stored one
  // would be an address that is already dead by the time anyone reads it back.
  it.each([
    ['view-source:https://example.com/a'],
    ['devtools://devtools/bundled/inspector.html'],
    ['blob:https://example.com/abc'],
  ])('blanks a non-source scheme (%s)', (url) => {
    const occurrence = sanitizeOccurrence({ title: 'Tooling', url, surrounding });

    expect(occurrence).toMatchObject({
      sourceTitle: '',
      sourceUrl: '',
      sourceDomain: '',
      surrounding,
    });
  });

  // This used to throw out of `new URL()` and reject the whole capture, losing
  // the selection over a source field the learner never asked for.
  it('blanks an unparseable URL instead of failing the capture', () => {
    const occurrence = sanitizeOccurrence({
      title: 'Nowhere',
      url: 'not a url',
      surrounding,
    });

    expect(occurrence).toMatchObject({
      sourceTitle: '',
      sourceUrl: '',
      sourceDomain: '',
      surrounding,
    });
  });

  it('blanks an empty URL', () => {
    const occurrence = sanitizeOccurrence({ title: 'Nowhere', url: '', surrounding });

    expect(occurrence).toMatchObject({
      sourceTitle: '',
      sourceUrl: '',
      sourceDomain: '',
      surrounding,
    });
  });

  // `new URL('https://example.com').href` is `'https://example.com/'` — a
  // trailing slash `new URL` appends — while `input.url` has none. Both other
  // URL fixtures in this file have a path, so `href === input.url` for each of
  // them; this is the one case that would catch a regression back to
  // `source.href`.
  it('stores the caller-supplied URL verbatim, not the normalized href', () => {
    const occurrence = sanitizeOccurrence({
      title: 'Bare origin',
      url: 'https://example.com',
      surrounding,
    });

    expect(occurrence.sourceUrl).toBe('https://example.com');
  });
});

describe('isLinkableSource', () => {
  // `file:` is the whole reason this is a separate question from "is it a
  // source": it is stored, and it must not be offered as a link.
  //
  // The `javascript:` and `httpx://foo` rows below exist to fail a wrong
  // implementation that every other row here lets through: a blocklist (e.g.
  // `!['file:', 'data:', 'chrome:'].some((s) => url.startsWith(s))`) returns
  // `true` for `javascript:alert(1)`, which would put a `javascript:` URL
  // back into an `href` — this predicate guards untrusted input (see
  // `src/lib/backup.ts`, which accepts any string as a restored `sourceUrl`).
  // `httpx://foo` closes the adjacent gap: a naive `startsWith('http')` check
  // would call it linkable too. Do not remove these thinking they are
  // redundant with the rows above — a passing suite without them would not
  // have caught either mistake.
  it.each([
    ['https://example.com/a', true],
    ['http://example.com/a', true],
    ['file:///Users/reader/Documents/Guide.pdf', false],
    ['data:text/html,<p>hi</p>', false],
    ['chrome://newtab/', false],
    ['not a url', false],
    ['', false],
    ['javascript:alert(1)', false],
    ['httpx://foo', false],
  ])('rates %s as linkable: %s', (url, linkable) => {
    expect(isLinkableSource(url)).toBe(linkable);
  });
});

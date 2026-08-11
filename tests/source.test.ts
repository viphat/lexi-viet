import { describe, expect, it } from 'vitest';
import { sanitizeOccurrence } from '../src/lib/source';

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

  // The two schemes that most cleanly show why this is an allowlist: neither is
  // a browser-internal page by name, so no blocklist would have caught them.
  it.each([
    ['view-source:https://example.com/a'],
    ['devtools://devtools/bundled/inspector.html'],
  ])('blanks a developer-tooling source (%s)', (url) => {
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
});

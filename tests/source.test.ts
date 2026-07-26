import { describe, expect, it } from 'vitest';
import { sanitizeOccurrence } from '../src/lib/source';

describe('sanitizeOccurrence', () => {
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
});

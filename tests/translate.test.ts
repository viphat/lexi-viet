import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchTranslation, parseTranslation, translationUrl } from '../src/lib/translate';
import { maxTranslationInputLength } from '../src/shared/enrichment';

afterEach(() => vi.restoreAllMocks());

function respondWith(body: string): void {
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: () => Promise.resolve(body),
  }) as unknown as typeof fetch;
}

describe('translationUrl', () => {
  it('targets the endpoint with English-to-Vietnamese parameters', () => {
    const url = new URL(translationUrl('take into account'));

    expect(url.origin).toBe('https://translate.googleapis.com');
    expect(url.pathname).toBe('/translate_a/single');
    expect(url.searchParams.get('client')).toBe('gtx');
    expect(url.searchParams.get('sl')).toBe('en');
    expect(url.searchParams.get('tl')).toBe('vi');
    expect(url.searchParams.get('dt')).toBe('t');
    expect(url.searchParams.get('q')).toBe('take into account');
  });

  it('encodes characters that would otherwise break the query string', () => {
    const url = new URL(translationUrl('a&b=c ?d'));

    expect(url.searchParams.get('q')).toBe('a&b=c ?d');
  });
});

describe('parseTranslation', () => {
  it('concatenates every segment, not just the first', () => {
    const body = JSON.stringify([
      [['Chúng tôi cân nhắc điều đó. ', 'We take that into account. ', null, null, 10],
       ['Sau đó chúng tôi quyết định.', 'Then we decided.', null, null, 3]],
      null,
      'en',
    ]);

    expect(parseTranslation(body)).toEqual({
      text: 'Chúng tôi cân nhắc điều đó. Sau đó chúng tôi quyết định.',
      detectedSourceLanguage: 'en',
    });
  });

  it('falls back to an empty detected language when the reply omits it', () => {
    const body = JSON.stringify([[['xin chào', 'hello', null, null, 1]], null, null]);

    expect(parseTranslation(body)).toEqual({
      text: 'xin chào',
      detectedSourceLanguage: '',
    });
  });

  it.each([
    ['invalid JSON', 'not json at all'],
    ['an HTML error page', '<!doctype html><html><body>Error 429</body></html>'],
    ['a non-array payload', JSON.stringify({ data: 'nope' })],
    ['a missing segment list', JSON.stringify([null, null, 'en'])],
    ['a non-array segment', JSON.stringify([['plain string'], null, 'en'])],
    ['a non-string chunk', JSON.stringify([[[42, 'hello']], null, 'en'])],
    ['an empty segment list', JSON.stringify([[], null, 'en'])],
    ['whitespace-only output', JSON.stringify([[['   ', 'hello']], null, 'en'])],
  ])('rejects %s', (_label, body) => {
    expect(parseTranslation(body)).toBeNull();
  });
});

describe('fetchTranslation', () => {
  it('returns a translation stamped with the supplied clock', async () => {
    respondWith(JSON.stringify([[['xin chào', 'hello', null, null, 1]], null, 'en']));

    await expect(fetchTranslation('hello', 1234)).resolves.toEqual({
      ok: true,
      translation: {
        text: 'xin chào',
        detectedSourceLanguage: 'en',
        requestedAt: 1234,
      },
    });
  });

  it('refuses over-long input without calling fetch', async () => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    await expect(fetchTranslation('a'.repeat(maxTranslationInputLength + 1), 1))
      .resolves.toEqual({ ok: false, code: 'TEXT_TOO_LONG' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('reports an unreadable reply', async () => {
    respondWith('<!doctype html><html></html>');

    await expect(fetchTranslation('hello', 1))
      .resolves.toEqual({ ok: false, code: 'RESPONSE_UNREADABLE' });
  });

  it('passes a transport failure through unchanged', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('offline')) as unknown as typeof fetch;

    await expect(fetchTranslation('hello', 1))
      .resolves.toEqual({ ok: false, code: 'NETWORK_FAILED' });
  });
});

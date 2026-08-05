import { describe, expect, it } from 'vitest';
import { emptyIpa, readIpaResponse, withAiFallback } from '../entrypoints/dashboard/ipa-lookup';
import { maxIpaLength } from '../src/shared/dictionary';

const usAccount = { label: 'US' as const, value: '/əˈkaʊnt/' };

describe('readIpaResponse', () => {
  it('accepts a well-formed success', () => {
    expect(readIpaResponse({
      ok: true,
      headwordIpa: [usAccount],
      componentIpa: [{ query: 'take', ipa: { label: 'UK', value: '/teɪk/' } }],
    })).toEqual({
      headwordIpa: [usAccount],
      componentIpa: [{ query: 'take', ipa: { label: 'UK', value: '/teɪk/' } }],
    });
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'nope'],
    ['a rejection', { ok: false, code: 'DEFAULT_UNAVAILABLE' }],
    ['a success with no arrays', { ok: true }],
    ['a different response entirely', { cards: [], dueCount: 0 }],
  ])('reports nothing for %s', (_description, value) => {
    expect(readIpaResponse(value)).toEqual({ headwordIpa: [], componentIpa: [] });
  });

  it('drops malformed items rather than the whole response', () => {
    expect(readIpaResponse({
      ok: true,
      headwordIpa: [usAccount, { label: 'AU', value: '/x/' }, { label: 'US' }],
      componentIpa: [
        { query: 'take', ipa: [usAccount] },
        { query: 'into', ipa: {} },
        { query: 5, ipa: usAccount },
        { query: 'account', ipa: usAccount },
      ],
    })).toEqual({
      headwordIpa: [usAccount],
      componentIpa: [{ query: 'account', ipa: usAccount }],
    });
  });

  it.each([
    ['a blank value', { label: 'UK', value: '' }],
    ['a whitespace-only value', { label: 'UK', value: '   ' }],
    ['an over-length value', { label: 'UK', value: '/'.padEnd(maxIpaLength + 1, 'a') }],
  ])('drops a headword item with %s', (_description, item) => {
    expect(readIpaResponse({
      ok: true,
      headwordIpa: [usAccount, item],
      componentIpa: [],
    })).toEqual({ headwordIpa: [usAccount], componentIpa: [] });
  });

  it('caps headwordIpa at two items', () => {
    const uk = { label: 'UK' as const, value: '/teɪk/' };
    const general = { label: 'General' as const, value: '/x/' };

    expect(readIpaResponse({
      ok: true,
      headwordIpa: [usAccount, uk, general],
      componentIpa: [],
    })).toEqual({ headwordIpa: [usAccount, uk], componentIpa: [] });
  });

  it('drops a duplicate label, keeping the first occurrence', () => {
    expect(readIpaResponse({
      ok: true,
      headwordIpa: [usAccount, { label: 'US', value: '/dup/' }],
      componentIpa: [],
    })).toEqual({ headwordIpa: [usAccount], componentIpa: [] });
  });
});

describe('emptyIpa', () => {
  it('hands out a fresh value each call', () => {
    const first = emptyIpa();
    first.headwordIpa.push(usAccount);

    expect(emptyIpa().headwordIpa).toEqual([]);
  });
});

describe('withAiFallback', () => {
  it('prefers the dictionary when it has a transcription', () => {
    expect(withAiFallback({ headwordIpa: [usAccount], componentIpa: [] }, '/ai/'))
      .toEqual({ ipa: [usAccount], components: [], source: 'dictionary' });
  });

  it('prefers dictionary component chips over an AI transcription', () => {
    const components = [{ query: 'take', ipa: usAccount }];

    expect(withAiFallback({ headwordIpa: [], componentIpa: components }, '/ai/'))
      .toEqual({ ipa: [], components, source: 'dictionary' });
  });

  it('falls back to a trimmed AI transcription labeled General', () => {
    expect(withAiFallback(emptyIpa(), '  /əˈkaʊnt/  ')).toEqual({
      ipa: [{ label: 'General', value: '/əˈkaʊnt/' }],
      components: [],
      source: 'ai',
    });
  });

  it.each([['blank', '   '], ['empty', ''], ['absent', undefined]])(
    'reports nothing when the dictionary is empty and the AI value is %s',
    (_description, aiIpa) => {
      expect(withAiFallback(emptyIpa(), aiIpa))
        .toEqual({ ipa: [], components: [], source: 'dictionary' });
    },
  );
});

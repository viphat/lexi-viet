import { describe, expect, it } from 'vitest';
import { emptyIpa, readIpaResponse, withAiFallback } from '../entrypoints/dashboard/ipa-lookup';

const usAccount = { label: 'US' as const, value: '/əˈkaʊnt/' };

describe('readIpaResponse', () => {
  it('accepts a well-formed success', () => {
    expect(readIpaResponse({
      ok: true,
      headwordIpa: [usAccount],
      componentIpa: [{ query: 'take', ipa: [{ label: 'UK', value: '/teɪk/' }] }],
    })).toEqual({
      headwordIpa: [usAccount],
      componentIpa: [{ query: 'take', ipa: [{ label: 'UK', value: '/teɪk/' }] }],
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
        { query: 'take', ipa: [] },
        { query: 5, ipa: [usAccount] },
        { query: 'account', ipa: [usAccount] },
      ],
    })).toEqual({
      headwordIpa: [usAccount],
      componentIpa: [{ query: 'account', ipa: [usAccount] }],
    });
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
    const components = [{ query: 'take', ipa: [usAccount] }];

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

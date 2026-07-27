import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  ensureDefaultDictionary,
  getActiveDictionary,
  getDictionaryStatus,
  importDictionary,
  listEntries,
  mutateEntries,
  patchEntry,
  restoreDefaultDictionary,
} from '../src/lib/entry-store';

const validImportText = JSON.stringify({
  format: 'lexiviet.dictionary',
  version: 1,
  source: {
    name: 'Test dictionary',
    attribution: 'Test attribution',
    license: 'Test licence',
  },
  entries: [
    { headword: 'run', inflections: ['running'], senses: [{ meanings: ['chạy'] }] },
  ],
});

const word = (id: string) => ({
  kind: 'word' as const,
  id,
  text: id,
  normalized: id,
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox' as const,
});

beforeEach(() => fakeBrowser.reset());
afterEach(() => vi.restoreAllMocks());

describe('entry store', () => {
  it('patches one entry without changing another', async () => {
    await mutateEntries((entries) => entries.push(word('a'), word('b')));
    await patchEntry({ id: 'a', note: 'remember this' });

    expect(await listEntries()).toMatchObject([
      { id: 'a', note: 'remember this' },
      { id: 'b', note: '' },
    ]);
  });

  it('serializes overlapping mutations', async () => {
    await Promise.all([
      mutateEntries((entries) => entries.push(word('a'))),
      mutateEntries((entries) => entries.push(word('b'))),
    ]);

    expect((await listEntries()).map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('stores an imported dictionary and exposes its active status', async () => {
    await expect(importDictionary(validImportText)).resolves.toMatchObject({
      ok: true,
      status: { available: true, source: 'imported', entryCount: 1 },
    });

    await expect(getDictionaryStatus()).resolves.toMatchObject({
      available: true,
      source: 'imported',
      entryCount: 1,
    });
    await expect(getActiveDictionary()).resolves.toMatchObject({
      source: 'imported',
      entryCount: 1,
      headwords: { run: { headword: 'run' } },
      inflections: { running: 'run' },
    });
  });

  it('keeps an imported dictionary when the default seed is requested later', async () => {
    await importDictionary(validImportText);
    await ensureDefaultDictionary();

    await expect(getDictionaryStatus()).resolves.toMatchObject({ source: 'imported' });
  });

  it('keeps the prior dictionary without writing after a rejected replacement', async () => {
    await importDictionary(validImportText);
    const set = vi.spyOn(fakeBrowser.storage.local, 'set');

    await expect(importDictionary('{')).resolves.toEqual({ ok: false, code: 'INVALID_JSON' });

    expect(set).not.toHaveBeenCalled();
    await expect(getDictionaryStatus()).resolves.toMatchObject({ source: 'imported' });
  });

  it('reports the unavailable default without creating dictionary state', async () => {
    await expect(ensureDefaultDictionary()).resolves.toEqual({
      ok: false,
      code: 'DEFAULT_UNAVAILABLE',
    });
    await expect(restoreDefaultDictionary()).resolves.toEqual({
      ok: false,
      code: 'DEFAULT_UNAVAILABLE',
    });

    await expect(getDictionaryStatus()).resolves.toEqual({ available: false });
    await expect(getActiveDictionary()).resolves.toBeUndefined();
  });
});

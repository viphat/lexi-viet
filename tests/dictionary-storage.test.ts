import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  getDictionaryStatus,
  importDictionary,
  readDictionarySlice,
} from '../src/lib/entry-store';
import { buildDictionaryIndex, lookupDictionary } from '../src/lib/dictionary';
import type { DictionaryDocumentV1 } from '../src/shared/dictionary';

const document: DictionaryDocumentV1 = {
  format: 'lexiviet.dictionary',
  version: 1,
  source: { name: 'Test dictionary', attribution: 'Test attribution', license: 'Test licence' },
  entries: [
    { headword: 'take into account', senses: [{ meanings: ['cân nhắc'] }] },
    { headword: 'run', inflections: ['running'], senses: [{ meanings: ['chạy'] }] },
    { headword: 'account', senses: [{ meanings: ['tài khoản'] }] },
  ],
};

const importText = JSON.stringify(document);

const otherText = JSON.stringify({
  ...document,
  entries: [{ headword: 'walk', senses: [{ meanings: ['đi bộ'] }] }],
});

function fullIndex() {
  return buildDictionaryIndex(document, 'imported', 42);
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
});

describe('sharded dictionary storage', () => {
  it('answers a lookup exactly as the whole index would', async () => {
    await importDictionary(importText);

    for (const query of ['run', 'RUNNING', 'take into account', 'running account', 'missing']) {
      const slice = await readDictionarySlice(query);
      expect(slice).toBeTruthy();
      expect(lookupDictionary(slice!, query)).toEqual(lookupDictionary(fullIndex(), query));
    }
  });

  // The whole point of the split. A slice must read a handful of shards, never
  // the entire store, or the 17.71 MB read is still happening under a new name.
  it('reads a bounded set of shards rather than the whole dictionary', async () => {
    await importDictionary(importText);
    const get = vi.spyOn(fakeBrowser.storage.local, 'get');

    await readDictionarySlice('running account');

    const requested = new Set<string>();
    for (const [argument] of get.mock.calls) {
      expect(argument).not.toBeNull();
      expect(argument).not.toBeUndefined();
      for (const key of Array.isArray(argument) ? argument : [argument as string]) {
        requested.add(key);
      }
    }

    expect(requested.size).toBeLessThanOrEqual(12);
  });

  it('reports status without reading a single entry shard', async () => {
    await importDictionary(importText);
    const get = vi.spyOn(fakeBrowser.storage.local, 'get');

    await expect(getDictionaryStatus()).resolves.toMatchObject({
      available: true, source: 'imported', entryCount: 3,
    });

    for (const [argument] of get.mock.calls) {
      const keys = Array.isArray(argument) ? argument : [argument as string];
      expect(keys.some((key) => key.startsWith('dictionaryShard'))).toBe(false);
    }
  });

  // A replacement dictionary that only overwrote the shards it happened to fill
  // would leave the previous one's entries answering lookups underneath it.
  it('leaves nothing of a previous dictionary behind', async () => {
    await importDictionary(importText);
    await importDictionary(otherText);

    const slice = await readDictionarySlice('run');
    expect(lookupDictionary(slice!, 'run')).toEqual({ kind: 'none', query: 'run' });

    const walk = await readDictionarySlice('walk');
    expect(lookupDictionary(walk!, 'walk')).toMatchObject({ kind: 'exact', headword: 'walk' });
  });

  // The pure index guards these with own-property reads. A shard comes back
  // from storage as an ordinary object, so a plain `shard[key]` read would hand
  // back Object.prototype for '__proto__' and, worse, assigning it into the
  // slice would set the slice's prototype instead of an entry.
  it('serves a prototype-shaped headword through the shards', async () => {
    await importDictionary(JSON.stringify({
      ...document,
      entries: [
        { headword: '__proto__', inflections: ['constructor'], senses: [{ meanings: ['nguyên mẫu'] }] },
      ],
    }));

    const slice = await readDictionarySlice('__proto__');
    expect(lookupDictionary(slice!, '__proto__'))
      .toMatchObject({ kind: 'exact', headword: '__proto__' });

    const inflected = await readDictionarySlice('constructor');
    expect(lookupDictionary(inflected!, 'constructor'))
      .toMatchObject({ kind: 'base-form', headword: '__proto__' });
  });

  it('reports no dictionary before anything is imported', async () => {
    await expect(getDictionaryStatus()).resolves.toEqual({ available: false });
    await expect(readDictionarySlice('run')).resolves.toBeUndefined();
  });

  it('answers a derived bare form exactly as the whole index would', async () => {
    // Parity is the invariant: a sliced lookup must not miss what a whole index
    // would find. The shared fixture has no word whose bare form differs from
    // its surface, so this test imports its own single-entry dictionary.
    const clozeText = JSON.stringify({
      ...document,
      entries: [{ headword: 'cloze', senses: [{ meanings: ['điền khuyết'] }] }],
    });
    await importDictionary(clozeText);

    const slice = await readDictionarySlice('clozes');
    expect(slice).toBeTruthy();
    expect(lookupDictionary(slice!, 'clozes')).toMatchObject({
      kind: 'base-form', headword: 'cloze',
    });
  });

  // The fast path must not pay for the fallback. `account` is a headword, so
  // round one resolves it and no candidate shard is ever requested; `accounts`
  // is not, so its candidate `account` costs one extra read.
  it('reads no candidate shard when the surface form is a headword', async () => {
    await importDictionary(importText);

    const hit = vi.spyOn(fakeBrowser.storage.local, 'get');
    await readDictionarySlice('account');
    const hitReads = hit.mock.calls.length;
    hit.mockRestore();

    const miss = vi.spyOn(fakeBrowser.storage.local, 'get');
    await readDictionarySlice('accounts');

    expect(miss.mock.calls.length).toBeGreaterThan(hitReads);
  });
});

describe('migration from the single-key dictionary', () => {
  const seedLegacy = () => fakeBrowser.storage.local.set({
    activeDictionary: fullIndex(),
  });

  it('serves a lookup from a dictionary written in the old layout', async () => {
    await seedLegacy();

    const slice = await readDictionarySlice('running');
    expect(lookupDictionary(slice!, 'running'))
      .toMatchObject({ kind: 'base-form', headword: 'run' });
  });

  it('rewrites the old key into shards and removes it', async () => {
    await seedLegacy();

    await readDictionarySlice('run');

    const stored = await fakeBrowser.storage.local.get(null);
    expect(stored.activeDictionary).toBeUndefined();
    expect(Object.keys(stored).some((key) => key.startsWith('dictionaryShard'))).toBe(true);
  });

  it('migrates on a status read too, not only on a lookup', async () => {
    await seedLegacy();

    await expect(getDictionaryStatus()).resolves.toMatchObject({
      available: true, source: 'imported', entryCount: 3,
    });
    await expect(fakeBrowser.storage.local.get('activeDictionary'))
      .resolves.toEqual({});
  });

  it('runs once, leaving later reads with no migration to do', async () => {
    await seedLegacy();
    await readDictionarySlice('run');

    const set = vi.spyOn(fakeBrowser.storage.local, 'set');
    await readDictionarySlice('account');

    expect(set).not.toHaveBeenCalled();
  });

  // A half-finished migration that had already dropped the old key would leave
  // the learner with no dictionary and no way back to it.
  it('keeps the old key when the rewrite fails', async () => {
    await seedLegacy();
    vi.spyOn(fakeBrowser.storage.local, 'set')
      .mockRejectedValue(new Error('Resource::kQuotaBytes quota exceeded'));

    await expect(readDictionarySlice('run')).rejects.toThrow();

    vi.restoreAllMocks();
    await expect(fakeBrowser.storage.local.get('activeDictionary'))
      .resolves.toMatchObject({ activeDictionary: { entryCount: 3 } });
  });
});

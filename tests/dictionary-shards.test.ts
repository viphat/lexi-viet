import { describe, expect, it } from 'vitest';
import {
  buildDictionaryIndex,
  dictionaryLemmaKeys,
  dictionaryLookupKeys,
  dictionaryShardCount,
  dictionaryShardOf,
  lookupDictionary,
  parseDictionaryDocument,
  shardDictionaryIndex,
} from '../src/lib/dictionary';
import type { ActiveDictionary, DictionaryDocumentV1 } from '../src/shared/dictionary';

const document: DictionaryDocumentV1 = {
  format: 'lexiviet.dictionary',
  version: 1,
  source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
  entries: [
    { headword: 'take into account', senses: [{ meanings: ['cân nhắc'] }] },
    { headword: 'run', inflections: ['running'], senses: [{ meanings: ['chạy'] }] },
    { headword: 'account', senses: [{ meanings: ['tài khoản'] }] },
  ],
};

function index(): ActiveDictionary {
  return buildDictionaryIndex(document, 'imported', 42);
}

describe('dictionary shard placement', () => {
  it('places a key in the same shard every time it is asked', () => {
    expect(dictionaryShardOf('running')).toBe(dictionaryShardOf('running'));
  });

  it('keeps every shard within the declared count', () => {
    for (const key of ['run', 'running', 'account', 'take into account', '', '__proto__']) {
      const shard = dictionaryShardOf(key);
      expect(Number.isInteger(shard)).toBe(true);
      expect(shard).toBeGreaterThanOrEqual(0);
      expect(shard).toBeLessThan(dictionaryShardCount);
    }
  });

  // Whole-file reads were the point of sharding, so a hash that piles every key
  // into one bucket would pass the tests above and still fix nothing.
  it('spreads keys across many shards rather than piling them into one', () => {
    const keys = Array.from({ length: 500 }, (_, n) => `headword-${n}`);
    const used = new Set(keys.map(dictionaryShardOf));

    expect(used.size).toBeGreaterThan(dictionaryShardCount / 2);
  });
});

describe('shardDictionaryIndex', () => {
  it('preserves every headword and inflection under its own shard', () => {
    const sharded = shardDictionaryIndex(index());

    for (const key of ['take into account', 'run', 'account']) {
      expect(sharded.headwordShards[dictionaryShardOf(key)][key]).toBeTruthy();
    }
    expect(sharded.inflectionShards[dictionaryShardOf('running')].running).toBe('run');
  });

  it('carries the metadata needed for a status read without any entry', () => {
    expect(shardDictionaryIndex(index()).meta).toEqual({
      format: 'lexiviet.dictionary',
      version: 1,
      source: 'imported',
      attribution: document.source,
      activatedAt: 42,
      entryCount: 3,
      shardCount: dictionaryShardCount,
    });
  });

  // Every shard is written on import, so a shard left absent here would let a
  // previous dictionary's entries survive underneath a new one.
  it('emits every shard, including the empty ones', () => {
    const sharded = shardDictionaryIndex(index());

    expect(Object.keys(sharded.headwordShards).length).toBe(dictionaryShardCount);
    expect(Object.keys(sharded.inflectionShards).length).toBe(dictionaryShardCount);
  });
});

describe('dictionaryLookupKeys', () => {
  it('asks for the normalized whole phrase', () => {
    expect(dictionaryLookupKeys('  Take  Into   Account ')).toContain('take into account');
  });

  it('asks for each component of a multi-word phrase', () => {
    const keys = dictionaryLookupKeys('running account');

    expect(keys).toContain('running');
    expect(keys).toContain('account');
    expect(keys).toContain('running account');
  });

  it('asks for nothing when there is nothing to look up', () => {
    expect(dictionaryLookupKeys('   ')).toEqual([]);
  });

  // The contract that makes a sliced read safe: any key `lookupDictionary`
  // probes must appear here, or the slice will be missing an entry the full
  // index would have found and the lookup will silently report no match.
  it('covers every key the full lookup would probe', () => {
    const full = index();

    for (const query of ['running', 'RUN!', 'running account', 'take into account', 'missing']) {
      const keys = new Set(dictionaryLookupKeys(query));
      const slice: ActiveDictionary = { ...full, headwords: {}, inflections: {} };

      for (const key of keys) {
        if (full.headwords[key]) slice.headwords[key] = full.headwords[key];
        if (full.inflections[key]) {
          const headword = full.inflections[key];
          slice.inflections[key] = headword;
          slice.headwords[headword] = full.headwords[headword];
        }
      }

      expect(lookupDictionary(slice, query)).toEqual(lookupDictionary(full, query));
    }
  });

  // The same contract, extended to the derived keys. The lookup now probes keys
  // that `dictionaryLookupKeys` alone does not return, so a slice built without
  // `dictionaryLemmaKeys` would silently miss a match the whole index finds.
  it('covers every derived key the full lookup would probe', () => {
    const full = buildDictionaryIndex({
      ...document,
      entries: [...document.entries, { headword: 'cloze', senses: [{ meanings: ['điền khuyết'] }] }],
    }, 'imported', 42);

    for (const query of ['clozes', 'running', 'clozes account', 'missing']) {
      const keys = [...dictionaryLookupKeys(query), ...dictionaryLemmaKeys(query)];
      const slice: ActiveDictionary = { ...full, headwords: {}, inflections: {} };

      for (const key of keys) {
        if (full.headwords[key]) slice.headwords[key] = full.headwords[key];
        if (full.inflections[key]) {
          const headword = full.inflections[key];
          slice.inflections[key] = headword;
          slice.headwords[headword] = full.headwords[headword];
        }
      }

      expect(lookupDictionary(slice, query)).toEqual(lookupDictionary(full, query));
    }
  });
});

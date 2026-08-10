import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  addCloze,
  deleteEntry,
  ensureDefaultDictionary,
  getDictionaryStatus,
  getReviewSettings,
  gradeEntryCard,
  importDictionary,
  listEntries,
  listReviewLog,
  mutateEntries,
  patchEntry,
  readDictionarySlice,
  removeCloze,
  restoreDefaultDictionary,
  saveReviewSettings,
} from '../src/lib/entry-store';
import { defaultReviewSettings, reviewLogLimit } from '../src/shared/review';
import type { SentenceEntry, WordEntry } from '../src/shared/model';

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

  it('permanently removes only the requested entry', async () => {
    await mutateEntries((entries) => entries.push(word('keep'), word('delete')));

    await expect(deleteEntry('delete')).resolves.toEqual({ ok: true });
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['keep']);
  });

  it('does not write storage when the entry to delete is missing', async () => {
    await mutateEntries((entries) => entries.push(word('keep')));
    const set = vi.spyOn(chrome.storage.local, 'set');

    await expect(deleteEntry('missing'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    expect(set).not.toHaveBeenCalled();
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['keep']);
    set.mockRestore();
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
    // Read through a slice: the whole index is no longer a single value, and
    // what matters is that the shards answer for the entry and its inflection.
    await expect(readDictionarySlice('run')).resolves.toMatchObject({
      source: 'imported',
      entryCount: 1,
      headwords: { run: { headword: 'run' } },
    });
    await expect(readDictionarySlice('running')).resolves.toMatchObject({
      inflections: { running: 'run' },
      headwords: { run: { headword: 'run' } },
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
    await expect(readDictionarySlice('run')).resolves.toBeUndefined();
  });
});

const sentenceEntry = (id: string): SentenceEntry => ({
  kind: 'sentence',
  id,
  text: 'We take it into account every time.',
  note: '',
  tags: [],
  source: {
    sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
  },
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
});

describe('cloze storage', () => {
  it('adds a cloze with a fresh card and leaves the sentence text alone', async () => {
    await mutateEntries((entries) => entries.push(sentenceEntry('sentence-1')));

    const result = await addCloze('sentence-1', 1, 4);
    expect(result.ok).toBe(true);

    const [stored] = await listEntries() as SentenceEntry[];
    expect(stored.text).toBe('We take it into account every time.');
    expect(stored.clozes).toHaveLength(1);
    expect(stored.clozes?.[0]).toMatchObject({ tokenStart: 1, tokenEnd: 4 });
    expect(stored.clozes?.[0].review.state).toBe('new');
  });

  it('rejects a cloze on a word entry and on a missing entry', async () => {
    await mutateEntries((entries) => entries.push(word('word-1')));

    await expect(addCloze('word-1', 0, 1))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_SENTENCE' });
    await expect(addCloze('missing', 0, 1))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
  });

  it('does not write storage when a cloze is rejected', async () => {
    await mutateEntries((entries) => entries.push(sentenceEntry('sentence-1')));
    const set = vi.spyOn(chrome.storage.local, 'set');

    await expect(addCloze('sentence-1', 5, 2))
      .resolves.toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
    expect(set).not.toHaveBeenCalled();
    set.mockRestore();
  });

  it('removes a cloze by id and reports a missing one', async () => {
    await mutateEntries((entries) => entries.push(sentenceEntry('sentence-1')));
    const added = await addCloze('sentence-1', 1, 4);
    if (!added.ok) throw new Error('expected the cloze to be added');

    await expect(removeCloze('sentence-1', added.clozes[0].id))
      .resolves.toEqual({ ok: true, clozes: [] });
    await expect(removeCloze('sentence-1', 'gone'))
      .resolves.toEqual({ ok: false, code: 'CLOZE_NOT_FOUND' });
  });
});

describe('grading storage', () => {
  it('persists a graded word card and appends one log record', async () => {
    await mutateEntries((entries) => entries.push(word('word-1')));

    const result = await gradeEntryCard('word-1', undefined, 'good');
    expect(result.ok).toBe(true);

    const [stored] = await listEntries() as WordEntry[];
    expect(stored.review?.state).toBe('learning');
    expect(stored.text).toBe('word-1');

    const log = await listReviewLog();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      entryId: 'word-1', cardKind: 'word', grade: 'good', previousState: 'new',
    });
    expect(log[0].clozeId).toBeUndefined();
  });

  it('persists a graded cloze card against its sentence', async () => {
    await mutateEntries((entries) => entries.push(sentenceEntry('sentence-1')));
    const added = await addCloze('sentence-1', 1, 4);
    if (!added.ok) throw new Error('expected the cloze to be added');
    const clozeId = added.clozes[0].id;

    await expect(gradeEntryCard('sentence-1', clozeId, 'again'))
      .resolves.toMatchObject({ ok: true });

    const [stored] = await listEntries() as SentenceEntry[];
    expect(stored.clozes?.[0].review.state).toBe('learning');
    expect((await listReviewLog())[0]).toMatchObject({ cardKind: 'cloze', clozeId });
  });

  it('rejects mismatched card kinds and a missing cloze without writing', async () => {
    await mutateEntries((entries) => {
      entries.push(word('word-1'));
      entries.push(sentenceEntry('sentence-1'));
    });
    const set = vi.spyOn(chrome.storage.local, 'set');

    await expect(gradeEntryCard('word-1', 'cloze-x', 'good'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_SENTENCE' });
    await expect(gradeEntryCard('sentence-1', undefined, 'good'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_WORD' });
    await expect(gradeEntryCard('sentence-1', 'cloze-x', 'good'))
      .resolves.toEqual({ ok: false, code: 'CLOZE_NOT_FOUND' });
    await expect(gradeEntryCard('missing', undefined, 'good'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    // Not just an empty log: a rejected grade must not write `entries` either.
    expect(set).not.toHaveBeenCalled();
    expect(await listReviewLog()).toEqual([]);
    set.mockRestore();
  });

  it('does not write storage when a cloze removal is rejected', async () => {
    await mutateEntries((entries) => entries.push(sentenceEntry('sentence-1')));
    const set = vi.spyOn(chrome.storage.local, 'set');

    await expect(removeCloze('sentence-1', 'gone'))
      .resolves.toEqual({ ok: false, code: 'CLOZE_NOT_FOUND' });
    expect(set).not.toHaveBeenCalled();
    set.mockRestore();
  });

  it('trims the oldest records once the log cap is reached', async () => {
    await mutateEntries((entries) => entries.push(word('word-1')));
    await chrome.storage.local.set({
      reviewLog: Array.from({ length: reviewLogLimit }, (_, index) => ({
        entryId: `old-${index}`,
        cardKind: 'word',
        grade: 'good',
        reviewedAt: index,
        previousState: 'review',
        elapsedDays: 0,
        scheduledDays: 1,
      })),
    });

    await gradeEntryCard('word-1', undefined, 'good');

    const log = await listReviewLog();
    expect(log).toHaveLength(reviewLogLimit);
    expect(log[0].entryId).toBe('old-1');
    expect(log[log.length - 1].entryId).toBe('word-1');
  });

  it('serializes a grade against a concurrent capture', async () => {
    await mutateEntries((entries) => entries.push(word('word-1')));

    await Promise.all([
      gradeEntryCard('word-1', undefined, 'good'),
      mutateEntries((entries) => entries.push(word('word-2'))),
    ]);

    const entries = await listEntries() as WordEntry[];
    expect(entries.map((entry) => entry.id).sort()).toEqual(['word-1', 'word-2']);
    expect(entries.find((entry) => entry.id === 'word-1')?.review?.state).toBe('learning');
  });
});

describe('review settings storage', () => {
  it('defaults the daily new limit and round-trips a valid value', async () => {
    await expect(getReviewSettings()).resolves.toEqual({ dailyNewLimit: 20 });
    await expect(saveReviewSettings(5)).resolves.toEqual({
      ok: true, settings: { dailyNewLimit: 5 },
    });
    await expect(getReviewSettings()).resolves.toEqual({ dailyNewLimit: 5 });
  });

  it('rejects an out-of-range or fractional limit without writing', async () => {
    await expect(saveReviewSettings(-1)).resolves.toEqual({ ok: false, code: 'INVALID_SETTING' });
    await expect(saveReviewSettings(501)).resolves.toEqual({ ok: false, code: 'INVALID_SETTING' });
    await expect(saveReviewSettings(1.5)).resolves.toEqual({ ok: false, code: 'INVALID_SETTING' });
    await expect(getReviewSettings()).resolves.toEqual({ dailyNewLimit: 20 });
  });

  it('falls back to the default when the stored record is malformed', async () => {
    await chrome.storage.local.set({ reviewSettings: { dailyNewLimit: 'lots' } });
    await expect(getReviewSettings()).resolves.toEqual({ dailyNewLimit: 20 });
  });

  it('hands out a copy of the default so one caller cannot corrupt it', async () => {
    const first = await getReviewSettings();
    first.dailyNewLimit = 500;

    await expect(getReviewSettings()).resolves.toEqual({ dailyNewLimit: 20 });
    expect(defaultReviewSettings).toEqual({ dailyNewLimit: 20 });
  });

  it('treats a malformed review log as empty', async () => {
    await chrome.storage.local.set({ reviewLog: 'not-a-log' });
    await expect(listReviewLog()).resolves.toEqual([]);
  });
});

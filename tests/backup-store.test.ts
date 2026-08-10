import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  getAiKey,
  getAiSettings,
  getDictionaryStatus,
  importDictionary,
  listEntries,
  listReviewLog,
  mutateEntries,
  readBackupSnapshot,
  restoreBackup,
  saveAiKey,
  saveReviewSettings,
} from '../src/lib/entry-store';
import { backupFormat, backupVersion, type BackupDocument } from '../src/shared/backup';
import type { WordEntry } from '../src/shared/model';

const validImportText = JSON.stringify({
  format: 'lexiviet.dictionary',
  version: 1,
  source: { name: 'Test', attribution: 'Test', license: 'Test' },
  entries: [{ headword: 'run', inflections: ['running'], senses: [{ meanings: ['chạy'] }] }],
});

const word = (id: string): WordEntry => ({
  kind: 'word',
  id,
  text: id,
  normalized: id,
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
});

const document = (entries: WordEntry[]): BackupDocument => ({
  format: backupFormat,
  version: backupVersion,
  exportedAt: 10,
  appVersion: '0.2.0',
  entries,
  reviewLog: [{
    entryId: 'restored', cardKind: 'word', grade: 'good',
    reviewedAt: 5, previousState: 'new', elapsedDays: 0, scheduledDays: 1,
  }],
  reviewSettings: { dailyNewLimit: 7 },
  aiSettings: { provider: 'deepseek', model: 'deepseek-v4-flash' },
});

beforeEach(() => fakeBrowser.reset());
afterEach(() => vi.restoreAllMocks());

describe('readBackupSnapshot', () => {
  it('returns entries, log, and both settings blocks', async () => {
    await mutateEntries((entries) => entries.push(word('a')));
    await saveReviewSettings(42);

    const snapshot = await readBackupSnapshot();

    expect(snapshot.entries.map((entry) => entry.id)).toEqual(['a']);
    expect(snapshot.reviewSettings).toEqual({ dailyNewLimit: 42 });
    expect(snapshot.aiSettings).toEqual(await getAiSettings());
    expect(snapshot.reviewLog).toEqual([]);
  });

  // The panel names its download file from this, so the clock stays on the
  // background side of the boundary where the invariant requires it.
  it('stamps the export time so the dashboard never reads the clock', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_754_784_000_000);

    expect((await readBackupSnapshot()).exportedAt).toBe(1_754_784_000_000);
  });

  // The strongest available form of this assertion: not "the field is absent"
  // but "the saved secret's value appears nowhere in the serialized snapshot".
  it('never carries a configured API key, by value', async () => {
    await saveAiKey('sk-super-secret-value');
    await mutateEntries((entries) => entries.push(word('a')));

    const serialized = JSON.stringify(await readBackupSnapshot());

    expect(serialized).not.toContain('sk-super-secret-value');
    expect(await getAiKey()).toBe('sk-super-secret-value');
  });

  it('never carries dictionary data', async () => {
    await importDictionary(validImportText);

    const serialized = JSON.stringify(await readBackupSnapshot());

    expect(serialized).not.toContain('dictionaryShard');
    expect(serialized).not.toContain('chạy');
  });
});

describe('restoreBackup', () => {
  it('replaces entries, log, and settings with the document contents', async () => {
    await mutateEntries((entries) => entries.push(word('stale')));

    const written = await restoreBackup(document([word('restored')]));

    expect(written).toBe(1);
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['restored']);
    expect(await listReviewLog()).toHaveLength(1);
    expect(await getAiSettings()).toEqual({
      provider: 'deepseek', model: 'deepseek-v4-flash',
    });
  });

  // One `set` is applied atomically. Two would let a quota failure land between
  // them, leaving entries replaced while the log still described the old ones.
  it('writes every key in a single storage set', async () => {
    const set = vi.spyOn(fakeBrowser.storage.local, 'set');

    await restoreBackup(document([word('restored')]));

    expect(set).toHaveBeenCalledTimes(1);
    expect(Object.keys(set.mock.calls[0][0] as Record<string, unknown>).sort())
      .toEqual(['aiSettings', 'entries', 'reviewLog', 'reviewSettings']);
  });

  it('leaves a configured key and an imported dictionary untouched', async () => {
    await saveAiKey('sk-keep-me');
    await importDictionary(validImportText);

    await restoreBackup(document([word('restored')]));

    expect(await getAiKey()).toBe('sk-keep-me');
    expect((await getDictionaryStatus()).available).toBe(true);
  });

  it('reports a full store as a quota failure and writes nothing', async () => {
    await mutateEntries((entries) => entries.push(word('stale')));
    vi.spyOn(fakeBrowser.storage.local, 'set')
      .mockRejectedValueOnce(new Error('Resource::kQuotaBytes quota exceeded'));

    await expect(restoreBackup(document([word('restored')])))
      .rejects.toThrow(/quota/i);
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['stale']);
  });
});

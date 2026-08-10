import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleRequest } from '../entrypoints/background';
import { mutateEntries, getAiKey, listEntries, saveAiKey } from '../src/lib/entry-store';
import { backupFormat, backupVersion, type RestoreBackupResult } from '../src/shared/backup';
import type { BackupSnapshot } from '../src/shared/backup';
import type { WordEntry } from '../src/shared/model';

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

const documentText = (overrides: Record<string, unknown> = {}) => JSON.stringify({
  format: backupFormat,
  version: backupVersion,
  exportedAt: 1,
  appVersion: '0.2.0',
  entries: [word('restored')],
  reviewLog: [],
  reviewSettings: { dailyNewLimit: 20 },
  aiSettings: { provider: 'openai', model: 'gpt-5.6-luna' },
  ...overrides,
});

beforeEach(() => fakeBrowser.reset());
afterEach(() => vi.restoreAllMocks());

describe('export-snapshot', () => {
  it('returns the learner snapshot', async () => {
    await mutateEntries((entries) => entries.push(word('a')));

    const snapshot = await handleRequest({ type: 'export-snapshot' }) as BackupSnapshot;

    expect(snapshot.entries.map((entry) => entry.id)).toEqual(['a']);
    expect(snapshot.reviewSettings).toEqual({ dailyNewLimit: 20 });
  });

  it('returns a snapshot that does not contain a configured key', async () => {
    await saveAiKey('sk-secret-in-background');

    const snapshot = await handleRequest({ type: 'export-snapshot' });

    expect(JSON.stringify(snapshot)).not.toContain('sk-secret-in-background');
  });
});

describe('restore-backup', () => {
  it('validates and writes, reporting the entry count', async () => {
    await mutateEntries((entries) => entries.push(word('stale')));

    const result = await handleRequest({
      type: 'restore-backup', text: documentText(),
    }) as RestoreBackupResult;

    expect(result).toMatchObject({ ok: true, entries: 1 });
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['restored']);
  });

  it('reports a discard count from a damaged document', async () => {
    const result = await handleRequest({
      type: 'restore-backup',
      text: documentText({
        entries: [{ ...word('restored'), review: { state: 'nope' } }],
      }),
    }) as RestoreBackupResult;

    expect(result.ok && result.discarded.review).toBe(1);
  });

  it('rejects an invalid document and writes nothing', async () => {
    await mutateEntries((entries) => entries.push(word('stale')));

    const result = await handleRequest({ type: 'restore-backup', text: '{oops' });

    expect(result).toEqual({ ok: false, code: 'INVALID_JSON' });
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['stale']);
  });

  it('leaves a configured key in place across a restore', async () => {
    await saveAiKey('sk-survives');

    await handleRequest({ type: 'restore-backup', text: documentText() });

    expect(await getAiKey()).toBe('sk-survives');
  });

  it('maps a full store to STORAGE_QUOTA_EXCEEDED', async () => {
    vi.spyOn(fakeBrowser.storage.local, 'set')
      .mockRejectedValueOnce(new Error('Resource::kQuotaBytes quota exceeded'));

    expect(await handleRequest({ type: 'restore-backup', text: documentText() }))
      .toEqual({ ok: false, code: 'STORAGE_QUOTA_EXCEEDED' });
  });
});

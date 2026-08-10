import { describe, expect, it } from 'vitest';
import { buildBackupDocument, parseBackupDocument } from '../src/lib/backup';
import type { BackupSnapshot } from '../src/shared/backup';
import { defaultReviewSettings } from '../src/shared/review';
import type { WordEntry } from '../src/shared/model';

const word = (overrides: Partial<WordEntry> = {}): WordEntry => ({
  kind: 'word',
  id: 'w1',
  text: 'take into account',
  normalized: 'take into account',
  note: '',
  tags: ['finance'],
  occurrences: [{
    sourceTitle: 'Costs',
    sourceUrl: 'https://example.com/a',
    sourceDomain: 'example.com',
    surrounding: 'we must take into account the cost',
    capturedAt: 100,
  }],
  createdAt: 100,
  updatedAt: 200,
  status: 'inbox',
  ...overrides,
});

const snapshot = (overrides: Partial<BackupSnapshot> = {}): BackupSnapshot => ({
  entries: [word()],
  reviewLog: [{
    entryId: 'w1', cardKind: 'word', grade: 'good',
    reviewedAt: 300, previousState: 'new', elapsedDays: 0, scheduledDays: 1,
  }],
  reviewSettings: { dailyNewLimit: 30 },
  aiSettings: { provider: 'openai', model: 'gpt-5.6-luna' },
  exportedAt: 1_754_784_000_000,
  ...overrides,
});

const documentText = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ ...buildBackupDocument(snapshot(), '0.2.0'), ...overrides });

describe('buildBackupDocument', () => {
  it('stamps the format, version, export time, and app version', () => {
    const document = buildBackupDocument(snapshot(), '0.2.0');

    expect(document.format).toBe('lexiviet.backup');
    expect(document.version).toBe(1);
    expect(document.exportedAt).toBe(1_754_784_000_000);
    expect(document.appVersion).toBe('0.2.0');
  });

  it('carries entries, log, review settings, and AI settings verbatim', () => {
    const source = snapshot();
    const document = buildBackupDocument(source, '0.2.0');

    expect(document.entries).toEqual(source.entries);
    expect(document.reviewLog).toEqual(source.reviewLog);
    expect(document.reviewSettings).toEqual(source.reviewSettings);
    expect(document.aiSettings).toEqual(source.aiSettings);
  });
});

describe('parseBackupDocument', () => {
  it('round-trips a document it built', () => {
    const result = parseBackupDocument(documentText());
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.entries).toEqual(snapshot().entries);
    expect(result.document.reviewLog).toEqual(snapshot().reviewLog);
    expect(result.document.reviewSettings).toEqual({ dailyNewLimit: 30 });
  });

  it('rejects text that is not JSON', () => {
    expect(parseBackupDocument('{not json')).toEqual({ ok: false, code: 'INVALID_JSON' });
  });

  it('rejects another document format', () => {
    expect(parseBackupDocument(JSON.stringify({
      format: 'lexiviet.dictionary', version: 1,
    }))).toEqual({ ok: false, code: 'UNSUPPORTED_DOCUMENT' });
  });

  it('rejects a future document version rather than guessing at it', () => {
    expect(parseBackupDocument(documentText({ version: 2 })))
      .toEqual({ ok: false, code: 'UNSUPPORTED_DOCUMENT' });
  });

  it('accepts a document whose appVersion is unknown', () => {
    expect(parseBackupDocument(documentText({ appVersion: '9.9.9' })).ok).toBe(true);
  });

  it('rejects a missing entries array', () => {
    expect(parseBackupDocument(documentText({ entries: 'nope' })))
      .toEqual({ ok: false, code: 'INVALID_ENTRY' });
  });

  it('accepts an empty collection', () => {
    expect(parseBackupDocument(documentText({ entries: [], reviewLog: [] })).ok).toBe(true);
  });

  it.each([
    ['kind', { kind: 'paragraph' }],
    ['id', { id: 42 }],
    ['text', { text: null }],
    ['note', { note: 7 }],
    ['tags', { tags: 'finance' }],
    ['createdAt', { createdAt: 'yesterday' }],
    ['status', { status: 'deleted' }],
    ['occurrences', { occurrences: [{ sourceUrl: 'https://x.example' }] }],
  ])('rejects an entry with a malformed required %s', (_field, override) => {
    expect(parseBackupDocument(documentText({
      entries: [{ ...word(), ...override }],
    }))).toEqual({ ok: false, code: 'INVALID_ENTRY' });
  });

  it('rejects a sentence entry with no source', () => {
    expect(parseBackupDocument(documentText({
      entries: [{
        kind: 'sentence', id: 's1', text: 'A sentence.', note: '', tags: [],
        createdAt: 1, updatedAt: 1, status: 'inbox',
      }],
    }))).toEqual({ ok: false, code: 'INVALID_ENTRY' });
  });

  it('rejects two entries claiming one id', () => {
    expect(parseBackupDocument(documentText({
      entries: [word({ id: 'dup' }), word({ id: 'dup' })],
    }))).toEqual({ ok: false, code: 'DUPLICATE_ID' });
  });

  it('drops a malformed review log record rather than the whole file', () => {
    const result = parseBackupDocument(documentText({
      reviewLog: [{ entryId: 'w1', grade: 'sideways' }],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.reviewLog).toEqual([]);
  });

  it('drops a review log record with an invalid previousState while keeping the rest', () => {
    const valid = snapshot().reviewLog[0];
    const invalid = { ...valid, entryId: 'w2', previousState: 'sideways' };
    const result = parseBackupDocument(documentText({
      reviewLog: [valid, invalid],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.reviewLog).toEqual([valid]);
    expect(result.document.reviewLog.some((record) => record.entryId === 'w2')).toBe(false);
  });

  it('falls back to default review settings when they are malformed', () => {
    const result = parseBackupDocument(documentText({
      reviewSettings: { dailyNewLimit: 9_000 },
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.reviewSettings).toEqual(defaultReviewSettings);
    expect(result.discarded.reviewSettings).toBe(1);
  });

  it('falls back to default AI settings for an unknown provider', () => {
    const result = parseBackupDocument(documentText({
      aiSettings: { provider: 'nonesuch', model: 'x' },
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.aiSettings.provider).toBe('openai');
    expect(result.discarded.aiSettings).toBe(1);
  });
});

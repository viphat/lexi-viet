import { describe, expect, it } from 'vitest';
import { buildBackupDocument, parseBackupDocument } from '../src/lib/backup';
import type { BackupSnapshot } from '../src/shared/backup';
import { defaultReviewSettings, reviewLogLimit } from '../src/shared/review';
import type { ReviewLogRecord } from '../src/shared/review';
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

    const { normalized: _normalized, ...expectedEntry } = word();
    expect(result.document.entries).toEqual([expectedEntry]);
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

  // A dropped review-log record must be counted, not just filtered out: the
  // one stated requirement ("every discard is counted and reported") applies
  // to review history the same as it does to a review card or a cloze.
  it('counts a malformed review log record as dropped', () => {
    const valid = snapshot().reviewLog[0];
    const malformed = { entryId: 'w1', grade: 'sideways' };
    const result = parseBackupDocument(documentText({
      reviewLog: [valid, malformed],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.reviewLog).toEqual([valid]);
    expect(result.discarded.reviewLogDropped).toBe(1);
  });

  it('counts zero dropped review log records when every record is valid', () => {
    const result = parseBackupDocument(documentText());
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.discarded.reviewLogDropped).toBe(0);
  });

  // The one stated requirement with, before this test, zero coverage: a review
  // log over the stored limit must be trimmed on the way in, keeping the
  // newest records, with the trim counted so the learner is told about it.
  it('trims a review log over the limit, keeping the newest records', () => {
    const overflow: ReviewLogRecord[] = Array.from(
      { length: reviewLogLimit + 1 },
      (_unused, index) => ({
        entryId: `w${index}`, cardKind: 'word', grade: 'good',
        reviewedAt: index, previousState: 'new', elapsedDays: 0, scheduledDays: 1,
      }),
    );
    const result = parseBackupDocument(documentText({ reviewLog: overflow }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.reviewLog).toHaveLength(reviewLogLimit);
    expect(result.document.reviewLog[0].entryId).toBe('w1');
    expect(result.document.reviewLog.at(-1)?.entryId).toBe(`w${reviewLogLimit}`);
    expect(result.discarded.reviewLogTrimmed).toBe(1);
  });

  it('falls back to default review settings when they are malformed', () => {
    const result = parseBackupDocument(documentText({
      reviewSettings: { dailyNewLimit: 9_000 },
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.reviewSettings).toEqual(defaultReviewSettings);
    expect(result.discarded.reviewSettings).toBe(1);
  });

  // Present but malformed is a discard; absent is not. A minimal hand-written
  // backup with no reviewSettings block at all never had settings to lose, so
  // it must not be told they were discarded.
  it('does not count review settings as discarded when the block is absent', () => {
    const result = parseBackupDocument(documentText({ reviewSettings: undefined }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.reviewSettings).toEqual(defaultReviewSettings);
    expect(result.discarded.reviewSettings).toBe(0);
  });

  it('falls back to default AI settings for an unknown provider', () => {
    const result = parseBackupDocument(documentText({
      aiSettings: { provider: 'nonesuch', model: 'x' },
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.aiSettings.provider).toBe('openai');
    expect(result.discarded.aiSettings).toBe(1);
  });

  it('does not count AI settings as discarded when the block is absent', () => {
    const result = parseBackupDocument(documentText({ aiSettings: undefined }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.discarded.aiSettings).toBe(0);
  });

  // These two entry literals are written out rather than derived from
  // `word()` on purpose: Task 5 strips `normalized` from `word()`, and a test
  // that destructured the field off `word()` would quietly stop testing
  // anything.
  const wordEntry = {
    kind: 'word', id: 'w1', text: 'clozes', note: '', tags: [],
    occurrences: [], createdAt: 100, updatedAt: 200, status: 'inbox',
  };

  it('restores a word entry that carries no normalized field', () => {
    const result = parseBackupDocument(documentText({ entries: [wordEntry] }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.entries).toHaveLength(1);
    expect(result.document.entries[0]).not.toHaveProperty('normalized');
  });

  it('drops a normalized field carried by an older backup', () => {
    const result = parseBackupDocument(
      documentText({ entries: [{ ...wordEntry, normalized: 'clozes' }] }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.entries[0]).not.toHaveProperty('normalized');
  });
});

const card = {
  state: 'review', due: 5_000, stability: 3.1, difficulty: 5.2,
  elapsedDays: 1, scheduledDays: 4, learningSteps: 0, reps: 3, lapses: 0,
};

describe('parseBackupDocument optional annotations', () => {
  it('keeps a valid review card, cloze, translation, and AI annotation', () => {
    const result = parseBackupDocument(documentText({
      entries: [
        word({
          review: card,
          googleTranslation: {
            text: 'cân nhắc', detectedSourceLanguage: 'en', requestedAt: 1,
          },
          aiAnnotation: {
            translation: 'cân nhắc',
            insight: {
              meaning: 'cân nhắc', partOfSpeech: 'động từ', usage: 'u',
              example: 'e', exampleTranslation: 'et',
            },
            rawText: '{}', provider: 'openai', model: 'gpt-5.6-luna', requestedAt: 2,
          },
        }),
        {
          kind: 'sentence', id: 's1', text: 'A sentence here.', note: '', tags: [],
          createdAt: 1, updatedAt: 1, status: 'inbox',
          source: {
            sourceTitle: 't', sourceUrl: 'https://x.example', sourceDomain: 'x.example',
            surrounding: 's', capturedAt: 1,
          },
          clozes: [{ id: 'c1', tokenStart: 0, tokenEnd: 1, createdAt: 1, review: card }],
        },
      ],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    const [first, second] = result.document.entries;
    expect(first.kind === 'word' && first.review?.state).toBe('review');
    expect(first.googleTranslation?.text).toBe('cân nhắc');
    expect(first.aiAnnotation?.insight?.partOfSpeech).toBe('động từ');
    expect(second.kind === 'sentence' && second.clozes).toHaveLength(1);
    expect(result.discarded).toMatchObject({
      review: 0, clozes: 0, googleTranslation: 0, aiAnnotation: 0,
    });
  });

  it('drops a malformed review card but keeps the entry and counts the loss', () => {
    const result = parseBackupDocument(documentText({
      entries: [word({ review: { state: 'sideways', due: 'soon' } })],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    const [entry] = result.document.entries;
    expect(entry.id).toBe('w1');
    expect(entry.kind === 'word' && entry.review).toBeUndefined();
    expect(result.discarded.review).toBe(1);
  });

  it('drops a malformed AI annotation but keeps a valid Google translation', () => {
    const result = parseBackupDocument(documentText({
      entries: [word({
        googleTranslation: {
          text: 'cân nhắc', detectedSourceLanguage: 'en', requestedAt: 1,
        },
        aiAnnotation: { translation: 42 },
      })],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    const [entry] = result.document.entries;
    expect(entry.googleTranslation?.text).toBe('cân nhắc');
    expect(entry.aiAnnotation).toBeUndefined();
    expect(result.discarded.aiAnnotation).toBe(1);
    expect(result.discarded.googleTranslation).toBe(0);
  });

  // A null insight is valid: the AI reply did not yield JSON and `rawText`
  // holds it. Dropping the whole annotation would lose the translation too.
  it('keeps an AI annotation whose insight is null', () => {
    const result = parseBackupDocument(documentText({
      entries: [word({
        aiAnnotation: {
          translation: 'cân nhắc', insight: null, rawText: 'not json',
          provider: 'deepseek', model: 'deepseek-v4-flash', requestedAt: 1,
        },
      })],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.entries[0].aiAnnotation?.insight).toBeNull();
    expect(result.discarded.aiAnnotation).toBe(0);
  });

  it('drops only the malformed clozes and counts each one', () => {
    const result = parseBackupDocument(documentText({
      entries: [{
        kind: 'sentence', id: 's1', text: 'A sentence here.', note: '', tags: [],
        createdAt: 1, updatedAt: 1, status: 'inbox',
        source: {
          sourceTitle: 't', sourceUrl: 'https://x.example', sourceDomain: 'x.example',
          surrounding: 's', capturedAt: 1,
        },
        clozes: [
          { id: 'c1', tokenStart: 0, tokenEnd: 1, createdAt: 1, review: card },
          { id: 'c2', tokenStart: 'two', tokenEnd: 3, createdAt: 1, review: card },
          { id: 'c3', tokenStart: 1, tokenEnd: 2, createdAt: 1 },
        ],
      }],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    const [entry] = result.document.entries;
    expect(entry.kind === 'sentence' && entry.clozes?.map((cloze) => cloze.id)).toEqual(['c1']);
    expect(result.discarded.clozes).toBe(2);
  });

  it('never throws on a wildly malformed optional field', () => {
    expect(() => parseBackupDocument(documentText({
      entries: [word({
        review: [] as never,
        googleTranslation: 'nope' as never,
        aiAnnotation: 0 as never,
      })],
    }))).not.toThrow();
  });
});

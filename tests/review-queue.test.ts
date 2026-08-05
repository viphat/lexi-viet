import { describe, expect, it } from 'vitest';
import { buildReviewQueue, deriveStatistics, localDayStart } from '../src/lib/review-queue';
import { newCard } from '../src/lib/srs';
import type { SentenceEntry, WordEntry } from '../src/shared/model';
import type { Cloze, ReviewCard, ReviewLogRecord } from '../src/shared/review';
import { defaultReviewSettings, dueSessionLimit, reviewLogLimit } from '../src/shared/review';

const now = new Date(2026, 6, 28, 12, 0, 0).getTime();
const dayMs = 86_400_000;
const source = {
  sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
};

const reviewCard = (due: number, overrides: Partial<ReviewCard> = {}): ReviewCard => ({
  ...newCard(due),
  state: 'review',
  due,
  stability: 10,
  difficulty: 5,
  scheduledDays: 10,
  reps: 3,
  ...overrides,
});

const word = (
  id: string,
  createdAt: number,
  extra: Partial<WordEntry> = {},
): WordEntry => ({
  kind: 'word',
  id,
  text: id,
  normalized: id,
  note: '',
  tags: [],
  occurrences: [],
  createdAt,
  updatedAt: createdAt,
  status: 'inbox',
  ...extra,
});

const sentence = (id: string, clozes: Cloze[]): SentenceEntry => ({
  kind: 'sentence',
  id,
  text: 'We take it into account every time.',
  note: '',
  tags: [],
  source,
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
  clozes,
});

const logRecord = (overrides: Partial<ReviewLogRecord> = {}): ReviewLogRecord => ({
  entryId: 'word-1',
  cardKind: 'word',
  grade: 'good',
  reviewedAt: now,
  previousState: 'new',
  elapsedDays: 0,
  scheduledDays: 1,
  ...overrides,
});

describe('buildReviewQueue', () => {
  it('orders due cards most overdue first, then admitted new cards', () => {
    const entries = [
      word('new-1', 5),
      word('due-recent', 2, { review: reviewCard(now - 1000) }),
      word('due-old', 3, { review: reviewCard(now - 10 * dayMs) }),
      word('future', 4, { review: reviewCard(now + dayMs) }),
    ];
    const queue = buildReviewQueue({
      entries, log: [], settings: defaultReviewSettings, now,
    });

    expect(queue.cards.map((card) => card.entryId)).toEqual(['due-old', 'due-recent', 'new-1']);
    expect(queue.dueCount).toBe(2);
    expect(queue.newAdmitted).toBe(1);
    expect(queue.nextDue).toBe(now + dayMs);
  });

  it('treats a word entry with no review field as a new card', () => {
    const queue = buildReviewQueue({
      entries: [word('fresh', 1)], log: [], settings: defaultReviewSettings, now,
    });

    expect(queue.cards).toHaveLength(1);
    expect(queue.cards[0].card.state).toBe('new');
  });

  it('excludes archived entries so archiving suspends their cards', () => {
    const entries = [word('archived', 1, {
      status: 'archived', review: reviewCard(now - dayMs),
    })];

    expect(buildReviewQueue({
      entries, log: [], settings: defaultReviewSettings, now,
    }).cards).toEqual([]);
  });

  it('includes each cloze of a sentence as its own card', () => {
    const entries = [sentence('sentence-1', [
      { id: 'cloze-b', tokenStart: 2, tokenEnd: 3, createdAt: 20, review: newCard(1) },
      { id: 'cloze-a', tokenStart: 1, tokenEnd: 2, createdAt: 10, review: newCard(1) },
    ])];
    const queue = buildReviewQueue({
      entries, log: [], settings: defaultReviewSettings, now,
    });

    expect(queue.cards.map((card) => card.cardKind === 'cloze' && card.clozeId))
      .toEqual(['cloze-a', 'cloze-b']);
    expect(queue.cards[0]).toMatchObject({ tokenStart: 1, tokenEnd: 2, entryId: 'sentence-1' });
  });

  it('caps new cards by the remaining daily allowance', () => {
    const entries = Array.from({ length: 5 }, (_, index) => word(`new-${index}`, index));
    const queue = buildReviewQueue({
      entries, log: [], settings: { dailyNewLimit: 2 }, now,
    });

    expect(queue.newAdmitted).toBe(2);
    expect(queue.newAllowanceRemaining).toBe(0);
  });

  it('counts only new cards introduced since local midnight against the allowance', () => {
    const entries = Array.from({ length: 5 }, (_, index) => word(`new-${index}`, index));
    const log = [
      logRecord({ reviewedAt: localDayStart(now) + 60_000, previousState: 'new' }),
      logRecord({ reviewedAt: localDayStart(now) - 60_000, previousState: 'new' }),
      logRecord({ reviewedAt: localDayStart(now) + 60_000, previousState: 'review' }),
    ];
    const queue = buildReviewQueue({ entries, log, settings: { dailyNewLimit: 3 }, now });

    expect(queue.newAdmitted).toBe(2);
  });

  it('admits nothing new when the daily limit is zero', () => {
    const queue = buildReviewQueue({
      entries: [word('new-1', 1)], log: [], settings: { dailyNewLimit: 0 }, now,
    });

    expect(queue.cards).toEqual([]);
    expect(queue.nextDue).toBeNull();
  });

  it('carries only the values a prompt renders, never a reference into the entry', () => {
    const occurrence = { ...source, surrounding: 'We take it into account.' };
    const entries = [
      word('word-1', 1, { occurrences: [occurrence, { ...source, surrounding: 'second' }] }),
      sentence('sentence-1', [
        { id: 'cloze-a', tokenStart: 1, tokenEnd: 2, createdAt: 10, review: newCard(1) },
      ]),
    ];
    const queue = buildReviewQueue({
      entries, log: [], settings: defaultReviewSettings, now,
    });

    expect(queue.cards[0]).toMatchObject({ surrounding: 'We take it into account.' });
    expect(queue.cards[1]).toMatchObject({ surrounding: '' });
    expect(Object.values(queue.cards[0]).includes(occurrence)).toBe(false);
    expect(Object.values(queue.cards[1]).includes(source)).toBe(false);
  });

  it('caps one response at the due-session limit while reporting every due card', () => {
    const entries = Array.from({ length: dueSessionLimit + 5 }, (_, index) =>
      word(`due-${index}`, index, { review: reviewCard(now - (index + 1) * 1000) }));
    const queue = buildReviewQueue({
      entries, log: [], settings: { dailyNewLimit: 0 }, now,
    });

    expect(queue.cards).toHaveLength(dueSessionLimit);
    expect(queue.dueCount).toBe(dueSessionLimit + 5);
    // The most overdue lead, so the capped batch is still the right work.
    expect(queue.cards[0].entryId).toBe(`due-${dueSessionLimit + 4}`);
  });

  it('leaves its inputs untouched', () => {
    const entries = [
      word('new-1', 1),
      word('due-1', 2, { review: reviewCard(now - 1000) }),
      sentence('sentence-1', [
        { id: 'cloze-a', tokenStart: 1, tokenEnd: 2, createdAt: 10, review: newCard(1) },
      ]),
    ];
    const log = [logRecord()];
    const settings = { dailyNewLimit: 5 };
    const before = structuredClone({ entries, log, settings });

    buildReviewQueue({ entries, log, settings, now });
    expect({ entries, log, settings }).toEqual(before);

    deriveStatistics({ entries, log, now });
    expect({ entries, log, settings }).toEqual(before);
  });
});

describe('deriveStatistics', () => {
  it('counts due cards and buckets the seven-day forecast by local day', () => {
    const entries = [
      word('overdue', 1, { review: reviewCard(now - 5 * dayMs) }),
      word('today', 2, { review: reviewCard(now + 3_600_000) }),
      word('in-two-days', 3, { review: reviewCard(now + 2 * dayMs) }),
      word('far-future', 4, { review: reviewCard(now + 40 * dayMs) }),
    ];
    const stats = deriveStatistics({ entries, log: [], now });

    expect(stats.dueNow).toBe(1);
    expect(stats.forecast).toHaveLength(7);
    expect(stats.forecast[0].count).toBe(2);
    expect(stats.forecast[2].count).toBe(1);
    expect(stats.forecast.reduce((total, day) => total + day.count, 0)).toBe(3);
  });

  it('splits state counts between words and clozes', () => {
    const entries = [
      word('new-word', 1),
      word('review-word', 2, { review: reviewCard(now) }),
      sentence('sentence-1', [
        { id: 'cloze-a', tokenStart: 1, tokenEnd: 2, createdAt: 10, review: newCard(1) },
      ]),
    ];
    const stats = deriveStatistics({ entries, log: [], now });

    expect(stats.words).toEqual({ new: 1, learning: 0, review: 1, relearning: 0 });
    expect(stats.clozes).toEqual({ new: 1, learning: 0, review: 0, relearning: 0 });
  });

  it('reports pass rate and daily counts over a thirty-day window', () => {
    const log = [
      logRecord({ reviewedAt: now, grade: 'good' }),
      logRecord({ reviewedAt: now, grade: 'again' }),
      logRecord({ reviewedAt: now - 3 * dayMs, grade: 'easy' }),
      logRecord({ reviewedAt: now - 90 * dayMs, grade: 'good' }),
    ];
    const stats = deriveStatistics({ entries: [], log, now });

    expect(stats.reviewsPerDay).toHaveLength(30);
    expect(stats.reviewsInWindow).toBe(3);
    expect(stats.passRate).toBeCloseTo(2 / 3);
    expect(stats.reviewsPerDay[29].count).toBe(2);
    expect(stats.reviewsPerDay[26].count).toBe(1);
  });

  it('reports a null pass rate when the window holds no reviews', () => {
    expect(deriveStatistics({ entries: [], log: [], now }).passRate).toBeNull();
  });

  it('counts a streak back from today and reports zero without a review today', () => {
    const withToday = deriveStatistics({
      entries: [],
      log: [
        logRecord({ reviewedAt: now }),
        logRecord({ reviewedAt: now - dayMs }),
        logRecord({ reviewedAt: now - 2 * dayMs }),
        logRecord({ reviewedAt: now - 5 * dayMs }),
      ],
      now,
    });
    expect(withToday.streakDays).toBe(3);

    const withoutToday = deriveStatistics({
      entries: [], log: [logRecord({ reviewedAt: now - dayMs })], now,
    });
    expect(withoutToday.streakDays).toBe(0);
  });

  it('flags a trimmed log so a capped total is not read as a lifetime count', () => {
    const short = deriveStatistics({ entries: [], log: [logRecord()], now });
    expect(short).toMatchObject({ retainedReviews: 1, trimmed: false });

    const full = deriveStatistics({
      entries: [],
      log: Array.from({ length: reviewLogLimit }, () => logRecord()),
      now,
    });
    expect(full.trimmed).toBe(true);
  });
});

describe('queue card enrichment snapshots', () => {
  it('carries translations and meaning as plain strings on a word card', () => {
    const queue = buildReviewQueue({
      entries: [{
        kind: 'word', id: 'word-1', text: 'account', normalized: 'account',
        note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1,
        status: 'inbox',
        googleTranslation: {
          text: 'tài khoản', detectedSourceLanguage: 'en', requestedAt: 1,
        },
        aiAnnotation: {
          translation: 'tài khoản (AI)',
          insight: {
            meaning: 'nghĩa tiếng Việt',
            partOfSpeech: 'noun',
            usage: 'ghi chú',
            example: 'Open an account.',
            exampleTranslation: 'Mở một tài khoản.',
          },
          rawText: '',
          provider: 'deepseek',
          model: 'deepseek-v4-flash',
          requestedAt: 2,
        },
      }],
      log: [],
      settings: { dailyNewLimit: 20 },
      now: 1000,
    });

    expect(queue.cards[0]).toMatchObject({
      googleTranslation: 'tài khoản',
      aiTranslation: 'tài khoản (AI)',
      aiMeaning: 'nghĩa tiếng Việt',
    });
  });

  it('uses empty strings when an entry has no enrichment', () => {
    const queue = buildReviewQueue({
      entries: [{
        kind: 'word', id: 'word-2', text: 'bare', normalized: 'bare',
        note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1,
        status: 'inbox',
      }],
      log: [],
      settings: { dailyNewLimit: 20 },
      now: 1000,
    });

    expect(queue.cards[0]).toMatchObject({
      googleTranslation: '', aiTranslation: '', aiMeaning: '',
    });
  });

  it('carries the sentence enrichment onto each cloze card', () => {
    const queue = buildReviewQueue({
      entries: [{
        kind: 'sentence', id: 'sentence-1', text: 'We take it into account.',
        note: '', tags: [],
        source: {
          sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '',
          capturedAt: 1,
        },
        createdAt: 1, updatedAt: 1, status: 'inbox',
        googleTranslation: {
          text: 'Chúng tôi cân nhắc điều đó.',
          detectedSourceLanguage: 'en',
          requestedAt: 1,
        },
        clozes: [{
          id: 'cloze-1', tokenStart: 1, tokenEnd: 2, createdAt: 1,
          review: {
            state: 'new', due: 0, stability: 0, difficulty: 0, elapsedDays: 0,
            scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0,
          },
        }],
      }],
      log: [],
      settings: { dailyNewLimit: 20 },
      now: 1000,
    });

    expect(queue.cards[0]).toMatchObject({
      cardKind: 'cloze',
      googleTranslation: 'Chúng tôi cân nhắc điều đó.',
      aiTranslation: '',
      aiMeaning: '',
    });
  });

  it('carries the AI transcription onto a word card and omits it from a cloze card', () => {
    const wordQueue = buildReviewQueue({
      entries: [{
        kind: 'word', id: 'word-1', text: 'account', normalized: 'account',
        note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1,
        status: 'inbox',
        aiAnnotation: {
          translation: 'tài khoản',
          insight: {
            meaning: 'nghĩa', partOfSpeech: '', ipa: '/əˈkaʊnt/',
            usage: '', example: '', exampleTranslation: '',
          },
          rawText: '', provider: 'openai', model: 'gpt-5.6-luna', requestedAt: 2,
        },
      }],
      log: [],
      settings: { dailyNewLimit: 20 },
      now: 1000,
    });

    expect(wordQueue.cards[0]).toMatchObject({ cardKind: 'word', aiIpa: '/əˈkaʊnt/' });
  });

  it('uses an empty string when a word entry has no AI transcription', () => {
    const queue = buildReviewQueue({
      entries: [{
        kind: 'word', id: 'word-2', text: 'bare', normalized: 'bare',
        note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1,
        status: 'inbox',
      }],
      log: [],
      settings: { dailyNewLimit: 20 },
      now: 1000,
    });

    expect(queue.cards[0]).toMatchObject({ aiIpa: '' });
  });
});

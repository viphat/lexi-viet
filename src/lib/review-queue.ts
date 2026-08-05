import type { Entry } from '../shared/model';
import {
  dueSessionLimit,
  reviewLogLimit,
  type CardStateCounts,
  type DayCount,
  type ReviewLogRecord,
  type ReviewQueue,
  type ReviewQueueCard,
  type ReviewSettings,
  type ReviewStatistics,
} from '../shared/review';
import { ensureReviewCard } from './srs';
import { tokenizeSentence } from './tokenize';

function enrichmentSnapshot(entry: Entry): {
  googleTranslation: string;
  aiTranslation: string;
  aiMeaning: string;
} {
  return {
    googleTranslation: entry.googleTranslation?.text ?? '',
    aiTranslation: entry.aiAnnotation?.translation ?? '',
    aiMeaning: entry.aiAnnotation?.insight?.meaning ?? '',
  };
}

export function localDayStart(now: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function addDays(dayStart: number, days: number): number {
  const date = new Date(dayStart);
  date.setDate(date.getDate() + days);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function sortId(card: ReviewQueueCard): string {
  return card.cardKind === 'cloze' ? card.clozeId : card.entryId;
}

function compareCards(a: ReviewQueueCard, b: ReviewQueueCard): number {
  return a.createdAt - b.createdAt || sortId(a).localeCompare(sortId(b));
}

function activeCards(entries: Entry[], now: number): ReviewQueueCard[] {
  const cards: ReviewQueueCard[] = [];

  for (const entry of entries) {
    if (entry.status === 'archived') continue;

    if (entry.kind === 'word') {
      cards.push({
        cardKind: 'word',
        entryId: entry.id,
        card: ensureReviewCard(entry.review, now),
        createdAt: entry.createdAt,
        text: entry.text,
        note: entry.note,
        surrounding: entry.occurrences[0]?.surrounding ?? '',
        ...enrichmentSnapshot(entry),
        aiIpa: entry.aiAnnotation?.insight?.ipa ?? '',
      });
      continue;
    }

    const clozes = entry.clozes ?? [];
    if (clozes.length === 0) continue;

    const tokens = tokenizeSentence(entry.text);
    for (const cloze of clozes) {
      cards.push({
        cardKind: 'cloze',
        entryId: entry.id,
        clozeId: cloze.id,
        card: ensureReviewCard(cloze.review, now),
        createdAt: cloze.createdAt,
        tokens,
        tokenStart: cloze.tokenStart,
        tokenEnd: cloze.tokenEnd,
        note: entry.note,
        surrounding: entry.source.surrounding,
        ...enrichmentSnapshot(entry),
      });
    }
  }

  return cards;
}

function countNewIntroducedToday(log: ReviewLogRecord[], now: number): number {
  const dayStart = localDayStart(now);
  return log.filter((record) =>
    record.previousState === 'new' && record.reviewedAt >= dayStart,
  ).length;
}

export function buildReviewQueue(input: {
  entries: Entry[];
  log: ReviewLogRecord[];
  settings: ReviewSettings;
  now: number;
}): ReviewQueue {
  const { entries, log, settings, now } = input;
  const cards = activeCards(entries, now);
  const allowance = Math.max(
    0,
    settings.dailyNewLimit - countNewIntroducedToday(log, now),
  );

  const dueCards = cards
    .filter((card) => card.card.state !== 'new' && card.card.due <= now)
    .sort((a, b) => a.card.due - b.card.due || compareCards(a, b));
  const admitted = cards
    .filter((card) => card.card.state === 'new')
    .sort(compareCards)
    .slice(0, allowance);
  const upcoming = cards
    .filter((card) => card.card.state !== 'new' && card.card.due > now)
    .map((card) => card.card.due);

  return {
    // The most overdue cards lead, so a capped batch is still the right work.
    cards: [...dueCards.slice(0, dueSessionLimit), ...admitted],
    dueCount: dueCards.length,
    newAdmitted: admitted.length,
    newAllowanceRemaining: allowance - admitted.length,
    // `reduce`, not `Math.min(...upcoming)`, which overflows the call stack
    // once a collection holds tens of thousands of scheduled cards.
    nextDue: upcoming.length === 0
      ? null
      : upcoming.reduce((soonest, due) => (due < soonest ? due : soonest)),
  };
}

function emptyCounts(): CardStateCounts {
  return { new: 0, learning: 0, review: 0, relearning: 0 };
}

function bucketIndex(days: DayCount[], at: number, firstDay: number): number {
  return days.findIndex((day, index) =>
    (index === 0 || at >= day.day) && at < addDays(firstDay, index + 1),
  );
}

export function deriveStatistics(input: {
  entries: Entry[];
  log: ReviewLogRecord[];
  now: number;
}): ReviewStatistics {
  const { entries, log, now } = input;
  const cards = activeCards(entries, now);
  const dayStart = localDayStart(now);

  const words = emptyCounts();
  const clozes = emptyCounts();
  const forecast: DayCount[] = Array.from({ length: 7 }, (_, index) => ({
    day: addDays(dayStart, index),
    count: 0,
  }));
  let dueNow = 0;

  for (const card of cards) {
    const counts = card.cardKind === 'word' ? words : clozes;
    counts[card.card.state] += 1;
    if (card.card.state === 'new') continue;

    if (card.card.due <= now) dueNow += 1;
    const bucket = bucketIndex(forecast, card.card.due, dayStart);
    if (bucket !== -1) forecast[bucket].count += 1;
  }

  const windowStart = addDays(dayStart, -29);
  const reviewsPerDay: DayCount[] = Array.from({ length: 30 }, (_, index) => ({
    day: addDays(windowStart, index),
    count: 0,
  }));
  let reviewsInWindow = 0;
  let passes = 0;

  for (const record of log) {
    if (record.reviewedAt < windowStart) continue;

    const bucket = reviewsPerDay.findIndex((day, index) =>
      record.reviewedAt >= day.day && record.reviewedAt < addDays(windowStart, index + 1),
    );
    if (bucket === -1) continue;

    reviewsPerDay[bucket].count += 1;
    reviewsInWindow += 1;
    if (record.grade !== 'again') passes += 1;
  }

  const reviewDays = new Set(log.map((record) => localDayStart(record.reviewedAt)));
  let streakDays = 0;
  while (reviewDays.has(addDays(dayStart, -streakDays))) streakDays += 1;

  return {
    dueNow,
    forecast,
    words,
    clozes,
    reviewsPerDay,
    passRate: reviewsInWindow === 0 ? null : passes / reviewsInWindow,
    reviewsInWindow,
    streakDays,
    retainedReviews: log.length,
    trimmed: log.length >= reviewLogLimit,
  };
}

import { describe, expect, it } from 'vitest';
import { ensureReviewCard, gradeCard, isReviewCard, newCard } from '../src/lib/srs';

const now = Date.UTC(2026, 6, 28, 12, 0, 0);

describe('newCard', () => {
  it('creates an unseen card due immediately', () => {
    expect(newCard(now)).toEqual({
      state: 'new',
      due: now,
      stability: 0,
      difficulty: 0,
      elapsedDays: 0,
      scheduledDays: 0,
      learningSteps: 0,
      reps: 0,
      lapses: 0,
    });
  });
});

describe('gradeCard', () => {
  it('schedules the four grades in strictly increasing order', () => {
    const card = newCard(now);
    const due = (['again', 'hard', 'good', 'easy'] as const)
      .map((grade) => gradeCard(card, grade, now).due);

    expect(due[0]).toBeLessThan(due[1]);
    expect(due[1]).toBeLessThan(due[2]);
    expect(due[2]).toBeLessThan(due[3]);
    expect(due[0]).toBeGreaterThan(now);
  });

  it('moves a new card into learning on Again and into review on Easy', () => {
    const card = newCard(now);
    expect(gradeCard(card, 'again', now).state).toBe('learning');
    expect(gradeCard(card, 'easy', now).state).toBe('review');
  });

  it('lapses a review card into relearning', () => {
    const reviewCard = {
      state: 'review' as const,
      due: now,
      stability: 40,
      difficulty: 5,
      elapsedDays: 40,
      scheduledDays: 40,
      learningSteps: 0,
      reps: 6,
      lapses: 0,
      lastReview: now - 40 * 86_400_000,
    };
    const lapsed = gradeCard(reviewCard, 'again', now);

    expect(lapsed.state).toBe('relearning');
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.reps).toBe(7);
  });

  it('returns a JSON-serializable card that can be graded again', () => {
    const once = gradeCard(newCard(now), 'good', now);
    expect(JSON.parse(JSON.stringify(once))).toEqual(once);
    expect(() => gradeCard(once, 'good', once.due)).not.toThrow();
  });
});

describe('ensureReviewCard', () => {
  it('keeps a structurally valid stored card', () => {
    const card = gradeCard(newCard(now), 'good', now);
    expect(ensureReviewCard(card, now)).toBe(card);
  });

  it('repairs missing or malformed review state into a fresh card', () => {
    expect(ensureReviewCard(undefined, now)).toEqual(newCard(now));
    expect(ensureReviewCard({ state: 'bogus', due: now }, now)).toEqual(newCard(now));
    expect(ensureReviewCard({ ...newCard(now), due: 'soon' }, now)).toEqual(newCard(now));
  });

  it('recognises a valid card and rejects a malformed one', () => {
    expect(isReviewCard(newCard(now))).toBe(true);
    expect(isReviewCard(null)).toBe(false);
    expect(isReviewCard([])).toBe(false);
    expect(isReviewCard([newCard(now)])).toBe(false);
    expect(isReviewCard({ ...newCard(now), reps: Number.NaN })).toBe(false);
  });
});

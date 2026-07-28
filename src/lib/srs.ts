import {
  createEmptyCard,
  fsrs,
  Rating,
  State,
  type Card,
  type CardInput,
  type Grade,
  type StateType,
} from 'ts-fsrs';
import type { CardState, ReviewCard, ReviewGrade } from '../shared/review';

const scheduler = fsrs({ enable_fuzz: false });

const persistedStates: Record<State, CardState> = {
  [State.New]: 'new',
  [State.Learning]: 'learning',
  [State.Review]: 'review',
  [State.Relearning]: 'relearning',
};

const libraryStates: Record<CardState, StateType> = {
  new: 'New',
  learning: 'Learning',
  review: 'Review',
  relearning: 'Relearning',
};

const ratings: Record<ReviewGrade, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

const numericFields = [
  'due', 'stability', 'difficulty', 'elapsedDays',
  'scheduledDays', 'learningSteps', 'reps', 'lapses',
] as const;

function toReviewCard(card: Card): ReviewCard {
  return {
    state: persistedStates[card.state],
    due: card.due.getTime(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: card.elapsed_days,
    scheduledDays: card.scheduled_days,
    learningSteps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    ...(card.last_review ? { lastReview: card.last_review.getTime() } : {}),
  };
}

function toCardInput(card: ReviewCard): CardInput {
  return {
    state: libraryStates[card.state],
    due: card.due,
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsedDays,
    scheduled_days: card.scheduledDays,
    learning_steps: card.learningSteps,
    reps: card.reps,
    lapses: card.lapses,
    last_review: card.lastReview ?? null,
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function newCard(now: number): ReviewCard {
  return toReviewCard(createEmptyCard(now));
}

export function isReviewCard(value: unknown): value is ReviewCard {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;

  const card = value as Record<string, unknown>;
  if (typeof card.state !== 'string' || !(card.state in libraryStates)) return false;
  if (!numericFields.every((field) => isFiniteNumber(card[field]))) return false;
  return card.lastReview === undefined || isFiniteNumber(card.lastReview);
}

export function ensureReviewCard(value: unknown, now: number): ReviewCard {
  return isReviewCard(value) ? value : newCard(now);
}

export function gradeCard(
  card: ReviewCard,
  grade: ReviewGrade,
  now: number,
): ReviewCard {
  return toReviewCard(scheduler.next(toCardInput(card), now, ratings[grade]).card);
}

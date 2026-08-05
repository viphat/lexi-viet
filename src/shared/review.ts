import type { EntryWordActionErrorCode } from './model';

export type ReviewGrade = 'again' | 'hard' | 'good' | 'easy';
export type CardState = 'new' | 'learning' | 'review' | 'relearning';
export type CardKind = 'word' | 'cloze';

export const reviewGrades: ReviewGrade[] = ['again', 'hard', 'good', 'easy'];
export const reviewLogLimit = 10_000;
export const clozeLimitPerSentence = 10;
export const clozeBlankMarker = '[...]';

export interface ReviewCard {
  state: CardState;
  due: number;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  lastReview?: number;
}

export interface Cloze {
  id: string;
  tokenStart: number;
  tokenEnd: number;
  createdAt: number;
  review: ReviewCard;
}

export interface ReviewLogRecord {
  entryId: string;
  clozeId?: string;
  cardKind: CardKind;
  grade: ReviewGrade;
  reviewedAt: number;
  previousState: CardState;
  elapsedDays: number;
  scheduledDays: number;
}

export interface ReviewSettings {
  dailyNewLimit: number;
}

export const defaultReviewSettings: ReviewSettings = { dailyNewLimit: 20 };
export const minDailyNewLimit = 0;
export const maxDailyNewLimit = 500;

/**
 * How many due cards one queue response carries. New cards are rate-limited by
 * `dailyNewLimit`; without this the due side is unbounded, so a learner
 * returning to thousands of overdue cards would serialize all of them into one
 * runtime message. `ReviewQueue.dueCount` still reports the true total, and the
 * session refetches when it drains, so the learner works through the backlog in
 * batches of this size.
 */
export const dueSessionLimit = 200;

/**
 * Queue cards carry only the values their prompt renders — never a reference
 * into a stored `Entry`. `surrounding` is the capture's source context: the
 * first occurrence for a word, the sentence's own occurrence for a cloze.
 * Keeping these as plain values means a queue card cannot be used to write
 * through to storage, and keeps the message payload small on a large backlog.
 */
export interface WordQueueCard {
  cardKind: 'word';
  entryId: string;
  card: ReviewCard;
  createdAt: number;
  text: string;
  note: string;
  surrounding: string;
  /**
   * Plain-value enrichment snapshots, never a reference into the stored entry.
   * Only translation and meaning travel: that is what a learner needs at recall
   * time, and it keeps the payload small on a large backlog. Full insight
   * rendering stays in the Collection view.
   */
  googleTranslation: string;
  aiTranslation: string;
  aiMeaning: string;
  /**
   * Word cards only. A cloze prompt is a sentence with a blank, so there is no
   * single word for a transcription to describe.
   */
  aiIpa: string;
}

export interface ClozeQueueCard {
  cardKind: 'cloze';
  entryId: string;
  clozeId: string;
  card: ReviewCard;
  createdAt: number;
  tokens: string[];
  tokenStart: number;
  tokenEnd: number;
  note: string;
  surrounding: string;
  googleTranslation: string;
  aiTranslation: string;
  aiMeaning: string;
}

export type ReviewQueueCard = WordQueueCard | ClozeQueueCard;

export interface ReviewQueue {
  cards: ReviewQueueCard[];
  /** Every due card, including any beyond `dueSessionLimit` that `cards` omits. */
  dueCount: number;
  newAdmitted: number;
  newAllowanceRemaining: number;
  nextDue: number | null;
}

export interface CardStateCounts {
  new: number;
  learning: number;
  review: number;
  relearning: number;
}

export interface DayCount {
  day: number;
  count: number;
}

export interface ReviewStatistics {
  dueNow: number;
  forecast: DayCount[];
  words: CardStateCounts;
  clozes: CardStateCounts;
  reviewsPerDay: DayCount[];
  passRate: number | null;
  reviewsInWindow: number;
  streakDays: number;
  retainedReviews: number;
  trimmed: boolean;
}

export type EntryCardActionErrorCode =
  | EntryWordActionErrorCode
  | 'ENTRY_NOT_SENTENCE'
  | 'CLOZE_NOT_FOUND';

export type ClozeErrorCode =
  | EntryCardActionErrorCode
  | 'CLOZE_RANGE_INVALID'
  | 'CLOZE_DUPLICATE'
  | 'CLOZE_COVERS_SENTENCE'
  | 'CLOZE_LIMIT_REACHED';

export type ClozeMutationResult =
  | { ok: true; clozes: Cloze[] }
  | { ok: false; code: ClozeErrorCode };

export type GradeCardResult =
  | { ok: true; card: ReviewCard }
  | { ok: false; code: EntryCardActionErrorCode };

export type ReviewSettingsResult =
  | { ok: true; settings: ReviewSettings }
  | { ok: false; code: 'INVALID_SETTING' };

export type ReviewRuntimeRequest =
  | { type: 'list-review-queue' }
  | { type: 'grade-card'; entryId: string; clozeId?: string; grade: ReviewGrade }
  | { type: 'create-cloze'; entryId: string; tokenStart: number; tokenEnd: number }
  | { type: 'delete-cloze'; entryId: string; clozeId: string }
  | { type: 'review-stats' }
  | { type: 'review-settings' }
  | { type: 'update-review-settings'; dailyNewLimit: number };

export type ReviewRuntimeResult =
  | ReviewQueue
  | ReviewStatistics
  | ReviewSettings
  | ClozeMutationResult
  | GradeCardResult
  | ReviewSettingsResult;

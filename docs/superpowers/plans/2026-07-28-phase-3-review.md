# LexiViet Phase 3 Review and Statistics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Phase 1 collection into a study system with FSRS-scheduled word cards, token-span sentence clozes, one mixed review queue, and derived study statistics.

**Architecture:** Review state is stored as optional fields on existing entries (`WordEntry.review`, `SentenceEntry.clozes`) plus two new storage keys for a bounded review log and settings. Pure modules own scheduling (`srs.ts`, the only importer of `ts-fsrs`), tokenization (`tokenize.ts`), cloze geometry and validation (`cloze.ts`), and queue/statistics derivation (`review-queue.ts`). `entry-store.ts` persists everything through its existing serialized queue; the background alone reads the clock and initiates writes; the dashboard only sends typed requests and renders returned values.

**Tech Stack:** TypeScript, WXT, React, `ts-fsrs` 5.x, Chrome MV3 `storage`, Vitest, Testing Library.

## Global Constraints

- `src/lib/entry-store.ts` remains the sole module that accesses `chrome.storage.local`; all persisted writes begin at a background request handler and pass through the private `enqueue` tail.
- `src/lib/srs.ts` is the sole owner of FSRS scheduling and review-state migration. No other module imports `ts-fsrs`.
- Add exactly one runtime dependency, `ts-fsrs` at `^5.4.1`. Add no other dependency, no host permission, and no network code.
- Add **no** manifest permission. The array stays exactly `['activeTab', 'contextMenus', 'scripting', 'storage', 'tts']`.
- Preserve every existing `Entry` field, occurrence, note, tag, timestamp, dictionary record, and Phase 1/Phase 2 behavior. Never modify `entry.text`.
- Phase 3 adds no sentence-text editing. This invariant is what makes token-index cloze storage safe.
- Scheduling, queue assembly, cloze validation, and statistics are pure functions taking `now: number`. Only background handlers call `Date.now()`.
- Construct the scheduler as `fsrs({ enable_fuzz: false })`. The library default is already `false`, but pinning it explicitly stops a future library default from making LexiViet's tests flaky.
- All Phase 3 visible strings are English.
- A rejected request writes nothing to storage.
- `vitest.config.ts` does not set `test.globals`, so Testing Library's automatic
  cleanup never registers. Every component test file must therefore carry its own
  `afterEach(() => { cleanup(); vi.restoreAllMocks(); })`, exactly as
  `tests/dashboard.test.tsx` already does. Without it, renders accumulate across
  tests in the same file and queries fail with "multiple elements found".
- `@testing-library/jest-dom` is **not** installed and must not be added. Use plain DOM assertions in tests, matching the existing 84 tests: `expect(el.textContent).toContain('x')`, `expect(button.disabled).toBe(true)`, `expect(el).toBeTruthy()`. Never `toBeDisabled`, `toBeEnabled`, `toHaveTextContent`, or `toBeInTheDocument`.
- Before handoff, run `npm run typecheck`, `npm run test:run`, and `npm run build`.

---

## File structure

| Path | Responsibility |
| --- | --- |
| `src/shared/review.ts` | Card, cloze, log, settings, queue, statistics, and runtime request/result types plus shared constants. |
| `src/shared/model.ts` | Adds `WordEntry.review`, `SentenceEntry.clozes`, and the review requests to `LexiVietRequest`. |
| `src/lib/tokenize.ts` | Deterministic sentence tokenization. |
| `src/lib/srs.ts` | Sole FSRS owner: new cards, grading, persisted/library conversion, review-state repair. |
| `src/lib/cloze.ts` | Cloze geometry (answer text, blanked rendering) and range validation. |
| `src/lib/review-queue.ts` | Pure queue assembly, daily new-card accounting, statistics derivation. |
| `src/lib/entry-store.ts` | Serialized cloze mutation, card persistence, log append/trim, settings read/write. |
| `entrypoints/background.ts` | Typed review, cloze, statistics, and settings request routing. |
| `entrypoints/dashboard/App.tsx` | Tabbed shell only. |
| `entrypoints/dashboard/CollectionView.tsx` | Existing filters, entry list, and entry detail, moved unchanged. |
| `entrypoints/dashboard/DictionaryPanel.tsx` | Existing Phase 2 dictionary status, import, restore, and lookup rendering, moved unchanged. |
| `entrypoints/dashboard/ClozeEditor.tsx` | Token-selection cloze authoring and the cloze list. |
| `entrypoints/dashboard/ReviewView.tsx` | Review session: prompt, reveal, four grades, card-kind filter. |
| `entrypoints/dashboard/StatisticsView.tsx` | Statistics rendering and the daily new-card limit control. |
| `tests/tokenize.test.ts`, `tests/srs.test.ts`, `tests/cloze.test.ts`, `tests/review-queue.test.ts` | Pure-module coverage. |
| `tests/entry-store.test.ts`, `tests/background.test.ts`, `tests/config.test.ts` | Storage, request-boundary, and manifest coverage. |
| `tests/dashboard.test.tsx`, `tests/cloze-editor.test.tsx`, `tests/review-view.test.tsx`, `tests/statistics-view.test.tsx` | UI coverage. |

**Note on `cloze.ts`:** the design spec's module table lists four new lib modules. This plan adds a fifth, `cloze.ts`, so that cloze geometry and validation are not smuggled into `tokenize.ts` (whose job is splitting text) or `review-queue.ts` (whose job is ordering and counting). Same behavior, one clear responsibility per file.

---

## Task 1: Review types and sentence tokenization

**Files:**
- Create: `src/shared/review.ts`
- Create: `src/lib/tokenize.ts`
- Create: `tests/tokenize.test.ts`
- Modify: `src/shared/model.ts`

**Interfaces:**
- Consumes: `Occurrence` and `EntryWordActionErrorCode` from `src/shared/model.ts`.
- Produces: `tokenizeSentence(text: string): string[]`; all Phase 3 types and constants used by Tasks 2–9, namely `ReviewGrade`, `CardState`, `CardKind`, `ReviewCard`, `Cloze`, `ReviewLogRecord`, `ReviewSettings`, `WordQueueCard`, `ClozeQueueCard`, `ReviewQueueCard`, `ReviewQueue`, `CardStateCounts`, `DayCount`, `ReviewStatistics`, `EntryCardActionErrorCode`, `ClozeErrorCode`, `ClozeMutationResult`, `GradeCardResult`, `ReviewSettingsResult`, `ReviewRuntimeRequest`, and the constants `defaultReviewSettings`, `reviewLogLimit`, `clozeLimitPerSentence`, `clozeBlankMarker`, `reviewGrades`.

- [ ] **Step 1: Write the failing tokenizer test**

Create `tests/tokenize.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { tokenizeSentence } from '../src/lib/tokenize';

describe('tokenizeSentence', () => {
  it('splits on whitespace runs and preserves punctuation verbatim', () => {
    expect(tokenizeSentence('  We take it\tinto  account, quickly.  ')).toEqual([
      'We', 'take', 'it', 'into', 'account,', 'quickly.',
    ]);
  });

  it('returns no tokens for blank text', () => {
    expect(tokenizeSentence('')).toEqual([]);
    expect(tokenizeSentence('   \t\n ')).toEqual([]);
  });

  it('is deterministic, so a stored token index always resolves to the same token', () => {
    const text = 'She looked up the word again.';
    expect(tokenizeSentence(text)).toEqual(tokenizeSentence(text));
    expect(tokenizeSentence(text)[2]).toBe('up');
  });
});
```

- [ ] **Step 2: Run the tokenizer test to verify it fails**

Run: `npm test -- --run tests/tokenize.test.ts`

Expected: FAIL, because `src/lib/tokenize.ts` does not exist.

- [ ] **Step 3: Implement the tokenizer**

Create `src/lib/tokenize.ts`:

```ts
export function tokenizeSentence(text: string): string[] {
  const trimmed = text.trim();
  return trimmed.length === 0 ? [] : trimmed.split(/\s+/);
}
```

- [ ] **Step 4: Run the tokenizer test to verify it passes**

Run: `npm test -- --run tests/tokenize.test.ts`

Expected: PASS, 3 tests.

- [ ] **Step 5: Add the Phase 3 shared types**

Create `src/shared/review.ts`:

```ts
import type { EntryWordActionErrorCode, Occurrence } from './model';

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

export interface WordQueueCard {
  cardKind: 'word';
  entryId: string;
  card: ReviewCard;
  createdAt: number;
  text: string;
  note: string;
  occurrences: Occurrence[];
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
  source: Occurrence;
}

export type ReviewQueueCard = WordQueueCard | ClozeQueueCard;

export interface ReviewQueue {
  cards: ReviewQueueCard[];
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
```

`src/shared/model.ts` and `src/shared/dictionary.ts` already import types from each other, so the type-only cycle between `model.ts` and `review.ts` follows established practice and compiles fine.

- [ ] **Step 6: Extend the entry model with optional review fields**

In `src/shared/model.ts`, add the import below the existing dictionary import at line 1:

```ts
import type { Cloze, ReviewCard, ReviewRuntimeRequest } from './review';
```

Add `review?: ReviewCard;` as the last field of `WordEntry`, and `clozes?: Cloze[];` as the last field of `SentenceEntry`. Then extend the request union so it reads:

```ts
export type LexiVietRequest =
  | { type: 'capture-active'; kind: CaptureKind }
  | { type: 'list-entries' }
  | { type: 'patch-entry'; input: PatchEntryInput }
  | { type: 'open-dashboard' }
  | DictionaryRuntimeRequest
  | { type: 'play-pronunciation'; entryId: string }
  | ReviewRuntimeRequest;
```

Leave every other declaration in the file untouched.

- [ ] **Step 7: Verify types compile and nothing regressed**

Run:

```bash
npm run typecheck
npm run test:run
```

Expected: typecheck passes and all 84 existing tests plus the 3 new tokenizer tests pass (87 total).

- [ ] **Step 8: Commit**

```bash
git add src/shared/review.ts src/shared/model.ts src/lib/tokenize.ts tests/tokenize.test.ts
git commit -m "feat: add review types and sentence tokenization"
```

---

## Task 2: FSRS scheduling in lib/srs.ts

**Files:**
- Modify: `package.json`
- Create: `src/lib/srs.ts`
- Create: `tests/srs.test.ts`

**Interfaces:**
- Consumes: `CardState`, `ReviewCard`, `ReviewGrade` from `src/shared/review.ts`.
- Produces: `newCard(now: number): ReviewCard`, `isReviewCard(value: unknown): value is ReviewCard`, `ensureReviewCard(value: unknown, now: number): ReviewCard`, and `gradeCard(card: ReviewCard, grade: ReviewGrade, now: number): ReviewCard`.

- [ ] **Step 1: Install ts-fsrs**

Run:

```bash
npm install ts-fsrs@^5.4.1
```

Confirm `package.json` now lists `ts-fsrs` under `dependencies` alongside `react` and `react-dom`, and that no other dependency changed.

- [ ] **Step 2: Write the failing scheduler tests**

Create `tests/srs.test.ts`:

```ts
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
    expect(isReviewCard({ ...newCard(now), reps: Number.NaN })).toBe(false);
  });
});
```

- [ ] **Step 3: Run the scheduler tests to verify they fail**

Run: `npm test -- --run tests/srs.test.ts`

Expected: FAIL, because `src/lib/srs.ts` does not exist.

- [ ] **Step 4: Implement the FSRS wrapper**

Create `src/lib/srs.ts`:

```ts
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
  if (typeof value !== 'object' || value === null) return false;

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
```

`ts-fsrs`'s `CardInput` accepts `due` and `last_review` as epoch numbers and `state` as a state name, so the persisted shape converts without constructing `Date` objects. `elapsed_days` is deprecated in the library and removed in 6.0.0; it is kept here only because `CardInput` requires it in the 5.x line, and no LexiViet code reads `elapsedDays` for a product decision.

- [ ] **Step 5: Run the scheduler tests to verify they pass**

Run: `npm test -- --run tests/srs.test.ts`

Expected: PASS, 8 tests.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json src/lib/srs.ts tests/srs.test.ts
git commit -m "feat: add FSRS scheduling owner"
```

---

## Task 3: Cloze geometry and range validation

**Files:**
- Create: `src/lib/cloze.ts`
- Create: `tests/cloze.test.ts`

**Interfaces:**
- Consumes: `tokenizeSentence` from Task 1, `newCard` from Task 2, `Cloze`/`ClozeErrorCode`/`clozeBlankMarker`/`clozeLimitPerSentence` from Task 1, and `SentenceEntry` from `src/shared/model.ts`.
- Produces: `type ClozeSpan = Pick<Cloze, 'tokenStart' | 'tokenEnd'>`, `clozeAnswer(tokens: string[], span: ClozeSpan): string`, `blankedSentence(tokens: string[], span: ClozeSpan): string`, `validateClozeRange(entry: SentenceEntry, tokenStart: number, tokenEnd: number): { ok: true } | { ok: false; code: ClozeErrorCode }`, and `buildCloze(tokenStart: number, tokenEnd: number, now: number): Cloze`.

- [ ] **Step 1: Write the failing cloze tests**

Create `tests/cloze.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  blankedSentence,
  buildCloze,
  clozeAnswer,
  validateClozeRange,
} from '../src/lib/cloze';
import { tokenizeSentence } from '../src/lib/tokenize';
import type { Cloze } from '../src/shared/review';
import type { SentenceEntry } from '../src/shared/model';

const text = 'We take it into account every time.';
const tokens = tokenizeSentence(text);

const sentence = (clozes: Cloze[] = []): SentenceEntry => ({
  kind: 'sentence',
  id: 'sentence-1',
  text,
  note: '',
  tags: [],
  source: {
    sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
  },
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
  clozes,
});

describe('cloze rendering', () => {
  it('joins the span as the answer and replaces it with the blank marker', () => {
    const span = { tokenStart: 1, tokenEnd: 4 };
    expect(clozeAnswer(tokens, span)).toBe('take it into');
    expect(blankedSentence(tokens, span)).toBe('We [...] account every time.');
  });

  it('renders a span at the start and at the end without stray spaces', () => {
    expect(blankedSentence(tokens, { tokenStart: 0, tokenEnd: 1 }))
      .toBe('[...] take it into account every time.');
    expect(blankedSentence(tokens, { tokenStart: 6, tokenEnd: 7 }))
      .toBe('We take it into account every [...]');
  });
});

describe('validateClozeRange', () => {
  it('accepts a contiguous span inside the sentence', () => {
    expect(validateClozeRange(sentence(), 1, 4)).toEqual({ ok: true });
  });

  it('rejects a reversed, fractional, or out-of-bounds span', () => {
    expect(validateClozeRange(sentence(), 4, 4)).toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
    expect(validateClozeRange(sentence(), 3, 2)).toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
    expect(validateClozeRange(sentence(), -1, 2)).toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
    expect(validateClozeRange(sentence(), 0, 99)).toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
    expect(validateClozeRange(sentence(), 0.5, 2)).toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
  });

  it('rejects a span covering every token', () => {
    expect(validateClozeRange(sentence(), 0, tokens.length))
      .toEqual({ ok: false, code: 'CLOZE_COVERS_SENTENCE' });
  });

  it('rejects an identical span but allows an overlapping one', () => {
    const existing = buildCloze(1, 4, 10);
    expect(validateClozeRange(sentence([existing]), 1, 4))
      .toEqual({ ok: false, code: 'CLOZE_DUPLICATE' });
    expect(validateClozeRange(sentence([existing]), 2, 5)).toEqual({ ok: true });
  });

  it('rejects an eleventh cloze on one sentence', () => {
    const existing = Array.from({ length: 10 }, (_, index) => buildCloze(index, index + 1, 10));
    expect(validateClozeRange(sentence(existing), 0, 2))
      .toEqual({ ok: false, code: 'CLOZE_LIMIT_REACHED' });
  });
});

describe('buildCloze', () => {
  it('creates a cloze with a fresh unseen card', () => {
    const cloze = buildCloze(1, 3, 500);
    expect(cloze).toMatchObject({ tokenStart: 1, tokenEnd: 3, createdAt: 500 });
    expect(cloze.review.state).toBe('new');
    expect(cloze.id).not.toBe(buildCloze(1, 3, 500).id);
  });
});
```

- [ ] **Step 2: Run the cloze tests to verify they fail**

Run: `npm test -- --run tests/cloze.test.ts`

Expected: FAIL, because `src/lib/cloze.ts` does not exist.

- [ ] **Step 3: Implement cloze geometry and validation**

Create `src/lib/cloze.ts`:

```ts
import type { SentenceEntry } from '../shared/model';
import {
  clozeBlankMarker,
  clozeLimitPerSentence,
  type Cloze,
  type ClozeErrorCode,
} from '../shared/review';
import { newCard } from './srs';
import { tokenizeSentence } from './tokenize';

export type ClozeSpan = Pick<Cloze, 'tokenStart' | 'tokenEnd'>;

export function clozeAnswer(tokens: string[], span: ClozeSpan): string {
  return tokens.slice(span.tokenStart, span.tokenEnd).join(' ');
}

export function blankedSentence(tokens: string[], span: ClozeSpan): string {
  return [
    ...tokens.slice(0, span.tokenStart),
    clozeBlankMarker,
    ...tokens.slice(span.tokenEnd),
  ].join(' ');
}

export function validateClozeRange(
  entry: SentenceEntry,
  tokenStart: number,
  tokenEnd: number,
): { ok: true } | { ok: false; code: ClozeErrorCode } {
  const tokenCount = tokenizeSentence(entry.text).length;
  const existing = entry.clozes ?? [];

  if (!Number.isInteger(tokenStart) || !Number.isInteger(tokenEnd)) {
    return { ok: false, code: 'CLOZE_RANGE_INVALID' };
  }
  if (tokenStart < 0 || tokenStart >= tokenEnd || tokenEnd > tokenCount) {
    return { ok: false, code: 'CLOZE_RANGE_INVALID' };
  }
  if (tokenStart === 0 && tokenEnd === tokenCount) {
    return { ok: false, code: 'CLOZE_COVERS_SENTENCE' };
  }
  if (existing.some((cloze) =>
    cloze.tokenStart === tokenStart && cloze.tokenEnd === tokenEnd,
  )) {
    return { ok: false, code: 'CLOZE_DUPLICATE' };
  }
  if (existing.length >= clozeLimitPerSentence) {
    return { ok: false, code: 'CLOZE_LIMIT_REACHED' };
  }

  return { ok: true };
}

export function buildCloze(
  tokenStart: number,
  tokenEnd: number,
  now: number,
): Cloze {
  return {
    id: crypto.randomUUID(),
    tokenStart,
    tokenEnd,
    createdAt: now,
    review: newCard(now),
  };
}
```

A single-token sentence therefore accepts no cloze at all: its only valid span covers the sentence, which `CLOZE_COVERS_SENTENCE` rejects. That is intended — blanking the whole sentence tests nothing.

- [ ] **Step 4: Run the cloze tests to verify they pass**

Run: `npm test -- --run tests/cloze.test.ts`

Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/cloze.ts tests/cloze.test.ts
git commit -m "feat: add cloze geometry and validation"
```

---

## Task 4: Pure queue assembly and statistics

**Files:**
- Create: `src/lib/review-queue.ts`
- Create: `tests/review-queue.test.ts`

**Interfaces:**
- Consumes: `ensureReviewCard` from Task 2, `tokenizeSentence` from Task 1, and the Task 1 types.
- Produces: `localDayStart(now: number): number`, `buildReviewQueue(input: { entries: Entry[]; log: ReviewLogRecord[]; settings: ReviewSettings; now: number }): ReviewQueue`, and `deriveStatistics(input: { entries: Entry[]; log: ReviewLogRecord[]; now: number }): ReviewStatistics`.

- [ ] **Step 1: Write the failing queue and statistics tests**

Create `tests/review-queue.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { buildReviewQueue, deriveStatistics, localDayStart } from '../src/lib/review-queue';
import { newCard } from '../src/lib/srs';
import type { SentenceEntry, WordEntry } from '../src/shared/model';
import type { Cloze, ReviewCard, ReviewLogRecord } from '../src/shared/review';
import { defaultReviewSettings, reviewLogLimit } from '../src/shared/review';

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
```

- [ ] **Step 2: Run the queue tests to verify they fail**

Run: `npm test -- --run tests/review-queue.test.ts`

Expected: FAIL, because `src/lib/review-queue.ts` does not exist.

- [ ] **Step 3: Implement queue assembly and statistics**

Create `src/lib/review-queue.ts`:

```ts
import type { Entry } from '../shared/model';
import {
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
        occurrences: entry.occurrences,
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
        source: entry.source,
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
    cards: [...dueCards, ...admitted],
    dueCount: dueCards.length,
    newAdmitted: admitted.length,
    newAllowanceRemaining: allowance - admitted.length,
    nextDue: upcoming.length === 0 ? null : Math.min(...upcoming),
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
```

`bucketIndex` deliberately lets bucket 0 absorb anything due before tomorrow, so an overdue card counts toward today's forecast load rather than vanishing from the chart. `addDays` uses `setDate`, so a daylight-saving transition inside the window does not shift day boundaries.

- [ ] **Step 4: Run the queue tests to verify they pass**

Run: `npm test -- --run tests/review-queue.test.ts`

Expected: PASS, 13 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/review-queue.ts tests/review-queue.test.ts
git commit -m "feat: add review queue and statistics derivation"
```

---

## Task 5: Persist clozes, cards, log, and settings

**Files:**
- Modify: `src/lib/entry-store.ts`
- Modify: `tests/entry-store.test.ts`

**Interfaces:**
- Consumes: `validateClozeRange`/`buildCloze` from Task 3, `ensureReviewCard`/`gradeCard` from Task 2, and Task 1 types.
- Produces: `listReviewLog(): Promise<ReviewLogRecord[]>`, `getReviewSettings(): Promise<ReviewSettings>`, `saveReviewSettings(dailyNewLimit: number): Promise<ReviewSettingsResult>`, `addCloze(entryId: string, tokenStart: number, tokenEnd: number): Promise<ClozeMutationResult>`, `removeCloze(entryId: string, clozeId: string): Promise<ClozeMutationResult>`, and `gradeEntryCard(entryId: string, clozeId: string | undefined, grade: ReviewGrade): Promise<GradeCardResult>`.

- [ ] **Step 1: Write the failing storage-boundary tests**

Append to `tests/entry-store.test.ts`. Add these imports to the existing import block from `../src/lib/entry-store`: `addCloze`, `gradeEntryCard`, `getReviewSettings`, `listReviewLog`, `removeCloze`, `saveReviewSettings`. Add `import { reviewLogLimit } from '../src/shared/review';` and `import type { SentenceEntry, WordEntry } from '../src/shared/model';`.

```ts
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

    await expect(gradeEntryCard('word-1', 'cloze-x', 'good'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_SENTENCE' });
    await expect(gradeEntryCard('sentence-1', undefined, 'good'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_WORD' });
    await expect(gradeEntryCard('sentence-1', 'cloze-x', 'good'))
      .resolves.toEqual({ ok: false, code: 'CLOZE_NOT_FOUND' });
    await expect(gradeEntryCard('missing', undefined, 'good'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    expect(await listReviewLog()).toEqual([]);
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

  it('treats a malformed review log as empty', async () => {
    await chrome.storage.local.set({ reviewLog: 'not-a-log' });
    await expect(listReviewLog()).resolves.toEqual([]);
  });
});
```

- [ ] **Step 2: Run the storage tests to verify they fail**

Run: `npm test -- --run tests/entry-store.test.ts`

Expected: FAIL, because the review storage APIs do not exist.

- [ ] **Step 3: Add review storage without weakening entry serialization**

In `src/lib/entry-store.ts`, extend the imports:

```ts
import type { Entry, PatchEntryInput } from '../shared/model';
import {
  defaultReviewSettings,
  maxDailyNewLimit,
  minDailyNewLimit,
  reviewLogLimit,
  type Cloze,
  type ClozeMutationResult,
  type GradeCardResult,
  type ReviewGrade,
  type ReviewLogRecord,
  type ReviewSettings,
  type ReviewSettingsResult,
  type CardState,
  type ReviewCard,
} from '../shared/review';
import { buildCloze, validateClozeRange } from './cloze';
import { ensureReviewCard, gradeCard } from './srs';
```

Add the new keys beside the existing ones:

```ts
const reviewLogKey = 'reviewLog';
const reviewSettingsKey = 'reviewSettings';
```

Add a conditional-commit helper next to `mutateEntries`, leaving `mutateEntries` itself untouched so Phase 1 and Phase 2 behavior is unchanged:

```ts
function mutateEntriesConditionally<T>(
  mutator: (entries: Entry[]) => { commit: boolean; result: T },
): Promise<T> {
  return enqueue(async () => {
    const entries = await listEntries();
    const { commit, result } = mutator(entries);
    if (commit) await browser.storage.local.set({ [entriesKey]: entries });
    return result;
  });
}
```

Append the review APIs to the end of the file:

```ts
export async function listReviewLog(): Promise<ReviewLogRecord[]> {
  const stored = (await browser.storage.local.get(reviewLogKey))[reviewLogKey];
  return Array.isArray(stored) ? stored as ReviewLogRecord[] : [];
}

function isValidLimit(value: unknown): value is number {
  return Number.isInteger(value)
    && (value as number) >= minDailyNewLimit
    && (value as number) <= maxDailyNewLimit;
}

export async function getReviewSettings(): Promise<ReviewSettings> {
  const stored = (await browser.storage.local.get(reviewSettingsKey))[reviewSettingsKey] as
    | Partial<ReviewSettings>
    | undefined;
  const limit = stored?.dailyNewLimit;
  return isValidLimit(limit) ? { dailyNewLimit: limit } : defaultReviewSettings;
}

export function saveReviewSettings(dailyNewLimit: number): Promise<ReviewSettingsResult> {
  if (!isValidLimit(dailyNewLimit)) {
    return Promise.resolve({ ok: false, code: 'INVALID_SETTING' });
  }

  return enqueue(async () => {
    const settings: ReviewSettings = { dailyNewLimit };
    await browser.storage.local.set({ [reviewSettingsKey]: settings });
    return { ok: true, settings };
  });
}

export function addCloze(
  entryId: string,
  tokenStart: number,
  tokenEnd: number,
): Promise<ClozeMutationResult> {
  return mutateEntriesConditionally((entries) => {
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };
    if (entry.kind !== 'sentence') {
      return { commit: false, result: { ok: false, code: 'ENTRY_NOT_SENTENCE' } };
    }

    const validation = validateClozeRange(entry, tokenStart, tokenEnd);
    if (!validation.ok) return { commit: false, result: validation };

    const clozes: Cloze[] = [
      ...(entry.clozes ?? []),
      buildCloze(tokenStart, tokenEnd, Date.now()),
    ];
    entry.clozes = clozes;
    return { commit: true, result: { ok: true, clozes } };
  });
}

export function removeCloze(entryId: string, clozeId: string): Promise<ClozeMutationResult> {
  return mutateEntriesConditionally((entries) => {
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };
    if (entry.kind !== 'sentence') {
      return { commit: false, result: { ok: false, code: 'ENTRY_NOT_SENTENCE' } };
    }

    const clozes = (entry.clozes ?? []).filter((cloze) => cloze.id !== clozeId);
    if (clozes.length === (entry.clozes ?? []).length) {
      return { commit: false, result: { ok: false, code: 'CLOZE_NOT_FOUND' } };
    }

    entry.clozes = clozes;
    return { commit: true, result: { ok: true, clozes } };
  });
}

export function gradeEntryCard(
  entryId: string,
  clozeId: string | undefined,
  grade: ReviewGrade,
): Promise<GradeCardResult> {
  return enqueue(async () => {
    const entries = await listEntries();
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { ok: false, code: 'ENTRY_NOT_FOUND' };

    const now = Date.now();
    let previousState: CardState;
    let graded: ReviewCard;

    if (clozeId === undefined) {
      if (entry.kind !== 'word') return { ok: false, code: 'ENTRY_NOT_WORD' };

      const previous = ensureReviewCard(entry.review, now);
      previousState = previous.state;
      graded = gradeCard(previous, grade, now);
      entry.review = graded;
    } else {
      if (entry.kind !== 'sentence') return { ok: false, code: 'ENTRY_NOT_SENTENCE' };

      const cloze = entry.clozes?.find(({ id }) => id === clozeId);
      if (!cloze) return { ok: false, code: 'CLOZE_NOT_FOUND' };

      const previous = ensureReviewCard(cloze.review, now);
      previousState = previous.state;
      graded = gradeCard(previous, grade, now);
      cloze.review = graded;
    }

    const record: ReviewLogRecord = {
      entryId,
      ...(clozeId === undefined ? {} : { clozeId }),
      cardKind: clozeId === undefined ? 'word' : 'cloze',
      grade,
      reviewedAt: now,
      previousState,
      elapsedDays: graded.elapsedDays,
      scheduledDays: graded.scheduledDays,
    };
    const log = [...(await listReviewLog()), record].slice(-reviewLogLimit);

    await browser.storage.local.set({ [entriesKey]: entries, [reviewLogKey]: log });
    return { ok: true, card: graded };
  });
}
```

`gradeEntryCard` writes both keys in one `set` inside a single queued operation, so a grade cannot interleave with a capture and cannot leave a card graded without its log record.

- [ ] **Step 4: Run storage tests and the full suite**

Run:

```bash
npm test -- --run tests/entry-store.test.ts
npm run test:run
```

Expected: PASS. Confirm the pre-existing entry mutation race test and every dictionary test still pass unchanged.

- [ ] **Step 5: Commit**

```bash
git add src/lib/entry-store.ts tests/entry-store.test.ts
git commit -m "feat: persist review cards, clozes, log, and settings"
```

---

## Task 6: Background review request handlers

**Files:**
- Modify: `entrypoints/background.ts`
- Modify: `tests/background.test.ts`
- Modify: `tests/config.test.ts`

**Interfaces:**
- Consumes: `buildReviewQueue`/`deriveStatistics` from Task 4 and the Task 5 entry-store APIs.
- Produces: `handleRequest` routing for `list-review-queue`, `grade-card`, `create-cloze`, `delete-cloze`, `review-stats`, `review-settings`, and `update-review-settings`.

- [ ] **Step 1: Write the failing request tests**

Append to `tests/background.test.ts`, inside the existing `describe('handleRequest', ...)` block:

```ts
  it('returns an empty queue with no entries', async () => {
    await expect(handleRequest({ type: 'list-review-queue' })).resolves.toMatchObject({
      cards: [], dueCount: 0, newAdmitted: 0, nextDue: null,
    });
  });

  it('queues a captured word as a new card and grades it', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'word', id: 'word-1', text: 'account', normalized: 'account',
      note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1, status: 'inbox',
    }));

    const queue = await handleRequest({ type: 'list-review-queue' }) as {
      cards: Array<{ entryId: string; cardKind: string }>;
    };
    expect(queue.cards).toMatchObject([{ entryId: 'word-1', cardKind: 'word' }]);

    await expect(handleRequest({ type: 'grade-card', entryId: 'word-1', grade: 'good' }))
      .resolves.toMatchObject({ ok: true, card: { state: 'learning' } });
  });

  it('creates, queues, grades, and deletes a sentence cloze', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'sentence', id: 'sentence-1', text: 'We take it into account.',
      note: '', tags: [],
      source: {
        sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
      },
      createdAt: 1, updatedAt: 1, status: 'inbox',
    }));

    const created = await handleRequest({
      type: 'create-cloze', entryId: 'sentence-1', tokenStart: 1, tokenEnd: 2,
    }) as { ok: true; clozes: Array<{ id: string }> };
    expect(created.ok).toBe(true);
    const clozeId = created.clozes[0].id;

    const queue = await handleRequest({ type: 'list-review-queue' }) as {
      cards: Array<{ cardKind: string; clozeId?: string; tokens: string[] }>;
    };
    expect(queue.cards[0]).toMatchObject({ cardKind: 'cloze', clozeId });
    expect(queue.cards[0].tokens).toEqual(['We', 'take', 'it', 'into', 'account.']);

    await expect(handleRequest({
      type: 'grade-card', entryId: 'sentence-1', clozeId, grade: 'easy',
    })).resolves.toMatchObject({ ok: true });

    await expect(handleRequest({ type: 'delete-cloze', entryId: 'sentence-1', clozeId }))
      .resolves.toEqual({ ok: true, clozes: [] });
  });

  it('rejects a cloze on a word entry and an invalid cloze range', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'word', id: 'word-1', text: 'account', normalized: 'account',
      note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1, status: 'inbox',
    }));

    await expect(handleRequest({
      type: 'create-cloze', entryId: 'word-1', tokenStart: 0, tokenEnd: 1,
    })).resolves.toEqual({ ok: false, code: 'ENTRY_NOT_SENTENCE' });
    await expect(handleRequest({
      type: 'create-cloze', entryId: 'missing', tokenStart: 0, tokenEnd: 1,
    })).resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
  });

  it('rejects grading a sentence as a word card', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'sentence', id: 'sentence-1', text: 'We take it into account.',
      note: '', tags: [],
      source: {
        sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
      },
      createdAt: 1, updatedAt: 1, status: 'inbox',
    }));

    await expect(handleRequest({ type: 'grade-card', entryId: 'sentence-1', grade: 'good' }))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_WORD' });
  });

  it('reports statistics and round-trips the daily new limit', async () => {
    await expect(handleRequest({ type: 'review-stats' })).resolves.toMatchObject({
      dueNow: 0, streakDays: 0, passRate: null, trimmed: false,
    });
    await expect(handleRequest({ type: 'review-settings' }))
      .resolves.toEqual({ dailyNewLimit: 20 });
    await expect(handleRequest({ type: 'update-review-settings', dailyNewLimit: 7 }))
      .resolves.toEqual({ ok: true, settings: { dailyNewLimit: 7 } });
    await expect(handleRequest({ type: 'review-settings' }))
      .resolves.toEqual({ dailyNewLimit: 7 });
    await expect(handleRequest({ type: 'update-review-settings', dailyNewLimit: 900 }))
      .resolves.toEqual({ ok: false, code: 'INVALID_SETTING' });
  });
```

Update `tests/config.test.ts` so its intent names Phase 3 explicitly, keeping the same expected array:

```ts
  it('introduces no new permission for review', () => {
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts',
    ]);
    expect(config.manifest?.permissions).not.toContain('alarms');
    expect(config.manifest?.permissions).not.toContain('notifications');
    expect(config.manifest?.host_permissions).toBeUndefined();
  });
```

Add that as a second `it` inside the existing `describe('WXT configuration', ...)` block; leave the existing assertion untouched.

- [ ] **Step 2: Run the request tests to verify they fail**

Run: `npm test -- --run tests/background.test.ts tests/config.test.ts`

Expected: FAIL on the background tests, because the review requests are not routed. The config tests pass already, which is the point: Phase 3 adds no permission.

- [ ] **Step 3: Route the review requests**

In `entrypoints/background.ts`, extend the entry-store import with `addCloze`, `getReviewSettings`, `gradeEntryCard`, `listReviewLog`, `removeCloze`, and `saveReviewSettings`, and add:

```ts
import { buildReviewQueue, deriveStatistics } from '../src/lib/review-queue';
```

Add these cases to the `switch` in `handleRequest`, after the `play-pronunciation` case:

```ts
    case 'list-review-queue':
      return buildReviewQueue({
        entries: await listEntries(),
        log: await listReviewLog(),
        settings: await getReviewSettings(),
        now: Date.now(),
      });
    case 'grade-card':
      return gradeEntryCard(request.entryId, request.clozeId, request.grade);
    case 'create-cloze':
      return addCloze(request.entryId, request.tokenStart, request.tokenEnd);
    case 'delete-cloze':
      return removeCloze(request.entryId, request.clozeId);
    case 'review-stats':
      return deriveStatistics({
        entries: await listEntries(),
        log: await listReviewLog(),
        now: Date.now(),
      });
    case 'review-settings':
      return getReviewSettings();
    case 'update-review-settings':
      return saveReviewSettings(request.dailyNewLimit);
```

Change nothing else in the file. Do not touch `wxt.config.ts`.

- [ ] **Step 4: Run focused verification**

Run: `npm test -- --run tests/background.test.ts tests/config.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add entrypoints/background.ts tests/background.test.ts tests/config.test.ts
git commit -m "feat: route review, cloze, and statistics requests"
```

---

## Task 7: Split the dashboard into a tabbed shell

**Files:**
- Modify: `entrypoints/dashboard/App.tsx`
- Create: `entrypoints/dashboard/CollectionView.tsx`
- Create: `entrypoints/dashboard/DictionaryPanel.tsx`
- Modify: `entrypoints/dashboard/style.css`
- Modify: `tests/dashboard.test.tsx`

**Interfaces:**
- Consumes: nothing new. This task moves existing code.
- Produces: `DashboardApp` as a tab shell exporting the same name from the same path; `CollectionView` (no props) owning entries, filters, selection, and detail; `DictionaryPanel` with props `{ status, feedback, onStatusChange, onFeedback, onDictionaryReplaced }` owning the dictionary section.

**This task changes no behavior.** The existing `tests/dashboard.test.tsx` continuing to pass unchanged is the evidence. Only add tests for the new tab controls.

- [ ] **Step 1: Write the failing tab test**

Add to `tests/dashboard.test.tsx`:

```tsx
it('shows Collection first and switches to the Review and Statistics tabs', async () => {
  chrome.runtime.sendMessage = vi.fn().mockResolvedValue([]);
  const user = userEvent.setup();
  render(<DashboardApp />);

  expect(await screen.findByRole('tab', { name: 'Collection', selected: true })).toBeTruthy();

  await user.click(screen.getByRole('tab', { name: 'Review' }));
  expect(screen.getByRole('tab', { name: 'Review', selected: true })).toBeTruthy();

  await user.click(screen.getByRole('tab', { name: 'Statistics' }));
  expect(screen.getByRole('tab', { name: 'Statistics', selected: true })).toBeTruthy();
});
```

- [ ] **Step 2: Run the dashboard test to verify it fails**

Run: `npm test -- --run tests/dashboard.test.tsx`

Expected: FAIL, because no tab controls exist. Every other test in the file passes.

- [ ] **Step 3: Extract the existing views**

Move code out of `entrypoints/dashboard/App.tsx` without editing it:

1. Create `entrypoints/dashboard/DictionaryPanel.tsx`. Move `importErrorMessage`, `SenseList`, `DictionaryMatch`, `LookupDetail`, and the `DictionaryFeedback` type into it. Export `LookupDetail`, `DictionaryFeedback`, and a `DictionaryPanel` component containing the existing `<section className="dictionary-manager">` markup verbatim, driven by props:

```tsx
export function DictionaryPanel({
  status,
  onStatusChange,
  onFeedback,
  onDictionaryReplaced,
}: {
  status: DictionaryStatus | null;
  onStatusChange: (status: DictionaryStatus) => void;
  onFeedback: (feedback: DictionaryFeedback | null) => void;
  onDictionaryReplaced: () => void;
}) { /* existing markup and the importDictionaryFile / restoreDefaultDictionary handlers */ }
```

`onDictionaryReplaced` is what the old code called `invalidateLookup`.

2. Create `entrypoints/dashboard/CollectionView.tsx`. Move `sourceFields`, `matchesEntry`, `tagsFromInput`, `SourceList`, and all the entry state, filters, `patch`, `lookupDictionary`, `playSelectedPronunciation`, the filters section, entry list, and entry detail into a `CollectionView` component with no props. It renders `DictionaryPanel` and keeps `dictionaryStatus`, `dictionaryFeedback`, and `lookupGeneration` state as they are today.

3. Reduce `entrypoints/dashboard/App.tsx` to the shell:

```tsx
import { useState } from 'react';
import { CollectionView } from './CollectionView';
import { ReviewView } from './ReviewView';
import { StatisticsView } from './StatisticsView';

type DashboardTab = 'collection' | 'review' | 'statistics';

const tabs: Array<{ id: DashboardTab; label: string }> = [
  { id: 'collection', label: 'Collection' },
  { id: 'review', label: 'Review' },
  { id: 'statistics', label: 'Statistics' },
];

export function DashboardApp() {
  const [tab, setTab] = useState<DashboardTab>('collection');

  return (
    <main className="dashboard-shell">
      <header>
        <h1>LexiViet</h1>
        <p>Capture review</p>
      </header>
      <div className="dashboard-tabs" role="tablist" aria-label="Dashboard sections">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            className={tab === id ? 'selected' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="panel-collection"
        aria-labelledby="tab-collection"
        hidden={tab !== 'collection'}
      >
        <CollectionView />
      </div>
      <div
        role="tabpanel"
        id="panel-review"
        aria-labelledby="tab-review"
        hidden={tab !== 'review'}
      >
        {tab === 'review' && <ReviewView />}
      </div>
      <div
        role="tabpanel"
        id="panel-statistics"
        aria-labelledby="tab-statistics"
        hidden={tab !== 'statistics'}
      >
        {tab === 'statistics' && <StatisticsView />}
      </div>
    </main>
  );
}
```

The `<main className="dashboard-shell">` wrapper and the `<header>` move here from the old file, so the existing dashboard tests still find them.

`CollectionView` is rendered unconditionally and merely hidden when inactive, so
its filters, selection, and unsaved note/tag text survive a tab round trip.
`ReviewView` and `StatisticsView` stay behind `&&` guards so they do not mount
— and do not fetch — until their tab is selected. Because Collection's DOM
persists while hidden, tests that render the whole `DashboardApp` should reach
into a panel with `within(screen.getByRole('tabpanel'))` or use role-based
queries; bare `getByText`/`getByLabelText` do not filter hidden subtrees.

4. Create placeholder `ReviewView` and `StatisticsView` so this task compiles; Tasks 8 and 9 replace their bodies:

```tsx
// entrypoints/dashboard/ReviewView.tsx
export function ReviewView() {
  return <section aria-label="Review" />;
}
```

```tsx
// entrypoints/dashboard/StatisticsView.tsx
export function StatisticsView() {
  return <section aria-label="Statistics" />;
}
```

5. Add tab styling to `entrypoints/dashboard/style.css`:

```css
.dashboard-tabs {
  display: flex;
  gap: 0.5rem;
  margin: 0 0 1rem;
  border-bottom: 1px solid #d0d7de;
}

.dashboard-tabs button {
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  cursor: pointer;
  padding: 0.5rem 0.75rem;
}

.dashboard-tabs button.selected {
  border-bottom-color: #0969da;
  font-weight: 600;
}
```

- [ ] **Step 4: Verify the move changed no behavior**

Run:

```bash
npm run typecheck
npm test -- --run tests/dashboard.test.tsx
```

Expected: typecheck passes and every existing dashboard test passes **unmodified**, plus the new tab test. If an existing test needed editing to pass, the extraction changed behavior — revert and redo it as a pure move.

- [ ] **Step 5: Commit**

```bash
git add entrypoints/dashboard tests/dashboard.test.tsx
git commit -m "refactor: split dashboard into tabbed views"
```

---

## Task 8: Cloze authoring UI

**Files:**
- Create: `entrypoints/dashboard/ClozeEditor.tsx`
- Modify: `entrypoints/dashboard/CollectionView.tsx`
- Modify: `entrypoints/dashboard/style.css`
- Create: `tests/cloze-editor.test.tsx`

**Interfaces:**
- Consumes: `tokenizeSentence` (Task 1), `blankedSentence`/`clozeAnswer` (Task 3), and the `create-cloze`/`delete-cloze` requests (Task 6).
- Produces: `ClozeEditor` with props `{ entry: SentenceEntry; onClozesChanged: (clozes: Cloze[]) => void }`.

- [ ] **Step 1: Write the failing cloze editor tests**

Create `tests/cloze-editor.test.tsx`:

```tsx
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ClozeEditor } from '../entrypoints/dashboard/ClozeEditor';
import type { SentenceEntry } from '../src/shared/model';

const entry: SentenceEntry = {
  kind: 'sentence',
  id: 'sentence-1',
  text: 'We take it into account.',
  note: '',
  tags: [],
  source: {
    sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
  },
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
};

beforeEach(() => fakeBrowser.reset());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ClozeEditor', () => {
  it('sends the selected contiguous token span', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, clozes: [] });
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'take' }));
    await user.click(screen.getByRole('button', { name: 'it' }));
    await user.click(screen.getByRole('button', { name: 'Add cloze' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'create-cloze', entryId: 'sentence-1', tokenStart: 1, tokenEnd: 3,
    });
  });

  it('replaces the selection when a non-adjacent token is clicked', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, clozes: [] });
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'We' }));
    await user.click(screen.getByRole('button', { name: 'account.' }));
    await user.click(screen.getByRole('button', { name: 'Add cloze' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'create-cloze', entryId: 'sentence-1', tokenStart: 4, tokenEnd: 5,
    });
  });

  it('deselects a single selected token and disables the add action', async () => {
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    const token = screen.getByRole('button', { name: 'take' });
    await user.click(token);
    const add = screen.getByRole('button', { name: 'Add cloze' }) as HTMLButtonElement;
    expect(add.disabled).toBe(false);

    await user.click(token);
    expect((screen.getByRole('button', { name: 'Add cloze' }) as HTMLButtonElement).disabled)
      .toBe(true);
  });

  it('reports a rejected span without clearing the selection', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValue({ ok: false, code: 'CLOZE_DUPLICATE' });
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'take' }));
    await user.click(screen.getByRole('button', { name: 'Add cloze' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('That cloze already exists on this sentence.');
  });

  it('lists existing clozes with their blanked preview and deletes one', async () => {
    const onClozesChanged = vi.fn();
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, clozes: [] });
    const withCloze: SentenceEntry = {
      ...entry,
      clozes: [{
        id: 'cloze-1', tokenStart: 1, tokenEnd: 3, createdAt: 5,
        review: {
          state: 'new', due: 5, stability: 0, difficulty: 0, elapsedDays: 0,
          scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0,
        },
      }],
    };
    const user = userEvent.setup();
    render(<ClozeEditor entry={withCloze} onClozesChanged={onClozesChanged} />);

    expect(screen.getByText('We [...] into account.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete cloze' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'delete-cloze', entryId: 'sentence-1', clozeId: 'cloze-1',
    });
    expect(onClozesChanged).toHaveBeenCalledWith([]);
  });
});
```

- [ ] **Step 2: Run the cloze editor tests to verify they fail**

Run: `npm test -- --run tests/cloze-editor.test.tsx`

Expected: FAIL, because `ClozeEditor` does not exist.

- [ ] **Step 3: Implement the cloze editor**

Create `entrypoints/dashboard/ClozeEditor.tsx`:

```tsx
import { useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { blankedSentence, clozeAnswer } from '../../src/lib/cloze';
import { tokenizeSentence } from '../../src/lib/tokenize';
import type { SentenceEntry } from '../../src/shared/model';
import type { Cloze, ClozeErrorCode, ClozeMutationResult } from '../../src/shared/review';

type Selection = { start: number; end: number };

function clozeErrorMessage(code: ClozeErrorCode): string {
  switch (code) {
    case 'ENTRY_NOT_FOUND':
      return 'That sentence is no longer available.';
    case 'ENTRY_NOT_WORD':
    case 'ENTRY_NOT_SENTENCE':
      return 'Clozes can only be added to a saved sentence.';
    case 'CLOZE_NOT_FOUND':
      return 'That cloze is no longer available.';
    case 'CLOZE_RANGE_INVALID':
      return 'Select one or more neighbouring words to blank.';
    case 'CLOZE_DUPLICATE':
      return 'That cloze already exists on this sentence.';
    case 'CLOZE_COVERS_SENTENCE':
      return 'Leave at least one word outside the blank.';
    case 'CLOZE_LIMIT_REACHED':
      return 'This sentence already has the maximum of ten clozes.';
  }
}

function nextSelection(current: Selection | null, index: number): Selection | null {
  if (!current) return { start: index, end: index + 1 };
  if (index === current.start && index + 1 === current.end) return null;
  if (index === current.end) return { start: current.start, end: index + 1 };
  if (index + 1 === current.start) return { start: index, end: current.end };
  if (index === current.start) return { start: index + 1, end: current.end };
  if (index + 1 === current.end) return { start: current.start, end: index };
  return { start: index, end: index + 1 };
}

export function ClozeEditor({
  entry,
  onClozesChanged,
}: {
  entry: SentenceEntry;
  onClozesChanged: (clozes: Cloze[]) => void;
}) {
  const tokens = useMemo(() => tokenizeSentence(entry.text), [entry.text]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const clozes = entry.clozes ?? [];

  const send = async (
    request: Record<string, unknown>,
    success: string,
    onDone: () => void,
  ) => {
    setError('');
    setNotice('');
    try {
      const result = await browser.runtime.sendMessage(request) as ClozeMutationResult;
      if (!result.ok) {
        setError(clozeErrorMessage(result.code));
        return;
      }
      onClozesChanged(result.clozes);
      setNotice(success);
      onDone();
    } catch {
      setError('Could not save that change.');
    }
  };

  return (
    <section className="cloze-editor" aria-labelledby="cloze-heading">
      <h3 id="cloze-heading">Clozes</h3>
      <p>Select neighbouring words to blank, then add the cloze.</p>
      <div className="cloze-tokens">
        {tokens.map((token, index) => {
          const selected = selection !== null
            && index >= selection.start && index < selection.end;
          return (
            <button
              key={index}
              type="button"
              aria-pressed={selected}
              className={selected ? 'selected' : ''}
              onClick={() => setSelection((current) => nextSelection(current, index))}
            >
              {token}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        disabled={selection === null}
        onClick={() => {
          if (!selection) return;
          void send(
            {
              type: 'create-cloze',
              entryId: entry.id,
              tokenStart: selection.start,
              tokenEnd: selection.end,
            },
            'Cloze added.',
            () => setSelection(null),
          );
        }}
      >
        Add cloze
      </button>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}
      {clozes.length === 0 ? <p>This sentence has no clozes yet.</p> : (
        <ul className="cloze-list">
          {clozes.map((cloze) => (
            <li key={cloze.id}>
              <p>{blankedSentence(tokens, cloze)}</p>
              <p className="cloze-answer">Answer: {clozeAnswer(tokens, cloze)}</p>
              <button
                type="button"
                onClick={() => void send(
                  { type: 'delete-cloze', entryId: entry.id, clozeId: cloze.id },
                  'Cloze deleted.',
                  () => undefined,
                )}
              >
                Delete cloze
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
```

- [ ] **Step 4: Render the editor for a selected sentence**

In `entrypoints/dashboard/CollectionView.tsx`, import `ClozeEditor` and render it directly after the `SourceList` for a sentence, mirroring how the dictionary section is gated to words:

```tsx
{selected.kind === 'sentence' && (
  <ClozeEditor
    entry={selected}
    onClozesChanged={(clozes) => setEntries((current) => current.map((entry) =>
      entry.id === selected.id && entry.kind === 'sentence'
        ? { ...entry, clozes }
        : entry,
    ))}
  />
)}
```

Add cloze styling to `entrypoints/dashboard/style.css`:

```css
.cloze-tokens {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  margin: 0.5rem 0;
}

.cloze-tokens button {
  background: #f6f8fa;
  border: 1px solid #d0d7de;
  border-radius: 4px;
  cursor: pointer;
  padding: 0.15rem 0.4rem;
}

.cloze-tokens button.selected {
  background: #0969da;
  border-color: #0969da;
  color: #ffffff;
}

.cloze-list {
  list-style: none;
  padding: 0;
}

.cloze-answer {
  color: #57606a;
  font-size: 0.9rem;
}
```

- [ ] **Step 5: Run cloze and dashboard verification**

Run: `npm test -- --run tests/cloze-editor.test.tsx tests/dashboard.test.tsx`

Expected: PASS. The existing dashboard tests must still pass, confirming a selected sentence gains the Clozes section without gaining dictionary actions.

- [ ] **Step 6: Commit**

```bash
git add entrypoints/dashboard tests/cloze-editor.test.tsx
git commit -m "feat: add cloze authoring to the dashboard"
```

---

## Task 9: Review session UI

**Files:**
- Create: `tests/review-view.test.tsx`
- Modify: `entrypoints/dashboard/ReviewView.tsx`
- Modify: `entrypoints/dashboard/style.css`

**Interfaces:**
- Consumes: `blankedSentence`/`clozeAnswer` (Task 3), the `list-review-queue` and `grade-card` requests (Task 6), and `reviewGrades` (Task 1).
- Produces: `ReviewView` with no props, replacing the Task 7 placeholder.

- [ ] **Step 1: Write the failing review session tests**

Create `tests/review-view.test.tsx`:

```tsx
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ReviewView } from '../entrypoints/dashboard/ReviewView';
import type { ReviewCard, ReviewQueue } from '../src/shared/review';

const card: ReviewCard = {
  state: 'new', due: 1, stability: 0, difficulty: 0, elapsedDays: 0,
  scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0,
};

const queue = (overrides: Partial<ReviewQueue> = {}): ReviewQueue => ({
  cards: [],
  dueCount: 0,
  newAdmitted: 0,
  newAllowanceRemaining: 20,
  nextDue: null,
  ...overrides,
});

const wordCard = {
  cardKind: 'word' as const,
  entryId: 'word-1',
  card,
  createdAt: 1,
  text: 'take into account',
  note: 'Remember this one.',
  occurrences: [],
};

const clozeCard = {
  cardKind: 'cloze' as const,
  entryId: 'sentence-1',
  clozeId: 'cloze-1',
  card,
  createdAt: 2,
  tokens: ['We', 'take', 'it', 'into', 'account.'],
  tokenStart: 1,
  tokenEnd: 3,
  note: '',
  source: {
    sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
  },
};

beforeEach(() => fakeBrowser.reset());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ReviewView', () => {
  it('reports an empty queue with the next due time', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValue(queue({ nextDue: Date.UTC(2026, 6, 29, 8, 0, 0) }));
    render(<ReviewView />);

    expect(await screen.findByText('Nothing is due right now.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Good' })).toBeNull();
  });

  it('says the daily new-card limit is reached when no allowance remains', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValue(queue({ newAllowanceRemaining: 0 }));
    render(<ReviewView />);

    expect(await screen.findByText('Daily new-card limit reached.')).toBeTruthy();
  });

  it('hides the answer until it is revealed, then grades the card', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(queue({ cards: [wordCard], newAdmitted: 1 }))
      .mockResolvedValueOnce({ ok: true, card: { ...card, state: 'learning' } });
    const user = userEvent.setup();
    render(<ReviewView />);

    expect(await screen.findByText('take into account')).toBeTruthy();
    expect(screen.queryByText('Remember this one.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Good' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.getByText('Remember this one.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Good' }));
    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: 'grade-card', entryId: 'word-1', grade: 'good',
    });
  });

  it('blanks a cloze span and reveals it, sending the cloze id when grading', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(queue({ cards: [clozeCard], newAdmitted: 1 }))
      .mockResolvedValueOnce({ ok: true, card });
    const user = userEvent.setup();
    render(<ReviewView />);

    expect(await screen.findByText('We [...] into account.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.getByText('take it')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Again' }));
    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: 'grade-card', entryId: 'sentence-1', clozeId: 'cloze-1', grade: 'again',
    });
  });

  it('filters the queue to one card kind without issuing a request', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValue(queue({ cards: [wordCard, clozeCard], newAdmitted: 2 }));
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);

    await user.selectOptions(screen.getByLabelText('Card type'), 'cloze');
    expect(await screen.findByText('We [...] into account.')).toBeTruthy();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('drops a card that no longer exists and reports it', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(queue({ cards: [wordCard], newAdmitted: 1 }))
      .mockResolvedValueOnce({ ok: false, code: 'ENTRY_NOT_FOUND' });
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Good' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('That card is no longer available.');
    expect(screen.queryByText('take into account')).toBeNull();
  });
});
```

- [ ] **Step 2: Run the review tests to verify they fail**

Run: `npm test -- --run tests/review-view.test.tsx`

Expected: FAIL, because `ReviewView` is still the Task 7 placeholder.

- [ ] **Step 3: Implement the review session**

Replace `entrypoints/dashboard/ReviewView.tsx`:

```tsx
import { useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { blankedSentence, clozeAnswer } from '../../src/lib/cloze';
import {
  reviewGrades,
  type CardKind,
  type GradeCardResult,
  type ReviewGrade,
  type ReviewQueue,
  type ReviewQueueCard,
} from '../../src/shared/review';

type KindFilter = 'all' | CardKind;

const gradeLabels: Record<ReviewGrade, string> = {
  again: 'Again',
  hard: 'Hard',
  good: 'Good',
  easy: 'Easy',
};

function cardKey(card: ReviewQueueCard): string {
  return card.cardKind === 'cloze' ? `cloze:${card.clozeId}` : `word:${card.entryId}`;
}

function ClozePrompt({ card, revealed }: { card: ReviewQueueCard & { cardKind: 'cloze' }; revealed: boolean }) {
  if (!revealed) {
    return <p className="review-prompt">{blankedSentence(card.tokens, card)}</p>;
  }

  const before = card.tokens.slice(0, card.tokenStart).join(' ');
  const after = card.tokens.slice(card.tokenEnd).join(' ');
  return (
    <p className="review-prompt">
      {before && <>{before} </>}
      <mark>{clozeAnswer(card.tokens, card)}</mark>
      {after && <> {after}</>}
    </p>
  );
}

export function ReviewView() {
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [filter, setFilter] = useState<KindFilter>('all');
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState('');
  const [grading, setGrading] = useState(false);

  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'list-review-queue' })
      .then((result: ReviewQueue) => setQueue(result))
      .catch(() => setError('Could not load the review queue.'));
  }, []);

  const visible = useMemo(
    () => (queue?.cards ?? []).filter(
      (card) => filter === 'all' || card.cardKind === filter,
    ),
    [queue, filter],
  );
  const current = visible[index] ?? null;

  const grade = async (value: ReviewGrade) => {
    if (!current || grading) return;

    setGrading(true);
    setError('');
    try {
      const result = await browser.runtime.sendMessage({
        type: 'grade-card',
        entryId: current.entryId,
        ...(current.cardKind === 'cloze' ? { clozeId: current.clozeId } : {}),
        grade: value,
      }) as GradeCardResult;

      setRevealed(false);
      if (!result.ok) {
        setError('That card is no longer available.');
        const key = cardKey(current);
        setQueue((value) => value === null ? value : {
          ...value,
          cards: value.cards.filter((card) => cardKey(card) !== key),
        });
        return;
      }
      setIndex((value) => value + 1);
    } catch {
      setError('Could not save that grade.');
    } finally {
      setGrading(false);
    }
  };

  return (
    <section className="review-view" aria-label="Review">
      <div className="review-controls">
        <label>
          Card type
          <select
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as KindFilter);
              setIndex(0);
              setRevealed(false);
              setError('');
            }}
          >
            <option value="all">All cards</option>
            <option value="word">Words</option>
            <option value="cloze">Clozes</option>
          </select>
        </label>
        {queue && (
          <p className="review-counts">
            {queue.dueCount} due · {queue.newAdmitted} new in this session ·
            {' '}{queue.newAllowanceRemaining} new still allowed today
          </p>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {current ? (
        <article className="review-card">
          <p className="review-card-kind">
            {current.cardKind === 'word' ? 'Word or phrase' : 'Sentence cloze'}
          </p>
          {current.cardKind === 'word' ? (
            <p className="review-prompt">{current.text}</p>
          ) : (
            <ClozePrompt card={current} revealed={revealed} />
          )}
          {revealed ? (
            <>
              {current.cardKind === 'word' && (
                <>
                  {current.note && <p>{current.note}</p>}
                  {current.occurrences[0]?.surrounding && (
                    <blockquote>{current.occurrences[0].surrounding}</blockquote>
                  )}
                </>
              )}
              {current.cardKind === 'cloze' && current.source.surrounding && (
                <blockquote>{current.source.surrounding}</blockquote>
              )}
              <div className="review-grades">
                {reviewGrades.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => void grade(value)}
                    disabled={grading}
                  >
                    {gradeLabels[value]}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <button type="button" onClick={() => setRevealed(true)}>Show answer</button>
          )}
        </article>
      ) : (
        <div className="review-empty">
          <p>
            {queue !== null && queue.newAllowanceRemaining === 0 && queue.cards.length === 0
              ? 'Daily new-card limit reached.'
              : 'Nothing is due right now.'}
          </p>
          {queue?.nextDue != null && (
            <p>
              Next card is due{' '}
              <time dateTime={new Date(queue.nextDue).toISOString()}>
                {new Date(queue.nextDue).toLocaleString()}
              </time>
              .
            </p>
          )}
        </div>
      )}
    </section>
  );
}
```

The `grading` guard matters: `grade` is async and closes over `current`, so
without it a double-click sends two `grade-card` requests for the same card and
advances the index twice, silently skipping the next due card.

Word cards deliberately have no fixed back side: LexiViet cannot guarantee a Vietnamese gloss without an imported dictionary, so revealing shows the learner's note and source context.

Add review styling to `entrypoints/dashboard/style.css`:

```css
.review-controls {
  align-items: baseline;
  display: flex;
  gap: 1rem;
  justify-content: space-between;
}

.review-counts {
  color: #57606a;
  font-size: 0.9rem;
}

.review-card {
  border: 1px solid #d0d7de;
  border-radius: 6px;
  padding: 1rem;
}

.review-card-kind {
  color: #57606a;
  font-size: 0.8rem;
  text-transform: uppercase;
}

.review-prompt {
  font-size: 1.3rem;
  line-height: 1.5;
}

.review-grades {
  display: flex;
  gap: 0.5rem;
}
```

- [ ] **Step 4: Run the review verification**

Run: `npm test -- --run tests/review-view.test.tsx`

Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add entrypoints/dashboard tests/review-view.test.tsx
git commit -m "feat: add the review session view"
```

---

## Task 10: Statistics view, settings, and release verification

**Files:**
- Create: `tests/statistics-view.test.tsx`
- Modify: `entrypoints/dashboard/StatisticsView.tsx`
- Modify: `entrypoints/dashboard/style.css`
- Modify: `README.md`

**Interfaces:**
- Consumes: the `review-stats`, `review-settings`, and `update-review-settings` requests (Task 6).
- Produces: `StatisticsView` with no props, replacing the Task 7 placeholder.

- [ ] **Step 1: Write the failing statistics tests**

Create `tests/statistics-view.test.tsx`:

```tsx
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { StatisticsView } from '../entrypoints/dashboard/StatisticsView';
import type { ReviewStatistics } from '../src/shared/review';

const stats = (overrides: Partial<ReviewStatistics> = {}): ReviewStatistics => ({
  dueNow: 4,
  forecast: Array.from({ length: 7 }, (_, index) => ({ day: index, count: index })),
  words: { new: 3, learning: 1, review: 6, relearning: 0 },
  clozes: { new: 2, learning: 0, review: 1, relearning: 1 },
  reviewsPerDay: Array.from({ length: 30 }, (_, index) => ({ day: index, count: 1 })),
  passRate: 0.75,
  reviewsInWindow: 40,
  streakDays: 5,
  retainedReviews: 40,
  trimmed: false,
  ...overrides,
});

beforeEach(() => fakeBrowser.reset());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('StatisticsView', () => {
  it('reports due load, state counts, pass rate, and streak', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats())
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect((await screen.findByLabelText('Due now')).textContent).toBe('4');
    expect(screen.getByLabelText('Pass rate').textContent).toBe('75%');
    expect(screen.getByLabelText('Current streak').textContent).toBe('5 days');
    expect(screen.getByLabelText('Words in review').textContent).toBe('6');
    expect(screen.getByLabelText('Clozes relearning').textContent).toBe('1');
  });

  it('shows a dash for pass rate when the window holds no reviews', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats({ passRate: null, reviewsInWindow: 0 }))
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect((await screen.findByLabelText('Pass rate')).textContent).toBe('—');
  });

  it('warns that a trimmed log is not a lifetime total', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats({ trimmed: true, retainedReviews: 10_000 }))
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect(await screen.findByText(
      'Older reviews have been trimmed, so this is not a lifetime total.',
    )).toBeTruthy();
  });

  it('saves a valid daily new limit', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats())
      .mockResolvedValueOnce({ dailyNewLimit: 20 })
      .mockResolvedValueOnce({ ok: true, settings: { dailyNewLimit: 8 } });
    const user = userEvent.setup();
    render(<StatisticsView />);

    const input = await screen.findByLabelText('Daily new-card limit');
    await user.clear(input);
    await user.type(input, '8');
    await user.click(screen.getByRole('button', { name: 'Save limit' }));

    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: 'update-review-settings', dailyNewLimit: 8,
    });
    expect((await screen.findByRole('status')).textContent)
      .toContain('Daily new-card limit saved.');
  });

  it('reports a rejected daily new limit', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats())
      .mockResolvedValueOnce({ dailyNewLimit: 20 })
      .mockResolvedValueOnce({ ok: false, code: 'INVALID_SETTING' });
    const user = userEvent.setup();
    render(<StatisticsView />);

    const input = await screen.findByLabelText('Daily new-card limit');
    await user.clear(input);
    await user.type(input, '900');
    await user.click(screen.getByRole('button', { name: 'Save limit' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Enter a whole number between 0 and 500.');
  });
});
```

- [ ] **Step 2: Run the statistics tests to verify they fail**

Run: `npm test -- --run tests/statistics-view.test.tsx`

Expected: FAIL, because `StatisticsView` is still the Task 7 placeholder.

- [ ] **Step 3: Implement the statistics view**

Replace `entrypoints/dashboard/StatisticsView.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type {
  CardStateCounts,
  ReviewSettings,
  ReviewSettingsResult,
  ReviewStatistics,
} from '../../src/shared/review';

const stateOrder: Array<keyof CardStateCounts> = ['new', 'learning', 'review', 'relearning'];
const stateLabels: Record<keyof CardStateCounts, string> = {
  new: 'new',
  learning: 'learning',
  review: 'in review',
  relearning: 'relearning',
};

function isReviewStatistics(value: unknown): value is ReviewStatistics {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;

  const candidate = value as ReviewStatistics;
  const numericKeys: Array<keyof ReviewStatistics> = [
    'dueNow', 'reviewsInWindow', 'streakDays', 'retainedReviews',
  ];
  return Array.isArray(candidate.forecast)
    && Array.isArray(candidate.reviewsPerDay)
    && typeof candidate.words === 'object' && candidate.words !== null
    && typeof candidate.clozes === 'object' && candidate.clozes !== null
    && numericKeys.every((key) => typeof candidate[key] === 'number')
    && typeof candidate.trimmed === 'boolean'
    && (candidate.passRate === null || typeof candidate.passRate === 'number');
}

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="metric">
      <dt>{label}</dt>
      <dd aria-label={label}>{children}</dd>
    </div>
  );
}

function StateCounts({ title, counts }: { title: string; counts: CardStateCounts }) {
  return (
    <dl className="state-counts">
      {stateOrder.map((state) => (
        <div key={state}>
          <dt>{`${title} ${stateLabels[state]}`}</dt>
          <dd aria-label={`${title} ${stateLabels[state]}`}>{counts[state]}</dd>
        </div>
      ))}
    </dl>
  );
}

export function StatisticsView() {
  const [stats, setStats] = useState<ReviewStatistics | null>(null);
  const [limit, setLimit] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'review-stats' })
      .then((result: unknown) => {
        if (isReviewStatistics(result)) setStats(result);
        else setError('Could not load study statistics.');
      })
      .catch(() => setError('Could not load study statistics.'));
    void browser.runtime.sendMessage({ type: 'review-settings' })
      .then((result: ReviewSettings) => setLimit(String(result.dailyNewLimit)))
      .catch(() => setError('Could not load review settings.'));
  }, []);

  const saveLimit = async () => {
    setError('');
    setNotice('');
    if (limit.trim() === '') {
      setError('Enter a whole number between 0 and 500.');
      return;
    }

    try {
      const result = await browser.runtime.sendMessage({
        type: 'update-review-settings', dailyNewLimit: Number(limit),
      }) as ReviewSettingsResult;
      if (!result.ok) {
        setError('Enter a whole number between 0 and 500.');
        return;
      }
      setLimit(String(result.settings.dailyNewLimit));
      setNotice('Daily new-card limit saved.');
    } catch {
      setError('Could not save the daily new-card limit.');
    }
  };

  return (
    <section className="statistics-view" aria-label="Statistics">
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}
      {stats && (
        <>
          <dl className="metrics">
            <Metric label="Due now">{stats.dueNow}</Metric>
            <Metric label="Due in the next 7 days">
              {stats.forecast.reduce((total, day) => total + day.count, 0)}
            </Metric>
            <Metric label="Pass rate">
              {stats.passRate === null ? '—' : `${Math.round(stats.passRate * 100)}%`}
            </Metric>
            <Metric label="Current streak">{`${stats.streakDays} days`}</Metric>
            <Metric label="Reviews in the last 30 days">{stats.reviewsInWindow}</Metric>
            <Metric label="Retained review records">{stats.retainedReviews}</Metric>
          </dl>
          {stats.trimmed && (
            <p>Older reviews have been trimmed, so this is not a lifetime total.</p>
          )}
          <h3>Cards by state</h3>
          <StateCounts title="Words" counts={stats.words} />
          <StateCounts title="Clozes" counts={stats.clozes} />
          <h3>Due forecast</h3>
          <ul className="day-counts">
            {stats.forecast.map((day) => (
              <li key={day.day}>
                {new Date(day.day).toLocaleDateString()}: {day.count}
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>Review settings</h3>
      <label>
        Daily new-card limit
        <input
          type="number"
          min={0}
          max={500}
          step={1}
          value={limit}
          onChange={(event) => setLimit(event.target.value)}
        />
      </label>
      <button type="button" onClick={() => void saveLimit()}>Save limit</button>
    </section>
  );
}
```

`isReviewStatistics` is required, not defensive garnish: `tests/dashboard.test.tsx`
mocks `sendMessage` with a blanket `mockResolvedValue([])`, so mounting this view
from the tab test resolves `review-stats` to `[]`, which is truthy and would crash
`stats.forecast.reduce`. A guard failure must route to the same error string the
`.catch` path uses rather than silently rendering an empty panel. Likewise the
blank-limit check must test the raw string, not the parsed number, because a
deliberately typed `0` is a legitimate value meaning "introduce no new cards".

Note the `aria-label` on each `<dd>`: it is what lets a test read one metric without matching a bare number elsewhere on the page.

Add statistics styling to `entrypoints/dashboard/style.css`:

```css
.metrics,
.state-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  margin: 0 0 1rem;
}

.metrics dt,
.state-counts dt {
  color: #57606a;
  font-size: 0.8rem;
}

.metrics dd,
.state-counts dd {
  font-size: 1.4rem;
  margin: 0;
}

.day-counts {
  list-style: none;
  padding: 0;
}
```

- [ ] **Step 4: Verify the README's Phase 3 documentation matches what shipped**

`README.md` already contains `## Phase 3 scope` and `## Phase 3 manual verification`
sections, plus `AGENTS.md` architecture invariants. They were written ahead of this
task, so your job is to check them against the code that now exists, not to append
new sections.

Do all three:

1. Walk the numbered steps under `## Phase 3 manual verification` against the
   actual dashboard you just finished. Every control name it quotes (`Show answer`,
   `Add cloze`, `Delete cloze`, `Look up dictionary`, `Play pronunciation`,
   `Use default dictionary`, `Save limit`, the `Collection`/`Review`/`Statistics`
   tab labels, and the `[...]` blank marker) must match the strings actually
   rendered. Fix any drift in the README, not in the UI, unless the UI string is
   the one that is wrong.
2. Delete the `> **Status: in progress on this branch.**` blockquote at the top of
   `## Phase 3 scope`. Phase 3 is complete once this task passes, so that banner
   becomes false and must go.
3. Confirm `AGENTS.md`'s "Where things live" table lists every module Phase 3
   actually created, and that its permission array matches `wxt.config.ts`.

Report any drift you found and fixed as part of your report.

- [ ] **Step 5: Run the full release verification**

Run:

```bash
npm test -- --run tests/statistics-view.test.tsx
npm run typecheck
npm run test:run
npm run build
```

Expected: all four commands pass. Confirm the built manifest at
`.output/chrome-mv3/manifest.json` lists exactly `activeTab`, `contextMenus`,
`scripting`, `storage`, and `tts`, and contains no `host_permissions` key:

```bash
node -e "const m=require('./.output/chrome-mv3/manifest.json'); const p=m.permissions.slice().sort().join(','); if (p !== 'activeTab,contextMenus,scripting,storage,tts' || m.host_permissions) { console.error('unexpected permissions', m.permissions, m.host_permissions); process.exit(1) } console.log('permissions ok')"
```

Expected: `permissions ok`.

- [ ] **Step 6: Commit**

```bash
git add entrypoints/dashboard README.md tests/statistics-view.test.tsx
git commit -m "feat: add study statistics and review settings"
```

---

## Plan self-review

- **Spec coverage.** Dependency and `srs.ts` ownership: Task 2. Data model and optional entry fields: Tasks 1 and 5. Tokenization: Task 1. Cloze authoring, validation, and the ten-cloze cap: Tasks 3, 5, 6, 8. Queue composition, ordering, archived exclusion, and the daily new limit: Tasks 4 and 6. Review session reveal-then-grade: Task 9. Statistics including the trimmed flag and streak: Tasks 4 and 10. Log cap and `previousState`: Task 5. Dashboard split: Task 7. Error codes: Tasks 3, 5, 6, 8, 9, 10. Permissions unchanged: Task 6. Final `typecheck`/`test:run`/`build`: Task 10.
- **Deliberate spec refinements.** Two, both recorded above: `cloze.ts` is a fifth lib module so cloze geometry is not folded into an unrelated file, and the queue field is named `newAllowanceRemaining` rather than "new cards still available today" because it counts remaining *allowance*, which is what the empty-queue message needs to distinguish "limit reached" from "nothing due".
- **Placeholder scan.** No TBD, TODO, or "handle errors appropriately" steps remain. Every code step shows complete code. The Task 7 `ReviewView`/`StatisticsView` placeholders are explicit, minimal, compile, and are replaced in named later tasks, so they are sequencing, not deferred work.
- **Type consistency.** `ReviewCard`, `Cloze`, `ReviewLogRecord`, `ReviewSettings`, `ReviewQueue`, `ReviewQueueCard`, `CardStateCounts`, `DayCount`, and `ReviewStatistics` are declared once in Task 1 and used unchanged afterwards. Function names are stable across tasks: `tokenizeSentence`, `newCard`, `isReviewCard`, `ensureReviewCard`, `gradeCard`, `clozeAnswer`, `blankedSentence`, `validateClozeRange`, `buildCloze`, `localDayStart`, `buildReviewQueue`, `deriveStatistics`, `listReviewLog`, `getReviewSettings`, `saveReviewSettings`, `addCloze`, `removeCloze`, `gradeEntryCard`. Request names match between `ReviewRuntimeRequest` (Task 1), the background switch (Task 6), and every UI caller (Tasks 8–10).
- **Verified against the real library.** `ts-fsrs@5.4.1` was probed before writing: `enable_fuzz` already defaults to `false` so tests are deterministic; a plain serializable object is accepted as `CardInput`; and grading a new card yields 1 minute, 6 minutes, 10 minutes, and 8 days for Again/Hard/Good/Easy, which is what makes the strictly-increasing assertion in Task 2 safe.

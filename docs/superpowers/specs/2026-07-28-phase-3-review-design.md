# LexiViet Phase 3: Review and study statistics design

## Purpose

Phase 3 turns the Phase 1 collection into a study system. Captured words and
phrases become spaced-repetition cards. Parked sentences can receive validated
clozes, and each cloze becomes its own card. A single review view presents due
cards, and a statistics view reports scheduling load and recent study history.

The phase remains local-first. It adds no network code, no host permission, and
no new manifest permission. Scheduling is computed in the browser from locally
stored data.

## Scope

- Schedule words, phrases, and clozes with FSRS through a single owning module.
- Author clozes on a parked sentence by selecting a contiguous run of its
  tokens.
- Review due cards in one mixed queue with an optional card-kind filter and a
  configurable daily new-card limit.
- Grade a revealed card as Again, Hard, Good, or Easy.
- Record a bounded review log and derive study statistics from it.
- Split the dashboard into a tabbed shell so Collection, Review, and Statistics
  are separate components.

## Non-goals

- Reverse Vietnamese-to-English cards.
- Typed answer checking or any machine-graded answer.
- FSRS parameter optimization from the review log.
- Undo of a grade, or persistence of a partially completed session.
- Review notifications, alarms, or a due-count badge.
- Sentence text editing, clozes on word entries, and dictionary lookup or
  pronunciation on sentence entries.
- Translation, AI, export, backup, and sync.

## Constraints

- `src/lib/entry-store.ts` remains the sole module that accesses
  `chrome.storage.local`; only background request handlers initiate persisted
  writes, and every read-modify-write passes through the existing serialized
  `enqueue` tail.
- `src/lib/srs.ts` is the sole owner of FSRS scheduling and review-state
  migration. No other module imports `ts-fsrs`.
- Source English, notes, tags, timestamps, occurrences, and all Phase 2
  dictionary data remain unchanged by any Phase 3 operation.
- Phase 3 adds no manifest permission. The permission array stays
  `['activeTab', 'contextMenus', 'scripting', 'storage', 'tts']`.
- All Phase 3 visible strings are English.
- Phase 3 does not add sentence text editing. This invariant is what makes
  token-index cloze storage safe.
- Scheduling, queue assembly, and statistics are pure functions that receive
  the current time as a `now: number` parameter. Only background handlers read
  the clock.

## Dependency: ts-fsrs

Phase 3 adds one runtime dependency, `ts-fsrs`, pinned to `^5.4.1` (MIT). It is
a pure TypeScript implementation of FSRS with no network access and no platform
dependency, so it does not weaken the local-first guarantee.

`src/lib/srs.ts` is the only importer. It uses `createEmptyCard(now)` for a new
card and `fsrs().next(card, now, rating)` to grade one. The library's `Card`
type uses snake_case fields, `Date` values, and a numeric `State` enum, none of
which survive `chrome.storage.local` JSON serialization intact. Its `CardInput`
type accepts `due` and `last_review` as epoch numbers and `state` as a state
name, so LexiViet's persisted shape can be passed in directly; `srs.ts` maps
field names in both directions and normalizes the returned `Card` back to the
persisted shape.

The library's `elapsed_days` field is deprecated and is removed in ts-fsrs
6.0.0. It stays in the persisted card because `CardInput` requires it in the 5.x
line, but it is scheduler-owned state: no LexiViet code reads it for a product
decision. A future major upgrade drops the field through `srs.ts` alone.

## Data owned in Phase 3

Review state is stored as optional fields on existing entries, matching the
Phase 1 migration model and the Phase 5 assumption that clozes are optional
entry annotations. Because a card belongs to its entry, archiving an entry
suspends its cards with no cross-collection references to reconcile, and a
single `entries` read assembles the whole queue.

```ts
type ReviewGrade = 'again' | 'hard' | 'good' | 'easy';
type CardState = 'new' | 'learning' | 'review' | 'relearning';
type CardKind = 'word' | 'cloze';

interface ReviewCard {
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

interface Cloze {
  id: string;
  tokenStart: number;
  tokenEnd: number;
  createdAt: number;
  review: ReviewCard;
}
```

`WordEntry` gains `review?: ReviewCard`. `SentenceEntry` gains
`clozes?: Cloze[]`. All timestamps are epoch milliseconds.

`tokenStart` is inclusive and `tokenEnd` is exclusive, both indexing
`tokenizeSentence(entry.text)`. A cloze stores indexes rather than text so a
token repeated in one sentence is never ambiguous and validation is a bounds
check.

A word entry's card is materialized lazily: an entry saved in Phase 1 or Phase 2
with no `review` field is treated as a new card during queue assembly, and only
its first grade persists the field. Phase 3 performs no bulk rewrite of stored
entries.

Two new storage keys are added, both owned by the entry store:

```ts
interface ReviewLogRecord {
  entryId: string;
  clozeId?: string;
  cardKind: CardKind;
  grade: ReviewGrade;
  reviewedAt: number;
  previousState: CardState;
  elapsedDays: number;
  scheduledDays: number;
}

interface ReviewSettings {
  dailyNewLimit: number;
}
```

`reviewLog` is append-only and capped at the newest 10,000 records; older
records are trimmed on write. It stores `previousState`, the state before the
grade was applied, because that value is what makes both the daily new-card
count and the pass rate computable. `reviewSettings` defaults to
`{ dailyNewLimit: 20 }`.

## Module boundaries

| Module | Responsibility |
| --- | --- |
| `src/shared/review.ts` | Card, cloze, log, settings, queue, statistics, and runtime request/result types. |
| `src/lib/srs.ts` | Sole FSRS owner: new cards, grading, persisted/library conversion, and review-state repair. |
| `src/lib/tokenize.ts` | Deterministic sentence tokenization shared by authoring, validation, and rendering. |
| `src/lib/review-queue.ts` | Pure queue assembly, daily new-card accounting, and statistics derivation. |
| `src/lib/entry-store.ts` | Serialized cloze mutation, card persistence, log append and trim, and settings read/write. |
| `entrypoints/background.ts` | Typed review, cloze, statistics, and settings request routing. |

## Tokenization

`tokenizeSentence(text: string): string[]` trims the text and splits it on runs
of whitespace. Each token is preserved verbatim, including punctuation and
casing; no normalization, stemming, or punctuation stripping occurs. An empty or
whitespace-only sentence yields an empty array.

Tokenization is used to author a cloze, validate its range, and render both the
authoring control and the review prompt. Because it is deterministic and
sentence text is immutable in Phase 3, a stored token index always resolves to
the same token.

## Cloze authoring

The sentence detail in the Collection view gains a Clozes section. Word entries
never show it.

The section renders each token of the selected sentence as a toggle button. The
selection must remain a contiguous run: clicking a token that would break
contiguity replaces the selection with that token alone. An `Add cloze` action
is enabled only for a non-empty selection and sends
`{ type: 'create-cloze', entryId, tokenStart, tokenEnd }`.

The background rejects a request unless all of the following hold:

- the entry exists and is a `SentenceEntry`;
- `0 <= tokenStart < tokenEnd <= tokenCount`;
- the span is not identical to an existing cloze's span on that sentence;
- the span does not cover every token, because a cloze that blanks the whole
  sentence tests nothing;
- the sentence has fewer than ten clozes.

Overlapping but non-identical spans are allowed. They produce independent cards,
and forbidding overlap would reject legitimate authoring for no benefit.

An accepted cloze is appended to the sentence with a generated id, the current
timestamp, and a fresh new card. The sentence's text, note, tags, and source are
unchanged.

Each existing cloze is listed with its blanked preview and a `Delete cloze`
action sending `{ type: 'delete-cloze', entryId, clozeId }`. Deleting a cloze
removes its card and all future scheduling but leaves its review log records in
place, so historical statistics stay truthful. Live-card panels read only
existing cards, so they remain consistent with what can still be reviewed.

## Review queue

`{ type: 'list-review-queue' }` asks the background to assemble the queue from
entries, the review log, and settings at `now = Date.now()`.

Candidates are every non-archived word entry, whose card is `entry.review` or a
new card when that field is absent, and every cloze on every non-archived
sentence entry. Archived entries contribute nothing, so archiving suspends
cards and restoring resumes them.

A card whose state is not `new` is due when `card.due <= now`. New cards are
admitted up to `max(0, dailyNewLimit - newIntroducedToday)`, where
`newIntroducedToday` counts review log records whose `previousState` is `new`
and whose `reviewedAt` is at or after local midnight for `now`.

Ordering is deterministic and never shuffled: due cards first by ascending
`due`, so the most overdue card leads, then admitted new cards. Within each
group, ties break by ascending creation timestamp and then by ascending
identifier. A word card's creation timestamp and identifier are its entry's
`createdAt` and `id`; a cloze card's are the cloze's own `createdAt` and `id`.

The response carries the ordered cards and the counts needed by the view: cards
due now, new cards admitted to this queue, and new cards still available today.
Each queue card carries its `entryId`, optional `clozeId`, `cardKind`, its
`ReviewCard`, and the data its prompt needs — as plain values, never as a
reference into the stored `Entry`. A word card carries the entry text, note, and
the `surrounding` context of its first occurrence. A cloze card carries the
sentence tokens, the blanked span, the sentence note, and the sentence's own
`surrounding` context.

New cards are rate-limited by `dailyNewLimit`; the due side is bounded by
`dueSessionLimit`, at 200 cards per response. `dueCount` still reports every due
card, so a learner with a large backlog sees the true total and works through it
in batches as each session drains.

The card-kind filter (`all`, `words`, or `clozes`) is applied by the view to the
returned queue, so changing it is instant and issues no request.

## Review session

A card is presented as a prompt, then revealed, then graded.

A cloze prompt renders the sentence with its span replaced by the literal blank
marker `[...]`, joining tokens with single spaces. Revealing renders the full
sentence with the span emphasized.

A word prompt renders the entry text. Revealing shows the entry's note and
source context, and offers the existing Phase 2 `Look up dictionary` and
`Play pronunciation` actions, which already take an entry id. LexiViet cannot
guarantee a Vietnamese gloss without an imported dictionary, so a word card's
answer is its context plus optional lookup rather than a fixed back side.

The four grade actions send
`{ type: 'grade-card', entryId, clozeId?, grade }`. The background loads the
entry and authorizes it: with no `clozeId` the entry must be a `WordEntry`,
rejected as `ENTRY_NOT_WORD` otherwise; with a `clozeId` the entry must be a
`SentenceEntry`, rejected as `ENTRY_NOT_SENTENCE` otherwise, and must contain
that cloze, rejected as `CLOZE_NOT_FOUND` otherwise. It then materializes the
card through
`srs.ts`, grades it, writes the updated card back onto the entry, appends a log
record, and trims the log, all inside one serialized queue operation. A grade
therefore cannot lose a concurrent capture or edit. The response returns the
updated card and its next due time.

Session position, reveal state, and filter selection live in component state
only. Reloading the dashboard restarts the session; no partial session is
persisted. When the queue is exhausted or empty, the view reports the next due
time and how many new cards remain available today. Because every one of those
numbers is derived at the moment the queue is built, grading the last card
refetches the queue rather than advancing past it: a card just graded `Again` is
due within a minute, and a `nextDue` computed at mount cannot know that. The
refetch also admits cards that came due during a long session and drops entries
archived elsewhere in the dashboard. A malformed queue response is reported and
discarded rather than stored, since the exhausted view reads its counters
directly. If a grade fails because the
entry or cloze was removed in another surface, the card is dropped from the
session and recoverable feedback is shown.

## Statistics

`{ type: 'review-stats' }` returns values derived by pure functions from
entries, the log, and `now`. No aggregate is stored.

- Cards due now, and a seven-day forecast bucketed by local day.
- Cards by state (`new`, `learning`, `review`, `relearning`), split into word
  and cloze counts.
- Reviews per local day over the last thirty days, rendered as a bar per day,
  and the pass rate over that window, where a pass is any grade other than
  `again`.
- The current streak: the number of consecutive local days, counting back from
  today, on which at least one review was recorded. The streak is zero when no
  review was recorded today.
- The number of retained review records, together with a flag indicating the log
  has been trimmed, so a capped log is never presented as a lifetime total.

The Statistics view also edits the daily new-card limit through
`{ type: 'update-review-settings', dailyNewLimit }`. The background accepts an
integer between 0 and 500 inclusive and rejects anything else without writing.

## Dashboard structure

`entrypoints/dashboard/App.tsx` currently holds entry filtering, entry detail,
and the entire Phase 2 dictionary surface in one file. Phase 3 adds review,
cloze authoring, and statistics, which that file cannot absorb.

The dashboard becomes a tabbed shell with Collection, Review, and Statistics
tabs, and its existing markup moves unchanged into focused components:
`CollectionView` for filters, list, and detail; `DictionaryPanel` for the
dictionary status, import, and restore controls; `ClozeEditor` for token
selection and the cloze list; `ReviewView` for the session; and
`StatisticsView` for statistics and the new-card limit. The move changes no
behavior, and the existing dashboard tests continuing to pass is the evidence
for that.

## Error handling

Phase 3 adds these recoverable codes alongside the existing `ENTRY_NOT_FOUND`
and `ENTRY_NOT_WORD`: `ENTRY_NOT_SENTENCE`, `CLOZE_NOT_FOUND`,
`CLOZE_RANGE_INVALID`, `CLOZE_DUPLICATE`, `CLOZE_COVERS_SENTENCE`,
`CLOZE_LIMIT_REACHED`, and `INVALID_SETTING`.

Every rejected request writes nothing and leaves the entry, its cards, the log,
and settings unchanged. Each failure surfaces as concise English feedback rather
than a crash.

A persisted `ReviewCard` that is structurally invalid, whether hand-edited or
written by a future format, is repaired by `srs.ts` to a fresh new card instead
of throwing. This is the review-state migration responsibility the phased design
assigns to that module. Repair never alters source text, notes, tags, or
occurrences. A missing or malformed `reviewSettings` record falls back to the
default limit, and a missing or malformed `reviewLog` is treated as empty.

An empty queue, a sentence with no clozes, and a statistics view with no review
history are normal states, not errors.

## Testing and acceptance criteria

Unit tests cover `srs.ts` for new-card shape, strictly increasing intervals
across Again, Hard, Good, and Easy, persisted/library conversion round-trips,
state transitions through learning and relearning, and malformed-card repair;
`tokenize.ts` for whitespace collapsing, verbatim punctuation, and index
stability; and `review-queue.ts` for ordering, overdue precedence, archived
exclusion, daily new-card accounting across a local midnight boundary,
statistics derivation, streak calculation, and the trimmed-log flag.

Entry-store tests cover cloze creation and deletion, card persistence, log
append and cap trimming, settings read and write, and serialization of a grade
against a concurrent capture. Background tests cover every new request together
with its rejection paths, including word/sentence authorization and each cloze
validation failure. Component tests cover token selection contiguity, cloze
creation and deletion, the reveal-then-grade flow for both card kinds, the
card-kind filter, the empty-queue state, statistics rendering, and new-limit
validation. Configuration tests assert the permission array is unchanged and no
network-related permission is introduced.

Phase 3 is accepted when a captured word becomes a schedulable card without a
migration rewrite; a parked sentence accepts and rejects clozes according to the
documented validation; one mixed queue presents due and rate-limited new cards
in deterministic order; each of the four grades reschedules through `srs.ts`
alone and appends a bounded log record; statistics report due load, state
distribution, recent history, and streak without stored aggregates; archiving
suspends and restoring resumes a card; every failure path is recoverable and
leaves stored data intact; and `npm run typecheck`, `npm run test:run`, and
`npm run build` pass.

## Recorded decisions and limits

Each item below is a deliberate choice that a reader could otherwise mistake for
an oversight. They were surfaced by the Phase 3 review and are recorded here so
the next contributor does not have to rediscover them.

**No review write touches `entry.updatedAt`.** The constraints hold notes, tags,
timestamps, and occurrences unchanged by any Phase 3 operation, so `addCloze`,
`removeCloze`, and `gradeEntryCard` all leave `updatedAt` alone and `patchEntry`
remains its only writer. Grading a card must not reorder a recently-edited view.
The consequence to know: adding or deleting a cloze will not surface its
sentence in any list that sorts on `updatedAt`.

**The two derived-read requests read outside the mutation queue.**
`list-review-queue` and `review-stats` read entries, the log, and settings
without entering the entry store's `enqueue` tail, so a grade landing mid-read
can pair pre-grade entries with a post-grade log. `Promise.all` narrows the
window and the outcome is bounded: both requests are read-only and re-issued on
every call, so the worst case is briefly showing a just-graded card as still new.
It cannot corrupt the daily new-card allowance, because a second grade re-reads
storage inside the queue and logs the state it actually finds. This is not a
correctness defect and does not need a serialized read path.

**`CLOZE_DUPLICATE` outranks `CLOZE_LIMIT_REACHED`.** When a sentence is at its
ten-cloze cap and the requested span duplicates an existing one, both conditions
are true. Duplicate wins because it is the more specific diagnosis: it tells the
learner the exact blank already exists rather than sending them to prune clozes.

**The review log shares a storage quota with the imported dictionary.** The log
caps at 10,000 records of roughly 170 bytes, about 1.7 MB, in a
`chrome.storage.local` quota that an imported dictionary can dominate. The
extension does not request `unlimitedStorage`. The failure mode is atomic:
`gradeEntryCard` writes `entries` and `reviewLog` in one `set`, so a quota
rejection aborts the whole grade and surfaces as "Could not save that grade."
There is no state where a card advanced without its log record. A learner who
hits this frees space by importing a smaller dictionary.

**Queue cards are value snapshots.** Every field on a queue card is a plain
value, so a card cannot be used to write through to a stored entry, and the
message payload stays small on a large backlog. This is why a word card carries
one `surrounding` string rather than its full occurrence list.

**`getReviewSettings` returns a copy.** The fallback hands back a copy of
`defaultReviewSettings`, never the shared object, so a caller that mutates what
it is given cannot corrupt the default for later callers.

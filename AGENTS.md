# LexiViet contributor rules

LexiViet is a local-first Chrome Manifest V3 extension (WXT + React + TypeScript)
that helps Vietnamese speakers learn English while reading the web. It captures
English words, phrases, and sentences with their source context, explains them in
Vietnamese from an imported dictionary, and schedules recall with FSRS.

Before handoff, run:

```bash
npm run typecheck
npm run test:run
npm run build
```

## Architecture invariants

These are not style preferences. Breaking one is a defect.

- **`src/lib/entry-store.ts` is the only module that touches
  `chrome.storage.local`.** Every persisted write starts at a background request
  handler and passes through the store's private `enqueue` tail, which serializes
  read-modify-write so concurrent captures and edits cannot clobber each other.
  UI code never reads a whole collection and writes back a stale copy.
- **`src/lib/srs.ts` is the only module that imports `ts-fsrs`.** It owns FSRS
  scheduling and review-state migration, and converts between the library's
  `Card` (snake_case, `Date`, numeric enum) and the JSON-safe persisted
  `ReviewCard` (epoch ms, lowercase string state) that survives storage.
- **Pure modules take `now: number`.** `tokenize.ts`, `cloze.ts`, `srs.ts`, and
  `review-queue.ts` never call `Date.now()`; the clock is read only in
  background-side code: `entrypoints/background.ts`, `entry-store.ts`,
  `capture-service.ts`, and `source.ts`. This is what makes local-midnight and
  streak behavior deterministically testable.
- **A rejected request writes nothing.** Validate before mutating: a rejecting
  path must return before any `set`. `mutateEntries` always writes, so paths
  that can reject use `mutateEntriesConditionally`, which writes only on
  `commit: true` — a mutator must not mutate an entry before returning
  `commit: false`. Not every rejecting path goes through
  `mutateEntriesConditionally`, though: `gradeEntryCard` can reject four ways
  and returns before any `set` via a bare `enqueue` instead.
- **Source English is never rewritten.** `entry.text` is immutable. Phase 3 adds
  no sentence-text editing, and that invariant is precisely what makes storing
  clozes as token index spans safe — indices cannot drift.
- **Nothing hands out a reference to data it owns.** Queue cards carry plain
  values, never a reference into a stored `Entry` — that is why a word card has
  one `surrounding` string rather than its occurrence list. `getReviewSettings`
  returns a copy of `defaultReviewSettings`, never the shared object. A caller
  that mutates what it was given must not be able to corrupt anything upstream.
- **`patchEntry` is the only writer of `entry.updatedAt`.** No review write —
  `addCloze`, `removeCloze`, `gradeEntryCard` — touches it. Required by the
  Phase 3 design: grading a card must not reorder a recently-edited view.
- **Cross-boundary payloads get a type guard, not a cast.** A response from
  `browser.runtime.sendMessage` is untrusted input. `isReviewQueue` and
  `isReviewStatistics` must establish every field their view reads, because the
  alternative is arithmetic on `undefined` in a component with no error boundary.
- **No network code anywhere.** No `fetch`, no XHR, no host permissions, no
  remote dictionary or speech service. Dictionary files and TTS are local only.

## Permissions

The manifest permission array is exactly:

```
['activeTab', 'contextMenus', 'scripting', 'storage', 'tts']
```

Do not add a permission without the phase that needs it. There are no
`host_permissions`. `tests/config.test.ts` asserts this and must keep doing so.

## Untrusted content

Imported dictionary entries, attribution, and licence text are untrusted. Render
them as ordinary React text nodes only. Never use `dangerouslySetInnerHTML`, a
Markdown renderer, linkification, or URL navigation for imported strings.

## Conventions

- All visible strings are English. Vietnamese localization is a later phase.
- `@testing-library/jest-dom` is **not** installed and must not be added. Use
  plain DOM assertions: `expect(el.textContent).toContain('x')`,
  `expect(button.disabled).toBe(true)`, `expect(el).toBeTruthy()`.
- Follow TDD: write the failing test, watch it fail, implement, watch it pass.
- Keep files focused on one responsibility. When a dashboard file grows past
  what fits comfortably in context, split it by responsibility rather than layer.
- Runtime dependencies are deliberately minimal: `react`, `react-dom`, `ts-fsrs`.
  Adding another needs a reason recorded in the phase design.
- `tsconfig.json` excludes `tests`, so `npm run typecheck` does not check test
  files and Vitest does not type-check either. A stale test fixture fails at
  runtime or, worse, silently stops asserting anything. Update fixtures by hand
  when a type changes; do not rely on the compiler to find them.
- Scale limits and deliberate-looking omissions belong in the phase design's
  "Recorded decisions and limits" section. If you find yourself explaining in a
  review why something is intentional, write it down there instead.

## Licensing gate

The Free Vietnamese Dictionary Project (FVDP) dictionary is **not bundled**. Its
data redistribution licence is unresolved, so `loadDefaultDictionary` returns
`DEFAULT_UNAVAILABLE` and LexiViet is import-only. Do not generate or commit
`public/dictionaries/fvdp-v1.json` until primary-source terms are established and
approved. The record is in `third_party/fvdp/NOTICE.md`.

Kaikki-derived dictionaries carry CC BY-SA 4.0 attribution and share-alike
obligations. The extension must never offer a download link or fetch dictionary
data; users convert a local file with `scripts/convert-kaikki.mjs` and import it.

## Where things live

| Path | Responsibility |
| --- | --- |
| `entrypoints/background.ts` | Typed request routing and write initiator; reads the clock. |
| `entrypoints/dashboard/` | Tabbed dashboard: Collection, Review, Statistics. |
| `entrypoints/popup/` | Compact capture actions. Owns no persistence. |
| `src/lib/entry-store.ts` | Sole storage accessor and serialized mutation queue. |
| `src/lib/srs.ts` | Sole FSRS owner. |
| `src/lib/dictionary.ts` | Dictionary parsing, validation, indexing, lookup. |
| `src/lib/cloze.ts` | Cloze geometry and span validation. |
| `src/lib/review-queue.ts` | Queue assembly, new-card allowance, statistics. |
| `src/lib/tokenize.ts` | Deterministic sentence tokenization. |
| `src/shared/` | Types shared across background, UI, and lib. |
| `docs/superpowers/specs/`, `docs/superpowers/plans/` | Phase designs and implementation plans. |

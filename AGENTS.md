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
- **Modules that don't read the clock take `now: number`.** `tokenize.ts`, `cloze.ts`,
  `lemma.ts`, `srs.ts`, `review-queue.ts`, `translate.ts`, and `ai.ts` never call `Date.now()`. The
  first five are pure; the last two perform network I/O. The clock is read only in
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
- **`src/lib/net.ts` is the only module that calls `fetch`.** It owns request
  timeout, abort, and the mapping from transport and HTTP outcomes to error
  codes, and it returns a raw body string so response formats stay in
  `translate.ts` and `ai.ts`. Every network request needs an explicit learner
  click and a granted optional host permission. Dictionary data and TTS remain
  local only: LexiViet never fetches dictionary data or speech.
- **A network request must not be spendable by accident.** Slot occupancy,
  entry existence, credential presence, permission grant, and input length are
  all checked before the `fetch`, and `background.ts` holds an in-flight set
  keyed by `slot:entryId` so a double-click cannot bill twice. There is no bulk
  enrichment and no automatic call anywhere.
- **The API key is never read back.** `ai-settings` returns
  `keyConfigured: boolean`, never the value, and the key appears in no log line
  or error message. It lives under its own `aiCredential` storage key so Phase 5
  backup and Phase 6 sync can exclude it by an explicit allowlist — a denylist
  would leak any credential a later phase adds.
- **A backup is composed from named getters, never from a storage dump.**
  `readBackupSnapshot` calls `listEntries`, `listReviewLog`, `getReviewSettings`,
  and `getAiSettings` by name. The API key and dictionary are absent because
  nothing asked for them — an allowlist, not a filter. A denylist would leak
  whatever credential a later phase adds. `restoreBackup` writes all four keys in
  one `setLocal` call so a quota failure cannot half-apply, and touches neither
  `aiCredential` nor any `dictionaryShard:` key.
- **`zip.ts`, `vault-export.ts`, and `backup.ts` are pure.** No browser API, no
  clock read: they take `exportedAt`/`modifiedAt` as parameters.
  `tests/architecture.test.ts` enforces this.
- **Exported frontmatter is quoted as a security control.** Entry text, notes,
  tags, and AI output are untrusted; a value containing a newline could forge a
  frontmatter field. Every scalar is double-quoted with `"` and `\` escaped and
  control characters stripped. This is the export-side counterpart of rendering
  untrusted text only as a plain React text node.

## Permissions

The manifest permission array is exactly:

```
['activeTab', 'contextMenus', 'scripting', 'storage', 'tts', 'unlimitedStorage']
```

`unlimitedStorage` lifts the 10 MB `chrome.storage.local` cap. Past that cap
Chrome rejects *every* write, so a large imported dictionary would otherwise lock
the extension out of saving an AI setting or an API key. It carries no
install-time warning.

Do not add a permission without the phase that needs it. There are no
`host_permissions`. Phase 4 added `optional_host_permissions`, which is exactly:

```
['https://api.deepseek.com/*', 'https://api.openai.com/*',
 'https://openrouter.ai/*', 'https://translate.googleapis.com/*']
```

Every origin is fixed. No wildcard pattern is permitted, because a provider
origin always comes from the `aiProviders` registry and never from learner
input. `tests/config.test.ts` asserts both arrays exactly and must keep doing so.

`chrome.permissions.request()` needs a user gesture and is unavailable to a
service worker, so it runs in the dashboard. That is the only privileged action
UI code performs; it grants browser state, not persisted learner data.

## Untrusted content

Imported dictionary entries, attribution, licence text, translation output, and
AI output are all untrusted. Render them as ordinary React text nodes only.
Never use `dangerouslySetInnerHTML`, a Markdown renderer, linkification, or URL
navigation for any of them.

The AI prompt includes a captured page's `surrounding` text, so a hostile page
can attempt to shape the reply. The blast radius is bounded to misleading stored
text precisely because of the rendering rule above — that rule is the control,
not a style preference.

## Versioning and releases

`package.json`'s `version` is the extension's only version. WXT copies it into
the generated manifest, so do not add a `version` to `wxt.config.ts` — two
sources of truth eventually disagree, and the one users see is the manifest.

The project is pre-1.0 on purpose, currently **0.3.0**. It sat at `1.0.0` for a
while only because that is what WXT's scaffolding writes; that number claimed a
stable release which had never shipped. Bump the minor for a completed phase or
a user-visible feature set, the patch for fixes, and leave `1.0.0` for the first
build that ships the full phase set.

Tag a release `v<version>` on `master`, and only after `npm run typecheck`,
`npm run test:run`, and `npm run build` all pass. A tag names a build someone
could install, so it must point at a commit that builds.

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
| `entrypoints/dashboard/` | Tabbed dashboard: Collection, Review, Statistics, Settings. |
| `entrypoints/popup/` | Compact capture actions. Owns no persistence. |
| `src/lib/entry-store.ts` | Sole storage accessor and serialized mutation queue. |
| `src/lib/srs.ts` | Sole FSRS owner. |
| `src/lib/dictionary.ts` | Dictionary parsing, validation, indexing, lookup. |
| `src/lib/lemma.ts` | Regular bare-form derivation for lookup and capture dedup. |
| `src/lib/cloze.ts` | Cloze geometry and span validation. |
| `src/lib/review-queue.ts` | Queue assembly, new-card allowance, statistics. |
| `src/lib/tokenize.ts` | Deterministic sentence tokenization. |
| `src/lib/net.ts` | Sole `fetch` caller: timeout, abort, status-to-code mapping. |
| `src/lib/translate.ts` | Google-compatible translation request and parsing. |
| `src/lib/ai.ts` | OpenAI-compatible AI request, parsing, insight validation. |
| `src/lib/zip.ts` | Stored-method ZIP container and CRC-32. Pure. |
| `src/lib/vault-export.ts` | Entry-to-Markdown note rendering. Pure. |
| `src/lib/backup.ts` | Backup document build and validation. Pure. |
| `src/shared/` | Types shared across background, UI, and lib. |
| `docs/superpowers/specs/`, `docs/superpowers/plans/` | Phase designs and implementation plans. |

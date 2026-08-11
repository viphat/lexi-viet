# Phase 5: Export and backup design

## Purpose

Phase 5 lets a learner take their collection out of the browser and put it back.
Two independent artifacts serve two different needs:

- A **vault ZIP** of Obsidian-ready Markdown notes, one per entry, with
  Vietnamese headings. This is for reading, searching, and keeping vocabulary
  alongside the learner's other notes. It is one-way.
- A **backup JSON** document that restores entries, review scheduling, review
  history, and AI provider settings. This is the recovery path.

Until Phase 5, an uninstall or a wiped profile destroys months of review
history with no way back. That is the gap this phase closes.

## Scope

- Export every entry as a Markdown note bundled into a single ZIP.
- Export a versioned backup document as JSON.
- Restore a backup document, replacing the current collection after explicit
  confirmation.
- Validate a backup before writing anything, discarding malformed optional
  annotations while rejecting malformed required data.
- Surface all three actions in the dashboard's Settings tab.

## Non-goals

- Reading edited Markdown notes back into LexiViet. Vault export is one-way;
  the JSON backup is the only restore path.
- Merging a backup into an existing collection. The roadmap assigns
  conflict-safe merge to Phase 6, where it belongs alongside sync.
- Exporting or restoring the imported dictionary.
- Exporting or restoring the API key.
- Cloud accounts, scheduled or automatic backups, and any network request.
- Compression. The ZIP stores files uncompressed.
- Vietnamese UI labels. Exported note headings are Vietnamese; the buttons that
  produce them are English, like every other visible string.

## Constraints

Phase 5 inherits every existing invariant and adds no exception:

- `src/lib/entry-store.ts` remains the only module that touches
  `chrome.storage.local`. Export reads through it; restore writes through it.
- The background service worker owns the write. The dashboard sends file text
  and never a document it parsed itself.
- A rejected restore writes nothing. Validation completes before any `set`.
- `src/lib/net.ts` remains the only module that calls `fetch`. Phase 5 performs
  no network request of any kind.
- Runtime dependencies stay `react`, `react-dom`, and `ts-fsrs`. The ZIP writer
  is hand-rolled specifically so this phase adds none.
- Untrusted text — entry text, notes, tags, source URLs, translations, and AI
  output — is neutralized against the two concrete risks it poses in an
  exported artifact: forging or breaking YAML frontmatter, and forging
  Markdown document structure (a heading, a `---` break, a non-http(s) link
  target) in the note body. It is not inert Markdown — see "Recorded decisions
  and limits" for what that leaves standing.

## Dependencies

None beyond what is installed. `src/lib/zip.ts` replaces what a ZIP library
would provide, in roughly 120 lines, because a stored-method archive needs only
CRC-32 and three record layouts.

## Permissions

**Phase 5 adds no permission.** The array stays exactly:

```
['activeTab', 'contextMenus', 'scripting', 'storage', 'tts', 'unlimitedStorage']
```

The Phase 1 design listed `downloads` as a permission a later phase might add.
It is not needed: an extension page can save a file by creating an object URL,
clicking a hidden anchor, and revoking the URL. `chrome.downloads` would buy a
Save As dialog, a real filename with conflict handling, and progress reporting,
at the cost of a required permission whose install warning reads *Manage your
downloads*. For an extension whose README sells a five-permission footprint,
that trade is not worth a save dialog. `tests/config.test.ts` asserts the array
is unchanged and that `downloads` is absent, so a later drive-by addition fails
a test rather than shipping.

The download click needs a user gesture in a page, so it runs in the dashboard —
the same reasoning that puts `chrome.permissions.request()` there.

## Data owned in Phase 5

Phase 5 adds no field to any stored record. It reads what exists and writes it
back. Two new shapes live in `src/shared/backup.ts`:

```ts
/**
 * One read of the learner's own data. Assembled in `entry-store.ts` from four
 * NAMED getters, never by enumerating storage keys: the API key and the
 * dictionary are absent because nothing asked for them, which is what makes
 * the exclusion structural instead of a filter someone must remember to
 * maintain.
 */
interface BackupSnapshot {
  entries: Entry[];
  reviewLog: ReviewLogRecord[];
  reviewSettings: ReviewSettings;
  aiSettings: AiSettings;
  /**
   * Stamped by `entry-store.ts`, which is allowed to read the clock. It
   * travels with the snapshot so the dashboard never calls `Date.now()` — the
   * clock is read only in background-side code, and a filename stamp is not a
   * reason to break that.
   */
  exportedAt: number;
}

interface BackupDocument {
  format: 'lexiviet.backup';
  version: 1;
  exportedAt: number;
  /** Informational. Never gates a restore. */
  appVersion: string;
  entries: Entry[];
  reviewLog: ReviewLogRecord[];
  reviewSettings: ReviewSettings;
  aiSettings: AiSettings;
}
```

The runtime boundary adds one read and one write:

```ts
type BackupRuntimeRequest =
  | { type: 'export-snapshot' }
  | { type: 'restore-backup'; text: string };

interface DiscardCounts {
  review: number;
  clozes: number;
  googleTranslation: number;
  aiAnnotation: number;
  reviewSettings: number;   // 0 or 1
  aiSettings: number;       // 0 or 1
  reviewLogTrimmed: number;
  reviewLogDropped: number;
}

type RestoreBackupResult =
  | { ok: true; entries: number; discarded: DiscardCounts }
  | { ok: false; code: BackupErrorCode };
```

`DiscardCounts` is per-field rather than one total so the panel can say which
kind of annotation was lost. "3 discarded" invites the learner to guess; "3 AI
annotations discarded" tells them what to re-request. `reviewLogTrimmed` and
`reviewLogDropped` are both about the review log but count two different
things: trimming removes the *oldest* records once the log exceeds
`reviewLogLimit`, entirely independent of whether they parsed cleanly; dropping
removes a record that failed validation, wherever it falls in the log. Every
record — even one that would have been trimmed anyway — is validated first, so
a damaged record is always counted as dropped rather than silently absorbed
into the trim.

`format` and `version` discriminate the document exactly as
`lexiviet.dictionary` does, so an unrelated JSON file is rejected by shape
rather than by a crash deep in a field read.

`appVersion` records the `package.json` version that produced the file. It is
written for a human reading a file years later and is deliberately not a gate:
version-gating on it would reject a valid document produced by a build whose
number happens to sort wrong.

### What a backup deliberately excludes

`readBackupSnapshot()` composes the snapshot by calling four named getters —
`listEntries`, `listReviewLog`, `getReviewSettings`, `getAiSettings`. It never
enumerates storage keys.

That is the whole mechanism protecting the credential. The API key and the
dictionary are absent because nothing asked for them, not because a filter
remembered to remove them. `entry-store.ts` already notes that `aiCredential`
lives under its own key so backup can exclude it by an explicit allowlist; a
denylist would leak whatever credential a later phase introduces.

The dictionary is excluded for three independent reasons, any one of which
would be sufficient:

1. It is the largest thing in storage by an order of magnitude, and a backup
   the learner cannot email or keep several copies of is a backup they will not
   keep at all.
2. Kaikki-derived dictionary text carries CC BY-SA attribution and share-alike
   obligations. A backup file containing it would quietly make the learner a
   redistributor.
3. The learner already holds the source file they imported, and reimporting it
   is one existing control.

## Module boundaries

| Module | Responsibility |
| --- | --- |
| `src/shared/backup.ts` | Document and snapshot types, runtime request and result types, error codes. |
| `src/lib/zip.ts` | `buildZip(files) → Uint8Array`. Local file headers, central directory, end-of-central-directory, CRC-32, stored method. |
| `src/lib/vault-export.ts` | `buildVaultNotes(entries) → VaultFile[]`. Slugs, collision suffixes, YAML quoting, Vietnamese headings, README. |
| `src/lib/backup.ts` | `buildBackupDocument(snapshot, appVersion)` and `parseBackupDocument(text)`. |
| `src/lib/entry-store.ts` | `readBackupSnapshot()` and `restoreBackup(document)`. |
| `entrypoints/background.ts` | Routes `export-snapshot` and `restore-backup`. |
| `entrypoints/dashboard/BackupPanel.tsx` | Settings section: two download actions, one confirmed restore. |
| `entrypoints/dashboard/download.ts` | Object-URL anchor click and revoke. The only DOM-coupled piece. |

The three builders are pure functions over plain values: bytes in, bytes out,
no `browser` import, no clock read. They are the phase's whole risk surface and
this is what makes them testable with byte assertions and no mocks.
`tests/architecture.test.ts` asserts their purity rather than trusting it.

### Data flow

One snapshot read serves both downloads:

```
BackupPanel → 'export-snapshot' → BackupSnapshot
  → buildVaultNotes → buildZip  → downloadBlob('lexiviet-vault-<date>.zip')
  → buildBackupDocument         → downloadBlob('lexiviet-backup-<date>.json')

BackupPanel → file.text() → 'restore-backup'
  → parseBackupDocument → (reject, nothing written)
                        → restoreBackup → { restored, discarded }
```

The background reads the clock for `exportedAt`, keeping the existing rule that
only background-side code calls `Date.now()`.

## Vault export format

A vault ZIP contains one note per entry plus a README:

```
README.md
words/take-into-account.md
words/look-up.md
words/look-up-2.md
sentences/we-must-take-into-account-the-cost.md
```

`README.md` states what the folder is, that it is a one-way export, that the
JSON backup is the restore path, and carries the CC BY-SA attribution notice
covering any Vietnamese text a Kaikki-derived dictionary contributed.

A word note:

```md
---
lexiviet: "word"
tags: ["lexiviet", "finance"]
source: "https://example.com/article"
domain: "example.com"
captured: "2026-08-10"
status: "inbox"
review_state: "review"
review_due: "2026-09-01"
---

# take into account

## Nghĩa
cân nhắc, tính đến

## Phiên âm
/teɪk ˈɪntuː əˈkaʊnt/

## Ngữ cảnh
- [example.com](https://example.com/article) — …we must take into account the cost…

## Ghi chú
seen in a finance article
```

A sentence note carries the same frontmatter, the sentence as its heading body,
its clozes rendered with the existing `[...]` marker, and the same `## Nghĩa`,
`## Ngữ cảnh`, and `## Ghi chú` sections. A sentence has one `source`, so its
`## Ngữ cảnh` holds one bullet; a word lists **every** occurrence, newest first,
because keeping every occurrence is a Phase 1 promise and an export that dropped
some would quietly break it.

**Every entry is exported, archived included**, with `status` in frontmatter.
An export is a record of the collection, not of the inbox, and an archived entry
is exactly the kind a learner wants to find again later in their notes.

Notes are added to the archive **sorted by path**, so the byte-stability
guarantee below does not depend on the order storage happened to return.

Dates in frontmatter — `captured`, `review_due` — are `YYYY-MM-DD` in the
machine's local timezone, matching how the rest of LexiViet already computes a
day for streaks and daily limits. An export is therefore byte-stable on one
machine, and two machines in different timezones can disagree by a day on the
same entry. That is the right trade: a learner reading their own notes wants
their own dates, not UTC.

A section whose data is absent is **omitted**, never emitted empty. A word with
no translation has no `## Nghĩa` heading at all, because an empty heading reads
as a failed export rather than an unenriched entry.

`## Phiên âm` carries the AI transcription when an entry has one. Dictionary IPA
is not exported: it lives in the dictionary, not on the entry, so exporting it
would mean a dictionary read per entry to reproduce data the learner's own
dictionary file already holds.

### YAML quoting is a security control

Entry text, notes, tags, source URLs, and AI output are all untrusted. A note
body containing a line `---`, or a tag containing `: `, can forge or terminate
frontmatter and make an exported note assert something the learner never wrote.

Therefore every frontmatter scalar is emitted as a double-quoted YAML string
with `"` and `\` escaped and control characters stripped, and anything
multi-line goes in the body and never in frontmatter. Tags additionally have
whitespace collapsed to `-` and any leading `#` removed so they remain valid
Obsidian tags.

This is the export-side counterpart of the rule that untrusted text renders
only as a plain React text node. It is a control, not a formatting preference.

### Body Markdown is neutralized, not escaped

Frontmatter is not the only place untrusted text can forge structure. The note
body is Markdown, and a value emitted into it raw can open a `## Nghĩa` heading
or a `---` break the learner never wrote, or carry a `javascript:`/`data:` link
target that executes or renders instead of just displaying as text.

Three narrow controls address this, all in `src/lib/vault-export.ts`:

- **Bullet values, and the note's H1, are collapsed to one line.** A newline
  inside a `- ` bullet (in an occurrence's label or its surrounding-text
  snippet), or inside `entry.text` as it is rendered into the `# ` heading, is
  whitespace, not a boundary Markdown should ever read as structural. An ATX
  heading is a single-line construct, so this is the same fix applied at both
  sites, via the same `singleLine` helper.
- **A line-leading `#` and a line consisting only of `---` are escaped** in
  multi-line body values — the note, the AI meaning, and each insight bullet —
  via one small helper (`escapeBodyMarkdown`) used at every site. This is
  targeted: it does not touch emphasis, links, or any other Markdown, only the
  two constructs that turn a line into document structure.
- **A Markdown link is only emitted for an `http:`/`https:` target.** Any other
  scheme, or a target containing whitespace, is rendered as its label in plain
  text with no link at all.

What this does not do is escape Markdown generally — see "Recorded decisions
and limits" for the residual formatting risk that leaves standing.

### Filenames and byte stability

A slug is derived from the entry text: NFKC, lowercase, every character outside
`[a-z0-9]` replaced with `-`, runs collapsed, leading and trailing `-` trimmed,
truncated to 60 characters. An empty result falls back to a slug of the entry
id by the same rule, and then to the literal `entry` if that is empty too —
the id is attacker-supplied after a restore, so it is never trusted as a raw
path component. A collision suffix is appended **after** truncation, so a
filename can reach 60 characters plus its suffix rather than having the suffix
truncated away — which would defeat the whole point of adding it.

Slugs are ASCII-only so a filename behaves the same on every filesystem. The
cost is that non-ASCII text degrades: `café` slugs to `caf`. Collisions are
therefore expected — `look up` and `look-up` are distinct entries that both slug
to `look-up` — and are resolved by appending `-2`, `-3` in a stable sort by
`createdAt` then `id`, so the same collection always produces the same
assignment.

`exportedAt` appears only in `README.md` and the backup JSON, never in a note.
Re-exporting an unchanged collection therefore produces byte-identical notes,
which keeps a vault diffable in git and stops a sync client churning on files
whose content did not change.

### ZIP writer bounds

The end-of-central-directory record holds a 16-bit entry count and 32-bit
offsets. `buildZip` refuses above 65,535 files or 4 GB with `EXPORT_TOO_LARGE`
rather than emitting an archive that is silently corrupt past the bound. Neither
limit is reachable by a plausible collection; a format writer states its bounds
regardless.

Files are stored uncompressed (method 0). Moving to deflate (method 8) via the
platform's `CompressionStream('deflate-raw')` changes two header fields and
leaves the container code identical, so it stays available as a contained later
change rather than a rewrite.

## Backup document and validation

`parseBackupDocument(text)` splits the record deliberately: **required data is
validated, malformed optional annotations are discarded.**

Required, and rejecting the whole file if wrong: `format`, `version`, and for
every entry its `kind`, `id`, `text`, `note`, `tags`, `createdAt`, `updatedAt`,
`status`, and its `occurrences` (word) or `source` (sentence). A duplicate entry
id rejects the file, because two records claiming one id make every later
lookup ambiguous.

Optional, and dropped from the single entry that carries it: `review`,
`clozes`, `googleTranslation`, `aiAnnotation`. A malformed `reviewSettings` or
`aiSettings` block falls back to its default. A `reviewLog` longer than
`reviewLogLimit` is trimmed to its newest records, matching the bound the store
already enforces.

Every discard is **counted and reported**. A restore that salvaged 400 entries
while dropping 3 annotations says so; it never presents itself as clean. A
silent discard would teach the learner to trust a file that had already lost
something.

```ts
type BackupParseErrorCode =
  | 'INVALID_JSON' | 'UNSUPPORTED_DOCUMENT' | 'INVALID_ENTRY' | 'DUPLICATE_ID';

/** Restore can additionally fail on the write. */
type BackupErrorCode = BackupParseErrorCode | 'STORAGE_QUOTA_EXCEEDED';

type BackupParseResult =
  | { ok: true; document: BackupDocument; discarded: DiscardCounts }
  | { ok: false; code: BackupParseErrorCode };
```

`EXPORT_EMPTY` and `EXPORT_TOO_LARGE` are deliberately **not** in this union.
They are decided in the dashboard and the ZIP writer before any request is sent,
so they never travel across the runtime boundary.

## Restore behaviour

Restore **replaces**. After it completes, entries, review log, and review
settings are exactly what the file held. Merge is Phase 6's problem, and
building it here would mean inventing conflict rules for review cards and
clozes without the sync context that makes those rules decidable.

Because it destroys data, restore requires an explicit acknowledgement in the
panel before the file input is honoured, and the warning names what will be
replaced. The button is disabled while a restore is in flight, matching the
existing habit of refusing a duplicate in-flight action rather than performing
it twice.

`restoreBackup` writes `entries`, `reviewLog`, `reviewSettings`, and
`aiSettings` in **one `setLocal` call inside one `enqueue`**. A single `set` is
applied atomically, so a quota failure cannot leave entries replaced while the
review log still describes the collection that was there before. It touches
neither `aiCredential` nor any `dictionaryShard:` key, so restoring a backup
never disturbs a configured key or an imported dictionary.

Restore introduces no migration. It writes the same JSON-safe persisted shapes
storage already holds, so restored cards pass through the existing
`ensureReviewCard` path on their next read. An absolute `due` produced on
another machine is simply due; there is nothing to convert.

## Error handling

Every code maps to one English sentence in the panel, in the shape
`DictionaryPanel` already uses for import feedback.

| Code | Cause | Effect |
| --- | --- | --- |
| `INVALID_JSON` | the file is not JSON | nothing written |
| `UNSUPPORTED_DOCUMENT` | wrong `format` or `version` | nothing written |
| `INVALID_ENTRY` | required entry data is malformed | nothing written |
| `DUPLICATE_ID` | two entries claim one id | nothing written |
| `STORAGE_QUOTA_EXCEEDED` | `StorageQuotaExceededError` on the write | nothing written |
| `EXPORT_EMPTY` | export requested with no entries | no file produced |
| `EXPORT_TOO_LARGE` | past a ZIP structural bound | no file produced |

`EXPORT_EMPTY` exists so a new install downloading an archive of nothing gets a
sentence explaining it rather than a valid, empty, baffling ZIP.

## Settings surface

`BackupPanel.tsx` renders a new `settings-surface` section in the Settings tab,
alongside AI provider and API key, with three controls:

- **Export vault (.zip)** — Obsidian-ready notes.
- **Download backup (.json)** — the restorable document.
- **Restore from backup…** — a confirmation acknowledgement, then a file input.

Section copy states plainly that a backup excludes the API key and the
dictionary, so a learner does not assume a backup is a whole-install image.

## Testing and acceptance criteria

The ZIP writer carries the most risk, because a format writer that is merely
self-consistent can be confidently wrong. It therefore gets an external oracle:
a test writes an archive to a temp directory and runs the operating system's
`unzip -t` over it, skipping when `unzip` is unavailable. Byte-offset
assertions and the standard CRC-32 check value (`"123456789"` → `0xCBF43926`)
cover the fast path.

| Test file | What it pins down |
| --- | --- |
| `tests/zip.test.ts` | Record signatures at their offsets; CRC-32 check value; real `unzip -t` acceptance; refusal past the entry-count bound. |
| `tests/vault-export.test.ts` | `look up` and `look-up` produce `look-up.md` and `look-up-2.md`, stable under input reordering; a note containing `\n---\n` cannot forge a frontmatter field; a tag containing `"` is escaped; two builds are byte-identical; absent sections are omitted, not blank; `café` never yields an empty filename; a sentence note renders `[...]` clozes. |
| `tests/backup.test.ts` | Build-then-parse round-trips required data; rejects bad JSON, format, version, and duplicate ids; discards a malformed `aiAnnotation` while keeping its entry and counting the discard; falls back on an out-of-range `dailyNewLimit`; trims a log past `reviewLogLimit`; no malformed optional field throws. |
| `tests/backup-store.test.ts` | The serialized snapshot does not contain a saved API key's value; carries no `dictionaryShard:` key; `restoreBackup` issues exactly one `set` covering all four keys; leaves `aiCredential` and dictionary keys untouched; a quota failure writes nothing. |
| `tests/backup-panel.test.tsx` | Restore is refused until the acknowledgement is given; every error code renders its sentence; a zero-entry export triggers no download; a nonzero discard count is reported on success. |
| `tests/config.test.ts` | The permission array is unchanged and does not contain `downloads`. |
| `tests/architecture.test.ts` | `zip.ts`, `vault-export.ts`, and `backup.ts` import no browser API. |

Two of these assertions are deliberately stronger than the obvious version.
Asserting a saved key's **value** is absent from the serialized snapshot proves
more than asserting a field is missing. Asserting **one** `set` call is what
actually proves a restore cannot half-apply.

Phase 5 is accepted when:

- A vault ZIP is accepted by a real unzip and holds one note per entry.
- Re-exporting an unchanged collection produces byte-identical notes.
- A backup round-trips through restore with review scheduling intact.
- A backup file contains neither the API key nor dictionary data.
- Malformed optional annotations are discarded with a reported count, and
  malformed required data rejects the file with nothing written.
- A restore replaces the collection only after explicit acknowledgement.
- The manifest permission array is unchanged.
- `npm run typecheck`, `npm run test:run`, and `npm run build` all pass.

## Recorded decisions and limits

- **No `downloads` permission.** An object-URL anchor click is enough. The cost
  is no Save As dialog, no filename conflict handling, and no progress: the file
  lands in the browser's default download folder under the name the anchor
  suggests.
- **Stored ZIP, no compression.** A vault of Markdown is therefore several times
  larger than it needs to be — a few MB rather than under one for a large
  collection. Deflate via `CompressionStream('deflate-raw')` is a contained
  later change.
- **Structural bounds are refused, never truncated:** 65,535 files, 4 GB.
- **The dictionary is not in a backup**, for size, CC BY-SA share-alike, and
  because the learner holds the source file.
- **The API key is not in a backup**, excluded by allowlist composition rather
  than by filtering.
- **Replace-all only.** Merge is Phase 6.
- **The whole backup file text crosses one runtime message** on restore.
  Structured-cloning a large string is tolerable and keeps validation in the
  background, where the write is decided.
- **Dictionary IPA is not exported.** AI IPA is, when present.
- **Slugs are ASCII-only**, so non-ASCII text degrades to a shorter slug or to
  the entry id.
- **Vault export is one-way.** LexiViet never reads an edited note back, so a
  learner who edits notes in Obsidian must understand those edits do not return.
  The README in every export says so.
- **Review state in frontmatter is informational.** `review_state` and
  `review_due` are exported for filtering in Obsidian; they are not a scheduling
  authority and are not read back.
- **Body text is neutralized, not made inert.** Frontmatter scalars are fully
  quoted, and body text has line-leading `#`/bare `---` escaped and non-http(s)
  link targets refused — but a note body is still rendered as Markdown. Untrusted
  text can still apply inline formatting a plain-text field would not: `*asterisks*`
  render as emphasis, `` `backticks` `` as code, and similar. This is a
  presentation quirk, not the structural-forgery or link-target risk the
  controls above close, and it is accepted rather than fixed by escaping
  Markdown generally, which would make ordinary notes unreadable.

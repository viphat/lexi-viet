# LexiViet phased product design

## Purpose

LexiViet is a local-first Chrome Manifest V3 extension for Vietnamese speakers
learning English while reading the web. It captures English words, phrases, and
sentences with their source context, explains them in Vietnamese, schedules
recall in later phases, and keeps learner data owned by the browser.

The product is delivered in independent phases. Every phase preserves the
authoritative local collection and the background-owned mutation boundary, so
that later features cannot overwrite existing capture data.

## Shared principles

- Local data is authoritative. Network services are optional enrichment only.
- Source English is never replaced by translated or AI-produced text.
- Network requests require an explicit learner action and the required host
  permission.
- The background service worker owns all persisted mutations. UI code must not
  read a whole inbox and write back a stale copy.
- Phase 1 ships English labels only. Vietnamese localization is deferred to a
  later phase alongside Vietnamese dictionary and study insight surfaces.
- Browser, blank, and extension pages may retain selected text but have blank
  source metadata.

## Delivery roadmap

| Phase | Outcome | Deferred from the phase |
| --- | --- | --- |
| 1 | Local capture and dashboard for words, phrases, and sentences | Dictionary, review, translation/AI, export/backup, sync |
| 2 | Importable English-to-Vietnamese dictionary index and English TTS | Default remote dictionary dependency |
| 3 | FSRS word review, sentence cloze authoring/review, and study statistics | Reverse Vietnamese-to-English cards |
| 4 | Explicit-click Google-compatible translation and BYO-key AI insight/translation | Automatic translation or AI calls |
| 5 | Vietnamese Markdown/ZIP export and validated, versioned backup/restore | Cloud accounts |
| 6 | Optional passphrase-encrypted folder sync and conflict-safe merge | Server-hosted sync and full-page persistence |

## Phase 1: Capture and dashboard

### Scope

Phase 1 provides a useful offline collection workflow:

- Capture a selected English word or phrase through a context-menu action, a
  keyboard shortcut, or the popup.
- Capture a selected English sentence through the same three entry points.
- Show a dashboard with an Inbox, search, tags, notes, source occurrences,
  editing, and archiving.
- Keep every occurrence for a deduplicated word or phrase.
- Store all data locally and operate without network access.

Phase 1 does not include dictionary definitions, pronunciation metadata or
playback, translation, AI, review scheduling, clozes, statistics, export,
backup, restore, or sync.

### Technical shape

The extension uses WXT, React, and TypeScript.

- The dashboard is an extension page and is the main place for browsing and
  editing saved entries.
- The popup supplies compact capture actions. It does not own persistence.
- Context-menu handlers and keyboard commands ask the background service worker
  to capture the active selection.
- The background may inject or message a selection reader in the active tab
  under `activeTab` and `scripting` permissions.
- The background service worker exposes typed read and mutation messages to the
  popup and dashboard.
- Data is stored in `chrome.storage.local`. A single background-side mutation
  queue serializes read-modify-write operations to avoid lost updates when
  capture triggers arrive concurrently.

The minimal permissions for this phase are `contextMenus`, `storage`,
`activeTab`, and `scripting`. Later permissions, including `downloads`,
`unlimitedStorage`, `alarms`, `clipboardRead`, and `tts`, are added only by the
phase that needs them.

### Data owned in Phase 1

```ts
type Status = 'inbox' | 'archived';

interface Occurrence {
  sourceTitle: string;
  sourceUrl: string;
  sourceDomain: string;
  surrounding: string;
  capturedAt: number;
}

interface WordEntry {
  kind: 'word';
  id: string;
  text: string;
  normalized: string;
  note: string;
  tags: string[];
  occurrences: Occurrence[];
  createdAt: number;
  updatedAt: number;
  status: Status;
}

interface SentenceEntry {
  kind: 'sentence';
  id: string;
  text: string;
  note: string;
  tags: string[];
  source: Occurrence;
  createdAt: number;
  updatedAt: number;
  status: Status;
}
```

Later phases extend these records with optional fields. Existing captured text,
notes, tags, timestamps, and occurrences remain unchanged by those migrations.

### Capture behavior

Word and phrase capture uses English-specific normalization for deduplication:

1. Apply Unicode NFKC normalization.
2. Convert curly apostrophes to `'`.
3. Trim and collapse internal whitespace.
4. Compare in lowercase.
5. Preserve hyphens and meaningful punctuation.

The original selected casing remains the display text. LexiViet does not stem or
lemmatize during capture. Therefore `Take into account` and `take into account`
deduplicate, while `look up` and `look-up` stay distinct.

On a duplicate word or phrase, the background appends a new occurrence and
updates the timestamp; it never discards prior occurrences. A sentence capture
always creates a standalone parked sentence record in Phase 1. It gains clozes
only in Phase 3.

The capture reader records the selection, page title, URL, domain, and nearby
sentence or context. It sanitizes unavailable or unsafe source metadata to
empty strings. It validates that the selection is nonempty before a mutation and
returns a localized success or recoverable error to the initiating surface.

### Dashboard behavior

The default dashboard view is the Inbox. It supports:

- a combined list of words/phrases and sentences, with an entry-type filter;
- text search over captured text, note, tags, and source metadata;
- tag and status filters;
- entry detail with source occurrences and contextual text;
- edits to note and tags;
- archive and restore actions.

All edits send focused entry patches to the background. The UI never writes a
full stored collection.

### Phase 1 acceptance criteria

- A word or phrase captured by any supported entry point deduplicates
  case-insensitively and keeps every source occurrence.
- A captured sentence is stored separately and remains parked.
- Context-menu actions, keyboard shortcuts, and popup actions all reach the
  same background capture API.
- The dashboard can browse, search, filter, edit, archive, and restore entries
  while offline.
- Concurrent captures and dashboard edits cannot erase unrelated entry data.
- Invalid selections and unavailable source metadata produce a recoverable,
  localized result rather than a crash.
- All Phase 1 user-facing strings have Vietnamese and English translations.
- Focused tests, type checking, the full test suite, and a production build
  pass before Phase 1 is accepted.

## Later-phase design constraints

### Phase 2: Dictionary and pronunciation

LexiViet defines a provider-neutral imported English-to-Vietnamese dictionary
format. Lookup order is exact phrase, exact normalized word,
clearly-labelled inflection/base-form fallback, then component fallback for a
phrase only when no phrase entry exists. Dictionary text is untrusted and is
rendered only as plain text. English TTS is local browser playback where
available.

### Phase 3: Review

`lib/srs.ts` is the sole owner of FSRS scheduling and review-state migration.
Words become review cards; parked sentences can receive validated clozes and
become sentence cards. Grading is Again, Hard, Good, or Easy. Reverse cards are
out of scope.

### Phase 4: Translation and AI

Translation and AI are explicit-click actions. Google-compatible translation
requires its optional permission; AI requires a configured BYO key and provider
host permission. Google and AI translations occupy separate write-once slots.
Failed requests write nothing, and neither slot overwrites learner notes or
source English.

### Phase 5: Export and backup

Export produces Vietnamese-heading Markdown and ZIP artifacts. Backup versions
validate required data and safely discard malformed optional annotations such
as translation, AI, pronunciation, and cloze fields. Invalid optional data can
never crash rendering or export.

### Phase 6: Encrypted folder sync

Folder sync treats the selected folder as encrypted replica transport, not an
authority. A passphrase-derived key encrypts every synced payload, and merging
is conflict-safe for independent captures, review changes, and enrichments.

## Testing strategy

Phase 1 emphasizes unit tests for normalization, source sanitization, duplicate
capture, and serialized mutation behavior; integration tests for each capture
entry point; and component tests for dashboard search, filtering, and focused
editing. Every later phase adds focused tests at its boundary and runs type
checking, the full suite, and a production extension build.

## Out of scope for the complete product

LexiViet does not provide a full English curriculum, level-placement testing,
automatic capture, automatic translation or AI spending, mobile apps,
PDF/Kindle extraction, cloud accounts, or persistent copies of full web pages.

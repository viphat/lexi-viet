# LexiViet Phase 2: Dictionary and pronunciation design

## Purpose

Phase 2 lets a learner import a local English-to-Vietnamese dictionary and
consult it while viewing a captured word or phrase. It also adds an explicit
English pronunciation action using Chrome's local text-to-speech capability.
The phase remains local-first: it does not contact a dictionary, translation,
AI, or speech network service.

## Scope

- Import one learner-selected, provider-neutral JSON dictionary document from
  the dashboard.
- Validate, normalize, and atomically replace a separate local dictionary
  index.
- Look up selected Phase 1 word/phrase entries with deterministic precedence.
- Show imported Vietnamese definitions as plain text only.
- Play an entry's English text only after an explicit learner action.

## Non-goals

- Bundled starter dictionaries, automatic downloads, remote lookup, or host
  permissions.
- Vietnamese-to-English lookup, dictionary editing, dictionary merging, or
  multiple simultaneously active dictionaries.
- Translation, AI enrichment, audio recording/cache, review scheduling,
  export, backup, or sync.
- Dictionary lookup or pronunciation for parked sentence entries.

## Constraints

- `src/lib/entry-store.ts` remains the sole module that accesses
  `chrome.storage.local`; only background request handlers initiate persisted
  writes.
- Source English and all existing Phase 1 entry fields remain unchanged by a
  dictionary import or lookup.
- All Phase 2 visible strings are English.
- Imported content is untrusted and must never be rendered as HTML, Markdown,
  or a URL.
- Phase 2 may add only the `tts` manifest permission. It adds no host
  permissions, network code, or dependencies.

## Dictionary interchange format

The dashboard accepts a learner-selected `.json` file whose complete document
conforms to this versioned format:

```ts
interface DictionaryDocumentV1 {
  format: 'lexiviet.dictionary';
  version: 1;
  entries: DictionaryEntry[];
}

interface DictionaryEntry {
  headword: string;
  senses: Array<{
    meanings: string[];
    partOfSpeech?: string;
  }>;
  inflections?: string[];
}
```

`headword`, every `inflection`, every `meaning`, and an optional
`partOfSpeech` are non-empty strings after trimming. Every entry contains at
least one sense and every sense contains at least one valid meaning. The
document must contain at least one valid entry. Headwords and inflections use
the Phase 1 English normalization rule (NFKC, curly apostrophe replacement,
whitespace collapsing, and lowercase comparison) when indexed. The original
headword, labels, and meanings remain display text.

An importer rejects the complete file if JSON parsing fails, `format` or
`version` is unsupported, a required field has the wrong type, a required
string is blank after trimming, a sense has no meanings, or a normalized key
is duplicated or conflicts with another headword/inflection. This makes a
document unambiguous and prevents input ordering from changing lookup results.

## Storage and import flow

The persisted dictionary is separate from the `entries` collection and is
owned by the entry store. It holds a validated index and lightweight status
metadata: document format/version, indexed entries, entry count, and imported
timestamp. It does not duplicate learner entries or mutate their optional
future fields.

1. The dashboard file input lets the learner choose a local JSON file.
2. The dashboard reads that selected file as text and sends the text in a
   typed message to the background service worker.
3. The background validates the entire document, derives headword and
   inflection indexes, and asks the entry store to atomically replace only the
   dictionary record.
4. The background returns dictionary status on success, or a specific,
   recoverable English error on failure.
5. If parsing or validation fails, the existing dictionary record remains
   unchanged.

The dashboard can request dictionary status on load. It shows whether a
dictionary is available, its entry count, and when it was imported.

## Lookup contract

Lookup applies only to a selected `WordEntry` (which represents either a word
or phrase). The background uses the saved source English text, normalizes it
with the existing Phase 1 normalizer, and evaluates candidates in this exact
order:

1. **Exact match:** an exact normalized headword match for the captured text.
2. **Base form:** for a single captured word only, an exact normalized
   inflection match. The result names its headword with the label
   `Base form: <headword>`.
3. **Component:** only when the captured text contains multiple whitespace
   separated components and no phrase headword exists, evaluate each
   normalized component independently. A component's headword result is
   labeled `Component: <component>`; an inflection result is labeled
   `Component base form: <component> -> <headword>`.
4. **No result:** return a successful lookup with no result.

An exact phrase/headword match always takes precedence over base-form or
component results. A component has the same headword-then-inflection order for
that component. Component fallback never applies to a single captured word.
Lookup neither writes storage nor changes the selected entry.

The typed result contains its match kind, the queried display text, resolved
headword, and validated senses. UI components use ordinary React text nodes
for all imported strings; they do not use `dangerouslySetInnerHTML`, a
Markdown renderer, linkification, or URL navigation.

## Dashboard experience

The dashboard gains a small Dictionary area with a file picker, current index
status, and inline success or error feedback. Importing is explicit; no
dictionary file is read until the learner selects it.

For a selected word or phrase, the entry detail gains a Dictionary section:

- A lookup action and a clear missing-dictionary state.
- Exact, base-form, component, or no-result feedback.
- Resolved headword, optional part of speech, and Vietnamese meanings as
  plain text.
- A `Play pronunciation` button for the saved English text.

Sentence detail remains unchanged apart from not showing Phase 2 actions.
The dashboard does not cache definition results in an entry; it requests fresh
lookup results from the background.

## Pronunciation

Phase 2 adds the `tts` manifest permission. Clicking `Play pronunciation`
sends the captured word or phrase through a typed background request. The
background calls `chrome.tts.speak` with the source text and prefers an
English (`en`) voice when the browser reports one. It never calls a remote
service and never stores generated audio or playback history.

If the browser cannot provide local speech or playback fails, the background
returns a recoverable result and the dashboard displays a concise English
message. The entry remains unchanged. A sentence cannot be submitted to this
request through the typed API.

## Error handling

- No selected file, unreadable file, malformed JSON, unsupported format or
  version, and invalid records display specific import feedback.
- A rejected import does not replace a previously usable dictionary.
- A missing dictionary and an unmatched entry are normal, non-error lookup
  states.
- Runtime message failures use concise recoverable dashboard feedback.
- TTS unavailability or failure is recoverable and does not block dictionary
  lookup or entry editing.

## Testing and acceptance criteria

Unit tests cover strict document validation, normalization, duplicate/conflict
rejection, atomic preservation of the old dictionary after a failed import,
status metadata, and every lookup precedence path: exact headword, base form,
phrase component headword, phrase component inflection, and no result.

Background tests cover typed import, status, lookup, and pronunciation
handlers, including sentence rejection and TTS failure. Dashboard component
tests cover import feedback, status display, lookup labels/results, plain-text
definition rendering, no-result/missing-index states, and the pronunciation
request. Configuration tests assert `tts` is present and no network-related
permission is introduced.

Phase 2 is accepted when an imported valid dictionary can be queried offline;
its original Vietnamese definition text is displayed safely; lookup follows
the documented precedence; an invalid replacement leaves the prior index
usable; explicit local pronunciation behaves recoverably; and `npm run
typecheck`, `npm run test:run`, and `npm run build` pass.

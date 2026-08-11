# LexiViet

LexiViet is a local-first Chrome extension for Vietnamese speakers learning
English while reading the web. It captures English words, phrases, and sentences
with their source context, explains them in Vietnamese from a dictionary you
import, speaks them with the browser's local text-to-speech, schedules recall
with FSRS spaced repetition, and can translate or explain an entry on demand.

Your data stays in your browser. LexiViet makes no network request unless you
click **Translate** or **Explain with AI** on a specific entry, and each of those
needs an optional host permission you grant at the moment of first use. Nothing is
sent automatically, there is no bulk action, capture and review never reach the
network, and dictionary data and speech are always local.

## Version

The current version is **0.4.0**. It lives in one place, `package.json`, and WXT
copies it into the generated manifest, so the extension you load always reports
the same number.

LexiViet is deliberately pre-1.0. Phases 1–5 are built, phase 6 is not, and
nothing has been published to the Chrome Web Store — the `1.0.0` the project
carried before this correction was WXT's scaffolding default, not a release.
`1.0.0` is reserved for the first build that ships the full phase set. Releases
are tagged `v<version>`, so this one is `v0.4.0`.

### New in 0.4.0

- **Inflected words find their dictionary entry.** A capture of `clozes` now
  resolves to the headword `cloze` even when the dictionary harvested no plural
  for it. See [Bare-form lookup](#bare-form-lookup).
- **A capture only records a source it could send you back to.** Web pages and
  local files are recorded; browser-internal pages, `data:` URIs, and developer
  tooling are not. See [Capture sources](#capture-sources).
- **Repeated captures of the same word in different forms fold into one entry**
  instead of two, on the same derived bare form.

0.4.0 adds no permission, no dependency, and no network request. Every change
above runs locally against data already on your device.

## Prerequisites

- Node.js LTS
- Google Chrome

## Setup and development

Install dependencies:

```bash
npm install
```

Start the development build:

```bash
npm run dev
```

In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the generated `.output/chrome-mv3` directory.

Run the test suite:

```bash
npm run test:run
```

Type-check the project:

```bash
npm run typecheck
```

Create a production build:

```bash
npm run build
```

## Features by phase

| Phase | Outcome |
| --- | --- |
| 1 | Capture words, phrases, and sentences; browse them in a dashboard |
| 2 | Import an English-to-Vietnamese dictionary; local English pronunciation |
| 3 | FSRS review of words, sentence clozes, and study statistics |
| 4 | Explicit-click translation and bring-your-own-key AI explanation |
| 5 | Obsidian-ready Markdown/ZIP export and versioned backup/restore |
| 6 | Encrypted folder sync (not yet built) |

The required permission set is exactly `activeTab`, `contextMenus`, `scripting`,
`storage`, `tts`, and `unlimitedStorage`, and there are no `host_permissions`. Phase 4 added four
**optional** host permissions, which Chrome does not grant until you accept a
prompt:

```
https://api.deepseek.com/*   https://api.openai.com/*
https://openrouter.ai/*      https://translate.googleapis.com/*
```

Every origin is fixed. There is no wildcard, because a provider origin always
comes from an in-code registry and never from anything you type.

## Capture sources

Every capture records where its text came from, but a source is only worth
recording when it is somewhere you could go back to. LexiViet stores the page
title, URL, and domain for exactly three schemes:

| Scheme | Stored | Shown as |
| --- | --- | --- |
| `https:`, `http:` | title, URL, domain | a link that opens in a new tab |
| `file:` | title and path, no domain | plain text |
| anything else | nothing | **No source URL** |

A local `file://` document you opened in the browser — a downloaded article or
PDF — is a genuine source, so it is recorded; it is shown as text rather than a
link because Chrome refuses `file://` navigation from an extension page, and a
link that silently does nothing is worse than a path you can read and copy.

Everything else is not a source and is blanked: browser-internal pages, a whole
document inlined into a `data:` URI, `blob:` URLs, `view-source:`, `devtools:`,
and any scheme a future browser release adds. This is an allowlist, so a new
browser-internal scheme is excluded by default rather than stored as a citation
until someone notices.

Two things do **not** change when the source is blanked. The capture still
succeeds — a selection on a page like this is saved, not refused, and a tab URL
that cannot be parsed at all no longer fails the capture. And `surrounding`, the
sentence your selection sat in, is always kept: it is study context that feeds
the review card and the AI prompt, not a claim about where the text came from. A
word taken from a local PDF keeps its sentence and loses only a false citation.

Entries saved before 0.4.0 are left alone. There is no migration, so an old
stray `data:` source stays visible until you delete the entry.

## Archiving and deleting an entry

**Archive** takes an entry out of the active Collection and suspends its review
cards; **Restore** brings both back. Nothing is lost, and an archived entry is
still exported and still included in a backup.

**Delete** removes an entry permanently, after a confirmation dialog naming the
entry. It takes the entry's word card or sentence clozes with it, because those
belong to the entry. Your review *history* is kept — the Statistics tab counts
study activity you really did, and deleting a word later does not rewrite it.

There is no trash and no undo. A deleted entry is recoverable only from a backup
you took earlier.

## Local English-to-Vietnamese dictionaries

LexiViet imports provider-neutral `lexiviet.dictionary` V1 JSON files from the
dashboard. Dictionary files stay on the user's device; the extension does not
download dictionary data or send lookup text to a dictionary service.

Lookup runs against the saved entry's own text, in this order: exact headword,
then base form — the dictionary's own inflection table first, then a bare form
derived from the word's spelling — then per-component matches for a multi-word
phrase, then no result. Imported definitions are always rendered as plain text.

### Bare-form lookup

A dictionary knows `cloze` but its harvested form list may not know `clozes`, so
before 0.4.0 a perfectly ordinary plural reported "no dictionary match". When
both direct paths miss, LexiViet now derives regular English bare forms from the
spelling alone and accepts the first one that is a real headword in your
dictionary:

| You captured | Looked up as |
| --- | --- |
| `clozes`, `boxes`, `cities`, `movies` | `cloze`, `box`, `city`, `movie` |
| `running`, `hoping`, `willing` | `run`, `hope`, `will` |
| `noted`, `fixed`, `studied` | `note`, `fix`, `study` |

The rules are regular morphology only. Irregular forms (`went`, `children`,
`better`) stay the dictionary's job through its inflection table, where they are
well covered, and derivational endings (`happiness`, `national`) and
comparatives (`-er`, `-est`) are deliberately excluded — stripping `-er` turns
`corner` into `corn` and `number` into `numb`.

A derived match is labelled the same as a dictionary-supplied base form, because
the headword shown was checked against your real dictionary either way. A
candidate that is not a headword matches nothing, so a wrong guess is silent
rather than misleading. The derived probe runs only after both direct lookups
miss, so a word the dictionary already knows costs no extra work.

Word text is never rewritten. The derived form is a lookup key; the Collection
and the review card always show what you actually read.

The same derivation folds duplicate captures. Capturing `clozes` after `cloze`
adds a second occurrence to the one entry instead of creating a near-twin, and
the entry keeps the text you captured first. Dedup gets one answer where lookup
gets several, so where a form is genuinely ambiguous — `leaves` could be `leaf`
or `leave` — dedup declines rather than guess, and you get two entries. A missed
merge is harmless; merging two unrelated words is not.

This runs with no dictionary at all, so a word dedups the same way before and
after you import one.

### FVDP release gate

Free Vietnamese Dictionary Project (FVDP) data remains import-only pending
clearance of the dictionary data's redistribution licence. LexiViet does not
bundle an FVDP dictionary, and a release must not generate or add
`public/dictionaries/fvdp-v1.json` until primary-source redistribution terms
have been established and approved. The source record and current gate are in
`third_party/fvdp/NOTICE.md`.

Until that gate clears, a fresh install has no dictionary: lookup reports that the
default dictionary is unavailable until you import one.

### Convert a local Kaikki extract

Users obtain the raw Kaikki Vietnamese-Wiktionary JSONL extract outside
LexiViet and keep it as a local file. From the repository root, convert that
file with the local Node.js tool:

```bash
node scripts/convert-kaikki.mjs --input /path/to/viwiktionary.jsonl --output /path/to/kaikki-en-vi-v1.json
```

The converter reads the local JSONL file one line at a time and writes a
`lexiviet.dictionary` V1 JSON file. It performs no download or other network
request. Import the generated JSON file with the dashboard's **Import
dictionary** control.

Kaikki-derived output is attributed to Vietnamese Wiktionary contributors and
is licensed under CC BY-SA 4.0. Anyone who uses or redistributes a converted
dictionary remains responsible for preserving the required attribution and
complying with the licence's share-alike terms, including checking the source
file's dump date and attribution information.

The converter also carries each word's IPA transcription into the dictionary
file, and the format change is backward compatible: a dictionary imported
before this was added still imports fine, it simply shows no transcriptions. To
see IPA on words you already imported, reconvert your Kaikki extract with the
command above and reimport the resulting file.

## Pronunciation

Selecting a saved word or phrase offers **Play pronunciation**, which speaks the
saved English text through Chrome's local text-to-speech. LexiViet chooses a named
English voice that is not remote and belongs to an identified speech engine, and
passes both the voice name and its extension id so a duplicate voice name cannot
resolve to a different engine. If no fully identified local voice is available,
pronunciation reports itself unavailable rather than falling back to a network
voice. No audio is recorded, cached, or stored.

A saved word or phrase with a dictionary transcription also shows its IPA next
to the text; a phrase with no transcription of its own shows one per word
instead. With no dictionary match, the transcription an **Explain with AI**
request returned is shown instead, marked **AI** to note it was generated
rather than attested by the dictionary.

## Export and backup

The dashboard's **Settings** tab offers two downloads and one restore.

**Export vault (.zip)** writes one Markdown note per entry, with Vietnamese
headings and YAML frontmatter carrying tags, source URL, capture date, and
review state. Unzip it into an Obsidian vault or read the Markdown anywhere. It
is one-way: LexiViet never reads those notes back, and editing them changes
nothing in the extension.

**Download backup (.json)** writes a versioned document holding your entries,
review scheduling, review history, and AI provider choice. This is the restore
path.

A backup **excludes your API key and your imported dictionary**. The key is left
out so a backup is not a credential you have to guard; the dictionary is left out
because it is far larger than everything else combined, you already have the file
you imported, and a backup carrying Kaikki-derived text would make you a
redistributor under CC BY-SA. Keep your dictionary file alongside your backup.

**Restoring replaces.** Your entries, review scheduling, and review history
become exactly what the file holds, after you confirm. Your API key and imported
dictionary are untouched. A backup whose optional annotations are damaged still
restores: the malformed ones are discarded and reported by kind, so a partial
recovery never presents itself as a clean one. Malformed *required* data rejects
the file and writes nothing.

Export and backup add **no permission** and make no network request. Files are
saved with an object-URL anchor click, so they land in your browser's default
download folder.

## Phase 1 scope

Phase 1 establishes a Chrome Manifest V3 extension foundation for capturing selected words and sentences, storing entries locally, and presenting the initial popup and dashboard experiences. It uses only the permissions needed for active-tab capture, context menus, scripting, and local storage. Network access and additional permissions are out of scope.

## Phase 2 scope

Phase 2 adds an offline dictionary and pronunciation. The dashboard imports one
learner-selected JSON dictionary that atomically replaces the active index; lookup
applies the documented precedence to a saved word or phrase; and definitions render
as plain text only. Phase 2 added the `tts` permission and nothing else.

An imported dictionary survives restarts and is never replaced by automatic
default seeding — only an explicitly confirmed restore can replace it. A rejected
import leaves the previous dictionary usable. Dictionary lookup and pronunciation
apply to words and phrases, never to sentence entries.

## Phase 3 scope

Phase 3 adds spaced-repetition review. Saved words and phrases become review
cards, a parked sentence can receive up to ten clozes on contiguous word spans,
and one mixed queue presents due cards with a configurable daily new-card limit.
Grading uses Again, Hard, Good, and Easy through the FSRS scheduler in
`src/lib/srs.ts`, the only module that owns scheduling. A bounded review log of
the newest 10,000 records feeds the Statistics tab, which reports a trimmed flag
so a capped log is never presented as a lifetime total.

A cloze stores token index spans rather than text, which is safe because Phase 3
adds no sentence-text editing. Archiving an entry suspends its cards; restoring
resumes them. Word cards have no fixed back side — LexiViet cannot guarantee a
Vietnamese gloss without an imported dictionary, so revealing a word card shows
your note and source context, with dictionary lookup and pronunciation available
on demand. Revealing a cloze card shows the sentence's note and source context.

Grading the last card in a session refetches the queue, so the counts and the
next due time you see are always computed after your most recent grade — a card
you graded **Again** is due in about a minute, and the exhausted view says so.

### Review limits and storage

New cards enter at your daily new-card limit. The due side is served 200 cards at
a time; the due total always reports every card that is due, and the next batch
arrives when the current session drains. This keeps one queue response small if
you return to a large backlog.

The review log keeps its newest 10,000 records, roughly 1.7 MB, in the same
`chrome.storage.local` quota as your imported dictionary. A grade writes the card
and its log record together, so if the quota is exhausted the grade is rejected
whole and reported as **Could not save that grade** — no card is ever advanced
without its log record. Importing a smaller dictionary frees space.

Scheduling runs entirely in the browser. Phase 3 adds no manifest permission and
makes no network request. Reverse Vietnamese-to-English cards, typed answer
checking, grade undo, and review notifications are out of scope.

## Phase 4 scope

Phase 4 turns a captured entry into Vietnamese through two independent sources,
each on an explicit click. **Translate** uses a Google-compatible endpoint and
needs no credential. **Explain with AI** uses an API key you supply, and returns a
Vietnamese translation together with a structured explanation — meaning, part of
speech, a usage note, and an example — prompted with the source context the entry
was actually read in, so a word is explained in the sense you encountered.

Both actions apply to words, phrases, and sentences. Each result occupies its own
write-once slot: a request never overwrites an existing result, neither source can
overwrite the other, and neither touches your note, your tags, or the captured
English. Clearing a slot is a separate deliberate action, after which you can
request again. Collection search matches Vietnamese translations and meanings, so
you can find an entry by the meaning you remember rather than the English you
forgot.

Review shows stored Vietnamese read-only when you reveal a card. There are no
request buttons there, so a study session stays fast and spends nothing.

### Providers and your API key

Choose OpenAI, DeepSeek, or OpenRouter in the dashboard's **Settings** tab. All
three speak the same wire format, so one adapter serves them. The model name is a
free-text field with a per-provider default, deliberately not a fixed list: vendor
model IDs change faster than this extension ships, so if a request is rejected,
check the provider's current model list and update the field.

Your key is stored on this device only, is never displayed again after you save it,
and is never returned by any internal message — the dashboard only ever learns
whether a key is configured. **It is not encrypted at rest**, so anyone with read
access to your Chrome profile directory could recover it. Remove it from Settings
at any time.

### Spending safeguards

The AI path spends your API credit, so LexiViet constrains it deliberately:

- No automatic calls anywhere — not at capture, not during review, not on a timer.
- No bulk action. There is no "translate everything" control.
- Every rejection is decided *before* the request is sent, so a refused action
  costs nothing.
- A duplicate click while a request is in flight is refused rather than billed
  twice.

### Known limitation of the translation source

The translation endpoint is an undocumented Google service used without a key. It
is rate-limited by IP address and can start refusing requests or change its
response format without notice, in which case **Translate** reports a recoverable
error and stores nothing. Switching to a keyed, supported translation API is a
contained change: the provider seam is a single module.

### Handling of untrusted text

Translation output, AI output, and imported dictionary text are all treated as
untrusted and rendered only as plain text — never as HTML, Markdown, or a link.
The AI prompt includes text from the page you were reading, so a hostile page can
try to influence the reply; that reply can only ever become misleading stored
text, because it is never executed, linked, or navigated to.

`src/lib/net.ts` is the only module in the codebase that performs a network
request, and `tests/architecture.test.ts` enforces that mechanically rather than
by convention.

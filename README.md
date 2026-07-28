# LexiViet

LexiViet is a local-first Chrome extension for Vietnamese speakers learning
English while reading the web. It captures English words, phrases, and sentences
with their source context, explains them in Vietnamese from a dictionary you
import, speaks them with the browser's local text-to-speech, and schedules recall
with FSRS spaced repetition.

Your data stays in your browser. LexiViet makes no network request: it has no host
permissions, downloads no dictionary, and sends no text to any service.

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
| 4–6 | Translation/AI, export/backup, encrypted folder sync (not yet built) |

The permission set is exactly `activeTab`, `contextMenus`, `scripting`, `storage`,
and `tts`. There are no host permissions.

## Local English-to-Vietnamese dictionaries

LexiViet imports provider-neutral `lexiviet.dictionary` V1 JSON files from the
dashboard. Dictionary files stay on the user's device; the extension does not
download dictionary data or send lookup text to a dictionary service.

Lookup runs against the saved entry's own text, in this order: exact headword,
then single-word base form, then per-component matches for a multi-word phrase,
then no result. Imported definitions are always rendered as plain text.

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

## Pronunciation

Selecting a saved word or phrase offers **Play pronunciation**, which speaks the
saved English text through Chrome's local text-to-speech. LexiViet chooses a named
English voice that is not remote and belongs to an identified speech engine, and
passes both the voice name and its extension id so a duplicate voice name cannot
resolve to a different engine. If no fully identified local voice is available,
pronunciation reports itself unavailable rather than falling back to a network
voice. No audio is recorded, cached, or stored.

## Phase 1 scope

Phase 1 establishes a Chrome Manifest V3 extension foundation for capturing selected words and sentences, storing entries locally, and presenting the initial popup and dashboard experiences. It uses only the permissions needed for active-tab capture, context menus, scripting, and local storage. Network access and additional permissions are out of scope.

## Phase 1 manual verification

1. Run npm run dev, load .output/chrome-mv3-dev in chrome://extensions, and open an HTTPS page.
2. Select Take into account; save it from the context menu, then save a case/whitespace variant from the popup. The dashboard shows one word with two occurrences.
3. Select a full sentence; save it with the sentence action. The dashboard shows a separate sentence entry.
4. Trigger both keyboard shortcuts from a selected page and verify the same capture results.
5. Search by text and tag; edit a note and tags; archive and restore the entry. Reload the dashboard and verify the changes remain.
6. Open chrome://newtab; a capture must not crash and retained source URL, title, and domain are blank.
7. Inspect the background service worker console; no network request is made during all steps.

## Phase 2 scope

Phase 2 adds an offline dictionary and pronunciation. The dashboard imports one
learner-selected JSON dictionary that atomically replaces the active index; lookup
applies the documented precedence to a saved word or phrase; and definitions render
as plain text only. Phase 2 added the `tts` permission and nothing else.

An imported dictionary survives restarts and is never replaced by automatic
default seeding — only an explicitly confirmed restore can replace it. A rejected
import leaves the previous dictionary usable. Dictionary lookup and pronunciation
apply to words and phrases, never to sentence entries.

## Phase 2 manual verification

1. Run npm run dev and load the extension. Open the dashboard's Dictionary area; with no import it reports that the default dictionary is unavailable.
2. Convert a Kaikki extract with the command above, then import the generated JSON. The status shows the source name, attribution, licence, entry count, and activation time.
3. Import a malformed file (for example a truncated JSON file). The import is rejected with a specific message and the previously active dictionary still works.
4. Select a saved word that exists in the dictionary and click **Look up dictionary**. Confirm the match label and that Vietnamese meanings appear as plain text.
5. Select a saved multi-word phrase that has no phrase entry. Confirm component matches are labelled per component.
6. Import a dictionary whose meaning text contains `<img src=x onerror=alert(1)>`. Confirm it displays as literal text and that no dialog appears.
7. Click **Play pronunciation** on a word. Confirm speech plays, or that a concise unavailable message appears on a machine with no local English voice.
8. Select a sentence entry. Confirm it offers no dictionary or pronunciation action.
9. Reload the dashboard and confirm the imported dictionary is still active.
10. Inspect the background service worker console; no network request is made during any step.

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

## Phase 3 manual verification

1. Run `npm run dev` and load `.output/chrome-mv3-dev` in `chrome://extensions`.
2. Capture a word and a sentence, then open the dashboard.
3. On the Collection tab, select the sentence, click two neighbouring words, and
   add a cloze. Confirm the blanked preview appears and that adding the same span
   twice is rejected.
4. Open the Review tab. Confirm the word and the cloze both appear, that the
   cloze prompt hides its span behind `[...]`, and that the answer stays hidden
   until you click **Show answer**.
5. Grade the two cards you have. Grading is Again, Hard, Good, or Easy;
   confirm the queue advances and no error appears. Trying all four grades in
   one sitting is not possible with only two cards, since a graded card's next
   due time can be minutes to days out — revisit the tab as cards come due to
   exercise the remaining grades.
6. Grade your last card **Again**. Confirm the exhausted view reports a next due
   time about one minute out rather than omitting it — this is the refetch that
   fires when a session drains.
7. Open the Statistics tab. Confirm due counts, state counts, a pass rate, a
   streak of 1 day, and one bar per day across the thirty-day review chart. Set
   the daily new-card limit to 0, reopen the Review tab, and confirm it reports
   the limit is reached.
8. Archive a reviewed word on the Collection tab and confirm it leaves the review
   queue. Restore it and confirm it is no longer suspended; re-enter the Review
   tab once the card is due again to see it reappear.
9. Reload the dashboard and confirm cards, clozes, and statistics persist.
10. Inspect the background service worker console; no network request is made
    during any step.

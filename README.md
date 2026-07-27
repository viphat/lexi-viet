# LexiViet

LexiViet is a Chrome extension for saving English vocabulary from reading contexts.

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

## Local English-to-Vietnamese dictionaries

LexiViet imports provider-neutral `lexiviet.dictionary` V1 JSON files from the
dashboard. Dictionary files stay on the user's device; the extension does not
download dictionary data or send lookup text to a dictionary service.

### FVDP release gate

Free Vietnamese Dictionary Project (FVDP) data remains import-only pending
clearance of the dictionary data's redistribution licence. LexiViet does not
bundle an FVDP dictionary, and a release must not generate or add
`public/dictionaries/fvdp-v1.json` until primary-source redistribution terms
have been established and approved. The source record and current gate are in
`third_party/fvdp/NOTICE.md`.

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

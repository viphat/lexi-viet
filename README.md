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

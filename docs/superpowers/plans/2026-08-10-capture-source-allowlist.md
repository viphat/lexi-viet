# Capture Source Allowlist Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record a capture's source only when the tab was an http(s) page or a local file, and render a local file path as text rather than a link that cannot navigate.

**Architecture:** `src/lib/source.ts` is the single place a `RawCaptureSource` becomes a stored `Occurrence`, so replacing its scheme blocklist with an allowlist covers every capture gesture at once. The same module then exports `isLinkableSource` so the dashboard's render decision reads from the same scheme table, and the two cannot drift apart. No model, store, or request-type change.

**Tech Stack:** TypeScript, WXT (Chrome extension), React 19, Vitest + jsdom, @testing-library/react.

**Spec:** `docs/superpowers/specs/2026-08-10-capture-source-allowlist-design.md`

## Global Constraints

- `src/lib/source.ts` stays a pure module: no browser API, no storage, no network.
- No change to `src/shared/model.ts`, `src/lib/entry-store.ts`, the `LexiVietRequest` union, or `wxt.config.ts` manifest permissions.
- No new runtime dependency, no new network request, no new visible non-English string.
- `surrounding` and `capturedAt` are produced identically on every path, whether or not source identity is blanked.
- `sourceUrl` stores the caller's `input.url` verbatim, never `URL.href` — `href` normalizes, and existing stored http captures must not start acquiring trailing slashes.
- No migration and no schema version: entries already saved keep whatever source they have.
- `tsconfig.json` excludes `tests`, so `npm run typecheck` does not check test files. Type errors in tests will not fail CI; correctness of test code is established by running it.
- Test commands: `npm run test:run -- <path>` for a file, `npm run typecheck` for types. Do not run bare `npm test` — it starts Vitest in watch mode and will not exit.

---

### Task 1: Allowlist the schemes a source can come from

Replaces the five-scheme blocklist in `sanitizeOccurrence` with an allowlist of `http:`, `https:`, and `file:`, and stops an unparseable tab URL from throwing out of the function and failing the whole capture.

**Files:**
- Modify: `src/lib/source.ts` (entire 15-line file is rewritten)
- Test: `tests/source.test.ts` (currently one test; grows to eight)

**Interfaces:**
- Consumes: `Occurrence` and `RawCaptureSource` from `src/shared/model.ts` — already imported by the file. `RawCaptureSource` is `{ title: string; url: string; surrounding: string }`; `Occurrence` is `{ sourceTitle: string; sourceUrl: string; sourceDomain: string; surrounding: string; capturedAt: number }`.
- Produces: `sanitizeOccurrence(input: RawCaptureSource): Occurrence` — same signature as today, changed behavior. Also a module-private `parseUrl(url: string): URL | null` and a module-private `sourceSchemes: Set<string>`; Task 2 builds on both.

- [ ] **Step 1: Write the failing tests**

Replace the entire contents of `tests/source.test.ts` with:

```ts
import { describe, expect, it } from 'vitest';
import { sanitizeOccurrence } from '../src/lib/source';

const surrounding = 'A running account of the day.';

describe('sanitizeOccurrence', () => {
  it('keeps an https source whole and trims its title', () => {
    const occurrence = sanitizeOccurrence({
      title: '  Article  ',
      url: 'https://example.com/a?q=1',
      surrounding,
    });

    expect(occurrence).toMatchObject({
      sourceTitle: 'Article',
      sourceUrl: 'https://example.com/a?q=1',
      sourceDomain: 'example.com',
      surrounding,
    });
  });

  it('records a local file source, which has no domain', () => {
    const occurrence = sanitizeOccurrence({
      title: 'Guide.pdf',
      url: 'file:///Users/reader/Documents/Guide.pdf',
      surrounding,
    });

    expect(occurrence).toMatchObject({
      sourceTitle: 'Guide.pdf',
      sourceUrl: 'file:///Users/reader/Documents/Guide.pdf',
      sourceDomain: '',
      surrounding,
    });
  });

  it('blanks browser-page metadata but keeps surrounding text', () => {
    const occurrence = sanitizeOccurrence({
      title: 'New Tab',
      url: 'chrome://newtab/',
      surrounding: 'Read this.',
    });

    expect(occurrence).toMatchObject({
      sourceTitle: '',
      sourceUrl: '',
      sourceDomain: '',
      surrounding: 'Read this.',
    });
  });

  // A `data:` URI is the whole document inlined into its own address. Stored as
  // a citation it is both useless and unbounded in length.
  it('blanks an inline data URI', () => {
    const occurrence = sanitizeOccurrence({
      title: 'Inline',
      url: 'data:text/html,<p>hi</p>',
      surrounding,
    });

    expect(occurrence).toMatchObject({
      sourceTitle: '',
      sourceUrl: '',
      sourceDomain: '',
      surrounding,
    });
  });

  // The two schemes that most cleanly show why this is an allowlist: neither is
  // a browser-internal page by name, so no blocklist would have caught them.
  it.each([
    ['view-source:https://example.com/a'],
    ['devtools://devtools/bundled/inspector.html'],
  ])('blanks a developer-tooling source (%s)', (url) => {
    const occurrence = sanitizeOccurrence({ title: 'Tooling', url, surrounding });

    expect(occurrence).toMatchObject({
      sourceTitle: '',
      sourceUrl: '',
      sourceDomain: '',
      surrounding,
    });
  });

  // This used to throw out of `new URL()` and reject the whole capture, losing
  // the selection over a source field the learner never asked for.
  it('blanks an unparseable URL instead of failing the capture', () => {
    const occurrence = sanitizeOccurrence({
      title: 'Nowhere',
      url: 'not a url',
      surrounding,
    });

    expect(occurrence).toMatchObject({
      sourceTitle: '',
      sourceUrl: '',
      sourceDomain: '',
      surrounding,
    });
  });

  it('blanks an empty URL', () => {
    const occurrence = sanitizeOccurrence({ title: 'Nowhere', url: '', surrounding });

    expect(occurrence).toMatchObject({
      sourceTitle: '',
      sourceUrl: '',
      sourceDomain: '',
      surrounding,
    });
  });
});
```

- [ ] **Step 2: Run the tests and confirm exactly the right ones fail**

Run: `npm run test:run -- tests/source.test.ts`

Expected: **4 failed, 4 passed.** Do not proceed if the counts differ.

Failing (the new behavior):
- `blanks an inline data URI` — assertion mismatch; the current blocklist stores `data:text/html,<p>hi</p>` in `sourceUrl` and keeps `sourceTitle: 'Inline'`.
- `blanks a developer-tooling source (view-source:https://example.com/a)` — same mismatch.
- `blanks a developer-tooling source (devtools://devtools/bundled/inspector.html)` — same mismatch.
- `blanks an unparseable URL instead of failing the capture` — `TypeError: Invalid URL`, thrown from inside `sanitizeOccurrence`, not an assertion failure.

Passing already (regression guards, and that is the point of writing them):
- `keeps an https source whole and trims its title`
- `records a local file source, which has no domain`
- `blanks browser-page metadata but keeps surrounding text`
- `blanks an empty URL`

- [ ] **Step 3: Rewrite the module**

Replace the entire contents of `src/lib/source.ts` with:

```ts
import type { Occurrence, RawCaptureSource } from '../shared/model';

/**
 * A capture's source is recorded only when the tab was somewhere the learner
 * could go back to: a page served over http(s), or a file they opened in the
 * browser. An allowlist rather than a blocklist, because the set of schemes a
 * browser can show its own UI on grows with every release, and each one missed
 * was stored as a citation — a `chrome-search://` URL, or an entire document
 * inlined into a `data:` URI.
 */
const sourceSchemes = new Set(['http:', 'https:', 'file:']);

function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    // An unparseable tab URL is not a source, and asking must not throw: this
    // threw out of `sanitizeOccurrence` and rejected the whole capture.
    return null;
  }
}

export function sanitizeOccurrence(input: RawCaptureSource): Occurrence {
  const parsed = parseUrl(input.url);
  const source = parsed && sourceSchemes.has(parsed.protocol) ? parsed : null;

  return {
    sourceTitle: source ? input.title.trim() : '',
    // Deliberately `input.url`, not `source.href`: `href` normalizes, and
    // stored http captures must not start growing trailing slashes.
    sourceUrl: source ? input.url : '',
    // `file:` URLs have no host, so this is empty for them by construction.
    sourceDomain: source?.hostname ?? '',
    surrounding: input.surrounding.trim(),
    capturedAt: Date.now(),
  };
}
```

- [ ] **Step 4: Run the tests and confirm they all pass**

Run: `npm run test:run -- tests/source.test.ts`

Expected: **8 passed, 0 failed.**

- [ ] **Step 5: Run the suites that consume a sanitized occurrence**

Run: `npm run test:run -- tests/background.test.ts tests/entry-store.test.ts`

Expected: all pass, no change in counts from before this task. These cover the capture paths that call `sanitizeOccurrence`; `tests/background.test.ts:436` asserts a stored `https` occurrence and is the end-to-end guard that the allowlist did not break the normal case.

- [ ] **Step 6: Typecheck**

Run: `npm run typecheck`

Expected: no output, exit 0.

- [ ] **Step 7: Commit**

```bash
git add src/lib/source.ts tests/source.test.ts
git commit -m "fix: allowlist the schemes a capture source can come from

The blocklist named five browser schemes, so anything it did not name was
stored as a citation: a \`data:\` URI carrying a whole inlined document, a
\`view-source:\` or \`devtools:\` address, a \`chrome-search:\` page, or
whatever scheme ships next. Allow http, https, and file instead, and blank
everything else by default.

An unparseable tab URL used to throw out of \`new URL()\` and reject the
entire capture, losing the selection over a source field the learner never
asked for. It now blanks the source and saves the entry."
```

---

### Task 2: Show a local file source as text, not a link

A `file://` path is a real source worth recording, but Chrome refuses to navigate to it from an extension page, so linking it produces a link that silently does nothing when clicked.

**Files:**
- Modify: `src/lib/source.ts` (add `linkSchemes` and export `isLinkableSource`)
- Modify: `entrypoints/dashboard/CollectionView.tsx` (add the `isLinkableSource` import; add `SourceLocation` above `SourceList` at line 106; replace the URL branch inside `SourceList` at lines 118-122)
- Modify: `entrypoints/dashboard/style.css:203`
- Test: `tests/source.test.ts` (add an `isLinkableSource` describe block)
- Test: `tests/dashboard.test.tsx` (add two fixtures and two tests)

**Interfaces:**
- Consumes: `parseUrl` and `sourceSchemes` from Task 1, both module-private in `src/lib/source.ts`. `sourceSchemes` is rewritten in this task to derive from `linkSchemes`; the set it contains is unchanged (`http:`, `https:`, `file:`), so `sanitizeOccurrence`'s behavior and Task 1's eight tests are untouched.
- Produces: `isLinkableSource(url: string): boolean` exported from `src/lib/source.ts` — true only for `http:` and `https:`.

- [ ] **Step 1: Write the failing unit tests**

Append to `tests/source.test.ts`, after the closing `});` of the `sanitizeOccurrence` describe block:

```ts
describe('isLinkableSource', () => {
  // `file:` is the whole reason this is a separate question from "is it a
  // source": it is stored, and it must not be offered as a link.
  it.each([
    ['https://example.com/a', true],
    ['http://example.com/a', true],
    ['file:///Users/reader/Documents/Guide.pdf', false],
    ['data:text/html,<p>hi</p>', false],
    ['chrome://newtab/', false],
    ['not a url', false],
    ['', false],
  ])('rates %s as linkable: %s', (url, linkable) => {
    expect(isLinkableSource(url)).toBe(linkable);
  });
});
```

And change the import at the top of the same file from:

```ts
import { sanitizeOccurrence } from '../src/lib/source';
```

to:

```ts
import { isLinkableSource, sanitizeOccurrence } from '../src/lib/source';
```

- [ ] **Step 2: Run the unit tests to verify they fail**

Run: `npm run test:run -- tests/source.test.ts`

Expected: the 7 `isLinkableSource` cases fail with `TypeError: isLinkableSource is not a function`. The 8 `sanitizeOccurrence` tests still pass.

- [ ] **Step 3: Export the predicate**

In `src/lib/source.ts`, replace this line:

```ts
const sourceSchemes = new Set(['http:', 'https:', 'file:']);
```

with:

```ts
const linkSchemes = new Set(['http:', 'https:']);
// A file the learner opened in the browser is a real source, even though it is
// not one a link can reach — see `isLinkableSource`.
const sourceSchemes = new Set([...linkSchemes, 'file:']);
```

Then add this export at the end of the file, below `sanitizeOccurrence`:

```ts
/**
 * Whether a stored `sourceUrl` can be offered as a link. A `file://` path is
 * worth recording but Chrome refuses to navigate to it from an extension page,
 * so linking it produces a link that silently does nothing when clicked.
 */
export function isLinkableSource(url: string): boolean {
  const parsed = parseUrl(url);
  return parsed !== null && linkSchemes.has(parsed.protocol);
}
```

- [ ] **Step 4: Run the unit tests to verify they pass**

Run: `npm run test:run -- tests/source.test.ts`

Expected: **15 passed, 0 failed.**

- [ ] **Step 5: Write the failing dashboard tests**

In `tests/dashboard.test.tsx`, add this import below the existing `DashboardApp` import at line 4:

```tsx
import type { Occurrence } from '../src/shared/model';
```

Then change the `wordEntry` fixture's `occurrences: []` to `occurrences: [] as Occurrence[]`, so the two fixtures below can spread it and supply real occurrences without narrowing to `never[]`. The line at `tests/dashboard.test.tsx:10` becomes:

```tsx
  occurrences: [] as Occurrence[], status: 'inbox' as const, createdAt: 1, updatedAt: 1,
```

Add these two fixtures immediately after the `sentenceEntry` fixture (around line 97):

```tsx
const capture = (sourceUrl: string, sourceDomain: string): Occurrence => ({
  sourceTitle: 'Guide', sourceUrl, sourceDomain,
  surrounding: 'A running account of the day.', capturedAt: 1,
});

const webSourceEntry = {
  ...wordEntry,
  id: 'w-web',
  occurrences: [capture('https://example.com/a', 'example.com')],
};

// A `file://` source has no host, which is why `sourceDomain` is empty here.
const fileSourceEntry = {
  ...wordEntry,
  id: 'w-file',
  occurrences: [capture('file:///Users/reader/Documents/Guide.pdf', '')],
};
```

Add these two tests inside the `describe('DashboardApp', ...)` block, immediately before the `it('cancels permanent deletion without sending a request', ...)` test:

```tsx
// The first entry is selected on load, so the Source section of the detail
// pane is rendered without any clicking.
it('links an http source', async () => {
  installBasicRuntime({ entries: [webSourceEntry] });
  render(<DashboardApp />);

  await results().findByText('running account');

  const link = within(screen.getByRole('region', { name: 'Source' }))
    .getByRole('link', { name: 'https://example.com/a' });
  expect(link.getAttribute('href')).toBe('https://example.com/a');
});

// Chrome refuses `file://` navigation from an extension page, so a link here
// would look clickable and do nothing.
it('shows a local file source as text rather than a dead link', async () => {
  installBasicRuntime({ entries: [fileSourceEntry] });
  render(<DashboardApp />);

  await results().findByText('running account');

  const source = within(screen.getByRole('region', { name: 'Source' }));
  expect(source.getByText('file:///Users/reader/Documents/Guide.pdf')).toBeTruthy();
  expect(source.queryByRole('link')).toBeNull();
});
```

- [ ] **Step 6: Run the dashboard tests to verify the right one fails**

Run: `npm run test:run -- tests/dashboard.test.tsx`

Expected: `shows a local file source as text rather than a dead link` fails — `queryByRole('link')` returns the anchor the current `SourceList` renders for every non-empty URL, so the `toBeNull()` assertion fails. `links an http source` passes already; it is the guard that this task does not break the normal case.

- [ ] **Step 7: Render the three cases**

In `entrypoints/dashboard/CollectionView.tsx`, add this import directly above the `../../src/shared/dictionary` import block (line 3), matching how `ClozeEditor.tsx` imports from `src/lib`:

```tsx
import { isLinkableSource } from '../../src/lib/source';
```

Then insert this component directly above `function SourceList` (line 106):

```tsx
/**
 * Three cases, not two: a linkable page, a source that is recorded but cannot
 * be linked (a `file://` path — Chrome refuses that navigation from an
 * extension page), and no source at all.
 */
function SourceLocation({ url }: { url: string }) {
  if (!url) return <span>No source URL</span>;
  if (!isLinkableSource(url)) return <span className="source-path">{url}</span>;

  return <a href={url} target="_blank" rel="noreferrer">{url}</a>;
}
```

Then replace lines 118-122 — this block:

```tsx
          {source.sourceUrl ? (
            <a href={source.sourceUrl} target="_blank" rel="noreferrer">
              {source.sourceUrl}
            </a>
          ) : <span>No source URL</span>}
```

with:

```tsx
          <SourceLocation url={source.sourceUrl} />
```

- [ ] **Step 8: Keep a long path from breaking the layout**

`.source-list a` carries `overflow-wrap: anywhere`, and a long `file:///Users/...` path in a bare span would overflow the grid column. In `entrypoints/dashboard/style.css`, replace line 203 — this line:

```css
.source-list a { overflow-wrap: anywhere; color: var(--sky-700); }
```

with these two:

```css
.source-list a, .source-list .source-path { overflow-wrap: anywhere; }
.source-list a { color: var(--sky-700); }
```

The wrap is shared; the link colour stays on the anchor alone, so the unlinked path reads as body text.

- [ ] **Step 9: Run the dashboard tests to verify they pass**

Run: `npm run test:run -- tests/dashboard.test.tsx`

Expected: all pass, including both new tests.

- [ ] **Step 10: Run the whole suite and typecheck**

Run: `npm run test:run`

Expected: all files pass. `tests/review-queue.test.ts`, `tests/cloze.test.ts`, `tests/cloze-editor.test.tsx`, and `tests/entry-store.test.ts` all build occurrences with empty `sourceUrl`, which reaches the `No source URL` branch exactly as before.

Run: `npm run typecheck`

Expected: no output, exit 0.

- [ ] **Step 11: Commit**

```bash
git add src/lib/source.ts entrypoints/dashboard/CollectionView.tsx entrypoints/dashboard/style.css tests/source.test.ts tests/dashboard.test.tsx
git commit -m "fix: show a local file source as text, not a dead link

Chrome refuses \`file://\` navigation from an extension page, so the anchor
the Collection view rendered for a local-file source looked clickable and
did nothing. Render the path as text instead.

The scheme table lives in one module, so the stored-or-not decision and the
linkable-or-not decision cannot drift into a state where something is stored
but rendered as a link that goes nowhere."
```

---

## Manual verification

Neither task changes anything the automated suite cannot reach, so this is a
confirmation rather than a gate. Run it once after Task 2.

- [ ] `npm run build` — expect exit 0.
- [ ] Load the unpacked extension from `.output/chrome-mv3`, open a normal
  article, select a word, and save it with the context menu. The Collection
  entry's Source section shows the title, a clickable URL, and the domain.
- [ ] Open a local PDF or HTML file with a `file://` URL (this needs "Allow
  access to file URLs" on the extension's details page for the selection to be
  readable), select a word, and save it. The Source section shows the path as
  plain text with no link and no domain line.
- [ ] Open a `data:`, `blob:`, or `view-source:` tab, select some text, and
  save it with the context menu rather than the keyboard shortcut — the
  context menu reaches `info.selectionText` from Chrome itself, so it works
  even on a page the extension cannot inject a content script into, which a
  `chrome://` page would rule out. Confirm the capture succeeds and the
  Collection entry's Source section is blank (no title, no URL, no domain),
  rather than the capture failing or a source being recorded. This is the
  observable new behavior: this scheme used to be stored verbatim, and it now
  blanks instead.

# LexiViet Phase 1 Capture and Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (- [ ]) syntax for tracking.

**Goal:** Build a local-only Chrome MV3 extension that captures selected English words, phrases, and sentences and manages them from a dashboard.

**Architecture:** WXT builds independent React popup and dashboard entrypoints around a Manifest V3 background service worker. The background owns typed runtime requests and serializes all chrome.storage.local mutations; pure domain modules remain independently testable with Vitest.

**Tech Stack:** TypeScript, WXT, React, Chrome MV3 APIs, Vitest, and Testing Library.

## Global Constraints

- Use WXT, React, and TypeScript; target Chrome Manifest V3.
- Declare only activeTab, contextMenus, scripting, and storage in Phase 1.
- Do not make network requests or request host permissions.
- The background service worker is the only writer to persisted entries.
- Preserve captured English text.
- Normalize only word/phrase deduplication: NFKC, curly apostrophe replacement, trim/collapse whitespace, lowercase comparison; keep hyphens and meaningful punctuation.
- Sentences are standalone parked entries with no clozes or review state.
- Use English labels only in Phase 1; do not add a localization mechanism yet.
- Do not add dictionary, TTS, FSRS, translation, AI, export, backup, restore, or sync code.

---

## File structure

| Path | Responsibility |
| --- | --- |
| package.json, wxt.config.ts, tsconfig.json, vitest.config.ts | WXT, React, test, type-check, and build configuration |
| README.md, AGENTS.md | Setup, loading, verification, and contributor rules |
| src/shared/model.ts | Persisted Phase 1 types and runtime request/result contracts |
| src/lib/normalize.ts, src/lib/source.ts | Pure normalization and source sanitization |
| src/lib/entry-store.ts | Serialized background-only local storage |
| src/lib/capture-service.ts, src/lib/active-selection.ts | Entry creation/dedupe and active-tab selection extraction |
| entrypoints/background.ts | Context menus, commands, typed request routing, dashboard opening |
| entrypoints/popup/* | Capture controls and feedback |
| entrypoints/dashboard/* | Inbox, search/filter, detail, note/tag edit, archive/restore |
| tests/**/*.test.ts(x) | Focused unit and component test coverage |

## Task 1: Bootstrap WXT, documentation, and test tooling

**Files:**
- Create: package.json
- Create: .gitignore
- Create: wxt.config.ts
- Create: tsconfig.json
- Create: vitest.config.ts
- Create: entrypoints/background.ts
- Create: entrypoints/popup/index.html
- Create: entrypoints/popup/main.tsx
- Create: entrypoints/dashboard/index.html
- Create: entrypoints/dashboard/main.tsx
- Create: README.md
- Create: AGENTS.md
- Create: tests/config.test.ts

**Interfaces:**
- Produces an installable WXT React project with dev, build, test:run, and typecheck scripts.
- Produces Chrome command names capture-word and capture-sentence for Task 5.

- [ ] **Step 1: Write the failing configuration test**

~~~ts
import { describe, expect, it } from 'vitest';
import config from '../wxt.config';

describe('WXT configuration', () => {
  it('declares only Phase 1 permissions and capture commands', () => {
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage',
    ]);
    expect(config.manifest?.commands).toMatchObject({
      'capture-word': expect.any(Object),
      'capture-sentence': expect.any(Object),
    });
  });
});
~~~

- [ ] **Step 2: Run the test to verify it fails**

Run: npm test -- --run tests/config.test.ts

Expected: FAIL because the project configuration and test runtime do not yet exist.

- [ ] **Step 3: Install the exact project capabilities and create configuration**

Run:

~~~bash
npm init -y
npm install react react-dom
npm install --save-dev wxt @wxt-dev/module-react typescript vitest @testing-library/react @testing-library/user-event jsdom @types/react @types/react-dom
~~~

Add these package scripts:

~~~json
{
  "type": "module",
  "scripts": {
    "dev": "wxt",
    "build": "wxt build",
    "prepare": "wxt prepare",
    "test": "vitest",
    "test:run": "vitest run",
    "typecheck": "tsc --noEmit"
  }
}
~~~

Create the WXT and Vitest configuration:

~~~ts
// wxt.config.ts
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'LexiViet',
    description: 'Capture English vocabulary from web reading context.',
    permissions: ['activeTab', 'contextMenus', 'scripting', 'storage'],
    commands: {
      'capture-word': {
        suggested_key: { default: 'Ctrl+Shift+Y', mac: 'Command+Shift+Y' },
        description: 'Save selected word or phrase',
      },
      'capture-sentence': {
        suggested_key: { default: 'Ctrl+Shift+U', mac: 'Command+Shift+U' },
        description: 'Save selected sentence',
      },
    },
  },
});
~~~

~~~ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
  plugins: [WxtVitest()],
  test: { environment: 'jsdom', include: ['tests/**/*.test.ts?(x)'] },
});
~~~

Create the minimal WXT entrypoints. The background must contain only:

~~~ts
export default defineBackground(() => undefined);
~~~

Create one popup and one dashboard HTML file, each with a root div and a module script pointing to ./main.tsx. Each initial main.tsx renders <main>LexiViet</main> with React.

Write README.md with prerequisites (Node.js LTS and Chrome); install, dev, load-unpacked, test, type-check, and build commands; and a Phase 1 scope section. Write AGENTS.md with these rules: run npm run typecheck, npm run test:run, and npm run build before handoff; only entry-store accessed by background writes chrome.storage.local; no Phase 1 network code or extra permissions; and keep all Phase 1 visible strings in English.

Create .gitignore with these exact ignored paths: node_modules/, .output/, and .wxt/.

- [ ] **Step 4: Run focused verification**

Run: npm test -- --run tests/config.test.ts

Expected: PASS.

Run: npm run build

Expected: PASS and WXT emits a Chrome MV3 build.

- [ ] **Step 5: Commit the bootstrap**

~~~bash
git add .gitignore package.json package-lock.json wxt.config.ts tsconfig.json vitest.config.ts entrypoints README.md AGENTS.md tests/config.test.ts
git commit -m "chore: bootstrap LexiViet Phase 1 extension"
~~~

## Task 2: Define the persisted model, normalization, and source safety

**Files:**
- Create: src/shared/model.ts
- Create: src/lib/normalize.ts
- Create: src/lib/source.ts
- Create: tests/normalize.test.ts
- Create: tests/source.test.ts

**Interfaces:**
- Produces Entry, WordEntry, SentenceEntry, Occurrence, CaptureKind, CaptureInput, CaptureResult, and PatchEntryInput.
- Produces normalizeWordPhrase(text: string): string and sanitizeOccurrence(input: RawCaptureSource): Occurrence.

- [ ] **Step 1: Write failing pure-function tests**

~~~ts
// tests/normalize.test.ts
import { describe, expect, it } from 'vitest';
import { normalizeWordPhrase } from '../src/lib/normalize';

describe('normalizeWordPhrase', () => {
  it('normalizes casing, apostrophes, and whitespace', () => {
    expect(normalizeWordPhrase('  Take\u00a0into\u2019account  ')).toBe("take into'account");
  });
  it('keeps hyphens meaningful', () => {
    expect(normalizeWordPhrase('look-up')).not.toBe(normalizeWordPhrase('look up'));
  });
});
~~~

~~~ts
// tests/source.test.ts
import { describe, expect, it } from 'vitest';
import { sanitizeOccurrence } from '../src/lib/source';

describe('sanitizeOccurrence', () => {
  it('blanks browser-page metadata but keeps surrounding text', () => {
    const occurrence = sanitizeOccurrence({
      title: 'New Tab', url: 'chrome://newtab/', surrounding: 'Read this.',
    });
    expect(occurrence).toMatchObject({
      sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: 'Read this.',
    });
  });
});
~~~

- [ ] **Step 2: Run the tests to verify they fail**

Run: npm test -- --run tests/normalize.test.ts tests/source.test.ts

Expected: FAIL because the modules do not exist.

- [ ] **Step 3: Implement the domain types and pure functions**

~~~ts
// src/shared/model.ts
export type Status = 'inbox' | 'archived';
export type CaptureKind = 'word' | 'sentence';
export interface Occurrence {
  sourceTitle: string; sourceUrl: string; sourceDomain: string;
  surrounding: string; capturedAt: number;
}
export interface WordEntry {
  kind: 'word'; id: string; text: string; normalized: string; note: string;
  tags: string[]; occurrences: Occurrence[]; createdAt: number;
  updatedAt: number; status: Status;
}
export interface SentenceEntry {
  kind: 'sentence'; id: string; text: string; note: string; tags: string[];
  source: Occurrence; createdAt: number; updatedAt: number; status: Status;
}
export type Entry = WordEntry | SentenceEntry;
export interface RawCaptureSource { title: string; url: string; surrounding: string; }
export interface CaptureInput { kind: CaptureKind; text: string; source: RawCaptureSource; }
export type CaptureResult =
  | { ok: true; entry: Entry; duplicate: boolean }
  | { ok: false; code: 'EMPTY_SELECTION' | 'UNSUPPORTED_PAGE' };
export type PatchEntryInput = { id: string; note?: string; tags?: string[]; status?: Status };
~~~

~~~ts
// src/lib/normalize.ts
export function normalizeWordPhrase(text: string): string {
  return text.normalize('NFKC')
    .replaceAll('\u2018', "'").replaceAll('\u2019', "'")
    .trim().replace(/\s+/g, ' ').toLowerCase();
}
~~~

~~~ts
// src/lib/source.ts
import type { Occurrence, RawCaptureSource } from '../shared/model';
const blockedScheme = /^(about|chrome|chrome-extension|edge|moz-extension):/i;

export function sanitizeOccurrence(input: RawCaptureSource): Occurrence {
  const sourceUrl = !input.url || blockedScheme.test(input.url) ? '' : input.url;
  return {
    sourceTitle: sourceUrl ? input.title.trim() : '',
    sourceUrl,
    sourceDomain: sourceUrl ? new URL(sourceUrl).hostname : '',
    surrounding: input.surrounding.trim(),
    capturedAt: Date.now(),
  };
}
~~~

- [ ] **Step 4: Run focused verification**

Run: npm test -- --run tests/normalize.test.ts tests/source.test.ts

Expected: PASS.

Run: npm run typecheck

Expected: PASS.

- [ ] **Step 5: Commit the domain foundation**

~~~bash
git add src/shared/model.ts src/lib/normalize.ts src/lib/source.ts tests/normalize.test.ts tests/source.test.ts
git commit -m "feat: add capture domain model and normalization"
~~~

## Task 3: Implement serialized background-owned local storage

**Files:**
- Create: src/lib/entry-store.ts
- Create: tests/entry-store.test.ts

**Interfaces:**
- Consumes Entry and PatchEntryInput.
- Produces listEntries(): Promise<Entry[]>, mutateEntries<T>(mutator): Promise<T>, and patchEntry(input): Promise<Entry | null>.

- [ ] **Step 1: Write failing storage tests**

~~~ts
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { listEntries, mutateEntries, patchEntry } from '../src/lib/entry-store';

const word = (id: string) => ({
  kind: 'word' as const, id, text: id, normalized: id, note: '', tags: [],
  occurrences: [], createdAt: 1, updatedAt: 1, status: 'inbox' as const,
});

beforeEach(() => fakeBrowser.reset());
describe('entry store', () => {
  it('patches one entry without changing another', async () => {
    await mutateEntries((entries) => entries.push(word('a'), word('b')));
    await patchEntry({ id: 'a', note: 'remember this' });
    expect(await listEntries()).toMatchObject([
      { id: 'a', note: 'remember this' }, { id: 'b', note: '' },
    ]);
  });
  it('serializes overlapping mutations', async () => {
    await Promise.all([
      mutateEntries((entries) => entries.push(word('a'))),
      mutateEntries((entries) => entries.push(word('b'))),
    ]);
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['a', 'b']);
  });
});
~~~

- [ ] **Step 2: Run the storage test to verify it fails**

Run: npm test -- --run tests/entry-store.test.ts

Expected: FAIL because the entry store does not exist.

- [ ] **Step 3: Implement a private mutation queue and focused patches**

~~~ts
import type { Entry, PatchEntryInput } from '../shared/model';

const key = 'entries';
let tail: Promise<unknown> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = tail.then(operation, operation);
  tail = result.then(() => undefined, () => undefined);
  return result;
}
export async function listEntries(): Promise<Entry[]> {
  return ((await chrome.storage.local.get(key))[key] ?? []) as Entry[];
}
export function mutateEntries<T>(
  mutator: (entries: Entry[]) => T | Promise<T>,
): Promise<T> {
  return enqueue(async () => {
    const entries = await listEntries();
    const result = await mutator(entries);
    await chrome.storage.local.set({ [key]: entries });
    return result;
  });
}
export function patchEntry(input: PatchEntryInput): Promise<Entry | null> {
  return mutateEntries((entries) => {
    const entry = entries.find(({ id }) => id === input.id);
    if (!entry) return null;
    if (input.note !== undefined) entry.note = input.note;
    if (input.tags !== undefined) {
      entry.tags = [...new Set(input.tags.map((tag) => tag.trim()).filter(Boolean))];
    }
    if (input.status !== undefined) entry.status = input.status;
    entry.updatedAt = Date.now();
    return entry;
  });
}
~~~

- [ ] **Step 4: Run storage and full automated tests**

Run: npm test -- --run tests/entry-store.test.ts

Expected: PASS.

Run: npm run test:run

Expected: PASS.

- [ ] **Step 5: Commit atomic storage**

~~~bash
git add src/lib/entry-store.ts tests/entry-store.test.ts
git commit -m "feat: add serialized local entry storage"
~~~

## Task 4: Implement capture creation and deduplication

**Files:**
- Create: src/lib/capture-service.ts
- Create: tests/capture-service.test.ts

**Interfaces:**
- Consumes CaptureInput, CaptureResult, Entry, WordEntry, SentenceEntry, and mutateEntries.
- Produces captureEntry(input: CaptureInput): Promise<CaptureResult>.

- [ ] **Step 1: Write failing capture tests**

~~~ts
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { captureEntry } from '../src/lib/capture-service';
import { listEntries } from '../src/lib/entry-store';

const source = {
  title: 'Article', url: 'https://example.com/a',
  surrounding: 'We take it into account.',
};
beforeEach(() => fakeBrowser.reset());
describe('captureEntry', () => {
  it('deduplicates word/phrase captures and preserves occurrences', async () => {
    await captureEntry({ kind: 'word', text: 'Take into account', source });
    const result = await captureEntry({
      kind: 'word', text: ' take into account ',
      source: { ...source, surrounding: 'Please take it into account.' },
    });
    expect(result).toMatchObject({ ok: true, duplicate: true });
    expect((await listEntries())[0]).toMatchObject({ occurrences: [{}, {}] });
  });
  it('stores each sentence as a standalone parked record', async () => {
    await captureEntry({
      kind: 'sentence',
      text: 'The committee took several factors into account.', source,
    });
    expect((await listEntries())[0]).toMatchObject({ kind: 'sentence' });
  });
  it('rejects a whitespace-only selection', async () => {
    await expect(captureEntry({ kind: 'word', text: '  ', source }))
      .resolves.toEqual({ ok: false, code: 'EMPTY_SELECTION' });
  });
});
~~~

- [ ] **Step 2: Run capture tests to verify they fail**

Run: npm test -- --run tests/capture-service.test.ts

Expected: FAIL because the capture service does not exist.

- [ ] **Step 3: Implement capture through the atomic store**

~~~ts
import { mutateEntries } from './entry-store';
import { normalizeWordPhrase } from './normalize';
import { sanitizeOccurrence } from './source';
import type {
  CaptureInput, CaptureResult, Entry, SentenceEntry, WordEntry,
} from '../shared/model';

export async function captureEntry(input: CaptureInput): Promise<CaptureResult> {
  const text = input.text.trim();
  if (!text) return { ok: false, code: 'EMPTY_SELECTION' };
  const occurrence = sanitizeOccurrence(input.source);
  return mutateEntries((entries): CaptureResult => {
    const now = Date.now();
    if (input.kind === 'word') {
      const normalized = normalizeWordPhrase(text);
      const existing = entries.find((entry): entry is WordEntry =>
        entry.kind === 'word' && entry.normalized === normalized,
      );
      if (existing) {
        existing.occurrences.push(occurrence);
        existing.updatedAt = now;
        return { ok: true, entry: existing, duplicate: true };
      }
      const entry: WordEntry = {
        kind: 'word', id: crypto.randomUUID(), text, normalized, note: '',
        tags: [], occurrences: [occurrence], createdAt: now, updatedAt: now,
        status: 'inbox',
      };
      entries.push(entry);
      return { ok: true, entry, duplicate: false };
    }
    const entry: SentenceEntry = {
      kind: 'sentence', id: crypto.randomUUID(), text, note: '', tags: [],
      source: occurrence, createdAt: now, updatedAt: now, status: 'inbox',
    };
    entries.push(entry);
    return { ok: true, entry, duplicate: false };
  });
}
~~~

- [ ] **Step 4: Run focused verification**

Run: npm test -- --run tests/capture-service.test.ts

Expected: PASS.

Run: npm run typecheck

Expected: PASS.

- [ ] **Step 5: Commit capture behavior**

~~~bash
git add src/lib/capture-service.ts tests/capture-service.test.ts
git commit -m "feat: capture and deduplicate local entries"
~~~

## Task 5: Add runtime messages, active selection, menus, and commands

**Files:**
- Modify: src/shared/model.ts
- Create: src/lib/active-selection.ts
- Modify: entrypoints/background.ts
- Create: tests/active-selection.test.ts
- Create: tests/background.test.ts

**Interfaces:**
- Produces LexiVietRequest: capture-active, list-entries, patch-entry, and open-dashboard.
- Produces readActiveSelection(tabId: number): Promise<RawCaptureSource & { text: string }>.
- Produces handleRequest(request: LexiVietRequest, tabId?: number): Promise<unknown>.

- [ ] **Step 1: Write failing reader and request-router tests**

~~~ts
// tests/active-selection.test.ts
import { describe, expect, it, vi } from 'vitest';
import { readActiveSelection } from '../src/lib/active-selection';

describe('readActiveSelection', () => {
  it('combines injected selection with active-tab source metadata', async () => {
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { result: { text: 'take into account', surrounding: 'We take it into account.' } },
    ]);
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3, title: 'Article', url: 'https://example.com/a',
    });
    await expect(readActiveSelection(3)).resolves.toMatchObject({
      text: 'take into account', title: 'Article',
    });
  });
});
~~~

~~~ts
// tests/background.test.ts
import { describe, expect, it } from 'vitest';
import { handleRequest } from '../entrypoints/background';

describe('handleRequest', () => {
  it('rejects active capture without a tab id', async () => {
    await expect(handleRequest({ type: 'capture-active', kind: 'word' }))
      .resolves.toEqual({ ok: false, code: 'UNSUPPORTED_PAGE' });
  });
});
~~~

- [ ] **Step 2: Run tests to verify they fail**

Run: npm test -- --run tests/active-selection.test.ts tests/background.test.ts

Expected: FAIL because the reader and router do not exist.

- [ ] **Step 3: Implement the shared protocol and active-tab reader**

Append this to src/shared/model.ts:

~~~ts
export type LexiVietRequest =
  | { type: 'capture-active'; kind: CaptureKind }
  | { type: 'list-entries' }
  | { type: 'patch-entry'; input: PatchEntryInput }
  | { type: 'open-dashboard' };
~~~

Create src/lib/active-selection.ts:

~~~ts
import type { RawCaptureSource } from '../shared/model';

export async function readActiveSelection(
  tabId: number,
): Promise<RawCaptureSource & { text: string }> {
  const [tab, injected] = await Promise.all([
    chrome.tabs.get(tabId),
    chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const selection = window.getSelection();
        const text = selection?.toString() ?? '';
        const element = selection?.anchorNode?.parentElement;
        const surrounding = element?.closest('p, li, blockquote, article, section')
          ?.textContent ?? element?.textContent ?? '';
        return { text, surrounding: surrounding.trim().replace(/\s+/g, ' ') };
      },
    }),
  ]);
  return {
    text: injected[0]?.result?.text ?? '',
    surrounding: injected[0]?.result?.surrounding ?? '',
    title: tab.title ?? '',
    url: tab.url ?? '',
  };
}
~~~

- [ ] **Step 4: Implement background registration and message routing**

In entrypoints/background.ts, export handleRequest. It must:
1. return { ok: false, code: 'UNSUPPORTED_PAGE' } when capture-active has no tab id;
2. read selection then call captureEntry for capture-active;
3. call listEntries for list-entries and patchEntry for patch-entry;
4. call chrome.tabs.create({ url: chrome.runtime.getURL('/dashboard.html') }) for open-dashboard.

Inside defineBackground({ main() { ... } }), register two selection-only context-menu records once in runtime.onInstalled:
- ID capture-word with title Lưu từ/cụm từ and contexts ['selection'];
- ID capture-sentence with title Lưu câu and contexts ['selection'].

Route contextMenus.onClicked and commands.onCommand to handleRequest with their matching CaptureKind and tab id. Route runtime.onMessage to handleRequest. Keep every Chrome API call inside main or a handler invoked by main, never entrypoint module top-level.

- [ ] **Step 5: Run automated and manifest verification**

Run: npm test -- --run tests/active-selection.test.ts tests/background.test.ts

Expected: PASS.

Run: npm run build

Expected: PASS.

Run: rg -n 'capture-word|capture-sentence|contextMenus|activeTab|scripting|storage' .output/chrome-mv3/manifest.json

Expected: both commands and all four permissions appear; no host_permissions key appears.

- [ ] **Step 6: Commit Chrome integration**

~~~bash
git add src/shared/model.ts src/lib/active-selection.ts entrypoints/background.ts tests/active-selection.test.ts tests/background.test.ts
git commit -m "feat: wire capture triggers through background service"
~~~

## Task 6: Implement dashboard, popup, and acceptance verification

**Files:**
- Create: entrypoints/dashboard/App.tsx
- Create: entrypoints/dashboard/style.css
- Modify: entrypoints/dashboard/main.tsx
- Create: entrypoints/popup/App.tsx
- Create: entrypoints/popup/style.css
- Modify: entrypoints/popup/main.tsx
- Create: tests/dashboard.test.tsx
- Create: tests/popup.test.tsx
- Modify: README.md

**Interfaces:**
- Consumes Entry, PatchEntryInput, LexiVietRequest, and runtime responses.
- Produces DashboardApp and PopupApp.

- [ ] **Step 1: Write failing dashboard and popup tests**

~~~tsx
// tests/dashboard.test.tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DashboardApp } from '../entrypoints/dashboard/App';

describe('DashboardApp', () => {
  it('lists entries and sends a focused archive patch', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue([
      {
        id: 'w1', kind: 'word', text: 'take into account',
        normalized: 'take into account', note: '', tags: ['work'],
        occurrences: [], status: 'inbox', createdAt: 1, updatedAt: 1,
      },
    ]);
    const user = userEvent.setup();
    render(<DashboardApp />);
    expect(await screen.findByText('take into account')).toBeVisible();
    await user.click(screen.getByRole('button', { name: /archive/i }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'patch-entry', input: { id: 'w1', status: 'archived' },
    });
  });
});
~~~

~~~tsx
// tests/popup.test.tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PopupApp } from '../entrypoints/popup/App';

describe('PopupApp', () => {
  it('sends word capture through the background', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      ok: true, duplicate: false, entry: { text: 'example' },
    });
    const user = userEvent.setup();
    render(<PopupApp />);
    await user.click(screen.getByRole('button', { name: /save word/i }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'capture-active', kind: 'word',
    });
  });
});
~~~

- [ ] **Step 2: Run UI tests to verify they fail**

Run: npm test -- --run tests/dashboard.test.tsx tests/popup.test.tsx

Expected: FAIL because DashboardApp and PopupApp do not exist.

- [ ] **Step 3: Implement English-label dashboard and popup surfaces**

DashboardApp must:
- request { type: 'list-entries' } on mount;
- search case-insensitively across text, note, tags, and all source fields;
- filter by entry kind, inbox/archived status, and tag;
- show word occurrences or the sentence source in the selected entry detail;
- send focused patch-entry requests for note, tags, archive, and restore;
- update only the affected item from the returned entry, never access storage.

Use this shape for the mutation:

~~~tsx
const patch = async (input: PatchEntryInput) => {
  const updated = await chrome.runtime.sendMessage({
    type: 'patch-entry', input,
  }) as Entry | null;
  if (updated) {
    setEntries((current) =>
      current.map((entry) => entry.id === updated.id ? updated : entry),
    );
  }
};
~~~

PopupApp must show English-label buttons for Save word, Save sentence, and Open dashboard. It sends capture-active with the selected kind, displays English success, merged, or stable error feedback in a role=status paragraph, and writes no storage. Apply responsive CSS with visible focus outlines in both entrypoints.

- [ ] **Step 4: Add manual acceptance steps to README**

Add a Phase 1 manual verification heading containing this exact checklist:

~~~markdown
1. Run npm run dev, load .output/chrome-mv3-dev in chrome://extensions, and open an HTTPS page.
2. Select Take into account; save it from the context menu, then save a case/whitespace variant from the popup. The dashboard shows one word with two occurrences.
3. Select a full sentence; save it with the sentence action. The dashboard shows a separate sentence entry.
4. Trigger both keyboard shortcuts from a selected page and verify the same capture results.
5. Search by text and tag; edit a note and tags; archive and restore the entry. Reload the dashboard and verify the changes remain.
6. Open chrome://newtab; a capture must not crash and retained source URL, title, and domain are blank.
7. Inspect the background service worker console; no network request is made during all steps.
~~~

- [ ] **Step 5: Run full automated verification and manual acceptance**

Run: npm run typecheck

Expected: PASS.

Run: npm run test:run

Expected: PASS.

Run: npm run build

Expected: PASS.

Run: npm run dev

Expected: WXT starts Chrome with the extension installed. Complete all seven README checks before stopping the process.

- [ ] **Step 6: Commit the Phase 1 UI and documentation**

~~~bash
git add entrypoints/dashboard entrypoints/popup tests/dashboard.test.tsx tests/popup.test.tsx README.md
git commit -m "feat: deliver Phase 1 capture dashboard"
~~~

## Plan self-review

- **Spec coverage:** Tasks 1–5 implement the WXT/MV3 foundation, minimal permissions, all three capture paths, source safety, normalization, deduplication, parked sentence records, and serialized background-owned storage. Task 6 implements English-label dashboard and popup flows: browse, search, filters, source detail, notes, tags, archive, restore, and explicit manual verification.
- **Deliberate exclusions:** No task implements dictionary, pronunciation, FSRS, cloze, translation/AI, export/backup, sync, cloud, mobile, or persistent full-page content.
- **Placeholder scan:** The plan has no unresolved markers or undefined hand-off work. Every named interface is introduced in the task that creates it or an earlier task.
- **Type consistency:** Entry, CaptureInput, CaptureResult, PatchEntryInput, CaptureKind, LexiVietRequest, captureEntry, listEntries, patchEntry, readActiveSelection, and handleRequest retain the same names and contracts throughout.

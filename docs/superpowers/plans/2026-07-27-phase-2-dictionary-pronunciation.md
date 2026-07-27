# LexiViet Phase 2 Dictionary and Pronunciation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Provide a license-cleared, offline English-to-Vietnamese default dictionary, local dictionary import and lookup, and explicit local English pronunciation for saved words and phrases.

**Architecture:** Keep dictionary data separate from learner entries. Pure modules validate the versioned import format, construct serializable headword/inflection indexes, and apply lookup precedence; `entry-store.ts` persists them through its existing serialized queue. The background alone seeds, imports, restores, looks up, and invokes TTS; the dashboard only sends typed requests and renders returned strings as text.

**Tech Stack:** TypeScript, WXT, React, Chrome MV3 `storage` and `tts` APIs, Vitest, Testing Library, and Node.js build-time conversion scripts.

## Global Constraints

- Preserve every existing `Entry` field, source occurrence, note, tag, timestamp, and mutation behavior.
- `src/lib/entry-store.ts` remains the sole `chrome.storage.local` access module; all persisted writes begin at a background request handler and pass through its serialized queue.
- Add only the `tts` manifest permission. Do not add host permissions, runtime network requests, dictionary downloads, or dependencies.
- Package FVDP only after the dictionary-data licence and redistribution terms—not merely the DictionaryForMIDs application licence—are documented and approved. If clearance fails, do not ship FVDP; retain local-file import only and record the decision in `third_party/fvdp/NOTICE.md`.
- The default dictionary is seeded only when no active dictionary exists. It never overwrites a learner import; only an explicitly confirmed restore can do that.
- All visible Phase 2 strings are English. Dictionary definitions, attribution, and licence text are untrusted plain text: no Markdown, HTML, linkification, or `dangerouslySetInnerHTML`.
- Lookup order is exact headword, single-word base form, phrase component headword/base form, then no result.
- A Kaikki file is downloaded outside the extension, converted locally, and selected through the existing file input. The extension must not offer a download action.
- Before handoff, run `npm run typecheck`, `npm run test:run`, and `npm run build`.

---

## File structure

| Path | Responsibility |
| --- | --- |
| `third_party/fvdp/NOTICE.md`, `third_party/fvdp/COPYING` | Provenance, source URL/hash, data licence decision, and included licence text for the default source. |
| `scripts/convert-fvdp.mjs` | Converts FVDP `directoryEng*.csv` files from the original JAR into the LexiViet V1 document. |
| `scripts/convert-kaikki.mjs` | Converts a local Vietnamese-Wiktionary Wiktextract JSONL export into a V1 import document. |
| `public/dictionaries/fvdp-v1.json` | License-cleared FVDP V1 dictionary asset loaded only from the extension package. |
| `src/shared/dictionary.ts` | Dictionary document, persisted index/status, lookup, and request/result contracts. |
| `src/lib/dictionary.ts` | Pure parsing, validation, indexing, lookup, and default-document parsing. |
| `src/lib/entry-store.ts` | Serialized dictionary read, import replacement, default seed, and explicit restore. |
| `src/lib/pronunciation.ts` | Explicit local English TTS wrapper and recoverable results. |
| `entrypoints/background.ts` | Typed dictionary and pronunciation request routing. |
| `entrypoints/dashboard/App.tsx`, `entrypoints/dashboard/style.css` | Dictionary source/status, import/restore controls, lookup results, and playback feedback. |
| `tests/dictionary.test.ts`, `tests/entry-store.test.ts`, `tests/background.test.ts`, `tests/dashboard.test.tsx`, `tests/pronunciation.test.ts`, `tests/config.test.ts` | Focused domain, storage, request-boundary, UI, TTS, and manifest coverage. |

## Task 1: Clear provenance and generate the default dictionary asset

**Files:**
- Create: `third_party/fvdp/NOTICE.md`
- Create: `third_party/fvdp/COPYING`
- Create: `scripts/convert-fvdp.mjs`
- Create: `tests/fixtures/fvdp/directoryEng1.csv`
- Create: `tests/fvdp-converter.test.ts`
- Create: `public/dictionaries/fvdp-v1.json` (only after the licence gate passes)

**Interfaces:**
- Produces `node scripts/convert-fvdp.mjs --input <unpacked-jar-directory> --output public/dictionaries/fvdp-v1.json`.
- Produces a valid `DictionaryDocumentV1` with source name `Free Vietnamese Dictionary Project (FVDP)`, exact source attribution, and a non-empty licence string.

- [ ] **Step 1: Record the source and resolve the data licence gate**

Download the original archive outside the repository, preserve its `COPYING` file, and verify the exact archive hash:

```bash
curl -L --fail --output /private/tmp/DictionaryForMIDs_3.0.0_EngVie_109k.zip 'https://sourceforge.net/projects/dictionarymid/files/dictionary%20EngVie/3.0/DictionaryForMIDs_3.0.0_EngVie_109k.zip/download'
shasum -a 256 /private/tmp/DictionaryForMIDs_3.0.0_EngVie_109k.zip
```

Expected SHA-256: `cfb941011db2efc931f658b0c2e6d7b6e027167d74b3f0b6f28e3d9a46a762e`.

Create `third_party/fvdp/NOTICE.md` with the source URL, archive filename, this hash, the converter date, and a separate statement of the dictionary-data licence. Copy the archive's `COPYING` file verbatim to `third_party/fvdp/COPYING`.

The archive's README identifies GPL v2 for the DictionaryForMIDs application but directs dictionary licensing to separate notices. Do not generate or commit `public/dictionaries/fvdp-v1.json` until a primary source establishes the data licence and a maintainer approves redistribution. If clearance is not established, state `FVDP asset not bundled pending data licence clearance` in `NOTICE.md`, commit only the notice, and skip to Task 2 with import-only behavior.

- [ ] **Step 2: Write the failing converter test**

```ts
import { describe, expect, it } from 'vitest';
import { convertFvdpRows } from '../scripts/convert-fvdp.mjs';

describe('convertFvdpRows', () => {
  it('groups duplicate headwords into one V1 entry and preserves Vietnamese text', () => {
    expect(convertFvdpRows([
      'look up\t- tra cứu',
      'look up\t- tìm kiếm',
    ])).toMatchObject({
      format: 'lexiviet.dictionary', version: 1,
      source: { name: 'Free Vietnamese Dictionary Project (FVDP)' },
      entries: [{ headword: 'look up', senses: [{ meanings: ['tra cứu', 'tìm kiếm'] }] }],
    });
  });
});
```

- [ ] **Step 3: Run the converter test to verify it fails**

Run: `npm test -- --run tests/fvdp-converter.test.ts`

Expected: FAIL because the converter module does not exist.

- [ ] **Step 4: Implement deterministic FVDP conversion**

Implement `convertFvdpRows(rows)` to split each non-empty directory row on its first tab, trim the English headword, remove only a leading `-` plus following whitespace from the Vietnamese definition, discard blank pairs, group repeated headwords, and create one sense containing de-duplicated meanings. `main()` must read every `dictionary/directoryEng*.csv` file from the supplied unpacked JAR directory, sort filenames lexically, and write this exact document shape:

```js
{
  format: 'lexiviet.dictionary',
  version: 1,
  source: {
    name: 'Free Vietnamese Dictionary Project (FVDP)',
    attribution: 'Free Vietnamese Dictionary Project, DictionaryForMIDs EngVie 3.0.0 109k.',
    license: 'Use subject to the licence recorded in third_party/fvdp/COPYING and third_party/fvdp/NOTICE.md.',
  },
  entries: [{ headword: 'look up', senses: [{ meanings: ['tra cứu'] }] }],
}
```

Run the converter only after licence approval. Keep the original archive and unpacked JAR out of Git; commit only the generated V1 asset, notices, converter, and test fixture.

- [ ] **Step 5: Verify the asset and commit the source pipeline**

Run:

```bash
npm test -- --run tests/fvdp-converter.test.ts
node scripts/convert-fvdp.mjs --input /private/tmp/fvdp-unpacked --output public/dictionaries/fvdp-v1.json
node -e "const d=require('./public/dictionaries/fvdp-v1.json'); if (d.format !== 'lexiviet.dictionary' || d.version !== 1 || !d.entries.length) process.exit(1)"
```

Expected: converter test passes and the asset is a non-empty V1 document. Commit with `git commit -m "build: add licensed FVDP dictionary asset"`; if the gate is unresolved, commit the notice-only decision with `git commit -m "docs: record FVDP licence gate"`.

## Task 2: Define dictionary contracts and pure lookup behavior

**Files:**
- Create: `src/shared/dictionary.ts`
- Create: `src/lib/dictionary.ts`
- Create: `tests/dictionary.test.ts`

**Interfaces:**
- Produces `parseDictionaryDocument(text: string): DictionaryImportResult`.
- Produces `buildDictionaryIndex(document, source, activatedAt): ActiveDictionary` and `lookupDictionary(index, text): DictionaryLookupResult`.
- Produces `DictionaryDocumentV1`, `DictionaryStatus`, and dictionary runtime request/result types used by Tasks 3–5.

- [ ] **Step 1: Write failing parser and precedence tests**

```ts
import { describe, expect, it } from 'vitest';
import { buildDictionaryIndex, lookupDictionary, parseDictionaryDocument } from '../src/lib/dictionary';

const text = JSON.stringify({
  format: 'lexiviet.dictionary', version: 1,
  source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
  entries: [
    { headword: 'take into account', senses: [{ meanings: ['cân nhắc'] }] },
    { headword: 'run', inflections: ['running'], senses: [{ meanings: ['chạy'] }] },
    { headword: 'account', senses: [{ meanings: ['tài khoản'] }] },
  ],
});

describe('dictionary parsing and lookup', () => {
  it('prefers a phrase headword over its components', () => {
    const parsed = parseDictionaryDocument(text);
    if (!parsed.ok) throw new Error('expected valid document');
    expect(lookupDictionary(buildDictionaryIndex(parsed.document, 'imported', 1), 'take into account'))
      .toMatchObject({ kind: 'exact', headword: 'take into account' });
  });

  it('labels a single-word inflection as a base form', () => {
    const parsed = parseDictionaryDocument(text);
    if (!parsed.ok) throw new Error('expected valid document');
    expect(lookupDictionary(buildDictionaryIndex(parsed.document, 'imported', 1), 'running'))
      .toMatchObject({ kind: 'base-form', headword: 'run' });
  });

  it('rejects a document with duplicate normalized keys without producing an index', () => {
    expect(parseDictionaryDocument(text.replace('"account"', '"RUNNING"')))
      .toEqual({ ok: false, code: 'DUPLICATE_KEY' });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- --run tests/dictionary.test.ts`

Expected: FAIL because dictionary modules do not exist.

- [ ] **Step 3: Implement strict validation and serializable indexes**

Define these persisted shapes in `src/shared/dictionary.ts`:

```ts
export type DictionarySource = 'fvdp-default' | 'imported';
export interface DictionaryDocumentV1 { format: 'lexiviet.dictionary'; version: 1; source: DictionaryAttribution; entries: DictionaryEntry[]; }
export interface DictionaryAttribution { name: string; attribution: string; license: string; }
export interface DictionaryEntry { headword: string; senses: DictionarySense[]; inflections?: string[]; }
export interface DictionarySense { meanings: string[]; partOfSpeech?: string; }
export interface ActiveDictionary {
  format: 'lexiviet.dictionary'; version: 1; source: DictionarySource;
  attribution: DictionaryAttribution; activatedAt: number; entryCount: number;
  headwords: Record<string, DictionaryEntry>;
  inflections: Record<string, string>;
}
```

Use `normalizeWordPhrase` for every key. Reject malformed JSON as `INVALID_JSON`; unsupported format/version as `UNSUPPORTED_DOCUMENT`; bad field types or blank strings as `INVALID_ENTRY`; and any normalized headword/inflection collision as `DUPLICATE_KEY`. Return component results in source-text order; each component checks headword before inflection. Never mutate the parsed document or entry data during lookup.

- [ ] **Step 4: Expand and run focused tests**

Add cases for invalid source attribution, empty meanings, exact single word, component headword, component base form, no result, punctuation-preserving normalization, and plain string preservation. Run: `npm test -- --run tests/dictionary.test.ts`.

Expected: PASS.

- [ ] **Step 5: Commit the pure dictionary domain**

```bash
git add src/shared/dictionary.ts src/lib/dictionary.ts tests/dictionary.test.ts
git commit -m "feat: add dictionary import and lookup domain"
```

## Task 3: Persist active dictionaries through the entry-store queue

**Files:**
- Modify: `src/lib/entry-store.ts`
- Modify: `tests/entry-store.test.ts`
- Create: `src/lib/default-dictionary.ts`

**Interfaces:**
- Consumes `ActiveDictionary`, `DictionaryDocumentV1`, `parseDictionaryDocument`, and `buildDictionaryIndex`.
- Produces `getDictionaryStatus()`, `getActiveDictionary()`, `importDictionary(text)`, `ensureDefaultDictionary()`, and `restoreDefaultDictionary()`.

- [ ] **Step 1: Write failing storage-boundary tests**

```ts
it('keeps an imported dictionary when the default seed is requested later', async () => {
  await importDictionary(validImportText);
  await ensureDefaultDictionary();
  await expect(getDictionaryStatus()).resolves.toMatchObject({ source: 'imported' });
});

it('keeps the prior dictionary after a rejected replacement', async () => {
  await importDictionary(validImportText);
  await expect(importDictionary('{')).resolves.toEqual({ ok: false, code: 'INVALID_JSON' });
  await expect(getDictionaryStatus()).resolves.toMatchObject({ source: 'imported' });
});
```

- [ ] **Step 2: Run the storage tests to verify they fail**

Run: `npm test -- --run tests/entry-store.test.ts`

Expected: FAIL because dictionary storage APIs do not exist.

- [ ] **Step 3: Add dictionary storage without weakening entry serialization**

Use the key `activeDictionary`. Generalize the existing private `enqueue` helper so every read-modify-write operation for either `entries` or `activeDictionary` shares the same tail promise. `importDictionary` must parse and build the complete replacement before calling `browser.storage.local.set({ activeDictionary })`; a parse failure must return an error without calling `set`.

`src/lib/default-dictionary.ts` must load only `browser.runtime.getURL('/dictionaries/fvdp-v1.json')`, parse its JSON text using `parseDictionaryDocument`, and build a `fvdp-default` index. `ensureDefaultDictionary` writes it only if `activeDictionary` is absent. `restoreDefaultDictionary` always writes it and returns its new status. When Task 1's licence gate is unresolved, make `loadDefaultDictionary` return `{ ok: false, code: 'DEFAULT_UNAVAILABLE' }` and omit the packaged asset.

- [ ] **Step 4: Run storage tests and full tests**

Run:

```bash
npm test -- --run tests/entry-store.test.ts tests/dictionary.test.ts
npm run test:run
```

Expected: PASS. Confirm the old entry mutation race test still passes unchanged.

- [ ] **Step 5: Commit serialized dictionary storage**

```bash
git add src/lib/entry-store.ts src/lib/default-dictionary.ts tests/entry-store.test.ts
git commit -m "feat: persist active local dictionary"
```

## Task 4: Add background dictionary and local TTS request handlers

**Files:**
- Modify: `src/shared/model.ts`
- Create: `src/lib/pronunciation.ts`
- Modify: `entrypoints/background.ts`
- Modify: `wxt.config.ts`
- Modify: `tests/background.test.ts`
- Create: `tests/pronunciation.test.ts`
- Modify: `tests/config.test.ts`

**Interfaces:**
- Adds requests `dictionary-status`, `import-dictionary`, `restore-default-dictionary`, `lookup-dictionary`, and `play-pronunciation`.
- Produces `playPronunciation(text: string): Promise<{ ok: true } | { ok: false; code: 'TTS_UNAVAILABLE' | 'TTS_FAILED' }>`.

- [ ] **Step 1: Write failing request and TTS tests**

```ts
it('looks up a word through the background without mutating entries', async () => {
  await expect(handleRequest({ type: 'lookup-dictionary', entryId: 'word-1' }))
    .resolves.toMatchObject({ kind: 'base-form', headword: 'run' });
});

it('requests local English speech', async () => {
  chrome.tts.speak = vi.fn();
  await expect(playPronunciation('take into account')).resolves.toEqual({ ok: true });
  expect(chrome.tts.speak).toHaveBeenCalledWith('take into account', expect.objectContaining({ lang: 'en-US' }));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- --run tests/background.test.ts tests/pronunciation.test.ts tests/config.test.ts`

Expected: FAIL because the messages, TTS wrapper, and manifest permission do not exist.

- [ ] **Step 3: Implement typed routing and recoverable TTS**

Add `tts` to the existing permissions array, preserving all four Phase 1 permissions and adding nothing else. Route dictionary requests through the entry-store APIs. `lookup-dictionary` and `play-pronunciation` carry a saved entry ID; the background loads the entry and rejects missing or sentence entries before using its text. Lookup must call `ensureDefaultDictionary`, then `lookupDictionary`, and return a no-result object rather than throw for unmatched saved text. Pronunciation must call `browser.tts.getVoices()`, choose the first named voice whose `lang` starts with `en`, whose `remote` flag is not `true`, and whose `extensionId` is non-empty, return `TTS_UNAVAILABLE` when none exists, and preserve both the selected voice's `voiceName` and `extensionId` in `browser.tts.speak`. Convert rejected browser API promises to `TTS_UNAVAILABLE` or `TTS_FAILED`; do not write storage.

- [ ] **Step 4: Run focused verification**

Run: `npm test -- --run tests/background.test.ts tests/pronunciation.test.ts tests/config.test.ts`.

Expected: PASS, including an assertion that permissions equal `['activeTab', 'contextMenus', 'scripting', 'storage', 'tts']`.

- [ ] **Step 5: Commit background integration**

```bash
git add src/shared/model.ts src/lib/pronunciation.ts entrypoints/background.ts wxt.config.ts tests/background.test.ts tests/pronunciation.test.ts tests/config.test.ts
git commit -m "feat: add dictionary requests and pronunciation"
```

## Task 5: Build dashboard import, lookup, attribution, restore, and playback UI

**Files:**
- Modify: `entrypoints/dashboard/App.tsx`
- Modify: `entrypoints/dashboard/style.css`
- Modify: `tests/dashboard.test.tsx`

**Interfaces:**
- Consumes the typed Phase 2 messages and dictionary status/lookup results from Task 4.
- Produces an accessible local-file import, confirmed default restore, word/phrase lookup detail, and explicit pronunciation control.

- [ ] **Step 1: Write failing UI tests**

```tsx
it('sends selected JSON text to the background and displays imported attribution', async () => {
  chrome.runtime.sendMessage = vi.fn()
    .mockResolvedValueOnce(entries)
    .mockResolvedValueOnce({ available: true, source: 'imported', attribution: { name: 'Kaikki', attribution: 'Wiktionary contributors', license: 'CC BY-SA 4.0' } });
  const user = userEvent.setup();
  render(<DashboardApp />);
  await user.upload(await screen.findByLabelText('Import dictionary'), new File(['{}'], 'dictionary.json', { type: 'application/json' }));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'import-dictionary', text: '{}' });
});

it('does not show dictionary actions for a sentence', async () => {
  render(<DashboardApp />);
  await userEvent.setup().click(await screen.findByRole('button', { name: /sentence text/i }));
  expect(screen.queryByRole('button', { name: 'Look up dictionary' })).toBeNull();
});
```

- [ ] **Step 2: Run the dashboard test to verify it fails**

Run: `npm test -- --run tests/dashboard.test.tsx`

Expected: FAIL because the dictionary controls are absent.

- [ ] **Step 3: Implement safe, focused controls**

On dashboard load, request `list-entries` and `dictionary-status` independently. Add a labelled `<input type="file" accept="application/json,.json">`; read only the selected file with `await file.text()` and send `{ type: 'import-dictionary', text }`. Do not parse the file in React. Render status source name, attribution, and licence as ordinary text nodes.

For selected `WordEntry` only, provide `Look up dictionary` and `Play pronunciation`. These actions send the selected entry ID, not its text; display exact/base-form/component labels and each sense's part of speech and meanings as text. Display `No dictionary entry found.` for no result and concise feedback for default unavailable, import, lookup, or TTS failures.

Show `Use default dictionary` only when the status source is `imported`. Require `window.confirm('Replace the imported dictionary with the default dictionary?')` before sending `{ type: 'restore-default-dictionary' }`, then refresh status and clear stale lookup output. Do not put a download URL or any fetch call in the UI.

- [ ] **Step 4: Run component verification**

Add cases for FVDP status/attribution, invalid-import feedback, exact/base/component/no-result rendering, plain-text `<img src=x onerror=...>` display as text, restore cancellation, restore request, and pronunciation request. Run: `npm test -- --run tests/dashboard.test.tsx`.

Expected: PASS.

- [ ] **Step 5: Commit the dashboard experience**

```bash
git add entrypoints/dashboard/App.tsx entrypoints/dashboard/style.css tests/dashboard.test.tsx
git commit -m "feat: add dashboard dictionary controls"
```

## Task 6: Provide the Kaikki conversion path and release documentation

**Files:**
- Create: `scripts/convert-kaikki.mjs`
- Create: `tests/fixtures/kaikki/en-sample.jsonl`
- Create: `tests/kaikki-converter.test.ts`
- Modify: `README.md`

**Interfaces:**
- Produces `node scripts/convert-kaikki.mjs --input /path/to/viwiktionary.jsonl --output /path/to/kaikki-en-vi-v1.json`.
- Emits the same `DictionaryDocumentV1` required by `import-dictionary`; it never changes browser code or permissions.

- [ ] **Step 1: Write the failing Kaikki conversion test**

```ts
it('keeps English entries with Vietnamese glosses and their inflected forms', async () => {
  const document = await convertKaikkiLines([
    JSON.stringify({ word: 'run', lang_code: 'en', pos: 'verb', forms: [{ form: 'running', tags: ['present', 'participle'] }], senses: [{ glosses: ['chạy'] }] }),
    JSON.stringify({ word: 'nhà', lang_code: 'vi', pos: 'noun', senses: [{ glosses: ['house'] }] }),
  ]);
  expect(document.entries).toEqual([{ headword: 'run', inflections: ['running'], senses: [{ partOfSpeech: 'verb', meanings: ['chạy'] }] }]);
});
```

- [ ] **Step 2: Run the converter test to verify it fails**

Run: `npm test -- --run tests/kaikki-converter.test.ts`

Expected: FAIL because the converter does not exist.

- [ ] **Step 3: Implement local-only Kaikki conversion and document it**

Read JSONL one line at a time. Keep records where `lang_code === 'en'`; collect non-empty `senses[].glosses`, `pos`, and `forms[].form`; group the same headword and part of speech; deduplicate forms/meanings; and skip records without a Vietnamese gloss. Emit source metadata:

```js
source: {
  name: 'Vietnamese Wiktionary via Wiktextract/Kaikki',
  attribution: 'Vietnamese Wiktionary contributors; extracted with Wiktextract. See the source file for dump date and attribution.',
  license: 'CC BY-SA 4.0',
}
```

README must show the command above, state that users obtain the raw Kaikki Vietnamese-Wiktionary extract outside LexiViet, and state that converted dictionaries retain CC BY-SA attribution/share-alike responsibilities. It must not add a download link or a browser-side instruction to call Kaikki.

- [ ] **Step 4: Run converter and project verification**

Run:

```bash
npm test -- --run tests/kaikki-converter.test.ts tests/fvdp-converter.test.ts
npm run typecheck
npm run test:run
npm run build
```

Expected: all commands pass and the production manifest has no host permissions or network-related permission.

- [ ] **Step 5: Commit the advanced import tooling and documentation**

```bash
git add scripts/convert-kaikki.mjs tests/fixtures/kaikki/en-sample.jsonl tests/kaikki-converter.test.ts README.md
git commit -m "docs: add Kaikki dictionary conversion guide"
```

## Plan self-review

- Spec coverage: Tasks 1 and 6 cover FVDP provenance and local Kaikki import; Tasks 2–3 cover strict untrusted-data validation, atomic index replacement, source attribution, default seeding, and lookup precedence; Task 4 covers typed background ownership and TTS; Task 5 covers the dashboard and safe rendering; Task 6 runs the required final checks.
- Placeholder scan: no unresolved markers, deferred implementation, or unspecified interfaces remain. The FVDP licence gate is an explicit release prerequisite with a defined import-only outcome, not an implementation placeholder.
- Type consistency: every stored/imported dictionary uses `DictionaryDocumentV1`, every active index uses `ActiveDictionary`, and all background/UI interactions use the typed request names defined in Task 4.
- Final review closure: local TTS requires a non-empty `extensionId`, retains the selected voice object, and passes both `voiceName` and `extensionId`, preventing a duplicate voice name from selecting another engine.

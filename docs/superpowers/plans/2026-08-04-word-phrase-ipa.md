# Word and Phrase IPA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the IPA transcription of a saved word or phrase wherever the learner already looks at it, sourced from the imported dictionary and falling back to an AI annotation when the dictionary has none.

**Architecture:** `scripts/convert-kaikki.mjs` extracts up to two labeled transcriptions from Kaikki `sounds` data into a new optional `DictionaryEntry.ipa` field. A pure `lookupIpa` in `src/lib/dictionary.ts` answers "what IPA applies to this text", falling through to per-component probing when a phrase has no transcription of its own. A slim `lookup-ipa` background request exposes it, and a single `IpaLine` component renders it in Collection detail, the Review card, and dictionary lookup results.

**Tech Stack:** WXT, React 19, TypeScript, Vitest, `@testing-library/react`. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-08-04-word-phrase-ipa-design.md`

## Global Constraints

- `src/lib/entry-store.ts` stays the only module touching `chrome.storage.local`. Nothing in this plan writes storage.
- `src/lib/net.ts` stays the only module calling `fetch`. This plan adds no network request.
- No new runtime dependency and no new manifest permission. The permission array stays exactly `['activeTab', 'contextMenus', 'scripting', 'storage', 'tts', 'unlimitedStorage']`.
- The dictionary document format stays `format: 'lexiviet.dictionary', version: 1`.
- Dictionary and AI text are untrusted: render every IPA value as a plain React text node. No `dangerouslySetInnerHTML`, no Markdown, no linkification.
- All visible strings are English.
- `@testing-library/jest-dom` is **not** installed. Use plain DOM assertions: `expect(el.textContent).toContain('x')`, `expect(el).toBeTruthy()`, `expect(button.disabled).toBe(true)`.
- `tsconfig.json` excludes `tests`, so **test fixtures are not type-checked**. When a type gains a field, update fixtures by hand — the compiler will not find them.
- `maxIpaLength` is `60` everywhere. Declared once in `src/shared/dictionary.ts`; repeated as a literal only in `scripts/convert-kaikki.mjs`, which cannot import TypeScript.
- Follow TDD: write the failing test, run it and watch it fail, implement, watch it pass, commit.

## File Structure

| Path | Change | Responsibility |
| --- | --- | --- |
| `src/shared/dictionary.ts` | Modify | `IpaLabel`, `DictionaryIpa`, `ComponentIpa`, `maxIpaLength`, `ipaLabels`, `DictionaryEntry.ipa`, match `ipa`, `lookup-ipa` request and result. |
| `src/shared/enrichment.ts` | Modify | `AiInsight.ipa?: string`. |
| `src/lib/dictionary.ts` | Modify | Validate `ipa` on import; copy it onto matches; new pure `lookupIpa`. |
| `scripts/convert-kaikki.mjs` | Modify | New pure `extractIpa`; merge and emit per headword. |
| `src/lib/ai.ts` | Modify | Prompt key; parse `ipa` tolerantly and bounded. |
| `src/lib/review-queue.ts` | Modify | `aiIpa` on word cards only. |
| `src/shared/review.ts` | Modify | `WordQueueCard.aiIpa: string`. |
| `entrypoints/background.ts` | Modify | `lookup-ipa` handler. |
| `entrypoints/dashboard/ipa-lookup.ts` | **Create** | Request wrapper, untrusted-response guard, `withAiFallback` rule. No JSX. |
| `entrypoints/dashboard/IpaLine.tsx` | **Create** | Presentation only. Renders `null` when empty. |
| `entrypoints/dashboard/CollectionView.tsx` | Modify | Fetch on selection; render under `.detail-title`. |
| `entrypoints/dashboard/ReviewView.tsx` | Modify | Fetch on current word card; render under `.review-prompt`. |
| `entrypoints/dashboard/DictionaryPanel.tsx` | Modify | Render match `ipa` in `DictionaryMatch`. |
| `entrypoints/dashboard/EnrichmentPanel.tsx` | Modify | `IPA` field on the AI insight. |
| `entrypoints/dashboard/style.css` | Modify | `.ipa-line` and chip styles. |
| `tests/ipa-lookup.test.ts` | **Create** | Guard and fallback-rule unit tests. |
| `tests/ipa-line.test.tsx` | **Create** | Component render tests. |
| `tests/dictionary.test.ts`, `tests/kaikki-converter.test.ts`, `tests/background.test.ts`, `tests/ai.test.ts`, `tests/enrichment-panel.test.tsx`, `tests/dashboard.test.tsx`, `tests/review-view.test.tsx`, `tests/review-queue.test.ts` | Modify | Coverage per task. |

Two new files rather than helpers inside existing ones: `IpaLine.tsx` is consumed by three unrelated views, and `CollectionView.tsx` is already the largest dashboard file. `ipa-lookup.ts` holds the transport, the guard, and the dictionary-beats-AI rule so neither view can drift from the other.

`tests/architecture.test.ts` needs no change: it walks `src` and `entrypoints` mechanically, so both new files are scanned for stray `fetch` and `storage.local` access without being registered.

---

### Task 1: Shared IPA types and import validation

**Files:**
- Modify: `src/shared/dictionary.ts`
- Modify: `src/shared/enrichment.ts:59-65`
- Modify: `src/lib/dictionary.ts:51-69`
- Test: `tests/dictionary.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `IpaLabel = 'US' | 'UK' | 'General'`; `interface DictionaryIpa { label: IpaLabel; value: string }`; `const maxIpaLength = 60`; `const ipaLabels: IpaLabel[]`; `DictionaryEntry.ipa?: DictionaryIpa[]`; `AiInsight.ipa?: string`. `parseDictionaryDocument` accepts a valid `ipa` and returns `{ ok: false, code: 'INVALID_ENTRY' }` for an invalid one.

- [ ] **Step 1: Write the failing tests**

Append to `tests/dictionary.test.ts`, inside the existing top-level `describe('dictionary parsing and lookup', ...)` block. Add `maxIpaLength` to the existing import from `../src/shared/dictionary` (it currently imports only the `DictionaryDocumentV1` type, so this becomes a value import alongside it).

```ts
const ipaDocument = (ipa: unknown) => JSON.stringify({
  format: 'lexiviet.dictionary', version: 1,
  source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
  entries: [{ headword: 'word', senses: [{ meanings: ['từ'] }], ipa }],
});

it('accepts one or two labeled transcriptions', () => {
  const result = parseDictionaryDocument(ipaDocument([
    { label: 'US', value: '/wɝd/' },
    { label: 'UK', value: '/wɜːd/' },
  ]));

  expect(result.ok).toBe(true);
  expect(result.ok && result.document.entries[0].ipa).toEqual([
    { label: 'US', value: '/wɝd/' },
    { label: 'UK', value: '/wɜːd/' },
  ]);
});

it('accepts a lone General transcription', () => {
  const result = parseDictionaryDocument(ipaDocument([{ label: 'General', value: '/wɜːd/' }]));

  expect(result.ok && result.document.entries[0].ipa)
    .toEqual([{ label: 'General', value: '/wɜːd/' }]);
});

it('imports an entry that carries no ipa field at all', () => {
  const result = parseDictionaryDocument(ipaDocument(undefined));

  expect(result.ok).toBe(true);
  expect(result.ok && 'ipa' in result.document.entries[0]).toBe(false);
});

it('keeps a transcription of exactly the maximum length', () => {
  const atBound = '/'.padEnd(maxIpaLength, 'a');

  expect(parseDictionaryDocument(ipaDocument([{ label: 'US', value: atBound }])).ok).toBe(true);
});

it.each([
  ['a non-array', '/wɝd/'],
  ['an empty array', []],
  ['three items', [
    { label: 'US', value: '/a/' },
    { label: 'UK', value: '/b/' },
    { label: 'General', value: '/c/' },
  ]],
  ['a non-record item', ['/wɝd/']],
  ['an unknown label', [{ label: 'AU', value: '/wɝd/' }]],
  ['a missing value', [{ label: 'US' }]],
  ['a blank value', [{ label: 'US', value: '   ' }]],
  ['an over-length value', [{ label: 'US', value: '/'.padEnd(maxIpaLength + 1, 'a') }]],
  ['duplicate labels', [{ label: 'US', value: '/a/' }, { label: 'US', value: '/b/' }]],
  ['General mixed with a region', [
    { label: 'General', value: '/a/' },
    { label: 'US', value: '/b/' },
  ]],
])('rejects %s as an invalid entry', (_description, ipa) => {
  expect(parseDictionaryDocument(ipaDocument(ipa)))
    .toEqual({ ok: false, code: 'INVALID_ENTRY' });
});
```

`JSON.stringify` drops a key whose value is `undefined`, which is what makes `ipaDocument(undefined)` produce a genuinely absent field rather than an explicit `null`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- --run tests/dictionary.test.ts`
Expected: FAIL. The `accepts` tests fail because `parseEntry` strips the unknown `ipa` field, so `entries[0].ipa` is `undefined`. Every `rejects` case fails because a stripped field cannot be invalid — the document parses as `ok: true`.

- [ ] **Step 3: Add the shared types**

In `src/shared/dictionary.ts`, insert above `DictionarySense`:

```ts
export type IpaLabel = 'US' | 'UK' | 'General';

export interface DictionaryIpa {
  label: IpaLabel;
  value: string;
}

/** Iterable form of `IpaLabel`, for validating an untrusted label. */
export const ipaLabels: IpaLabel[] = ['US', 'UK', 'General'];

/**
 * Bounds one stored transcription. No real headword transcription approaches
 * this, and the cap stops a single malformed source record from inflating a
 * dictionary shard or a stored AI annotation.
 *
 * `scripts/convert-kaikki.mjs` repeats this as a literal because a Node script
 * cannot import a TypeScript module. `tests/kaikki-converter.test.ts` pins the
 * two together so they cannot drift.
 */
export const maxIpaLength = 60;
```

Then add the field to `DictionaryEntry`:

```ts
export interface DictionaryEntry {
  headword: string;
  senses: DictionarySense[];
  inflections?: string[];
  /**
   * One or two transcriptions, labels distinct. `General` is only ever the sole
   * item: it means the source gave no recognizable region tag, which is a
   * different claim from "this is the US form".
   */
  ipa?: DictionaryIpa[];
}
```

In `src/shared/enrichment.ts`, add to `AiInsight`:

```ts
export interface AiInsight {
  meaning: string;
  partOfSpeech: string;
  /**
   * Optional, and deliberately not required for a valid insight. Annotations
   * already in storage were written before this field existed, and a model that
   * omits it still produced a usable reply. Absent rather than `''` when empty.
   */
  ipa?: string;
  usage: string;
  example: string;
  exampleTranslation: string;
}
```

- [ ] **Step 4: Add the validation**

In `src/lib/dictionary.ts`, add `DictionaryIpa`, `ipaLabels`, and `maxIpaLength` to the existing import from `../shared/dictionary` (`ipaLabels` and `maxIpaLength` are values, so they move out of the `import type` clause into a second plain `import` statement).

Insert above `parseEntry`:

```ts
function parseIpaItem(value: unknown): DictionaryIpa | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.label !== 'string') return undefined;
  if (!(ipaLabels as string[]).includes(value.label)) return undefined;
  if (!isNonBlankString(value.value) || value.value.length > maxIpaLength) return undefined;

  return { label: value.label as IpaLabel, value: value.value };
}

/**
 * Three outcomes, not two: `undefined` means the field was absent, which is
 * valid, and `null` means it was present and malformed, which rejects the whole
 * document. Collapsing them would silently import a broken transcription.
 */
function parseIpa(value: unknown): DictionaryIpa[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > 2) return null;

  const items = value.map(parseIpaItem);
  if (items.some((item) => item === undefined)) return null;

  const parsed = items as DictionaryIpa[];
  const labels = new Set(parsed.map((item) => item.label));
  if (labels.size !== parsed.length) return null;
  if (labels.has('General') && parsed.length > 1) return null;

  return parsed;
}
```

`IpaLabel` also needs adding to the `import type` clause for the cast in `parseIpaItem`.

Then in `parseEntry`, after the existing `inflections` check and before the `return`:

```ts
  const ipa = parseIpa(value.ipa);
  if (ipa === null) return undefined;

  return {
    headword: value.headword,
    senses: senses as DictionarySense[],
    ...(value.inflections === undefined ? {} : { inflections: [...value.inflections] }),
    ...(ipa === undefined ? {} : { ipa }),
  };
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test -- --run tests/dictionary.test.ts`
Expected: PASS, all tests in the file.

- [ ] **Step 6: Typecheck**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/shared/dictionary.ts src/shared/enrichment.ts src/lib/dictionary.ts tests/dictionary.test.ts
git commit -m "feat: carry and validate IPA on a dictionary entry"
```

---

### Task 2: Return IPA from lookup

**Files:**
- Modify: `src/shared/dictionary.ts:87-104`
- Modify: `src/lib/dictionary.ts:239-296`
- Test: `tests/dictionary.test.ts`

**Interfaces:**
- Consumes: `DictionaryIpa`, `DictionaryEntry.ipa` from Task 1.
- Produces: `DictionaryDirectMatch.ipa?: DictionaryIpa[]`; `DictionaryComponentMatch.ipa?: DictionaryIpa[]`; `interface ComponentIpa { query: string; ipa: DictionaryIpa[] }`; `lookupIpa(index: ActiveDictionary, text: string): { headwordIpa: DictionaryIpa[]; componentIpa: ComponentIpa[] }`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/dictionary.test.ts`. Add `lookupIpa` to the existing import from `../src/lib/dictionary`.

```ts
const ipaIndexDocument = {
  format: 'lexiviet.dictionary' as const,
  version: 1 as const,
  source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
  entries: [
    { headword: 'account', senses: [{ meanings: ['tài khoản'] }], ipa: [{ label: 'US' as const, value: '/əˈkaʊnt/' }] },
    { headword: 'take', inflections: ['taking'], senses: [{ meanings: ['lấy'] }], ipa: [{ label: 'US' as const, value: '/teɪk/' }] },
    { headword: 'into', senses: [{ meanings: ['vào'] }] },
    { headword: 'take into account', senses: [{ meanings: ['cân nhắc'] }] },
    { headword: 'bear in mind', senses: [{ meanings: ['ghi nhớ'] }], ipa: [{ label: 'UK' as const, value: '/bɛː ɪn maɪnd/' }] },
  ],
};

const ipaIndex = () => buildDictionaryIndex(ipaIndexDocument, 'imported', 1);

it('carries the entry ipa onto an exact match', () => {
  const result = lookupDictionary(ipaIndex(), 'Account');

  expect(result.kind).toBe('exact');
  expect(result.kind === 'exact' && result.ipa).toEqual([{ label: 'US', value: '/əˈkaʊnt/' }]);
});

it('hands out a copy a caller cannot use to corrupt the index', () => {
  const index = ipaIndex();
  const result = lookupDictionary(index, 'account');

  if (result.kind !== 'exact' || !result.ipa) throw new Error('expected an exact match with ipa');
  result.ipa[0].value = 'mutated';
  result.ipa.push({ label: 'UK', value: 'added' });

  expect(index.headwords.account.ipa).toEqual([{ label: 'US', value: '/əˈkaʊnt/' }]);
});

it('returns the headword transcription of a phrase and no component chips', () => {
  expect(lookupIpa(ipaIndex(), 'bear in mind')).toEqual({
    headwordIpa: [{ label: 'UK', value: '/bɛː ɪn maɪnd/' }],
    componentIpa: [],
  });
});

it('falls through to component chips for a phrase headword with no transcription', () => {
  expect(lookupIpa(ipaIndex(), 'take into account')).toEqual({
    headwordIpa: [],
    componentIpa: [
      { query: 'take', ipa: [{ label: 'US', value: '/teɪk/' }] },
      { query: 'account', ipa: [{ label: 'US', value: '/əˈkaʊnt/' }] },
    ],
  });
});

it('resolves an inflected component to its base form transcription', () => {
  expect(lookupIpa(ipaIndex(), 'taking account')).toEqual({
    headwordIpa: [],
    componentIpa: [
      { query: 'taking', ipa: [{ label: 'US', value: '/teɪk/' }] },
      { query: 'account', ipa: [{ label: 'US', value: '/əˈkaʊnt/' }] },
    ],
  });
});

it('reports nothing for a single word with no transcription and no chips', () => {
  expect(lookupIpa(ipaIndex(), 'into')).toEqual({ headwordIpa: [], componentIpa: [] });
  expect(lookupIpa(ipaIndex(), 'absent')).toEqual({ headwordIpa: [], componentIpa: [] });
  expect(lookupIpa(ipaIndex(), '   ')).toEqual({ headwordIpa: [], componentIpa: [] });
});
```

`'into'` deliberately has no `ipa`, so the phrase case also proves a component without a transcription is skipped rather than emitted empty.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- --run tests/dictionary.test.ts`
Expected: FAIL with `lookupIpa is not a function`, and the exact-match tests failing because `result.ipa` is `undefined`.

- [ ] **Step 3: Add the match types**

In `src/shared/dictionary.ts`, add the field to both match interfaces and add `ComponentIpa`:

```ts
export interface DictionaryDirectMatch {
  kind: 'exact' | 'base-form';
  query: string;
  headword: string;
  senses: DictionarySense[];
  ipa?: DictionaryIpa[];
}

export interface DictionaryComponentMatch {
  kind: 'component' | 'component-base-form';
  query: string;
  headword: string;
  senses: DictionarySense[];
  ipa?: DictionaryIpa[];
}

/** One component word of a phrase and the transcription found for it. */
export interface ComponentIpa {
  query: string;
  ipa: DictionaryIpa[];
}
```

- [ ] **Step 4: Copy IPA onto matches and add `lookupIpa`**

In `src/lib/dictionary.ts`, add `ComponentIpa` to the `import type` clause and insert above `lookupDictionary`:

```ts
/**
 * A fresh array of fresh objects. Nothing hands out a reference into data it
 * owns: a caller that mutates a match must not be able to corrupt the index it
 * came from.
 */
function copyIpa(entry: DictionaryEntry): { ipa?: DictionaryIpa[] } {
  return entry.ipa === undefined ? {} : { ipa: entry.ipa.map((item) => ({ ...item })) };
}
```

Spread `...copyIpa(<entry>)` into each of the four match returns in `lookupDictionary`, using the entry that return was built from: `exactEntry` for the `exact` return, `baseEntry` for the `base-form` return, `componentEntry` for the `component` push, and `baseEntry` for the `component-base-form` push.

Then append to the file:

```ts
/**
 * What the always-visible IPA slot needs, and only that.
 *
 * Not a projection of a `lookupDictionary` result, because of one case a
 * projection cannot serve: a phrase that is itself a headword but carries no
 * transcription. `lookupDictionary` returns `kind: 'exact'` and stops, so the
 * component matches were never computed. Probing the components here also makes
 * an inflected component resolve through to its base form's transcription.
 *
 * Every key probed below is already in `dictionaryLookupKeys(text)`, so a
 * sliced index answers identically to a whole one. Adding a probe here without
 * adding the key there would start missing matches on a slice.
 */
export function lookupIpa(index: ActiveDictionary, text: string): {
  headwordIpa: DictionaryIpa[];
  componentIpa: ComponentIpa[];
} {
  const direct = lookupDictionary(index, text);
  if ((direct.kind === 'exact' || direct.kind === 'base-form') && direct.ipa?.length) {
    return { headwordIpa: direct.ipa, componentIpa: [] };
  }

  const components = text.trim().length === 0 ? [] : text.trim().split(/\s+/);
  if (components.length < 2) return { headwordIpa: [], componentIpa: [] };

  const componentIpa: ComponentIpa[] = [];
  for (const component of components) {
    const match = lookupDictionary(index, component);
    const ipa = match.kind === 'exact' || match.kind === 'base-form' ? match.ipa : undefined;
    if (ipa?.length) componentIpa.push({ query: component, ipa });
  }

  return { headwordIpa: [], componentIpa };
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test -- --run tests/dictionary.test.ts`
Expected: PASS.

- [ ] **Step 6: Verify sliced reads still answer identically**

Run: `npm test -- --run tests/dictionary-storage.test.ts tests/dictionary-shards.test.ts`
Expected: PASS. These assert a slice answers like a full index; they must not regress.

- [ ] **Step 7: Commit**

```bash
git add src/shared/dictionary.ts src/lib/dictionary.ts tests/dictionary.test.ts
git commit -m "feat: return entry IPA from dictionary lookup"
```

---

### Task 3: Extract IPA in the Kaikki converter

**Files:**
- Modify: `scripts/convert-kaikki.mjs`
- Test: `tests/kaikki-converter.test.ts`

**Interfaces:**
- Consumes: `maxIpaLength` from Task 1 (in the test, for pinning); `parseDictionaryDocument` from Task 1 (for the round-trip test).
- Produces: `extractIpa(sounds): Map<'US' | 'UK' | 'General', string>`, exported for test. `convertKaikkiLines` output entries carry `ipa` in `US`, `UK`, `General` order when present.

- [ ] **Step 1: Write the failing tests**

Append to `tests/kaikki-converter.test.ts`, inside the existing `describe('convertKaikkiLines', ...)`. Add `maxIpaLength` to the imports from `../src/shared/dictionary`.

```ts
const withSounds = (sounds) => JSON.stringify({
  word: 'word', lang_code: 'en', pos: 'noun',
  senses: [{ glosses: ['từ'] }],
  sounds,
});

it('extracts a US and a UK transcription in that order', async () => {
  const document = await convertKaikkiLines([withSounds([
    { ipa: '/wɜːd/', tags: ['Received-Pronunciation'] },
    { ipa: '/wɝd/', tags: ['General-American'] },
  ])]);

  expect(document.entries[0].ipa).toEqual([
    { label: 'US', value: '/wɝd/' },
    { label: 'UK', value: '/wɜːd/' },
  ]);
});

it('keeps the first value for a label and ignores non-IPA notations', async () => {
  const document = await convertKaikkiLines([withSounds([
    { enpr: 'wûrd' },
    { audio: 'en-us-word.ogg' },
    { rhymes: '-ɜːd' },
    { ipa: '/wɝd/', tags: ['US'] },
    { ipa: '/wɚd/', tags: ['US'] },
  ])]);

  expect(document.entries[0].ipa).toEqual([{ label: 'US', value: '/wɝd/' }]);
});

it('labels an untagged transcription General', async () => {
  const document = await convertKaikkiLines([withSounds([{ ipa: '/wɜːd/' }])]);

  expect(document.entries[0].ipa).toEqual([{ label: 'General', value: '/wɜːd/' }]);
});

it('drops General once any region label was found across records', async () => {
  const document = await convertKaikkiLines([
    JSON.stringify({
      word: 'word', lang_code: 'en', pos: 'noun',
      senses: [{ glosses: ['từ'] }],
      sounds: [{ ipa: '/wɝd/', tags: ['US'] }],
    }),
    JSON.stringify({
      word: 'word', lang_code: 'en', pos: 'verb',
      senses: [{ glosses: ['diễn đạt'] }],
      sounds: [{ ipa: '/wɜːd/' }],
    }),
  ]);

  expect(document.entries[0].ipa).toEqual([{ label: 'US', value: '/wɝd/' }]);
  expect(parseDictionaryDocument(JSON.stringify(document)).ok).toBe(true);
});

it('merges a label found only in a later record', async () => {
  const document = await convertKaikkiLines([
    JSON.stringify({
      word: 'word', lang_code: 'en', pos: 'noun',
      senses: [{ glosses: ['từ'] }],
      sounds: [{ ipa: '/wɝd/', tags: ['US'] }],
    }),
    JSON.stringify({
      word: 'word', lang_code: 'en', pos: 'verb',
      senses: [{ glosses: ['diễn đạt'] }],
      sounds: [{ ipa: '/wɜːd/', tags: ['UK'] }],
    }),
  ]);

  expect(document.entries[0].ipa).toEqual([
    { label: 'US', value: '/wɝd/' },
    { label: 'UK', value: '/wɜːd/' },
  ]);
});

it('bounds a transcription exactly where the shared constant does', async () => {
  const atBound = '/'.padEnd(maxIpaLength, 'a');
  const pastBound = '/'.padEnd(maxIpaLength + 1, 'a');

  const kept = await convertKaikkiLines([withSounds([{ ipa: atBound, tags: ['US'] }])]);
  expect(kept.entries[0].ipa).toEqual([{ label: 'US', value: atBound }]);

  const dropped = await convertKaikkiLines([withSounds([{ ipa: pastBound, tags: ['US'] }])]);
  expect('ipa' in dropped.entries[0]).toBe(false);
});

it('emits no ipa field for a headword with no usable sounds', async () => {
  const missing = await convertKaikkiLines([JSON.stringify({
    word: 'word', lang_code: 'en', pos: 'noun', senses: [{ glosses: ['từ'] }],
  })]);
  expect('ipa' in missing.entries[0]).toBe(false);

  const unusable = await convertKaikkiLines([withSounds([{ ipa: '   ' }, { ipa: 5 }])]);
  expect('ipa' in unusable.entries[0]).toBe(false);

  const notAnArray = await convertKaikkiLines([withSounds('/wɝd/')]);
  expect('ipa' in notAnArray.entries[0]).toBe(false);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- --run tests/kaikki-converter.test.ts`
Expected: FAIL. The extraction tests fail because no entry carries `ipa`; the "emits no ipa field" test passes already, which is fine.

- [ ] **Step 3: Add extraction to the converter**

In `scripts/convert-kaikki.mjs`, insert below `normalizeDictionaryKey`:

```js
// Mirrors `maxIpaLength` in src/shared/dictionary.ts. A Node script cannot
// import a TypeScript module, so the value is repeated and pinned by
// tests/kaikki-converter.test.ts rather than shared.
const maxIpaLength = 60;

// Deliberately a small allowlist rather than a pattern. Kaikki tags carry
// regions, registers, and narrow-transcription markers in one array, and only a
// named subset means "this is the standard US/UK form".
const ipaLabelsByTag = new Map([
  ['us', 'US'], ['general-american', 'US'], ['ga', 'US'], ['american', 'US'],
  ['uk', 'UK'], ['received-pronunciation', 'UK'], ['rp', 'UK'], ['british', 'UK'],
]);

const regionLabels = ['US', 'UK'];

function usableIpa(sound) {
  if (!sound || typeof sound !== 'object') return '';

  const value = typeof sound.ipa === 'string' ? sound.ipa.trim() : '';
  return value && value.length <= maxIpaLength ? value : '';
}

/**
 * Labelled transcriptions for one Kaikki record, keyed by label so a headword's
 * several part-of-speech records can be merged without re-deciding a label.
 * `enpr`, `audio`, `rhymes`, and `homophone` items are other notations, not IPA.
 */
export function extractIpa(sounds) {
  const byLabel = new Map();
  if (!Array.isArray(sounds)) return byLabel;

  let untagged = '';
  for (const sound of sounds) {
    const value = usableIpa(sound);
    if (!value) continue;
    if (!untagged) untagged = value;

    for (const tag of nonEmptyStrings(sound.tags)) {
      const label = ipaLabelsByTag.get(tag.toLowerCase());
      if (label && !byLabel.has(label)) byLabel.set(label, value);
    }
  }

  if (byLabel.size === 0 && untagged) byLabel.set('General', untagged);
  return byLabel;
}
```

- [ ] **Step 4: Merge and emit**

In `convertKaikkiLines`, add `ipa` to the accumulator:

```js
      entry = { headword, inflections: new Map(), senses: new Map(), ipa: new Map() };
```

After the `forms` loop, merge this record's transcriptions:

```js
    for (const [label, value] of extractIpa(record.sounds)) {
      if (!entry.ipa.has(label)) entry.ipa.set(label, value);
    }
```

In the emit `map`, build the field before the `return`:

```js
      // Merging across records can accumulate both a region label and
      // `General`, which the importer rejects: `General` means "no region was
      // given" and cannot coexist with one. Prefer the regions when both exist.
      const emittedLabels = regionLabels.some((label) => entry.ipa.has(label))
        ? regionLabels
        : ['General'];
      const ipa = emittedLabels
        .filter((label) => entry.ipa.has(label))
        .map((label) => ({ label, value: entry.ipa.get(label) }));
```

and add it to the returned object, between `inflections` and `senses`:

```js
      return {
        headword: entry.headword,
        ...(inflections.length > 0 ? { inflections } : {}),
        ...(ipa.length > 0 ? { ipa } : {}),
        senses: Array.from(entry.senses, ([partOfSpeech, sense]) => ({
          ...(partOfSpeech ? { partOfSpeech } : {}),
          meanings: sense.meanings,
        })),
      };
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test -- --run tests/kaikki-converter.test.ts`
Expected: PASS, all tests in the file including the pre-existing ones — the `toEqual` assertions on entries without `sounds` must still match exactly, which is what proves the field is omitted rather than emitted empty.

- [ ] **Step 6: Commit**

```bash
git add scripts/convert-kaikki.mjs tests/kaikki-converter.test.ts
git commit -m "feat: extract labeled IPA in the Kaikki converter"
```

---

### Task 4: AI-produced IPA

**Files:**
- Modify: `src/lib/ai.ts:11-24`, `src/lib/ai.ts:89-127`
- Modify: `entrypoints/dashboard/EnrichmentPanel.tsx:74-93`
- Test: `tests/ai.test.ts`, `tests/enrichment-panel.test.tsx`

**Interfaces:**
- Consumes: `AiInsight.ipa?: string` and `maxIpaLength` from Task 1.
- Produces: `parseInsight` populates `insight.ipa` when the reply carries a usable one and omits the key otherwise. `AiDetail` renders an `IPA` field.

- [ ] **Step 1: Write the failing tests**

Append to `tests/ai.test.ts`. Add `maxIpaLength` to the imports from `../src/shared/dictionary`, and reuse whatever import of `buildAiPrompt`/`parseInsight` the file already has.

```ts
const reply = (overrides: Record<string, unknown>) => JSON.stringify({
  translation: 'tài khoản',
  meaning: 'nghĩa',
  partOfSpeech: 'noun',
  usage: '',
  example: '',
  exampleTranslation: '',
  ...overrides,
});

it('keeps a usable ipa, trimmed', () => {
  const parsed = parseInsight(reply({ ipa: '  /əˈkaʊnt/  ' }));

  expect(parsed?.insight.ipa).toBe('/əˈkaʊnt/');
});

it.each([
  ['blank', '   '],
  ['absent', undefined],
  ['not a string', 12],
  ['over-length', '/'.padEnd(maxIpaLength + 1, 'a')],
])('omits the ipa key when the reply value is %s', (_description, ipa) => {
  const parsed = parseInsight(reply({ ipa }));

  expect(parsed).not.toBeNull();
  expect(parsed?.insight).not.toHaveProperty('ipa');
});

it('still produces a valid insight when the reply omits ipa', () => {
  const parsed = parseInsight(reply({}));

  expect(parsed?.insight.meaning).toBe('nghĩa');
  expect(parsed?.translation).toBe('tài khoản');
});
```

And append to `tests/enrichment-panel.test.tsx`, inside the existing `describe('EnrichmentPanel', ...)`. It reuses that file's `word()` fixture, its `annotation` fixture, and its `installRuntime` helper:

```tsx
it('shows a stored AI transcription', () => {
  installRuntime(() => undefined);
  render(
    <EnrichmentPanel
      entry={word({
        aiAnnotation: {
          ...annotation,
          insight: { ...annotation.insight!, ipa: '/əˈkaʊnt/' },
        },
      })}
      onEntryChanged={vi.fn()}
    />,
  );

  expect(screen.getByLabelText('IPA').textContent).toBe('/əˈkaʊnt/');
});

it('omits the IPA field when the annotation has no transcription', () => {
  installRuntime(() => undefined);
  render(
    <EnrichmentPanel entry={word({ aiAnnotation: annotation })} onEntryChanged={vi.fn()} />,
  );

  expect(screen.getByLabelText('Meaning')).toBeTruthy();
  expect(screen.queryByLabelText('IPA')).toBeNull();
});
```

`getByLabelText` works because `Field` puts `aria-label={label}` on the `dd`. The second test asserts `Meaning` is present first, so a panel that failed to render its insight at all could not pass by accident. The `annotation` fixture in that file carries no `ipa`, so it serves the negative case unchanged.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- --run tests/ai.test.ts tests/enrichment-panel.test.tsx`
Expected: FAIL. `parsed?.insight.ipa` is `undefined` for the trimmed case, and `getByLabelText('IPA')` throws "Unable to find a label".

- [ ] **Step 3: Ask for the field in the prompt**

In `src/lib/ai.ts`, add one line to `systemPrompt`, after the `partOfSpeech` line:

```ts
  '"ipa" (IPA transcription of the item in slashes, or an empty string),',
```

- [ ] **Step 4: Parse it tolerantly and bounded**

Add to the imports in `src/lib/ai.ts`:

```ts
import { maxIpaLength } from '../shared/dictionary';
```

In `parseInsight`, after the existing required-field checks and before the `return`:

```ts
  // Tolerant like `partOfSpeech` — a missing transcription must not invalidate
  // an otherwise usable insight — but omitted rather than stored as `''`, so
  // the field is absent-or-meaningful and a consumer needs no blank check.
  // Bounded because the prompt carries untrusted page context and can be
  // steered; the cap decides how much of that can reach storage.
  const ipa = asString(record.ipa)?.trim() ?? '';
  const usableIpa = ipa.length > 0 && ipa.length <= maxIpaLength;
```

and add the conditional key to the returned insight:

```ts
    insight: {
      meaning,
      partOfSpeech: asString(record.partOfSpeech) ?? '',
      ...(usableIpa ? { ipa } : {}),
      usage,
      example,
      exampleTranslation,
    },
```

- [ ] **Step 5: Render it**

In `entrypoints/dashboard/EnrichmentPanel.tsx`, inside `AiDetail`, after the `partOfSpeech` field:

```tsx
          {annotation.insight.ipa && (
            <Field label="IPA">{annotation.insight.ipa}</Field>
          )}
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npm test -- --run tests/ai.test.ts tests/enrichment-panel.test.tsx`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lib/ai.ts entrypoints/dashboard/EnrichmentPanel.tsx tests/ai.test.ts tests/enrichment-panel.test.tsx
git commit -m "feat: request and show an AI IPA transcription"
```

---

### Task 5: The `lookup-ipa` request

**Files:**
- Modify: `src/shared/dictionary.ts:106-131`
- Modify: `entrypoints/background.ts:214-225`
- Test: `tests/background.test.ts`

**Interfaces:**
- Consumes: `lookupIpa`, `ComponentIpa` from Task 2.
- Produces: request `{ type: 'lookup-ipa'; entryId: string }`; `IpaLookupRuntimeResult = { ok: true; headwordIpa: DictionaryIpa[]; componentIpa: ComponentIpa[] } | { ok: false; code: 'DEFAULT_UNAVAILABLE' | EntryWordActionErrorCode }`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/background.test.ts`, inside the same `describe` its `lookup-dictionary` tests live in. These reuse that file's `mutateEntries`, `listEntries`, and `handleRequest` imports and follow its existing `import-dictionary`-to-seed pattern. Add the two fixtures near the top, beside the existing `importedDictionary`:

```ts
const ipaDictionary = JSON.stringify({
  format: 'lexiviet.dictionary',
  version: 1,
  source: { name: 'Test dictionary', attribution: 'Test attribution', license: 'Test licence' },
  entries: [
    { headword: 'take into account', senses: [{ meanings: ['cân nhắc'] }] },
    { headword: 'take', senses: [{ meanings: ['lấy'] }], ipa: [{ label: 'US', value: '/teɪk/' }] },
    {
      headword: 'account',
      inflections: ['accounts'],
      senses: [{ meanings: ['tài khoản'] }],
      ipa: [{ label: 'US', value: '/əˈkaʊnt/' }],
    },
  ],
});

const savedWord = (id: string, text: string) => ({
  kind: 'word' as const,
  id,
  text,
  normalized: text,
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox' as const,
});
```

```ts
it('answers lookup-ipa with the headword transcription of a word', async () => {
  await mutateEntries((entries) => entries.push(savedWord('word-ipa', 'account')));
  await handleRequest({ type: 'import-dictionary', text: ipaDictionary });

  await expect(handleRequest({ type: 'lookup-ipa', entryId: 'word-ipa' })).resolves.toEqual({
    ok: true,
    headwordIpa: [{ label: 'US', value: '/əˈkaʊnt/' }],
    componentIpa: [],
  });
});

it('answers lookup-ipa with component chips for a phrase with no transcription', async () => {
  await mutateEntries((entries) => entries.push(savedWord('phrase-ipa', 'take into account')));
  await handleRequest({ type: 'import-dictionary', text: ipaDictionary });

  await expect(handleRequest({ type: 'lookup-ipa', entryId: 'phrase-ipa' })).resolves.toEqual({
    ok: true,
    headwordIpa: [],
    componentIpa: [
      { query: 'take', ipa: [{ label: 'US', value: '/teɪk/' }] },
      { query: 'account', ipa: [{ label: 'US', value: '/əˈkaʊnt/' }] },
    ],
  });
});

it('resolves an inflected component across shards', async () => {
  await mutateEntries((entries) => entries.push(savedWord('inflected-ipa', 'take accounts')));
  await handleRequest({ type: 'import-dictionary', text: ipaDictionary });

  await expect(handleRequest({ type: 'lookup-ipa', entryId: 'inflected-ipa' })).resolves.toEqual({
    ok: true,
    headwordIpa: [],
    componentIpa: [
      { query: 'take', ipa: [{ label: 'US', value: '/teɪk/' }] },
      { query: 'accounts', ipa: [{ label: 'US', value: '/əˈkaʊnt/' }] },
    ],
  });
});

it('answers lookup-ipa successfully with nothing when the dictionary has no transcription', async () => {
  await mutateEntries((entries) => entries.push(savedWord('plain-ipa', 'running')));
  await handleRequest({ type: 'import-dictionary', text: importedDictionary });

  await expect(handleRequest({ type: 'lookup-ipa', entryId: 'plain-ipa' }))
    .resolves.toEqual({ ok: true, headwordIpa: [], componentIpa: [] });
});

it('reports lookup-ipa as unavailable with no dictionary imported', async () => {
  await mutateEntries((entries) => entries.push(savedWord('no-dict-ipa', 'account')));

  await expect(handleRequest({ type: 'lookup-ipa', entryId: 'no-dict-ipa' }))
    .resolves.toEqual({ ok: false, code: 'DEFAULT_UNAVAILABLE' });
});

it('writes nothing while answering lookup-ipa', async () => {
  await mutateEntries((entries) => entries.push(savedWord('word-ipa', 'account')));
  await handleRequest({ type: 'import-dictionary', text: ipaDictionary });
  const before = await listEntries();

  await handleRequest({ type: 'lookup-ipa', entryId: 'word-ipa' });

  expect(await listEntries()).toEqual(before);
});
```

Then add two rows to the existing `it.each` table that already covers `['lookup-dictionary', 'sentence-1', 'ENTRY_NOT_WORD']` and `['lookup-dictionary', 'missing', 'ENTRY_NOT_FOUND']`:

```ts
    ['lookup-ipa', 'sentence-1', 'ENTRY_NOT_WORD'],
    ['lookup-ipa', 'missing', 'ENTRY_NOT_FOUND'],
```

That table already seeds `sentence-1` and leaves `missing` unsaved, so the rejection cases need no new setup. The inflected-component test is the one that proves `lookupIpa` probes no key outside `dictionaryLookupKeys`: `accounts` and its base form `account` can hash to different shards, and it passes only because `readDictionarySlice` resolves inflection targets across them.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- --run tests/background.test.ts`
Expected: FAIL. `handleRequest` has no `lookup-ipa` case, so the switch falls through and returns `undefined`.

- [ ] **Step 3: Add the request and result types**

In `src/shared/dictionary.ts`:

```ts
export type DictionaryRuntimeRequest =
  | { type: 'dictionary-status' }
  | { type: 'import-dictionary'; text: string }
  | { type: 'restore-default-dictionary' }
  | { type: 'lookup-dictionary'; entryId: string }
  | { type: 'lookup-ipa'; entryId: string };
```

```ts
/**
 * Both arrays empty is a success with nothing to show, not a failure. The UI has
 * no use for the difference, and an automatic read that reports "no
 * transcription" as an error would put a banner on every selection.
 */
export type IpaLookupRuntimeResult =
  | { ok: true; headwordIpa: DictionaryIpa[]; componentIpa: ComponentIpa[] }
  | { ok: false; code: 'DEFAULT_UNAVAILABLE' | EntryWordActionErrorCode };
```

and add `| IpaLookupRuntimeResult` to the `DictionaryRuntimeResult` union.

- [ ] **Step 4: Add the handler**

In `entrypoints/background.ts`, add `lookupIpa` to the existing import from `../src/lib/dictionary`, and add the case immediately after `lookup-dictionary`:

```ts
    case 'lookup-ipa': {
      const entryResult = await getWordEntry(request.entryId);
      if (!entryResult.ok) return entryResult;

      const ensured = await ensureDefaultDictionary();
      if (!ensured.ok) return ensured;

      // The same bounded shard read as `lookup-dictionary`, projected to the
      // transcription so an automatic per-selection fetch does not ship every
      // sense of every component match across the boundary.
      const slice = await readDictionarySlice(entryResult.entry.text);
      if (!slice) return { ok: false, code: 'DEFAULT_UNAVAILABLE' };
      return { ok: true, ...lookupIpa(slice, entryResult.entry.text) };
    }
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test -- --run tests/background.test.ts`
Expected: PASS.

- [ ] **Step 6: Typecheck**

Run: `npm run typecheck`
Expected: no errors. If the `DictionaryRuntimeResult` union is incomplete the dashboard call sites will not compile yet — that is expected until Task 7.

- [ ] **Step 7: Commit**

```bash
git add src/shared/dictionary.ts entrypoints/background.ts tests/background.test.ts
git commit -m "feat: add a slim lookup-ipa request"
```

---

### Task 6: `IpaLine` component, transport, and the fallback rule

**Files:**
- Create: `entrypoints/dashboard/ipa-lookup.ts`
- Create: `entrypoints/dashboard/IpaLine.tsx`
- Modify: `entrypoints/dashboard/style.css` (after the `.detail-title` rule, currently at line 155)
- Test: `tests/ipa-lookup.test.ts`, `tests/ipa-line.test.tsx`

**Interfaces:**
- Consumes: `DictionaryIpa`, `ComponentIpa`, `IpaLookupRuntimeResult` from Tasks 2 and 5.
- Produces:
  - `interface EntryIpa { headwordIpa: DictionaryIpa[]; componentIpa: ComponentIpa[] }`
  - `emptyIpa(): EntryIpa`
  - `readIpaResponse(value: unknown): EntryIpa`
  - `requestEntryIpa(entryId: string): Promise<EntryIpa>`
  - `withAiFallback(dictionary: EntryIpa, aiIpa: string | undefined): { ipa: DictionaryIpa[]; components: ComponentIpa[]; source: 'dictionary' | 'ai' }`
  - `IpaLine({ ipa, components, source })` — prop names match `withAiFallback`'s return keys exactly, so a consumer can spread it.

- [ ] **Step 1: Write the failing transport and rule tests**

Create `tests/ipa-lookup.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { emptyIpa, readIpaResponse, withAiFallback } from '../entrypoints/dashboard/ipa-lookup';

const usAccount = { label: 'US' as const, value: '/əˈkaʊnt/' };

describe('readIpaResponse', () => {
  it('accepts a well-formed success', () => {
    expect(readIpaResponse({
      ok: true,
      headwordIpa: [usAccount],
      componentIpa: [{ query: 'take', ipa: [{ label: 'UK', value: '/teɪk/' }] }],
    })).toEqual({
      headwordIpa: [usAccount],
      componentIpa: [{ query: 'take', ipa: [{ label: 'UK', value: '/teɪk/' }] }],
    });
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'nope'],
    ['a rejection', { ok: false, code: 'DEFAULT_UNAVAILABLE' }],
    ['a success with no arrays', { ok: true }],
    ['a different response entirely', { cards: [], dueCount: 0 }],
  ])('reports nothing for %s', (_description, value) => {
    expect(readIpaResponse(value)).toEqual({ headwordIpa: [], componentIpa: [] });
  });

  it('drops malformed items rather than the whole response', () => {
    expect(readIpaResponse({
      ok: true,
      headwordIpa: [usAccount, { label: 'AU', value: '/x/' }, { label: 'US' }],
      componentIpa: [
        { query: 'take', ipa: [] },
        { query: 5, ipa: [usAccount] },
        { query: 'account', ipa: [usAccount] },
      ],
    })).toEqual({
      headwordIpa: [usAccount],
      componentIpa: [{ query: 'account', ipa: [usAccount] }],
    });
  });
});

describe('emptyIpa', () => {
  it('hands out a fresh value each call', () => {
    const first = emptyIpa();
    first.headwordIpa.push(usAccount);

    expect(emptyIpa().headwordIpa).toEqual([]);
  });
});

describe('withAiFallback', () => {
  it('prefers the dictionary when it has a transcription', () => {
    expect(withAiFallback({ headwordIpa: [usAccount], componentIpa: [] }, '/ai/'))
      .toEqual({ ipa: [usAccount], components: [], source: 'dictionary' });
  });

  it('prefers dictionary component chips over an AI transcription', () => {
    const components = [{ query: 'take', ipa: [usAccount] }];

    expect(withAiFallback({ headwordIpa: [], componentIpa: components }, '/ai/'))
      .toEqual({ ipa: [], components, source: 'dictionary' });
  });

  it('falls back to a trimmed AI transcription labeled General', () => {
    expect(withAiFallback(emptyIpa(), '  /əˈkaʊnt/  ')).toEqual({
      ipa: [{ label: 'General', value: '/əˈkaʊnt/' }],
      components: [],
      source: 'ai',
    });
  });

  it.each([['blank', '   '], ['empty', ''], ['absent', undefined]])(
    'reports nothing when the dictionary is empty and the AI value is %s',
    (_description, aiIpa) => {
      expect(withAiFallback(emptyIpa(), aiIpa))
        .toEqual({ ipa: [], components: [], source: 'dictionary' });
    },
  );
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- --run tests/ipa-lookup.test.ts`
Expected: FAIL — cannot resolve `../entrypoints/dashboard/ipa-lookup`.

- [ ] **Step 3: Write `ipa-lookup.ts`**

Create `entrypoints/dashboard/ipa-lookup.ts`:

```ts
import { browser } from 'wxt/browser';
import type { ComponentIpa, DictionaryIpa } from '../../src/shared/dictionary';

export interface EntryIpa {
  headwordIpa: DictionaryIpa[];
  componentIpa: ComponentIpa[];
}

/**
 * A function, not a shared constant: a caller that mutates what it is handed
 * must not be able to corrupt the empty value for later callers.
 */
export function emptyIpa(): EntryIpa {
  return { headwordIpa: [], componentIpa: [] };
}

function isDictionaryIpa(value: unknown): value is DictionaryIpa {
  if (typeof value !== 'object' || value === null) return false;

  const candidate = value as DictionaryIpa;
  return (candidate.label === 'US' || candidate.label === 'UK' || candidate.label === 'General')
    && typeof candidate.value === 'string';
}

function isComponentIpa(value: unknown): value is ComponentIpa {
  if (typeof value !== 'object' || value === null) return false;

  const candidate = value as ComponentIpa;
  return typeof candidate.query === 'string'
    && Array.isArray(candidate.ipa)
    && candidate.ipa.length > 0
    && candidate.ipa.every(isDictionaryIpa);
}

/**
 * A response from `browser.runtime.sendMessage` is untrusted input, so every
 * field `IpaLine` renders is established here rather than cast. Anything
 * unrecognised becomes "no transcription": this is an automatic read whose only
 * sensible failure mode is an empty slot.
 */
export function readIpaResponse(value: unknown): EntryIpa {
  if (typeof value !== 'object' || value === null) return emptyIpa();

  const candidate = value as { ok?: unknown; headwordIpa?: unknown; componentIpa?: unknown };
  if (candidate.ok !== true) return emptyIpa();
  if (!Array.isArray(candidate.headwordIpa) || !Array.isArray(candidate.componentIpa)) {
    return emptyIpa();
  }

  return {
    headwordIpa: candidate.headwordIpa.filter(isDictionaryIpa),
    componentIpa: candidate.componentIpa.filter(isComponentIpa),
  };
}

export async function requestEntryIpa(entryId: string): Promise<EntryIpa> {
  try {
    return readIpaResponse(await browser.runtime.sendMessage({ type: 'lookup-ipa', entryId }));
  } catch {
    return emptyIpa();
  }
}

/**
 * The dictionary-beats-AI rule, in one place. Two views render this slot, and a
 * rule duplicated in both is a rule that will eventually disagree with itself.
 *
 * `aiIpa` is `string | undefined` because a review card produced by an older
 * background build carries no `aiIpa` at all, and rendering a card without a
 * transcription is better than rejecting the queue that holds it.
 */
export function withAiFallback(dictionary: EntryIpa, aiIpa: string | undefined): {
  ipa: DictionaryIpa[];
  components: ComponentIpa[];
  source: 'dictionary' | 'ai';
} {
  if (dictionary.headwordIpa.length > 0 || dictionary.componentIpa.length > 0) {
    return {
      ipa: dictionary.headwordIpa,
      components: dictionary.componentIpa,
      source: 'dictionary',
    };
  }

  const trimmed = (aiIpa ?? '').trim();
  return trimmed
    ? { ipa: [{ label: 'General', value: trimmed }], components: [], source: 'ai' }
    : { ipa: [], components: [], source: 'dictionary' };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- --run tests/ipa-lookup.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing component test**

Create `tests/ipa-line.test.tsx`:

```tsx
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { IpaLine } from '../entrypoints/dashboard/IpaLine';

afterEach(cleanup);

describe('IpaLine', () => {
  it('renders nothing when there is no transcription', () => {
    const { container } = render(<IpaLine ipa={[]} components={[]} source="dictionary" />);

    expect(container.querySelector('.ipa-line')).toBeNull();
  });

  it('labels a US and a UK transcription', () => {
    const { container } = render(
      <IpaLine
        ipa={[{ label: 'US', value: '/wɝd/' }, { label: 'UK', value: '/wɜːd/' }]}
        components={[]}
        source="dictionary"
      />,
    );

    const line = container.querySelector('.ipa-line');
    expect(line?.textContent).toContain('US');
    expect(line?.textContent).toContain('/wɝd/');
    expect(line?.textContent).toContain('UK');
    expect(line?.textContent).toContain('/wɜːd/');
  });

  it('omits the label for a General transcription', () => {
    const { container } = render(
      <IpaLine ipa={[{ label: 'General', value: '/wɜːd/' }]} components={[]} source="dictionary" />,
    );

    expect(container.querySelector('.ipa-line')?.textContent).toBe('/wɜːd/');
    expect(container.querySelector('.ipa-label')).toBeNull();
  });

  it('names the language of every value so a screen reader does not read it as English', () => {
    const { container } = render(
      <IpaLine ipa={[{ label: 'US', value: '/wɝd/' }]} components={[]} source="dictionary" />,
    );

    expect(container.querySelector('.ipa-value')?.getAttribute('lang')).toBe('en-fonipa');
  });

  it('pairs each component word with its transcription in reading order', () => {
    const { container } = render(
      <IpaLine
        ipa={[]}
        components={[
          { query: 'take', ipa: [{ label: 'US', value: '/teɪk/' }] },
          { query: 'account', ipa: [{ label: 'US', value: '/əˈkaʊnt/' }] },
        ]}
        source="dictionary"
      />,
    );

    const chips = [...container.querySelectorAll('.ipa-chip')].map((chip) => chip.textContent);
    expect(chips).toEqual(['take/teɪk/', 'account/əˈkaʊnt/']);
  });

  it('marks an AI transcription as not coming from the dictionary', () => {
    render(
      <IpaLine ipa={[{ label: 'General', value: '/wɜːd/' }]} components={[]} source="ai" />,
    );

    const marker = screen.getByRole('note', {
      name: 'Pronunciation from an AI annotation, not the dictionary',
    });
    expect(marker.textContent).toBe('AI');
  });

  it('adds no marker for a dictionary transcription', () => {
    render(
      <IpaLine ipa={[{ label: 'General', value: '/wɜːd/' }]} components={[]} source="dictionary" />,
    );

    expect(screen.queryByRole('note')).toBeNull();
  });

  it('renders a hostile value as text', () => {
    const { container } = render(
      <IpaLine
        ipa={[{ label: 'General', value: '<img src=x onerror=alert(1)>' }]}
        components={[]}
        source="dictionary"
      />,
    );

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.ipa-value')?.textContent)
      .toBe('<img src=x onerror=alert(1)>');
  });
});
```

- [ ] **Step 6: Run to verify it fails**

Run: `npm test -- --run tests/ipa-line.test.tsx`
Expected: FAIL — cannot resolve `../entrypoints/dashboard/IpaLine`.

- [ ] **Step 7: Write `IpaLine.tsx`**

Create `entrypoints/dashboard/IpaLine.tsx`:

```tsx
import type { ComponentIpa, DictionaryIpa } from '../../src/shared/dictionary';

/**
 * Dictionary data and AI output are both untrusted: every value below is a plain
 * text node and is never reinterpreted as markup, a link, or a URL.
 *
 * `lang="en-fonipa"` is the BCP-47 subtag for IPA in English. It lets the
 * browser pick a font with the glyph coverage IPA needs, and stops a screen
 * reader from pronouncing the transcription as if it were ordinary English.
 *
 * A phrase with no transcription of its own renders one chip per component
 * word, word and value together. The pairing is what keeps the row honest: it
 * reads as several words pronounced individually, which is what it is, rather
 * than as connected speech, which it is not.
 */
export function IpaLine({
  ipa,
  components,
  source,
}: {
  ipa: DictionaryIpa[];
  components: ComponentIpa[];
  source: 'dictionary' | 'ai';
}) {
  if (ipa.length === 0 && components.length === 0) return null;

  return (
    <p className="ipa-line">
      {ipa.map((item) => (
        <span className="ipa-chip" key={item.label}>
          {item.label !== 'General' && <span className="ipa-label">{item.label}</span>}
          <span className="ipa-value" lang="en-fonipa">{item.value}</span>
        </span>
      ))}
      {components.map((component) => (
        <span className="ipa-chip" key={component.query}>
          <span className="ipa-word">{component.query}</span>
          <span className="ipa-value" lang="en-fonipa">{component.ipa[0].value}</span>
        </span>
      ))}
      {source === 'ai' && (
        // A learner memorizing a pronunciation is entitled to know whether it
        // was attested or generated. `role="note"` gives the marker an
        // accessible name; a bare `title` on a `span` is not announced.
        <span
          className="ipa-chip ipa-chip--ai"
          role="note"
          aria-label="Pronunciation from an AI annotation, not the dictionary"
        >
          AI
        </span>
      )}
    </p>
  );
}
```

A component chip shows one transcription, the first, which the converter emits US-before-UK. Two per word would make a five-word phrase unreadable.

- [ ] **Step 8: Add the styles**

In `entrypoints/dashboard/style.css`, after the `.detail-title` rule:

```css
/* IPA is a row of chips, not a sentence: two labeled forms for a word, or one
   per component word of a phrase. The `·` separator is decorative — the word
   text inside each chip is what carries the separation semantically. */
.ipa-line {
  display: flex;
  flex-wrap: wrap;
  gap: .35rem .55rem;
  margin: .35rem 0 0;
}
.ipa-chip { align-items: baseline; display: inline-flex; gap: .3rem; }
.ipa-chip + .ipa-chip::before { color: var(--muted); content: '·'; }
.ipa-label, .ipa-word { color: var(--muted); font-size: .8rem; }
.ipa-label { letter-spacing: .04em; text-transform: uppercase; }
.ipa-value { color: var(--sky-950); overflow-wrap: anywhere; }
.ipa-chip--ai {
  background: var(--sky-100);
  border-radius: .3rem;
  color: var(--sky-950);
  font-size: .7rem;
  font-weight: 600;
  letter-spacing: .04em;
  padding: 0 .3rem;
}
```

- [ ] **Step 9: Run to verify it passes**

Run: `npm test -- --run tests/ipa-line.test.tsx tests/ipa-lookup.test.ts`
Expected: PASS.

- [ ] **Step 10: Typecheck**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 11: Commit**

```bash
git add entrypoints/dashboard/ipa-lookup.ts entrypoints/dashboard/IpaLine.tsx entrypoints/dashboard/style.css tests/ipa-lookup.test.ts tests/ipa-line.test.tsx
git commit -m "feat: add the IPA line component and lookup transport"
```

---

### Task 7: Show IPA in Collection and in lookup results

**Files:**
- Modify: `entrypoints/dashboard/CollectionView.tsx`
- Modify: `entrypoints/dashboard/DictionaryPanel.tsx:42-66`
- Test: `tests/dashboard.test.tsx`

**Interfaces:**
- Consumes: `IpaLine` from Task 6; `emptyIpa`, `requestEntryIpa`, `withAiFallback`, `EntryIpa` from Task 6; `AiInsight.ipa` from Tasks 1 and 4.
- Produces: no new exported interface. `DictionaryMatch` gains an `ipa?: DictionaryIpa[]` prop.

- [ ] **Step 1: Write the failing tests**

Append to `tests/dashboard.test.tsx`, using the existing `installBasicRuntime` / `installRuntime` helpers and the existing `wordEntry` fixture.

```tsx
const ipaResponse = {
  ok: true,
  headwordIpa: [{ label: 'US', value: '/ˈrʌnɪŋ əˈkaʊnt/' }],
  componentIpa: [],
};

it('shows the IPA of the selected word without an explicit lookup', async () => {
  const sendMessage = installBasicRuntime({
    status: importedStatus,
    extra: (request) => request.type === 'lookup-ipa' ? ipaResponse : undefined,
  });
  render(<DashboardApp />);

  expect((await screen.findByText('/ˈrʌnɪŋ əˈkaʊnt/')).getAttribute('lang')).toBe('en-fonipa');
  expect(sendMessage).toHaveBeenCalledWith({ type: 'lookup-ipa', entryId: 'w1' });
});

it('shows one chip per component word for a phrase with no transcription', async () => {
  installBasicRuntime({
    status: importedStatus,
    extra: (request) => request.type === 'lookup-ipa'
      ? {
          ok: true,
          headwordIpa: [],
          componentIpa: [
            { query: 'running', ipa: [{ label: 'US', value: '/ˈrʌnɪŋ/' }] },
            { query: 'account', ipa: [{ label: 'US', value: '/əˈkaʊnt/' }] },
          ],
        }
      : undefined,
  });
  const { container } = render(<DashboardApp />);

  await screen.findByText('/ˈrʌnɪŋ/');
  expect([...container.querySelectorAll('.ipa-chip')].map((chip) => chip.textContent))
    .toEqual(['running/ˈrʌnɪŋ/', 'account/əˈkaʊnt/']);
});

it('shows no IPA and no banner when no dictionary is imported', async () => {
  const sendMessage = installBasicRuntime({
    extra: (request) => request.type === 'lookup-ipa'
      ? { ok: false, code: 'DEFAULT_UNAVAILABLE' }
      : undefined,
  });
  const { container } = render(<DashboardApp />);

  await screen.findByRole('button', { name: 'Look up dictionary' });
  await waitFor(() => expect(sendMessage)
    .toHaveBeenCalledWith({ type: 'lookup-ipa', entryId: 'w1' }));
  expect(container.querySelector('.ipa-line')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('falls back to the stored AI transcription and marks it', async () => {
  const aiIpaEntry = {
    ...wordEntry,
    id: 'w-ai',
    aiAnnotation: {
      translation: 'tài khoản',
      insight: {
        meaning: 'nghĩa', partOfSpeech: '', ipa: '/əˈkaʊnt/',
        usage: '', example: '', exampleTranslation: '',
      },
      rawText: '', provider: 'openai' as const, model: 'gpt-5.6-luna', requestedAt: 1,
    },
  };
  installBasicRuntime({
    entries: [aiIpaEntry],
    status: importedStatus,
    extra: (request) => request.type === 'lookup-ipa'
      ? { ok: true, headwordIpa: [], componentIpa: [] }
      : undefined,
  });
  render(<DashboardApp />);

  expect(await screen.findByText('/əˈkaʊnt/')).toBeTruthy();
  expect(screen.getByRole('note', {
    name: 'Pronunciation from an AI annotation, not the dictionary',
  })).toBeTruthy();
});

it('prefers the dictionary transcription over a stored AI one', async () => {
  const aiIpaEntry = {
    ...wordEntry,
    aiAnnotation: {
      translation: 'tài khoản',
      insight: {
        meaning: 'nghĩa', partOfSpeech: '', ipa: '/ai-value/',
        usage: '', example: '', exampleTranslation: '',
      },
      rawText: '', provider: 'openai' as const, model: 'gpt-5.6-luna', requestedAt: 1,
    },
  };
  installBasicRuntime({
    entries: [aiIpaEntry],
    status: importedStatus,
    extra: (request) => request.type === 'lookup-ipa' ? ipaResponse : undefined,
  });
  render(<DashboardApp />);

  await screen.findByText('/ˈrʌnɪŋ əˈkaʊnt/');
  expect(screen.queryByText('/ai-value/')).toBeNull();
  expect(screen.queryByRole('note')).toBeNull();
});

it('does not render a stale transcription after the selection changes', async () => {
  let resolveFirst: (value: unknown) => void = () => {};
  const sendMessage = installRuntime((request) => {
    if (request.type === 'list-entries') return [wordEntry, secondWordEntry];
    if (request.type === 'dictionary-status') return importedStatus;
    if (request.type === 'lookup-ipa') {
      return request.entryId === 'w1'
        ? new Promise((resolve) => { resolveFirst = resolve; })
        : { ok: true, headwordIpa: [{ label: 'US', value: '/second/' }], componentIpa: [] };
    }
    return undefined;
  });
  const user = userEvent.setup();
  render(<DashboardApp />);

  await user.click(await screen.findByRole('button', { name: /second word/ }));
  await screen.findByText('/second/');

  await act(async () => {
    resolveFirst({ ok: true, headwordIpa: [{ label: 'US', value: '/stale/' }], componentIpa: [] });
  });

  expect(screen.queryByText('/stale/')).toBeNull();
  expect(screen.getByText('/second/')).toBeTruthy();
  expect(sendMessage).toHaveBeenCalledWith({ type: 'lookup-ipa', entryId: 'w2' });
});

it('shows the transcription of each dictionary lookup match', async () => {
  installBasicRuntime({
    status: importedStatus,
    extra: (request) => request.type === 'lookup-dictionary'
      ? {
          kind: 'exact',
          query: 'running account',
          headword: 'running account',
          senses: [{ meanings: ['tài khoản đang hoạt động'] }],
          ipa: [{ label: 'UK', value: '/lookup-value/' }],
        }
      : undefined,
  });
  const user = userEvent.setup();
  render(<DashboardApp />);

  await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

  const match = await screen.findByText('/lookup-value/');
  expect(match.closest('.dictionary-match')).toBeTruthy();
});
```

`installBasicRuntime` returns `undefined` for any request its `extra` does not handle, which is why the existing tests in this file keep passing once the automatic `lookup-ipa` call is added: `readIpaResponse(undefined)` reports no transcription.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- --run tests/dashboard.test.tsx`
Expected: FAIL. The new tests fail because nothing sends `lookup-ipa` and nothing renders `.ipa-line`. Every pre-existing test in the file must still PASS at this point.

- [ ] **Step 3: Fetch on selection in `CollectionView`**

Add the imports:

```tsx
import { IpaLine } from './IpaLine';
import { emptyIpa, requestEntryIpa, withAiFallback, type EntryIpa } from './ipa-lookup';
```

Add state beside the existing lookup state (after `lookupGeneration`):

```tsx
  const [entryIpa, setEntryIpa] = useState<EntryIpa>(emptyIpa());
  const ipaGeneration = useRef(0);
```

Add the effect after the existing `useEffect` keyed on `[selectedId]`:

```tsx
  // Keyed on `selectedId` for the same reason the note/tag effect is: `selected`
  // is recomputed every render, so keying on it would refetch on every
  // unrelated `entries` change. The generation ref is what keeps a learner
  // clicking down the list faster than storage answers from seeing one word's
  // transcription under another's.
  useEffect(() => {
    const generation = ipaGeneration.current + 1;
    ipaGeneration.current = generation;
    setEntryIpa(emptyIpa());
    if (!selected || selected.kind !== 'word') return;

    void requestEntryIpa(selected.id).then((result) => {
      if (generation === ipaGeneration.current) setEntryIpa(result);
    });
  }, [selectedId]);
```

- [ ] **Step 4: Render it under the title**

Immediately after the `<h2 className="detail-title">` line:

```tsx
                  {/* Failure is silent by construction: `requestEntryIpa`
                      reports no transcription for every error, and `IpaLine`
                      renders nothing for that. An automatic read must not put a
                      banner on a selection nobody asked to look up. */}
                  <IpaLine
                    {...withAiFallback(
                      entryIpa,
                      selected.kind === 'word' ? selected.aiAnnotation?.insight?.ipa : undefined,
                    )}
                  />
```

- [ ] **Step 5: Render match IPA in `DictionaryPanel`**

Add `DictionaryIpa` to the `import type` list, then thread the prop through. In `SenseList`'s sibling `DictionaryMatch`:

```tsx
function DictionaryMatch({
  kind,
  query,
  headword,
  senses,
  ipa,
}: {
  kind: 'exact' | 'base-form' | 'component' | 'component-base-form';
  query: string;
  headword: string;
  senses: DictionarySense[];
  ipa?: DictionaryIpa[];
}) {
```

and inside its `<article>`, between the `<h4>` and `<SenseList>`:

```tsx
      <IpaLine ipa={ipa ?? []} components={[]} source="dictionary" />
```

Add `import { IpaLine } from './IpaLine';` at the top. Then pass `ipa` at both `DictionaryMatch` call sites in `LookupDetail`: `ipa={match.ipa}` in the component-matches map, and `ipa={result.ipa}` in the direct-match return.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npm test -- --run tests/dashboard.test.tsx`
Expected: PASS, every test in the file.

- [ ] **Step 7: Typecheck**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add entrypoints/dashboard/CollectionView.tsx entrypoints/dashboard/DictionaryPanel.tsx tests/dashboard.test.tsx
git commit -m "feat: show word and phrase IPA in the Collection view"
```

---

### Task 8: Show IPA on the Review card

**Files:**
- Modify: `src/shared/review.ts:69-86`
- Modify: `src/lib/review-queue.ts:55-66`
- Modify: `entrypoints/dashboard/ReviewView.tsx`
- Test: `tests/review-queue.test.ts`, `tests/review-view.test.tsx`

**Interfaces:**
- Consumes: `IpaLine`, `emptyIpa`, `requestEntryIpa`, `withAiFallback`, `EntryIpa` from Task 6.
- Produces: `WordQueueCard.aiIpa: string`.

- [ ] **Step 1: Write the failing queue test**

Append to `tests/review-queue.test.ts`, following that file's existing `buildReviewQueue` call shape:

```ts
it('carries the AI transcription onto a word card and omits it from a cloze card', () => {
  const wordQueue = buildReviewQueue({
    entries: [{
      kind: 'word', id: 'word-1', text: 'account', normalized: 'account',
      note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1,
      status: 'inbox',
      aiAnnotation: {
        translation: 'tài khoản',
        insight: {
          meaning: 'nghĩa', partOfSpeech: '', ipa: '/əˈkaʊnt/',
          usage: '', example: '', exampleTranslation: '',
        },
        rawText: '', provider: 'openai', model: 'gpt-5.6-luna', requestedAt: 2,
      },
    }],
    log: [],
    settings: { dailyNewLimit: 20 },
    now: 1000,
  });

  expect(wordQueue.cards[0]).toMatchObject({ cardKind: 'word', aiIpa: '/əˈkaʊnt/' });
});

it('uses an empty string when a word entry has no AI transcription', () => {
  const queue = buildReviewQueue({
    entries: [{
      kind: 'word', id: 'word-2', text: 'bare', normalized: 'bare',
      note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1,
      status: 'inbox',
    }],
    log: [],
    settings: { dailyNewLimit: 20 },
    now: 1000,
  });

  expect(queue.cards[0]).toMatchObject({ aiIpa: '' });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- --run tests/review-queue.test.ts`
Expected: FAIL — `aiIpa` is absent from the card.

- [ ] **Step 3: Add the card field**

In `src/shared/review.ts`, add to `WordQueueCard` after `aiMeaning`:

```ts
  /**
   * Word cards only. A cloze prompt is a sentence with a blank, so there is no
   * single word for a transcription to describe.
   */
  aiIpa: string;
```

In `src/lib/review-queue.ts`, add one line to the word branch — inside the `cards.push` for `cardKind: 'word'`, after the `...enrichmentSnapshot(entry)` spread:

```ts
        aiIpa: entry.aiAnnotation?.insight?.ipa ?? '',
```

It goes here rather than into `enrichmentSnapshot`, which is spread into cloze cards too.

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- --run tests/review-queue.test.ts`
Expected: PASS.

- [ ] **Step 5: Make the review tests robust to the extra request**

`tests/review-view.test.tsx` mocks `chrome.runtime.sendMessage` with bare `mockResolvedValueOnce` chains. A word card now issues an automatic `lookup-ipa`, which would consume a queued response meant for the queue or the grade. Add these helpers near the top of the file, after the fixtures:

```ts
/**
 * A word card fetches its transcription on mount, so a bare
 * `mockResolvedValueOnce` chain would hand a queued queue-or-grade response to
 * the IPA request instead. Every mock answers by request type, and `lookup-ipa`
 * is answered out of band.
 */
function installRuntime(handler: (message: { type: string; [key: string]: unknown }) => unknown) {
  const sendMessage = vi.fn((message: { type: string; [key: string]: unknown }) =>
    message.type === 'lookup-ipa'
      ? Promise.resolve({ ok: true, headwordIpa: [], componentIpa: [] })
      : Promise.resolve(handler(message)));
  chrome.runtime.sendMessage = sendMessage as typeof chrome.runtime.sendMessage;
  return sendMessage;
}

/** Answers each non-IPA request with the next response, repeating the last. */
function installSequence(...responses: unknown[]) {
  const remaining = [...responses];
  return installRuntime(() => remaining.length > 1 ? remaining.shift() : remaining[0]);
}
```

Then convert every existing mock in the file:

- `chrome.runtime.sendMessage = vi.fn().mockResolvedValue(X)` becomes `installSequence(X)`.
- `chrome.runtime.sendMessage = vi.fn().mockResolvedValueOnce(A).mockResolvedValueOnce(B)...` becomes `installSequence(A, B, ...)`.
- Where a test needs a deferred promise, keep its bespoke mock but route it through `installRuntime` so `lookup-ipa` is still answered out of band.
- Add `aiIpa: ''` to the `wordCard` fixture and to the inline word card at the "shows stored Vietnamese read-only on reveal" test. Do **not** add it to `clozeCard`. Test fixtures are not type-checked, so nothing else will flag these.
- The two `expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1)` assertions in "filters the queue to one card kind without issuing a request" now count the IPA request too. Change both to count only queue requests, matching the type-filtering pattern the grading test in this file already uses:

```ts
    const queueCalls = () => sendMessage.mock.calls
      .filter(([message]) => (message as { type: string }).type === 'list-review-queue');
    expect(queueCalls()).toHaveLength(1);
```

with `const sendMessage = installSequence(...)` captured at the top of that test.

- [ ] **Step 6: Run to confirm the file is green before adding behavior**

Run: `npm test -- --run tests/review-view.test.tsx`
Expected: PASS. This is a pure test refactor — if anything fails here, fix it before continuing, so the next step's failures are unambiguous.

- [ ] **Step 7: Write the failing view tests**

Append to `tests/review-view.test.tsx`. Add `waitFor` to the existing `@testing-library/react` import, which currently brings in only `cleanup`, `render`, and `screen`.

```tsx
it('renders no transcription row when neither the dictionary nor the card has one', async () => {
  installRuntime((message) => message.type === 'list-review-queue'
    ? queue({ cards: [wordCard], newAdmitted: 1 })
    : undefined);
  const { container } = render(<ReviewView />);

  await screen.findByText('take into account');
  await waitFor(() => expect(container.querySelector('.ipa-line')).toBeNull());
});

it('renders the dictionary transcription under the prompt', async () => {
  const sendMessage = vi.fn((message: { type: string; entryId?: string }) => Promise.resolve(
    message.type === 'lookup-ipa'
      ? { ok: true, headwordIpa: [{ label: 'UK', value: '/teɪk ɪn əˈkaʊnt/' }], componentIpa: [] }
      : queue({ cards: [wordCard], newAdmitted: 1 }),
  ));
  chrome.runtime.sendMessage = sendMessage as typeof chrome.runtime.sendMessage;
  render(<ReviewView />);

  expect(await screen.findByText('/teɪk ɪn əˈkaʊnt/')).toBeTruthy();
  expect(sendMessage).toHaveBeenCalledWith({ type: 'lookup-ipa', entryId: 'word-1' });
});

it('falls back to the card AI transcription and marks it', async () => {
  installRuntime((message) => message.type === 'list-review-queue'
    ? queue({ cards: [{ ...wordCard, aiIpa: '/əˈkaʊnt/' }], newAdmitted: 1 })
    : undefined);
  render(<ReviewView />);

  expect(await screen.findByText('/əˈkaʊnt/')).toBeTruthy();
  expect(screen.getByRole('note', {
    name: 'Pronunciation from an AI annotation, not the dictionary',
  })).toBeTruthy();
});

it('shows no transcription on a cloze card', async () => {
  const sendMessage = installRuntime((message) => message.type === 'list-review-queue'
    ? queue({ cards: [clozeCard], newAdmitted: 1 })
    : undefined);
  const { container } = render(<ReviewView />);

  await screen.findByText('We [...] into account.');
  expect(container.querySelector('.ipa-line')).toBeNull();
  expect(sendMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'lookup-ipa' }),
  );
});
```

The first test asserts the empty case explicitly: `installRuntime` answers `lookup-ipa` with an empty success, so the slot must stay absent rather than render a blank chip row.

- [ ] **Step 8: Run to verify they fail**

Run: `npm test -- --run tests/review-view.test.tsx`
Expected: FAIL. Nothing sends `lookup-ipa` and no `.ipa-line` is rendered.

- [ ] **Step 9: Wire `ReviewView`**

Add the imports:

```tsx
import { IpaLine } from './IpaLine';
import { emptyIpa, requestEntryIpa, withAiFallback, type EntryIpa } from './ipa-lookup';
```

Add state after `lookupGeneration`:

```tsx
  const [entryIpa, setEntryIpa] = useState<EntryIpa>(emptyIpa());
  const ipaGeneration = useRef(0);
```

After `current` is derived, add the key and the effect:

```tsx
  const currentWordId = current?.cardKind === 'word' ? current.entryId : null;

  useEffect(() => {
    const generation = ipaGeneration.current + 1;
    ipaGeneration.current = generation;
    setEntryIpa(emptyIpa());
    if (currentWordId === null) return;

    void requestEntryIpa(currentWordId).then((result) => {
      if (generation === ipaGeneration.current) setEntryIpa(result);
    });
  }, [currentWordId]);
```

Then render it under the prompt, replacing the existing word-card branch:

```tsx
          {current.cardKind === 'word' ? (
            <>
              <p className="review-prompt">{current.text}</p>
              {/* Deliberately visible before the reveal. The answer being
                  tested is the Vietnamese meaning; how the prompt is
                  pronounced is an attribute of the question. */}
              <IpaLine {...withAiFallback(entryIpa, current.aiIpa)} />
            </>
          ) : (
            <ClozePrompt card={current} revealed={revealed} />
          )}
```

- [ ] **Step 10: Run to verify they pass**

Run: `npm test -- --run tests/review-view.test.tsx tests/review-queue.test.ts`
Expected: PASS.

- [ ] **Step 11: Full verification**

Run each and confirm the output before claiming completion:

```bash
npm run typecheck
```

```bash
npm run test:run
```

```bash
npm run build
```

Expected: no type errors, every test passing, a clean build.

- [ ] **Step 12: Commit**

```bash
git add src/shared/review.ts src/lib/review-queue.ts entrypoints/dashboard/ReviewView.tsx tests/review-queue.test.ts tests/review-view.test.tsx
git commit -m "feat: show word IPA on the review card"
```

---

## Manual verification

Automated tests cannot confirm the conversion works against real Kaikki data, which is the one input this plan cannot fixture honestly. After Task 3:

```bash
node scripts/convert-kaikki.mjs --input <your-kaikki-dump.jsonl> --output /tmp/lexiviet-ipa.json
```

```bash
grep -c '"ipa"' /tmp/lexiviet-ipa.json
```

A count near zero means the Vietnamese Wiktionary extraction carries little `sounds` data, in which case part A yields IPA for few words and the AI fallback carries more weight than the design assumes. Report the count rather than working around it. Then import `/tmp/lexiviet-ipa.json` through the dashboard and confirm a word and a phrase both show a transcription under the title.

## Risks

- **Coverage is unmeasured.** No Kaikki dump is available in the repo, so the extraction is tested against synthetic records only. The manual check above is the only way to learn the real yield.
- **`tests/review-view.test.tsx` needs a mock refactor** before any behavior change, because the automatic request shifts every `mockResolvedValueOnce` chain. Task 8 Step 5 does this as an isolated, separately-verified step for exactly that reason.
- **Fixtures are not type-checked.** `WordQueueCard.aiIpa` is required, but a fixture missing it fails nothing at compile time and reaches the view as `undefined`. `withAiFallback` takes `string | undefined` so this degrades to an empty slot instead of a crash.

# Bare-Form Lookup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A captured word that is not in the dictionary as written resolves to its bare form, so `clozes` finds the `cloze` headword.

**Architecture:** A new pure module `src/lib/lemma.ts` derives regular English bare forms with no dictionary and no clock. `lookupDictionary` tries its candidates as a third probe, after the exact and inflection probes both miss, and accepts only a candidate that is a real headword. The sharded store reads candidate shards inside the second round it already performs, so a hit on the fast path costs no extra storage round-trip. Separately, `WordEntry.normalized` is deleted and the capture duplicate-scan derives its key from the immutable `entry.text`.

**Tech Stack:** TypeScript, WXT, Vitest. No new runtime dependency.

## Global Constraints

Copied from `AGENTS.md` and `docs/superpowers/specs/2026-08-10-bare-form-lookup-design.md`:

- `src/lib/entry-store.ts` is the only module that touches `chrome.storage.local`. `tests/architecture.test.ts` enforces this mechanically.
- `src/lib/lemma.ts` reads no clock and performs no I/O. It joins `tokenize.ts`, `cloze.ts`, `srs.ts`, and `review-queue.ts` as a pure module.
- `entry.text` is never rewritten. The lemma is a lookup and dedup key only.
- No new runtime dependency, permission, host permission, network request, stored field, or visible non-English string. Runtime deps stay exactly `react`, `react-dom`, `ts-fsrs`.
- All visible strings are English.
- `@testing-library/jest-dom` is not installed and must not be added. Use plain DOM assertions.
- TDD: write the failing test, run it, watch it fail, implement, watch it pass, commit.
- `tsconfig.json` excludes `tests`, so `npm run typecheck` does not check test files. Fixtures must be updated by hand; the compiler will not find them.
- Before handoff run all three: `npm run typecheck`, `npm run test:run`, `npm run build`.

## Spec Amendment Required

The spec says the change needs no migration because nothing persisted holds the dedup key. That is true of `chrome.storage.local`, but **not** of the backup format. `src/lib/backup.ts:268` rejects a word entry whose `normalized` is not a string, and `src/lib/backup.ts:388` rejects the **entire backup document** with `INVALID_ENTRY` if any single entry fails to parse.

So removing the field without touching `backup.ts` would make every backup containing a word entry unrestorable. Task 4 handles this and must land before Task 5. The spec's "Scope" section should gain a fourth bullet covering `backup.ts`; the plan proceeds on that basis.

## File Structure

| Path | Change | Responsibility |
| --- | --- | --- |
| `src/lib/lemma.ts` | Create | Pure regular-morphology rules. Two exports with different risk tolerance. |
| `tests/lemma.test.ts` | Create | Rule families, guards, stop-list, idempotence. |
| `src/lib/dictionary.ts` | Modify | Third lookup probe; `dictionaryLemmaKeys` beside `dictionaryLookupKeys`. |
| `src/lib/entry-store.ts` | Modify | Widen the existing second read round with candidate shards. |
| `src/lib/backup.ts` | Modify | Stop requiring and emitting `normalized`. |
| `src/shared/model.ts` | Modify | Delete `WordEntry.normalized`. |
| `src/lib/capture-service.ts` | Modify | Derive the duplicate-scan key from `entry.text`. |

---

### Task 1: The `lemma.ts` module

**Files:**
- Create: `src/lib/lemma.ts`
- Test: `tests/lemma.test.ts`

**Interfaces:**
- Consumes: `normalizeWordPhrase(text: string): string` from `src/lib/normalize.ts`.
- Produces: `dedupLemma(text: string): string` and `lemmaCandidates(text: string): string[]`. Task 2 and Task 5 both import from here.

- [ ] **Step 1: Write the failing test**

Create `tests/lemma.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { dedupLemma, lemmaCandidates } from '../src/lib/lemma';

describe('dedupLemma', () => {
  it.each([
    ['clozes', 'cloze'],
    ['houses', 'house'],
    ['cats', 'cat'],
    ['runs', 'run'],
    ['boxes', 'box'],
    ['watches', 'watch'],
    ['dishes', 'dish'],
    ['glasses', 'glass'],
    ['buzzes', 'buzz'],
    ['cities', 'city'],
    ['studies', 'study'],
    ['flies', 'fly'],
    ['ties', 'tie'],
    ['topics', 'topic'],
  ])('derives %s -> %s', (word, expected) => {
    expect(dedupLemma(word)).toBe(expected);
  });

  it.each([
    ['class'], ['focus'], ['basis'], ['bus'], ['gas'], ['its'], ['yes'],
    ['news'], ['species'], ['does'], ['goes'], ['always'], ['physics'],
  ])('leaves %s alone', (word) => {
    expect(dedupLemma(word)).toBe(word);
  });

  it('declines the suffixes that have no single right answer', () => {
    expect(dedupLemma('running')).toBe('running');
    expect(dedupLemma('willing')).toBe('willing');
    expect(dedupLemma('stopped')).toBe('stopped');
  });

  it('normalizes before deriving', () => {
    expect(dedupLemma('  Clozes  ')).toBe('cloze');
  });

  it('leaves a phrase alone', () => {
    expect(dedupLemma('take into account')).toBe('take into account');
  });

  it('is idempotent', () => {
    for (const word of ['clozes', 'cities', 'running', 'bus', 'take into account']) {
      expect(dedupLemma(dedupLemma(word))).toBe(dedupLemma(word));
    }
  });
});

describe('lemmaCandidates', () => {
  it('offers both readings of an ambiguous plural', () => {
    expect(lemmaCandidates('clozes')).toEqual(['cloze', 'cloz']);
    expect(lemmaCandidates('buses')).toEqual(['buse', 'bus']);
  });

  it('offers the doubled and undoubled readings of -ing, stem first', () => {
    expect(lemmaCandidates('willing')).toEqual(['will', 'wil', 'wille']);
    expect(lemmaCandidates('running')).toEqual(['runn', 'run', 'runne']);
    expect(lemmaCandidates('making')).toEqual(['mak', 'make']);
  });

  it('handles -ed, including the dropped-e and -ied forms', () => {
    expect(lemmaCandidates('wanted')).toEqual(['want', 'wante']);
    expect(lemmaCandidates('stopped')).toEqual(['stopp', 'stop', 'stoppe']);
    expect(lemmaCandidates('used')).toEqual(['use']);
    expect(lemmaCandidates('tried')).toEqual(['try']);
    expect(lemmaCandidates('died')).toEqual(['die']);
  });

  it('offers nothing for a stem too short to be a word', () => {
    expect(lemmaCandidates('thing')).toEqual([]);
    expect(lemmaCandidates('red')).toEqual([]);
  });

  it('offers nothing for comparatives, which are deliberately excluded', () => {
    expect(lemmaCandidates('corner')).toEqual([]);
    expect(lemmaCandidates('bigger')).toEqual([]);
  });

  it('offers nothing for a phrase', () => {
    expect(lemmaCandidates('take into account')).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/lemma.test.ts
```

Expected: FAIL — `Failed to resolve import "../src/lib/lemma"`.

- [ ] **Step 3: Write the implementation**

Create `src/lib/lemma.ts`:

```ts
import { normalizeWordPhrase } from './normalize';

/**
 * Words ending in `s` that are not plurals or third-person forms. The endings
 * in `invariantSuffixes` catch `class`, `focus`, and `basis` structurally, and
 * the minimum length catches `bus`, `gas`, and `its`; this set is only for what
 * neither reaches.
 *
 * The `-ics` words are listed rather than matched on the ending, because a
 * structural `-ics` rule would also decline `topics`, `basics`, `graphics`, and
 * `comics`, which are ordinary plurals that must strip.
 */
const invariantWords = new Set([
  'news', 'lens', 'means', 'series', 'species', 'does', 'goes',
  'always', 'sometimes', 'perhaps', 'besides', 'towards',
  'upwards', 'downwards', 'backwards', 'forwards',
  'physics', 'mathematics', 'economics', 'politics', 'ethics',
  'statistics', 'athletics', 'linguistics',
]);

const invariantSuffixes = ['ss', 'us', 'is'];

/**
 * No English headword is shorter than this, so a derived form below it is a
 * mangling rather than a word. It is what makes `gas` and `bus` safe without
 * naming them.
 */
const minimumFormLength = 3;

/** `runn` -> `run`. Returns undefined when the stem does not end in a doubled consonant. */
function undouble(stem: string): string | undefined {
  const last = stem.at(-1);
  return last !== undefined && last === stem.at(-2) ? stem.slice(0, -1) : undefined;
}

/** `t` + `ies` -> `tie`, but `cit` + `ies` -> `city`. Shared by `-ies` and `-ied`. */
function fromYStem(stem: string): string {
  return stem.length === 1 ? `${stem}ie` : `${stem}y`;
}

/**
 * `dedup` is the single answer, `extra` the second reading where one exists.
 * Both empty means no plural rule applies.
 *
 * The `-ses`/`-zes` row is a deliberate coin flip: `houses` -> `house` and
 * `buses` -> `bus` are genuinely ambiguous. It keeps the `e`, because a wrong
 * dedup key is normally inert — `buse` is a key nothing else maps to, so the
 * entry simply fails to merge rather than merging wrongly.
 */
function pluralForms(word: string): { dedup?: string; extra?: string } {
  if (!word.endsWith('s')) return {};
  if (invariantWords.has(word)) return {};
  if (invariantSuffixes.some((suffix) => word.endsWith(suffix))) return {};

  if (word.endsWith('ies')) return { dedup: fromYStem(word.slice(0, -3)) };
  if (/(?:xes|ches|shes|sses|zzes)$/.test(word)) return { dedup: word.slice(0, -2) };
  if (/(?:ses|zes)$/.test(word)) return { dedup: word.slice(0, -1), extra: word.slice(0, -2) };
  return { dedup: word.slice(0, -1) };
}

/**
 * The capture duplicate-scan key. Applies only rules with a single defensible
 * answer, because there is no dictionary here to arbitrate between two.
 * `-ing` and `-ed` therefore decline: consonant doubling makes `running` ->
 * `run` right and `willing` -> `wil` wrong by the same rule.
 */
export function dedupLemma(text: string): string {
  const word = normalizeWordPhrase(text);
  if (word.includes(' ')) return word;

  const { dedup } = pluralForms(word);
  return dedup !== undefined && dedup.length >= minimumFormLength ? dedup : word;
}

/**
 * Every bare form worth probing, most likely first. The caller accepts the
 * first that is a real headword, so an ambiguous rule is free here in a way it
 * is not in `dedupLemma`: `willing` hits `will` at position 0, and `running`
 * misses `runn` and hits `run` at position 1.
 *
 * Comparatives are deliberately absent. `-er` is more often nominal than
 * comparative and strips to real but wrong headwords — `corner` -> `corn`,
 * `number` -> `numb`, `flower` -> `flow` — while genuine comparatives sit on
 * high-frequency adjectives whose inflections the dictionary already carries.
 */
export function lemmaCandidates(text: string): string[] {
  const word = normalizeWordPhrase(text);
  if (word.includes(' ')) return [];

  const candidates: (string | undefined)[] = [];
  const { dedup, extra } = pluralForms(word);

  if (dedup !== undefined) {
    candidates.push(dedup, extra);
  } else if (word.endsWith('ing')) {
    const stem = word.slice(0, -3);
    if (stem.length >= minimumFormLength) candidates.push(stem, undouble(stem), `${stem}e`);
  } else if (word.endsWith('ied')) {
    candidates.push(fromYStem(word.slice(0, -3)));
  } else if (word.endsWith('ed')) {
    const stem = word.slice(0, -2);
    if (stem.length >= minimumFormLength) candidates.push(stem, undouble(stem));
    // Dropped-e verbs derive from the word, not the stem: `used` -> `use` has a
    // two-character stem the guard above would discard.
    candidates.push(word.slice(0, -1));
  }

  return [...new Set(candidates.filter((candidate): candidate is string =>
    candidate !== undefined && candidate.length >= minimumFormLength && candidate !== word))];
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/lemma.test.ts
```

Expected: PASS, all tests green.

- [ ] **Step 5: Commit**

```bash
git add src/lib/lemma.ts tests/lemma.test.ts && git commit -m "feat: derive regular English bare forms"
```

---

### Task 2: The third lookup probe

**Files:**
- Modify: `src/lib/dictionary.ts:251-261` (add `dictionaryLemmaKeys` beside `dictionaryLookupKeys`), `src/lib/dictionary.ts:271-346` (add `findDerivedEntry`, wire it into `lookupDictionary`), `src/lib/dictionary.ts:367-379` (`lookupIpa` doc comment)
- Test: `tests/dictionary.test.ts`

**Interfaces:**
- Consumes: `lemmaCandidates(text: string): string[]` from Task 1.
- Produces: `dictionaryLemmaKeys(text: string): string[]`, imported by Task 3. Returns the union of `lemmaCandidates` over the whole text and each of its whitespace-separated components.

- [ ] **Step 1: Write the failing test**

Append to `tests/dictionary.test.ts`, inside the existing `describe('dictionary parsing and lookup')` block. Note the fixture at the top of that file already has headwords `run` (with inflection `running`), `account`, and `take into account`; this test builds its own index so it can add `cloze`.

```ts
  it('falls back to a derived bare form when both direct probes miss', () => {
    const parsed = parseDictionaryDocument(JSON.stringify({
      format: 'lexiviet.dictionary', version: 1,
      source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
      entries: [
        { headword: 'cloze', senses: [{ meanings: ['điền khuyết'] }] },
        { headword: 'will', senses: [{ meanings: ['sẽ'] }] },
        { headword: 'run', senses: [{ meanings: ['chạy'] }] },
      ],
    }));
    if (!parsed.ok) throw new Error('fixture failed to parse');
    const index = buildDictionaryIndex(parsed.document, 'imported', 1);

    expect(lookupDictionary(index, 'clozes')).toMatchObject({
      kind: 'base-form', query: 'clozes', headword: 'cloze',
    });
    // Candidate order decides: `will` is the stem, `wil` the undoubled form.
    expect(lookupDictionary(index, 'willing')).toMatchObject({
      kind: 'base-form', headword: 'will',
    });
    // The reverse: `runn` is not a headword, so the undoubled form wins.
    expect(lookupDictionary(index, 'running')).toMatchObject({
      kind: 'base-form', headword: 'run',
    });
    expect(lookupDictionary(index, 'zzzles')).toEqual({ kind: 'none', query: 'zzzles' });
  });

  it('prefers the dictionary inflection table over a derived form', () => {
    const parsed = parseDictionaryDocument(JSON.stringify({
      format: 'lexiviet.dictionary', version: 1,
      source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
      entries: [
        { headword: 'axis', inflections: ['axes'], senses: [{ meanings: ['trục'] }] },
        // `axes` derives to `ax`, so this headword is what the third probe would
        // find. Without it the test passes even if the probes ran in the wrong
        // order, because the derived path would return nothing either way.
        { headword: 'ax', senses: [{ meanings: ['rìu'] }] },
      ],
    }));
    if (!parsed.ok) throw new Error('fixture failed to parse');
    const index = buildDictionaryIndex(parsed.document, 'imported', 1);

    expect(lookupDictionary(index, 'axes')).toMatchObject({ headword: 'axis' });
  });

  it('derives a bare form for each component of a phrase', () => {
    const parsed = parseDictionaryDocument(JSON.stringify({
      format: 'lexiviet.dictionary', version: 1,
      source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
      entries: [{ headword: 'cloze', senses: [{ meanings: ['điền khuyết'] }] }],
    }));
    if (!parsed.ok) throw new Error('fixture failed to parse');
    const index = buildDictionaryIndex(parsed.document, 'imported', 1);

    expect(lookupDictionary(index, 'nested clozes')).toMatchObject({
      kind: 'component',
      matches: [{ kind: 'component-base-form', query: 'clozes', headword: 'cloze' }],
    });
  });

  it('lists every derived key the lookup can probe', () => {
    expect(dictionaryLemmaKeys('clozes')).toEqual(['cloze', 'cloz']);
    expect(dictionaryLemmaKeys('nested clozes')).toEqual(['cloze', 'cloz']);
    expect(dictionaryLemmaKeys('run')).toEqual([]);
    expect(dictionaryLemmaKeys('   ')).toEqual([]);
  });
```

Extend the import at the top of `tests/dictionary.test.ts` to include `dictionaryLemmaKeys`:

```ts
import {
  buildDictionaryIndex, dictionaryLemmaKeys, lookupDictionary, lookupIpa, parseDictionaryDocument,
} from '../src/lib/dictionary';
```

Then extend the slice-parity guard. `tests/dictionary-shards.test.ts:104` already asserts that a slice built from `dictionaryLookupKeys` answers identically to a whole index; that test still passes after this task but no longer covers everything the lookup probes. Add a sibling test after it, inside the existing `describe('dictionaryLookupKeys')` block:

```ts
  // The same contract, extended to the derived keys. The lookup now probes keys
  // that `dictionaryLookupKeys` alone does not return, so a slice built without
  // `dictionaryLemmaKeys` would silently miss a match the whole index finds.
  it('covers every derived key the full lookup would probe', () => {
    const full = buildDictionaryIndex({
      ...document,
      entries: [...document.entries, { headword: 'cloze', senses: [{ meanings: ['điền khuyết'] }] }],
    }, 'imported', 42);

    for (const query of ['clozes', 'running', 'clozes account', 'missing']) {
      const keys = [...dictionaryLookupKeys(query), ...dictionaryLemmaKeys(query)];
      const slice: ActiveDictionary = { ...full, headwords: {}, inflections: {} };

      for (const key of keys) {
        if (full.headwords[key]) slice.headwords[key] = full.headwords[key];
        if (full.inflections[key]) {
          const headword = full.inflections[key];
          slice.inflections[key] = headword;
          slice.headwords[headword] = full.headwords[headword];
        }
      }

      expect(lookupDictionary(slice, query)).toEqual(lookupDictionary(full, query));
    }
  });
```

Add `dictionaryLemmaKeys` to the existing `../src/lib/dictionary` import at the top of `tests/dictionary-shards.test.ts`.

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/dictionary.test.ts
```

Expected: FAIL — `dictionaryLemmaKeys is not a function`, and the derived-form assertions receive `{ kind: 'none' }`.

- [ ] **Step 3: Write the implementation**

In `src/lib/dictionary.ts`, extend the import at line 17:

```ts
import { lemmaCandidates } from './lemma';
import { normalizeWordPhrase } from './normalize';
```

Immediately after `dictionaryLookupKeys` (ends line 261), add:

```ts
/**
 * The derived keys `lookupDictionary` can probe once the direct keys miss.
 * Separate from `dictionaryLookupKeys` because a sharded caller reads these
 * only on the miss path — the fast path must not pay for them. Their union is
 * still every key the lookup can touch, which is what keeps a sliced index
 * answering identically to a whole one.
 */
export function dictionaryLemmaKeys(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];

  const keys = new Set<string>(lemmaCandidates(trimmed));
  const components = trimmed.split(/\s+/);
  if (components.length > 1) {
    for (const component of components) {
      for (const candidate of lemmaCandidates(component)) keys.add(candidate);
    }
  }
  return [...keys];
}
```

After `findInflectedEntry` (ends line 274), add:

```ts
/**
 * The third probe, tried only when the surface form is neither a headword nor a
 * known inflection. Candidates are matched against headwords only: a bare form
 * should be a headword, and the restriction halves the shard reads a sliced
 * caller performs. The first candidate that hits wins, so candidate order
 * carries the disambiguation.
 */
function findDerivedEntry(index: ActiveDictionary, key: string): DictionaryEntry | undefined {
  for (const candidate of lemmaCandidates(key)) {
    const entry = findEntry(index, candidate);
    if (entry) return entry;
  }
  return undefined;
}
```

In `lookupDictionary`, replace the single-component block (lines 298-310) with:

```ts
  const components = text.trim().length === 0 ? [] : text.trim().split(/\s+/);
  if (components.length === 1) {
    const baseEntry = findInflectedEntry(index, normalizedText)
      ?? findDerivedEntry(index, normalizedText);
    if (baseEntry) {
      return {
        kind: 'base-form',
        query: text,
        headword: baseEntry.headword,
        senses: baseEntry.senses,
        ...copyIpa(baseEntry),
      };
    }
  }
```

In the same function, replace the component fallback (lines 328-337) with:

```ts
      const baseEntry = findInflectedEntry(index, componentKey)
        ?? findDerivedEntry(index, componentKey);
      if (baseEntry) {
        matches.push({
          kind: 'component-base-form',
          query: component,
          headword: baseEntry.headword,
          senses: baseEntry.senses,
          ...copyIpa(baseEntry),
        });
      }
```

Finally, update the `lookupIpa` doc comment (line 375-378) so its parity claim names both key functions:

```
 * Every key probed below is already in `dictionaryLookupKeys(text)` or
 * `dictionaryLemmaKeys(text)`, so a sliced index answers identically to a whole
 * one. Adding a probe here without adding the key there would start missing
 * matches on a slice.
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/dictionary.test.ts tests/dictionary-shards.test.ts tests/ipa-lookup.test.ts
```

Expected: PASS. `ipa-lookup.test.ts` is included because `lookupIpa` delegates to `lookupDictionary` and inherits the new probe.

- [ ] **Step 5: Commit**

```bash
git add src/lib/dictionary.ts tests/dictionary.test.ts tests/dictionary-shards.test.ts && git commit -m "feat: probe derived bare forms when both direct lookups miss"
```

---

### Task 3: Candidate shards in the existing second round

**Files:**
- Modify: `src/lib/entry-store.ts:239-278` (`readDictionarySlice`)
- Test: `tests/dictionary-storage.test.ts` — this is the file that exercises `readDictionarySlice` against `fakeBrowser` storage. `tests/dictionary-shards.test.ts` is pure and never touches storage; do not add storage tests there.

**Interfaces:**
- Consumes: `dictionaryLemmaKeys` from Task 2, and the existing `lemmaCandidates` via that function. Import `lemmaCandidates` directly for the per-key filtering.
- Produces: no new export. `readDictionarySlice` keeps its signature `(text: string) => Promise<ActiveDictionary | undefined>`.

- [ ] **Step 1: Write the failing test**

Append both tests to the existing `describe('sharded dictionary storage')` block in `tests/dictionary-storage.test.ts`. That file already provides everything needed at module scope: a `document` fixture, `importText`, and a `beforeEach` that calls `fakeBrowser.reset()` and `vi.restoreAllMocks()`. Use them rather than adding new helpers.

```ts
  it('answers a derived bare form exactly as the whole index would', async () => {
    // Parity is the invariant: a sliced lookup must not miss what a whole index
    // would find. The shared fixture has no word whose bare form differs from
    // its surface, so this test imports its own single-entry dictionary.
    const clozeText = JSON.stringify({
      ...document,
      entries: [{ headword: 'cloze', senses: [{ meanings: ['điền khuyết'] }] }],
    });
    await importDictionary(clozeText);

    const slice = await readDictionarySlice('clozes');
    expect(slice).toBeTruthy();
    expect(lookupDictionary(slice!, 'clozes')).toMatchObject({
      kind: 'base-form', headword: 'cloze',
    });
  });

  // The fast path must not pay for the fallback. `account` is a headword, so
  // round one resolves it and no candidate shard is ever requested; `accounts`
  // is not, so its candidate `account` costs one extra read.
  it('reads no candidate shard when the surface form is a headword', async () => {
    await importDictionary(importText);

    const hit = vi.spyOn(fakeBrowser.storage.local, 'get');
    await readDictionarySlice('account');
    const hitReads = hit.mock.calls.length;
    hit.mockRestore();

    const miss = vi.spyOn(fakeBrowser.storage.local, 'get');
    await readDictionarySlice('accounts');

    expect(miss.mock.calls.length).toBeGreaterThan(hitReads);
  });
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/dictionary-storage.test.ts
```

Expected: FAIL — the first test gets `{ kind: 'none' }` because the `cloze` shard was never read; the second sees equal read counts.

- [ ] **Step 3: Write the implementation**

In `src/lib/entry-store.ts`, extend the import from `./dictionary` (line 43 area) to include `dictionaryLemmaKeys`, and add an import of `lemmaCandidates`:

```ts
import { lemmaCandidates } from './lemma';
```

Replace the tail of `readDictionarySlice` (lines 266-274) with:

```ts
  // Both inputs to the second round are known once the first returns, so the
  // candidate reads join the round that already resolves inflection targets
  // rather than adding a third. The round-trip count is unchanged; only its
  // width grows, and only for keys the first round failed to resolve.
  const unmatched = keys.filter((key) =>
    ownValue(headwords, key) === undefined && ownValue(inflections, key) === undefined);
  const derived = [...new Set(unmatched.flatMap((key) => lemmaCandidates(key)))];
  const inflectionTargets = [...new Set(Object.values(inflections))];

  const pending = [...new Set([...inflectionTargets, ...derived])]
    .filter((key) => ownValue(headwords, key) === undefined);
  const resolved = await Promise.all(pending.map(async (key) => [
    key,
    ownValue(await readShard<DictionaryEntry>(headwordShardKey(dictionaryShardOf(key))), key),
  ] as const));
  for (const [key, entry] of resolved) {
    if (entry) headwords[key] = entry;
  }
```

Also update the `readDictionarySlice` doc comment (lines 233-238) to describe the widened round:

```
/**
 * The shards `text` could possibly match, assembled into the same shape as a
 * whole index so `lookupDictionary` runs against it unchanged. Two rounds of
 * reads because an inflection and the headword it resolves to are independent
 * keys, and nothing says they share a shard. The second round also fetches
 * derived bare-form candidates, but only for keys the first round left
 * unresolved — a surface-form hit must not pay for the fallback.
 */
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/dictionary-storage.test.ts tests/dictionary-shards.test.ts
```

Expected: PASS. Watch one pre-existing test in particular: `reads a bounded set of shards rather than the whole dictionary` asserts at most 12 storage keys for `running account`. Both of that query's component keys resolve in round one, so no candidate reads should occur and the bound should hold. If it now fails, the round-two filter is firing for keys that were already resolved.

- [ ] **Step 5: Commit**

```bash
git add src/lib/entry-store.ts tests/dictionary-storage.test.ts && git commit -m "feat: read bare-form candidate shards in the existing second round"
```

---

### Task 4: Make the backup format independent of `normalized`

**Files:**
- Modify: `src/lib/backup.ts:264-282`
- Test: `tests/backup.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks. This task is independent of Tasks 1-3 and only needs to precede Task 5.
- Produces: no signature change. `parseBackupDocument` keeps its shape; the parsed `WordEntry` simply no longer carries `normalized`.

This task exists because `src/lib/backup.ts:268` rejects a word entry lacking `normalized`, and `src/lib/backup.ts:388` turns any single rejected entry into a whole-document `INVALID_ENTRY`. Landing Task 5 first would make every backup containing a word entry unrestorable.

- [ ] **Step 1: Write the failing test**

Append to the existing `describe('parseBackupDocument')` block in `tests/backup.test.ts`. That file has a `documentText(overrides)` helper at module scope which serializes a valid backup with the given fields replaced — use it.

These two entry literals are written out rather than derived from the file's `word()` helper on purpose: Task 5 strips `normalized` from `word()`, and a test that destructured the field off `word()` would quietly stop testing anything.

```ts
  const wordEntry = {
    kind: 'word', id: 'w1', text: 'clozes', note: '', tags: [],
    occurrences: [], createdAt: 100, updatedAt: 200, status: 'inbox',
  };

  it('restores a word entry that carries no normalized field', () => {
    const result = parseBackupDocument(documentText({ entries: [wordEntry] }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.entries).toHaveLength(1);
    expect(result.document.entries[0]).not.toHaveProperty('normalized');
  });

  it('drops a normalized field carried by an older backup', () => {
    const result = parseBackupDocument(
      documentText({ entries: [{ ...wordEntry, normalized: 'clozes' }] }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.entries[0]).not.toHaveProperty('normalized');
  });
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/backup.test.ts
```

Expected: FAIL — the first test gets `{ ok: false, code: 'INVALID_ENTRY' }`; the second gets an entry that still has `normalized`.

- [ ] **Step 3: Write the implementation**

In `src/lib/backup.ts`, delete line 268 entirely:

```ts
    if (typeof value.normalized !== 'string') return undefined;
```

and delete line 277 from the returned object:

```ts
      normalized: value.normalized,
```

A `normalized` present in an older backup is now simply ignored rather than copied through, which is what makes the second test pass.

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/backup.test.ts tests/backup-store.test.ts tests/backup-background.test.ts tests/backup-panel.test.tsx
```

Expected: PASS. Existing fixtures in these files pass `normalized` into backup documents; those extra properties are now ignored, so the fixtures still parse. Any assertion that compares a parsed entry against a fixture object containing `normalized` will now fail — remove `normalized` from the **expected** side of such assertions.

- [ ] **Step 5: Commit**

```bash
git add src/lib/backup.ts tests/backup.test.ts && git commit -m "fix: stop requiring normalized in a restored word entry"
```

---

### Task 5: Derive the capture dedup key from `entry.text`

**Files:**
- Modify: `src/shared/model.ts:26` (delete `normalized`), `src/lib/capture-service.ts:20-45`
- Test: `tests/capture-service.test.ts`, plus fixture cleanup in `tests/review-queue.test.ts`, `tests/background.test.ts`, `tests/dashboard.test.tsx`, `tests/entry-store.test.ts`, `tests/backup-panel.test.tsx`, `tests/backup-background.test.ts`, `tests/vault-export.test.ts`, `tests/backup.test.ts`

**Interfaces:**
- Consumes: `dedupLemma(text: string): string` from Task 1.
- Produces: `WordEntry` without a `normalized` property. Nothing else consumes this.

- [ ] **Step 1: Write the failing test**

Append to the existing `describe('captureEntry')` block in `tests/capture-service.test.ts`. That file has a module-scope `source` object and a `beforeEach(() => fakeBrowser.reset())`; it builds capture inputs inline as `{ kind: 'word', text, source }` rather than through a helper. Match that style.

```ts
  it('folds a plural capture into the entry for its bare form', async () => {
    await captureEntry({ kind: 'word', text: 'cloze', source });
    const second = await captureEntry({
      kind: 'word',
      text: 'clozes',
      source: { ...source, surrounding: 'Nested clozes are harder.' },
    });

    expect(second).toMatchObject({ ok: true, duplicate: true });
    // The first capture keeps the displayed text; the second only adds an occurrence.
    expect(await listEntries()).toMatchObject([
      {
        kind: 'word',
        text: 'cloze',
        occurrences: [
          { surrounding: 'We take it into account.' },
          { surrounding: 'Nested clozes are harder.' },
        ],
      },
    ]);
  });

  it('keeps words apart when the suffix has no unambiguous bare form', async () => {
    await captureEntry({ kind: 'word', text: 'will', source });
    const second = await captureEntry({ kind: 'word', text: 'willing', source });

    expect(second).toMatchObject({ ok: true, duplicate: false });
    expect(await listEntries()).toHaveLength(2);
  });

  it('stores no derived key on the entry', async () => {
    await captureEntry({ kind: 'word', text: 'clozes', source });

    expect((await listEntries())[0]).not.toHaveProperty('normalized');
  });
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/capture-service.test.ts
```

Expected: FAIL — the first test gets two entries and `duplicate: false`; the third finds a `normalized` property.

- [ ] **Step 3: Write the implementation**

In `src/shared/model.ts`, delete line 26 from `WordEntry`:

```ts
  normalized: string;
```

In `src/lib/capture-service.ts`, replace the `normalizeWordPhrase` import with:

```ts
import { dedupLemma } from './lemma';
```

Replace the word branch (lines 20-45) with:

```ts
    if (input.kind === 'word') {
      // Derived rather than stored: the key comes from the immutable
      // `entry.text`, so tuning the lemma rules re-keys existing entries
      // instead of leaving a stored key stale.
      const key = dedupLemma(text);
      const existing = entries.find((entry): entry is WordEntry =>
        entry.kind === 'word' && dedupLemma(entry.text) === key,
      );

      if (existing) {
        existing.occurrences.push(occurrence);
        existing.updatedAt = now;
        return { ok: true, entry: existing, duplicate: true };
      }

      const entry: WordEntry = {
        kind: 'word',
        id: crypto.randomUUID(),
        text,
        note: '',
        tags: [],
        occurrences: [occurrence],
        createdAt: now,
        updatedAt: now,
        status: 'inbox',
      };
      entries.push(entry);
      return { ok: true, entry, duplicate: false };
    }
```

- [ ] **Step 4: Remove `normalized` from every test fixture**

The compiler will not find these — `tsconfig.json` excludes `tests`. Find them:

```bash
grep -rn "normalized" tests/
```

Delete the `normalized:` property from every `WordEntry` fixture across `tests/review-queue.test.ts`, `tests/background.test.ts`, `tests/dashboard.test.tsx`, `tests/entry-store.test.ts`, `tests/backup-panel.test.tsx`, `tests/backup-background.test.ts`, `tests/vault-export.test.ts`, and `tests/backup.test.ts`. Two matches are unrelated and must be left alone: `tests/dictionary-shards.test.ts` and `tests/fvdp-converter.test.ts` use the word only in test names.

- [ ] **Step 5: Run the full suite**

```bash
npm run test:run
```

Expected: PASS, all files. A failure here is almost certainly a fixture that still names `normalized` on the expected side of an assertion.

- [ ] **Step 6: Run all three handoff gates**

```bash
npm run typecheck && npm run test:run && npm run build
```

Expected: no type errors, all tests pass, build finishes.

- [ ] **Step 7: Commit**

```bash
git add -A && git commit -m "feat: dedup captures on a derived bare form"
```

---

### Task 6: Record the new invariants

**Files:**
- Modify: `AGENTS.md` (the "Modules that don't read the clock" bullet, and the "Where things live" table)
- Modify: `docs/superpowers/specs/2026-08-10-bare-form-lookup-design.md` (Scope section)

**Interfaces:**
- Consumes: everything above. This task is documentation only and lands last.
- Produces: nothing.

- [ ] **Step 1: Add `lemma.ts` to the pure-module list**

In `AGENTS.md`, the bullet currently reads:

```
- **Modules that don't read the clock take `now: number`.** `tokenize.ts`, `cloze.ts`,
  `srs.ts`, `review-queue.ts`, `translate.ts`, and `ai.ts` never call `Date.now()`.
```

Change the first sentence's list to include `lemma.ts`:

```
- **Modules that don't read the clock take `now: number`.** `tokenize.ts`, `cloze.ts`,
  `lemma.ts`, `srs.ts`, `review-queue.ts`, `translate.ts`, and `ai.ts` never call `Date.now()`.
```

- [ ] **Step 2: Add the row to "Where things live"**

Insert after the `src/lib/dictionary.ts` row:

```
| `src/lib/lemma.ts` | Regular bare-form derivation for lookup and capture dedup. |
```

- [ ] **Step 3: Correct the spec's Scope section**

Add a fourth bullet to the Scope list in `docs/superpowers/specs/2026-08-10-bare-form-lookup-design.md`:

```
- Stop `backup.ts` requiring and emitting `normalized`, so backups written
  before and after the change both restore. A single unparseable entry rejects
  the whole document, so this is not optional.
```

- [ ] **Step 4: Commit**

```bash
git add AGENTS.md docs/superpowers/specs/2026-08-10-bare-form-lookup-design.md && git commit -m "docs: record the lemma module and the backup format change"
```

## Self-Review

**Spec coverage.** `lemma.ts` with both exports and every rule, guard, and stop-list entry → Task 1. Third lookup probe, no new result kind, `lookupIpa` comment → Task 2. `dictionaryLemmaKeys`, the widened second round, slice parity → Tasks 2 and 3. Dedup from `entry.text`, `normalized` deleted, no migration → Task 5. Constraints (pure module, `entry.text` untouched, no new dependency) → asserted in Global Constraints and exercised by Task 1 and Task 5 tests.

One spec section has **no task and needs none**: the "Recorded decisions and limits" entries for `hoping`→`hop` and `buses`→`buse` are accepted behaviours, not requirements. Task 1's tests pin `buses` explicitly so the behaviour cannot change silently.

One requirement was **missing from the spec** and has been added as Task 4, with the amendment noted at the top of this plan.

**Type consistency.** `dedupLemma` and `lemmaCandidates` keep the same signatures in Tasks 1, 2, 3, and 5. `dictionaryLemmaKeys` is defined in Task 2 and consumed in Task 3. `pluralForms` returns `{ dedup?, extra? }` and both callers destructure exactly those names. `fromYStem` is shared by the `-ies` and `-ied` branches. `undouble` returns `string | undefined` and every call site passes it into a list filtered for `undefined`.

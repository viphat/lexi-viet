# Word and phrase IPA display design

## Purpose

A learner looking at a saved word or phrase can hear it through local TTS but
cannot see how it is pronounced. IPA is the compact, writable form of that
information: it survives a screenshot, a printed review sheet, and a muted
laptop, and it is what a Vietnamese learner needs to distinguish pairs like
`ship`/`sheep` that Vietnamese phonology does not separate.

This design shows IPA next to a word or phrase wherever the learner already
looks at it — the Collection detail, the Review card, and the dictionary lookup
result — sourced from the imported dictionary, falling back to an existing AI
annotation when the dictionary has no transcription.

## Scope

- Carry up to two labeled IPA transcriptions per dictionary entry, extracted
  from Kaikki `sounds` data by `scripts/convert-kaikki.mjs`.
- Validate the new field on import and return it from `lookupDictionary`.
- Add a slim `lookup-ipa` request so a view can show IPA without an explicit
  click and without transferring senses.
- Render IPA under the word in Collection detail and the Review card, and beside
  each headword in the dictionary lookup result.
- For a phrase with no transcription of its own, render one chip per component
  word.
- Add an optional `ipa` field to `AiInsight` and use it as a marked fallback.

## Non-goals

- Fetching IPA, audio, or dictionary data from any network service. The
  invariant that LexiViet never fetches dictionary data or speech is unchanged;
  this design adds no host permission and no new `fetch` call site.
- Synthesizing a phrase-level transcription by concatenating component IPA.
  Real connected speech shifts stress and links across word boundaries, so a
  joined string would assert something the source does not support.
- IPA for sentence entries, syllable or stress markup, respelling schemes
  (`enpr`), audio files, rhymes, or homophones.
- A bundled grapheme-to-phoneme dataset. That would add a multi-megabyte asset
  and US-only coverage for information the dictionary can already carry.
- Backfilling IPA onto entries already in storage. Nothing about IPA is
  persisted on an entry.

## Constraints

- `src/lib/entry-store.ts` remains the sole accessor of `chrome.storage.local`.
  `lookup-ipa` reads; it writes nothing.
- `src/lib/net.ts` remains the sole `fetch` caller. This design adds no request
  to it.
- Dictionary data and AI output are untrusted. Every IPA value renders as a
  plain React text node.
- No new runtime dependency and no new manifest permission.
- The dictionary document format stays `version: 1`.
- All visible strings are English.

## Data model

`src/shared/dictionary.ts` gains a labeled transcription and an optional field
on the entry:

```ts
export type IpaLabel = 'US' | 'UK' | 'General';

export interface DictionaryIpa {
  label: IpaLabel;
  value: string;
}

export interface DictionaryEntry {
  headword: string;
  senses: DictionarySense[];
  inflections?: string[];
  /** One or two items, labels distinct. `General` is only ever the sole item. */
  ipa?: DictionaryIpa[];
}
```

Two labeled forms rather than one unlabeled form, because choosing arbitrarily
between `/wɝd/` and `/wɜːd/` discards the distinction a learner is trying to
acquire. Two rather than all of them, because Kaikki lists six or more
transcriptions for common words — `Canada`, `Australia`, `New-Zealand`,
narrow phonetic variants — and the per-entry cost is paid across every headword
in the dictionary.

`General` marks a transcription whose source tags matched no region in the
allowlist. It is a distinct label rather than an absent one so the UI can
render the value without claiming a region it does not know.

`AiInsight` gains `ipa?: string`. Optional, not required: annotations already in
storage were written before this field existed, and a required field would make
every one of them fail a future guard. It also must not gate insight validity —
a model that omits `ipa` still produced a usable annotation.

### Format compatibility

Adding an optional field keeps `version: 1` correct in both directions. A
dictionary converted before this change imports unchanged and shows no IPA. A
dictionary converted after it imports into an older build, which ignores the
field. No migration, and no reason to force one.

The consequence is that an existing imported dictionary gains IPA only when the
learner reconverts the Kaikki source and reimports. That is acceptable because
reimport is already the only way dictionary content changes, and the absence
degrades to an empty slot rather than an error.

## Extraction

`scripts/convert-kaikki.mjs` currently reads `word`, `pos`, `senses.glosses`,
and `forms`, and discards `sounds`. A new pure `extractIpa(sounds)` reads it:

- Consider only items with a non-blank string `ipa`. `enpr`, `audio`, `rhymes`,
  and `homophone` items are ignored — they are different notations, not IPA.
- Map tags to a label, comparing trimmed tags case-insensitively:
  `US`, `General-American`, `GA`, `American` → `US`;
  `UK`, `Received-Pronunciation`, `RP`, `British` → `UK`.
- First value per label wins. Wiktextract preserves Wiktionary's ordering, which
  puts the standard form first.
- If no item matched a label, take the first usable value as `General`.
- Trim, and store the value verbatim otherwise. Wiktionary distinguishes
  phonemic `/…/` from phonetic `[…]`; rewriting one into the other would assert
  a claim the source did not make. The UI shows whatever delimiter the source
  used.
- Drop a value longer than the length bound. A malformed record must not be able
  to inflate a shard, and no real transcription of a headword approaches that
  length.

`maxIpaLength = 60` is declared in `src/shared/dictionary.ts` and imported by
`src/lib/dictionary.ts` for validation and `src/lib/ai.ts` for insight parsing.
`scripts/convert-kaikki.mjs` is a Node script and cannot import a TypeScript
module, so it repeats the literal. That duplication is deliberate and bounded:
`tests/kaikki-converter.test.ts` asserts the converter's bound equals the
shared constant, so the two cannot drift apart silently.

A headword appears once per part of speech in Kaikki, and each record repeats
`sounds`. Extraction merges across a headword's records, keeping the first
non-empty value per label — the same accumulate-into-a-`Map` shape the converter
already uses for senses and inflections.

Merging creates a shape the validator would reject, so emission has to guard it:
one record carrying a tagged `US` sound and another carrying an untagged sound
accumulates both `US` and `General`, which violates "`General` only ever alone".
The emit step therefore drops `General` whenever any region label was found, and
a test covers exactly that record pairing. Without it the converter would
produce a document its own importer refuses.

## Validation

`parseEntry` in `src/lib/dictionary.ts` validates `ipa` when the field is
present:

- an array of one or two items;
- each item a record whose `label` is in the allowlist and whose `value` is a
  non-blank string no longer than `maxIpaLength`;
- labels distinct;
- `General` never combined with another label.

A violation returns the existing `INVALID_ENTRY`. No new import error code: the
remedy is identical to every other malformed entry — the file is wrong and must
be reconverted — and a code exists to tell remedies apart.

Validation belongs here and not only in the converter because an imported
document is untrusted input regardless of which tool produced it.

## Lookup

`DictionaryDirectMatch` and `DictionaryComponentMatch` gain
`ipa?: DictionaryIpa[]`. `lookupDictionary` populates it from the matched entry
by mapping to a fresh array of fresh objects — nothing hands out a reference
into data it owns, and a caller that mutates a match must not corrupt the index.

A second exported function, `lookupIpa(index, text)`, produces the shape the
always-visible slot needs. It is not merely a projection of a
`lookupDictionary` result, because of one case that projection cannot serve: a
phrase that *is* a headword but carries no transcription. `lookupDictionary`
returns `kind: 'exact'` and stops, so the component matches were never
computed. `lookupIpa` therefore falls through to probing each component itself
when the direct match yielded no IPA, which is also what makes an inflected
component like `running` resolve to `run`'s transcription.

`dictionaryLookupKeys` is unchanged, and this is load-bearing. `lookupIpa`
probes exactly the whole-text key and each component key — the same set the
slice reader already fetches, including the cross-shard resolution
`readDictionarySlice` performs for inflection targets. No new key, no new shard
read.

## The `lookup-ipa` request

The always-visible slot needs IPA for a selected entry without an explicit
click. Reusing `lookup-dictionary` would work but transfers every sense of every
component match — tens of kilobytes for a common word — on every selection
change. `DictionaryRuntimeRequest` gains:

```ts
| { type: 'lookup-ipa'; entryId: string }
```

```ts
export interface ComponentIpa {
  query: string;
  /** One transcription, chosen by `lookupIpa`. See Recorded decisions. */
  ipa: DictionaryIpa;
}

export type IpaLookupRuntimeResult =
  | { ok: true; headwordIpa: DictionaryIpa[]; componentIpa: ComponentIpa[] }
  | { ok: false; code: 'DEFAULT_UNAVAILABLE' | EntryWordActionErrorCode };
```

The background handler loads the entry, rejects a sentence with
`ENTRY_NOT_WORD` and a missing entry with `ENTRY_NOT_FOUND`, calls
`ensureDefaultDictionary`, reads only the shards for
`dictionaryLookupKeys(entry.text)`, and returns `lookupIpa(slice, entry.text)`.
It writes nothing.

**The headword-versus-components rule lives in `lookupIpa`, not in a view.**
When the headword carries IPA, `componentIpa` comes back empty; component chips
appear only when the headword has no transcription of its own. Two views render
this slot, and a rule duplicated in both is a rule that will eventually disagree
with itself.

Both arrays are empty on a successful lookup that found no IPA. That is a
success with nothing to show, not a failure — distinguishing them would give the
UI a difference it has no use for.

## Rendering

A new `entrypoints/dashboard/IpaLine.tsx` owns the presentation:

```ts
export function IpaLine({
  ipa,
  components,
  source,
}: {
  ipa: DictionaryIpa[];
  components: ComponentIpa[];
  source: 'dictionary' | 'ai';
})
```

It renders `null` when both arrays are empty, so a consumer needs no conditional
of its own. The return type is inferred, matching every other component in
`entrypoints/dashboard/`.

- A headword chip renders the label as a small `span` and the value beside it.
  The label is omitted for `General`.
- Component chips render `word` and its value as a pair, in reading order,
  separated by a visible `·`. The separator and the word are what keep the row
  honest: it reads as several words pronounced individually, not as one phrase
  transcription.
- Each value carries `lang="en-fonipa"`, the BCP-47 subtag for IPA in English.
  It lets the browser pick a font with the glyph coverage IPA needs and tells a
  screen reader the text is not ordinary English.
- `source === 'ai'` appends a marker chip reading `AI`, with an accessible label
  stating the transcription came from an AI annotation rather than the
  dictionary. A learner memorizing a pronunciation is entitled to know whether
  it was attested or generated.
- Every value is a plain text node. This is the containment for untrusted
  dictionary and AI content, not a style choice.

`IpaLine` is a separate file rather than a helper inside `DictionaryPanel.tsx`
because three unrelated views consume it, and `CollectionView.tsx` is already
the largest file in the dashboard.

Consumers:

| Site | Placement |
| --- | --- |
| `CollectionView` | Under `.detail-title` for a word entry. |
| `ReviewView` | Under the prompt of a word card. |
| `DictionaryMatch` in `DictionaryPanel` | Beside each matched headword. |

The lookup result already carries `ipa` per match, so `LookupDetail` needs no
request of its own.

## Data flow

`CollectionView` sends `lookup-ipa` when the selected entry id changes and the
selection is a word, guarded by its own generation ref in the same pattern as
the existing `lookupGeneration`: a learner clicking down a list faster than
storage answers must not see one word's IPA under another's. `ReviewView` does
the same keyed on `current.entryId`, for word cards only.

**Failure is silent.** No dictionary imported, an unreadable response, or a
rejection leaves the slot empty and posts no feedback. `dictionaryFeedback` is
the channel for actions the learner explicitly took; a banner on every selection
in a profile with no dictionary would be noise attached to something nobody
asked for.

### AI fallback

When `lookup-ipa` yields no IPA, the slot falls back to the stored annotation
with `source: 'ai'`. Dictionary always wins when both exist.

In Collection the value is `selected.aiAnnotation?.insight?.ipa`. Review cards
carry plain values and never a reference into a stored entry, so `WordQueueCard`
gains `aiIpa: string` beside `aiTranslation` and `aiMeaning`, empty when absent.

`isReviewQueue` is not extended to validate it. The guard establishes
queue-level shape and checks `cards` only for being an array; per-card
enrichment strings are already consumed directly, as `ReviewEnrichment` does
with `aiMeaning`. Rejecting an entire queue because one optional transcription
is missing would be worse behavior than rendering the card without it. Instead
the single consumer of the value tolerates `undefined` at its boundary —
`withAiFallback` takes `string | undefined` — which is where the guarantee is
actually needed and is the only place it is read.

`ClozeQueueCard` does not gain the field. A cloze prompt is a sentence with a
blank; there is no single word for a transcription to describe.

## AI request and parsing

`systemPrompt` in `src/lib/ai.ts` gains one key to its enumerated list:

```
"ipa" (IPA transcription of the item in slashes, or an empty string),
```

`parseInsight` reads it in the tolerant style already used for `partOfSpeech`,
with two differences: a blank value is omitted rather than stored as `''`, so
the field is absent-or-meaningful and the UI needs no blank check beyond
existence; and a value over `maxIpaLength` is dropped, bounding what a hostile
page's prompt influence can put in storage.

`ipa` is not part of the validity test. `translation` and `meaning` remain the
only required non-blank fields, so a model that omits `ipa` still yields a
stored insight rather than falling back to `rawText`.

`EnrichmentPanel` renders it as one more `Field label="IPA"`, conditional on
presence, consistent with `partOfSpeech` and `usage`.

## Storage cost

A two-label entry adds roughly 55 bytes of JSON; a one-label entry roughly 30.
Across a 60,000-headword dictionary that is about 2–3 MB, and across a
100,000-headword one about 4–5 MB, against a `activeDictionary` baseline already
measured at 17.71 MB. `unlimitedStorage` is in the manifest, so the 10 MB cap
that once made this fatal no longer applies.

The read cost matters more than the total. Lookups read shards, not the whole
index, so a two-word lookup grows from the measured 228 KB by the same
proportion — a few tens of kilobytes — and stays bounded. The 256-shard layout
and `dictionaryShardCount` are unchanged.

## Testing

- `tests/kaikki-converter.test.ts` — both labels extracted; a single tagged
  label; `General` when no tag matches; `enpr`-only and `audio`-only items
  ignored; an over-length value dropped; values merged across a headword's
  part-of-speech records; a headword with no `sounds` emits no field; and the
  converter's length bound equals the shared `maxIpaLength`.
- `tests/dictionary.test.ts` — a valid `ipa` accepted; absent field still
  imports; rejected as `INVALID_ENTRY` for a non-array, three items, an unknown
  label, a blank value, an over-length value, duplicate labels, and `General`
  mixed with a region; `lookupDictionary` returns copies for exact, base-form,
  and component matches.
- `tests/background.test.ts` — `lookup-ipa` for a word with IPA, a phrase whose
  headword has IPA (component list empty), a phrase whose headword does not
  (component chips present), a word absent from the dictionary (both empty), a
  sentence entry (`ENTRY_NOT_WORD`), a missing entry (`ENTRY_NOT_FOUND`), no
  dictionary (`DEFAULT_UNAVAILABLE`); and that no path writes storage.
- `tests/ipa-line.test.tsx` — nothing rendered when empty; US and UK labeled;
  the label omitted for `General`; `lang="en-fonipa"` on every value; component
  chips paired and in reading order; the AI marker present only for an AI
  source; and an `<img src=x onerror=...>` value rendered as text.
- `tests/ipa-lookup.test.ts` — the response guard accepting a well-formed
  success, reporting nothing for `undefined`, a rejection, and an unrelated
  payload, and dropping malformed items rather than the whole response; a fresh
  empty value per call; and the dictionary-beats-AI rule in both directions.
- `tests/dashboard.test.tsx` — IPA visible in Collection detail without clicking
  lookup; per-word chips for a phrase; dictionary preferred when an AI
  annotation also has IPA; the AI marker present on a fallback; the slot empty
  and no banner when no dictionary is imported; a stale response from a previous
  selection not rendered; and each lookup match carrying its own transcription.
- `tests/review-view.test.tsx` — IPA under a word card prompt; nothing on a
  cloze card; `aiIpa` used as a fallback.
- `tests/ai.test.ts` — `ipa` parsed; omitted when blank; dropped when
  over-length; a reply with no `ipa` still a valid insight.
- `tests/enrichment-panel.test.tsx` — the `IPA` field rendered when present and
  absent when not.
- `tests/review-queue.test.ts` — `aiIpa` carried as a plain value, `''` when the
  entry has no annotation.

`tests/architecture.test.ts` needs no change. It walks `src` and `entrypoints`
mechanically, so `IpaLine.tsx` is scanned for stray `fetch` and direct
`storage.local` access without being registered anywhere.

## Recorded decisions and limits

- No synthesized phrase transcription; a multi-word phrase without its own entry
  shows per-word chips.
- No IPA for sentence entries.
- At most two transcriptions per entry; regional variants beyond US and UK are
  discarded at conversion time.
- IPA values are stored with the source's own delimiters and never normalized.
- An existing imported dictionary gains IPA only on reconversion and reimport.
- AI-sourced IPA is untrusted, is used only when the dictionary has none, and is
  always visibly marked.
- Nothing about IPA is persisted on an entry; the slot is derived on every view.
- **A component chip shows one transcription and no region label.**
  `ComponentIpa.ipa` is a single `DictionaryIpa`, not an array. The label is
  omitted deliberately: the region is almost always uniform across a phrase's
  words, so labelling each chip repeats one fact five times without adding any.
  Because a chip therefore cannot say which region it shows, *which* of an
  entry's two transcriptions it carries is a decision rather than array order —
  `lookupIpa` picks US, then UK, then General, the same order the converter
  emits, so a chip shows what a lookup of that word on its own would list first.
  Narrowing the field this way also makes non-emptiness structural, so the
  renderer indexes nothing, and the payload stops carrying a second
  transcription nothing renders.
  The runtime guard rejects an array outright rather than unwrapping it. The
  background and the view ship in one bundle, so that shape cannot legitimately
  arrive; for a payload that should not exist, showing no chip beats guessing
  which element its sender meant.
- **What this feature added is read _frequency_, not read size.** The "Storage
  cost" section above analyses payload, which is the part that got smaller by
  using `lookup-ipa` instead of `lookup-dictionary`. The shard read itself is
  unchanged, but it moves from once per explicit lookup click to once per
  selection change in Collection and once per card advance in Review. At the
  measured ~228 KB per two-word slice, a 50-card review session is on the order
  of 10 MB of `storage.local` reads, each taking a slot on `entry-store`'s single
  global `enqueue` tail — the same queue that serializes captures and grades.
  Judged acceptable as shipped. If it ever surfaces, the cheap fixes are a
  last-result memo keyed by `entryId` (selecting A → B → A currently pays three
  reads, and a card graded `Again` that returns pays twice) and noting that
  `CollectionView` is mounted unconditionally, so opening the dashboard on the
  Review tab issues one `lookup-ipa` for a panel nobody is looking at.
- **Extraction yield against real data is unmeasured.** The converter is tested
  only against synthetic records, and the tag allowlist is English-Wiktionary
  vocabulary (`Received-Pronunciation`, `General-American`) while the source is
  Vietnamese Wiktionary via Wiktextract. If that dump's `sounds` coverage is thin
  or tagged differently, the yield is mostly unlabeled `General`. That degrades
  gracefully, but the US/UK distinction motivating the two-label design may
  rarely appear, and the AI fallback would carry more weight than assumed here.

## Consequences

- `AGENTS.md` gains no new invariant. Every rule this design touches — sole
  storage accessor, untrusted rendering, no reference handed out, type guard at
  the boundary, no network for dictionary data — already exists and is upheld.
- The dictionary grows by a few megabytes and per-lookup shard reads grow
  proportionally. Both were already unbounded after the cap was lifted.
- `scripts/convert-kaikki.mjs` gains its first field that is not text content,
  and with it a tag allowlist that will need revisiting if Wiktextract changes
  its tag vocabulary.

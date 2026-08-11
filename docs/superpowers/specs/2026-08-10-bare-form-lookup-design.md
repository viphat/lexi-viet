# Bare-form lookup design

## Purpose

A captured word is looked up as written. `clozes` finds nothing even though
`cloze` is a headword, so the learner sees "no dictionary match" for a word the
dictionary knows.

A bare-form path already exists and is purely data-driven: the converter
harvests Kaikki's `forms` into `entry.inflections`, `buildDictionaryIndex`
writes them to a separate `inflections` map, and `lookupDictionary` probes it to
return `kind: 'base-form'`. That path fails in three ways:

1. **Kaikki `forms` is thin for low-frequency entries.** `cloze` has no
   harvested plural, so no amount of converter work can produce one. This is
   the observed failure.
2. **The converter deliberately discards ambiguous forms.** A form claimed by
   two headwords is dropped, so `axes` resolves to neither `ax` nor `axis`.
3. **`inflections` is optional.** A dictionary imported without it has no
   bare-form path at all.

This design adds a pure algorithmic fallback that covers all three, tried only
after both existing paths miss.

## Scope

- Add `src/lib/lemma.ts`: pure regular-morphology rules, no dictionary, no clock.
- Give `lookupDictionary` a third probe against derived candidates, validated
  against real headwords.
- Extend `readDictionarySlice` to read candidate shards in the existing second
  round, so a hit on the fast path costs nothing new.
- Replace the stored `WordEntry.normalized` dedup key with a key derived from
  `entry.text` at capture time, so `cloze` and `clozes` fold into one entry.
- Stop `backup.ts` requiring and emitting `normalized`, so backups written
  before and after the change both restore. A single unparseable entry rejects
  the whole document, so this is not optional.

## Non-goals

- Irregular morphology (`went`, `children`, `better`). Those stay the
  dictionary's job via `inflections`, which covers them well because they occur
  in high-frequency entries where Kaikki's `forms` is rich.
- Derivational morphology (`happiness` → `happy`, `nation` → `national`).
- Comparative and superlative suffixes. See the recorded decision below.
- Changing the converter, the dictionary document format, the shard layout, or
  the stored dictionary. This is lookup-side and capture-side only.
- Any new result kind, UI string, dependency, permission, or network request.

## Design

### `src/lib/lemma.ts`

One rule table, two exports with different risk tolerance:

```ts
dedupLemma(text: string): string        // exactly one answer
lemmaCandidates(text: string): string[] // ordered; the dictionary arbitrates
```

Pure functions taking no clock and no I/O, so they sit alongside `tokenize.ts`
and `cloze.ts` under the existing rule that such modules are deterministic and
directly testable. Both operate on `normalizeWordPhrase(text)` output and return
early for anything containing a space; phrase components are lemmatized
individually by the lookup, not here.

The asymmetry between the two exports is the core of the design. For **lookup**,
an ambiguous rule is free: emit every variant and accept only the one that is a
real headword. For **dedup** it is not free: there is no dictionary to arbitrate,
so a rule with two plausible answers must decline rather than guess.

**Guards, applied before any rule.** A derived form shorter than 3 characters is
discarded, which alone handles `gas`, `bus`, `has`, `was`, `its`, and `yes`. A
word ending `ss`, `us`, or `is` is never stripped, which handles `class`,
`focus`, and `basis` structurally rather than by enumeration. What structure
cannot catch is enumerated in a small `invariantWords` set: `news`, `lens`,
`means`, `series`, `species`, `does`, `goes`, `always`, `sometimes`, `perhaps`,
`besides`, `towards`, `upwards`, `downwards`, `backwards`, `forwards`,
`physics`, `mathematics`, `economics`, `politics`, `ethics`, `statistics`,
`athletics`, `linguistics`.

The `-ics` words are enumerated rather than matched structurally on purpose. A
structural `-ics` guard would also decline `topics`, `basics`, `graphics`, and
`comics`, which are ordinary plurals that must strip.

**Rule families.** A word ends in at most one of these, so exactly one family
fires and the candidate list is bounded at three without an artificial cap.

| Ending | `dedupLemma` | `lemmaCandidates` |
| --- | --- | --- |
| `-ies` | stem ≥ 2 chars → `+y` (`cities`→`city`); stem = 1 char → `+ie` (`ties`→`tie`) | stem ≥ 2 chars → both `+y` and `+ie` (`cities`→`['city','citie']`, `movies`→`['movy','movie']`); stem = 1 char → `+ie` only (`ties`→`['tie']`) |
| `-xes`, `-ches`, `-shes`, `-sses`, `-zzes` | strip `es` (`boxes`→`box`, `glasses`→`glass`) | same |
| `-ses`, `-zes` (single `s`/`z`) | strip `s`, keeping the `e` (`clozes`→`cloze`) | also the strip-`es` form (`cloz`) |
| `-ves` | *declines* | `+f`, then `+fe`, then strip `s` (`leaves`→`['leaf','leafe','leave']`, `knives`→`['knif','knife','knive']`) |
| `-s` | strip `s` | same |
| `-ing` | *declines* | stem ≥ 3; `[stem+"e", stem]` when the stem is an undoubled CVC (`hoping`→`['hope','hop']`), else `[stem, undouble(stem), stem+"e"]` |
| `-ed` | *declines* | `-ied`→`+y`; else stem ≥ 3; `[stem+"e", stem]` when the stem is an undoubled CVC (`noted`→`['note','not']`), else `[stem, undouble(stem), stem+"e"]` |

`-ies` has two legitimate sources — consonant + `y` → `ies` (`city`→`cities`)
and `-ie` + `s` (`movie`→`movies`) — the same shape of ambiguity the
`-ses`/`-zes` row already handles by offering both readings. `dedupLemma` still
picks one, because dedup has no dictionary to arbitrate; `lemmaCandidates`
offers both whenever a second reading exists, so `movies`, `cookies`, and
`cities` all carry their unabbreviated form as a candidate, where before only
the `+y` reading was ever offered and `movie` could never be found.

`-ing` and `-ed` decline for dedup because consonant doubling has no
single right answer without a dictionary:

```
running -> strip "ing" -> "runn" -> undouble -> "run"   correct
willing -> strip "ing" -> "will" -> undouble -> "wil"   wrong
```

For `lemmaCandidates`, the order is not fixed at `[stem, undouble(stem),
stem+"e"]`; it depends on the shape of the stem. English normally doubles a
final single consonant after a single vowel before adding a suffix
(`stop`→`stopped`), so an **undoubled** consonant-vowel-consonant stem
(`hop`, `not`, `rid`, `mak`) is far more often a verb that dropped a trailing
`e` (`hope`→`hoping`, `note`→`noted`, `ride`→`riding`, `make`→`making`) than
one whose final consonant simply failed to double. For those stems the order
swaps to `[stem+"e", stem]`, dropped-e reading first. `w`, `x`, and `y` are
excluded from this check because English never doubles them, so `fixed`,
`showed`, and `played` still lead with the bare stem (`fix`, `show`, `play`),
not an invented `fixe`/`showe`/`playe`.

Everywhere else — a doubled or multi-consonant stem — the order stays `[stem,
undouble(stem), stem+"e"]` and the first headword hit wins, which resolves
both of the cases above: `willing` hits on `will` at position 1, `running`
misses `runn` and hits `run` at position 2.

**The `-ses`/`-zes` row is a deliberate coin flip.** `houses`→`house` and
`buses`→`bus` are genuinely ambiguous and dedup must pick one. It picks "keep
the `e`", because a wrong dedup lemma is normally harmless: `buses`→`buse` is a
key nothing else maps to, so it merges with nothing. The only real cost is two
distinct words colliding on a real key — `bases`→`base` when the learner meant
`basis`. That is narrow, and it is what makes the observed `clozes` case fold
correctly. Lookup is unaffected either way, since it receives both variants and
`bus` is the one that is a headword.

**`-ves` declines for dedup, for the same reason `-ing` and `-ed` do: no
single right answer.** `leaves` could fold to the noun `leaf` or the verb
`leave`, and nothing here can tell which the learner meant, so `dedupLemma`
returns the surface form unchanged rather than guess. For `lemmaCandidates`
the order is `[stem+"f", stem+"fe", strip-"s"]` — the irregular readings
before the regular one — which is the opposite bias from the `-ing`/`-ed`
CVC heuristic above but for a parallel reason: this probe only ever runs
after the dictionary's own inflection table has already missed, and an
irregular `-f`/`-fe` alternation (`leaf`/`leaves`, `knife`/`knives`) is far
more likely to be missing from a thin harvested `forms` list than a regular
verb's plain `-s` form is (`move`/`moves`). The ordering is nonetheless
forced, not free: it is not merely a bet on a non-word candidate that
matches nothing when it's wrong. See "Recorded decisions and limits" below
for the real collision class this ordering costs, and why the ordering
stays anyway.

### Lookup

`lookupDictionary` gains a third probe after the two that exist:

```
1. headwords[surface]    -> 'exact'
2. inflections[surface]  -> 'base-form'   irregulars, from the dictionary
3. headwords[candidate]  -> 'base-form'   NEW; first candidate that hits
```

Candidates probe `headwords` only, never `inflections`. A bare form should *be*
a headword, and the restriction halves the second-round reads below. The same
third probe applies per component of a phrase, mirroring the existing structure.

`lookupIpa` inherits the new path with no change, because it delegates to
`lookupDictionary`. Its doc comment claims every key it probes appears in
`dictionaryLookupKeys`; that claim moves to the union of the two key functions.

**No new result kind.** A derived match reuses `'base-form'`. The
learner-visible claim is identical — "this is the base form we found" — and the
headword displayed was validated against the real dictionary on both paths, so
the derived one is not less trustworthy in what it shows. A fifth kind would add
a member to `DictionaryDirectMatch`, a label in `DictionaryPanel`, and test
surface, for a distinction the learner cannot act on. Tests assert on `headword`
instead.

### Shard reads

`readDictionarySlice` reads shards for every key `dictionaryLookupKeys` returns,
*before* the lookup runs. Adding candidates there eagerly would make every
single-word lookup — including `run`, which hits on probe 1 — read up to four
times the shards it reads today. So the keys split across the rounds that
already exist:

- `dictionaryLookupKeys(text)` — unchanged meaning: the normalized text plus its
  components. Read eagerly in round 1, against headword and inflection shards.
- `dictionaryLemmaKeys(text)` — new: the union of `lemmaCandidates` over the
  text and each component. Read only for keys that round 1 resolved to neither a
  headword nor an inflection, and only against headword shards.

Round 2 already exists to resolve inflection targets, and both its inputs are
known once round 1 returns, so **the candidate reads merge into that same round
rather than adding a third**. The number of storage round-trips is unchanged
from today; only the width of round 2 grows, and only on the miss path — which
is the entire reason this feature exists.

The two key functions stay adjacent to the lookup, under the comment already
there: if one learns to probe a key the other does not return, a sliced lookup
starts missing matches that a whole index would find. That comment becomes a
test rather than a promise.

### Dedup

`WordEntry.normalized` has exactly one consumer — the duplicate scan in
`capture-service.ts` — and is purely derived from the immutable `entry.text`. It
is therefore removed from the model rather than redefined, and the scan derives
the key on the fly:

```ts
const key = dedupLemma(text);
const existing = entries.find((entry) =>
  entry.kind === 'word' && dedupLemma(entry.text) === key);
```

No migration and no backfill, because nothing persisted holds the key. This also
means later tuning of the guards or the stop-list re-keys existing entries
automatically instead of leaving stored keys stale — which matters, since a
stored derived value that disagrees with the current rules is exactly the
silent-drift hazard the contributor rules warn about.

Merge behaviour is unchanged from the existing duplicate path: the first capture
keeps `entry.text`, and the later capture appends an occurrence. Capturing
`clozes` after `cloze` therefore yields one entry reading `cloze` with two
occurrences.

The capture path reads no dictionary. `dedupLemma` is pure, so the key is stable
whether or not a dictionary has been imported — a dictionary-validated key would
have made the same word dedup differently before and after an import.

### Constraints

- `entry-store.ts` remains the only module touching `chrome.storage.local`.
- `lemma.ts` reads no clock and performs no I/O.
- `entry.text` is never rewritten. The lemma is a lookup and dedup key only; the
  collection and the review card show what the learner actually read.
- No new dependency, permission, host permission, network request, stored field,
  or visible non-English string.

## Testing

TDD per the contributor rules. `tsconfig.json` excludes `tests`, so removing
`normalized` will not be flagged by the compiler in fixtures — every `WordEntry`
fixture is updated by hand.

- **`lemma.ts`** — each rule family; each guard; the stop-list; that `-ing`,
  `-ed`, and `-ves` decline in `dedupLemma` but produce candidates; and
  idempotence, that `dedupLemma(dedupLemma(x)) === dedupLemma(x)`.
- **`dictionary.ts`** — a derived hit returns `'base-form'` with the right
  headword; a derived miss returns `'none'` rather than a fabricated headword;
  `willing` resolves to `will` and `running` to `run` from the same candidate
  ordering; an exact phrase match still short-circuits before the derived probe.
- **`entry-store.ts`** — slice parity: over a corpus of inflected words, a lookup
  against the sliced index equals a lookup against the whole index; and a
  surface-form hit reads no candidate shards.
- **`capture-service.ts`** — `cloze` then `clozes` yields one entry with two
  occurrences and the first-captured text; `willing` folds into nothing.

## Recorded decisions and limits

- **Comparatives and superlatives are excluded.** `-er` is far more often
  agentive or plain nominal than comparative, and stripping it produces real
  headwords that are wrong: `corner`→`corn`, `number`→`numb`, `flower`→`flow`,
  `butter`→`butt`. Meanwhile genuine comparatives occur on high-frequency
  adjectives, exactly where Kaikki's `forms` is already rich. High false-positive
  rate, low marginal coverage.
- **The CVC heuristic resolves the dropped-e-vs-bare-stem class, but it is a
  heuristic, not knowledge.** `hoping` now resolves to `hope`, `noted` to
  `note`, and `riding` to `ride`: an undoubled consonant-vowel-consonant stem
  (`hop`, `not`, `rid`) is ordered ahead of the bare stem because English
  doubles a final single consonant after a single vowel by default, so an
  undoubled CVC form is normally evidence of a dropped `e`, not a failed
  doubling. That is a probability, not a certainty. Dictionary validation only
  eliminates a candidate that is not a headword at all; it cannot choose
  between two real ones. A stem where the bare reading is actually correct,
  but both the stem and its `e`-suffixed spelling happen to be real headwords,
  would still be misordered. No such case is currently known among common
  English verbs — single-syllable CVC verbs are structurally protected,
  because English doubles them when the bare stem is what's intended — but the
  heuristic narrows this class of collision, it does not prove it empty.
- **The `-ves` candidate order has a real collision class, not just an inert
  one.** `saves`, `caves`, `serves`, `proves`, `believes`, `relieves`,
  `grieves`, and `waives` all have a `stem+"f"` or `stem+"fe"` reading that is
  itself a real headword — `safe`, `cafe`, `serf`, `prof`, `belief`, `relief`,
  `grief`, `waif` — so leading with the irregular reading does not merely risk
  a miss for these; it wins outright over the regular verb the learner
  actually captured (`saves` resolves to `safe`, not `save`). The order is
  nonetheless forced: putting the plain `-s` reading first would resurrect
  the `leaves`→`leave` bug this fix exists to close, and there is no
  dictionary at this layer to arbitrate between two candidates that are both
  real headwords. The exposure is narrowed, but not closed, by where the
  probe sits: it only runs after `inflections` has missed, and
  `scripts/convert-kaikki.mjs` drops a harvested form only when two
  *different* headwords claim it, so a single-headword verb like `serves` or
  `believes` keeps its correct harvested inflection in a normally-converted
  dictionary and never reaches this probe at all. That mitigation is
  weakest exactly where the feature is most needed: entries whose `forms`
  list is thin or absent — the low-frequency case this whole feature exists
  to serve — are also the ones with no harvested inflection to intercept the
  collision before it reaches the derived probe.
- **Declining `-ves` for dedup regressed a common `-ives` noun class.**
  `relatives`, `natives`, `objectives`, `alternatives`, `motives`,
  `initiatives`, `executives`, `detectives`, and `perspectives` no longer
  fold with a repeated plural capture of the same word, because `dedupLemma`
  now declines the whole `-ves` family instead of picking the plain `-s`
  reading it used before this fix. The consequence is a failed merge — two
  entries where the learner would expect one — which is the tolerated
  direction, not the forbidden one: a missed merge is inert, while `leaves`
  folding into `leave` was a wrong merge that silently mixed two unrelated
  words into one entry. Between a common vocabulary class failing to fold
  and reinstating a wrong merge, the design takes the failed fold every time.
- **`buses` derives the dedup key `buse`.** Wrong, and deliberately tolerated:
  it collides with nothing, so the entry simply fails to merge. Lookup still
  finds `bus`, because `bus` is among the candidates it receives.
- **A lexicalized plural whose singular is a different concept folds for
  real, not inertly.** `glasses`→`glass`, `arms`→`arm`, `customs`→`custom`,
  and `clothes`→`clothe` all land on a real headword, unlike `buses`→`buse`
  above. This is inherent to deriving a dedup key without a dictionary to
  arbitrate: nothing here can tell `glasses` the eyewear apart from `glass`
  the material, because the capture path reads no dictionary at all (see
  "Dedup" above). It only fires when the learner
  has already captured the colliding word, and when it does, the capture the
  learner meant disappears into that unrelated entry instead of getting its
  own. Accepted: avoiding it would mean either consulting a dictionary at
  capture time, which this design deliberately does not do, or maintaining a
  stop-list of every such pair, which is open-ended in a way the `-ics`
  stop-list is not.
- **The stop-list will be incomplete.** It is a dedup-safety device only. A word
  missing from it produces a wrong dedup key, whose usual consequence is a failed
  merge rather than a wrong one; lookup is unaffected because a bad candidate
  simply matches no headword.
- **Converter holes 2 and 3 are covered incidentally, not fixed.** Ambiguous
  forms are still discarded at conversion time and `inflections` is still
  optional; the algorithmic path just happens to catch the regular cases they
  drop. Restoring ambiguous forms would need the document format to allow one
  form to point at several headwords, which is out of scope.
- **Scale.** Candidate generation is bounded at three per token and returns
  nothing for text containing a space, so a five-word phrase contributes at most
  fifteen candidate keys and reads at most fifteen headword shards in round 2.
  That is the worst case for a phrase whose every component misses, and it is
  bounded by the phrase length the capture UI already permits.

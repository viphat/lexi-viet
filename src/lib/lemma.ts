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
 * English normally doubles a final consonant after a single vowel before
 * adding a suffix (`stop` -> `stopped`). So an UNDOUBLED consonant-vowel-consonant
 * stem is far more often a verb that dropped its trailing `e` before `-ing`/`-ed`
 * (`note` -> `noted`, `ride` -> `riding`) than a verb whose final consonant
 * simply failed to double. The `wxy` exclusion is deliberate: English does not
 * double those, so `fixed`, `showed`, and `played` must not take this path.
 */
function prefersDroppedE(stem: string): boolean {
  return /[^aeiou][aeiou][^aeiouwxy]$/.test(stem);
}

/**
 * `dedup` is the single defensible answer for `dedupLemma`, left undefined
 * when no rule gives one. `candidates` is every reading offered to
 * `lemmaCandidates`, most likely first; when `dedup` is defined it always
 * leads `candidates` too. An empty `candidates` array means no plural rule
 * applies at all.
 *
 * The `-ses`/`-zes` row is a deliberate coin flip: `houses` -> `house` and
 * `buses` -> `bus` are genuinely ambiguous. It keeps the `e`, because a wrong
 * dedup key is normally inert — `buse` is a key nothing else maps to, so the
 * entry simply fails to merge rather than merging wrongly.
 */
function pluralForms(word: string): { dedup?: string; candidates: string[] } {
  if (!word.endsWith('s')) return { candidates: [] };
  if (invariantWords.has(word)) return { candidates: [] };
  if (invariantSuffixes.some((suffix) => word.endsWith(suffix))) return { candidates: [] };

  if (word.endsWith('ies')) {
    const stem = word.slice(0, -3);
    const dedup = fromYStem(stem);
    // `-ies` has two legitimate sources: consonant+y -> ies (`city` -> `cities`)
    // and `-ie` + s (`movie` -> `movies`). A stem of 2+ characters offers both
    // readings so the dictionary probe can recover either; a 1-character stem
    // only ever comes from `-ie` + s (`tie` -> `ties`; `ty` is not a word).
    return stem.length >= 2 ? { dedup, candidates: [dedup, `${stem}ie`] } : { dedup, candidates: [dedup] };
  }
  if (/(?:xes|ches|shes|sses|zzes)$/.test(word)) {
    const dedup = word.slice(0, -2);
    return { dedup, candidates: [dedup] };
  }
  if (/(?:ses|zes)$/.test(word)) {
    const dedup = word.slice(0, -1);
    return { dedup, candidates: [dedup, word.slice(0, -2)] };
  }
  if (word.endsWith('ves')) {
    // No single dedup answer: `leaves` could fold to the noun `leaf` or the
    // verb `leave`, so dedup declines rather than guess. For candidates, the
    // irregular `-f`/`-fe` alternation is offered before the regular `-s`
    // reading — deliberately, and only because this probe runs solely after
    // the dictionary's own inflection table has already missed. An irregular
    // pair like `leaves`/`leaf` is far more likely to be absent from a thin
    // harvested `forms` list than a regular verb's plain `-s` form is, so the
    // rarer-but-more-likely-missing reading goes first.
    const stem = word.slice(0, -3);
    return { candidates: [`${stem}f`, `${stem}fe`, word.slice(0, -1)] };
  }
  const dedup = word.slice(0, -1);
  return { dedup, candidates: [dedup] };
}

/**
 * The capture duplicate-scan key. Applies only rules with a single defensible
 * answer, because there is no dictionary here to arbitrate between two.
 * `-ing`, `-ed`, and `-ves` therefore decline: consonant doubling makes
 * `running` -> `run` right and `willing` -> `wil` wrong by the same rule, and
 * `leaves` -> `leaf` (noun) and `leaves` -> `leave` (verb) are both legitimate
 * with no way to choose between them here.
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
  const { candidates: pluralCandidates } = pluralForms(word);

  if (pluralCandidates.length > 0) {
    candidates.push(...pluralCandidates);
  } else if (word.endsWith('ing')) {
    const stem = word.slice(0, -3);
    if (stem.length >= minimumFormLength) {
      candidates.push(...(prefersDroppedE(stem)
        ? [`${stem}e`, stem]
        : [stem, undouble(stem), `${stem}e`]));
    }
  } else if (word.endsWith('ied')) {
    candidates.push(fromYStem(word.slice(0, -3)));
  } else if (word.endsWith('ed')) {
    const stem = word.slice(0, -2);
    // Dropped-e verbs derive from the word, not the stem: `used` -> `use` has a
    // two-character stem the guard below would discard.
    const droppedE = word.slice(0, -1);
    if (stem.length < minimumFormLength) {
      candidates.push(droppedE);
    } else if (prefersDroppedE(stem)) {
      candidates.push(droppedE, stem);
    } else {
      candidates.push(stem, undouble(stem), droppedE);
    }
  }

  return [...new Set(candidates.filter((candidate): candidate is string =>
    candidate !== undefined && candidate.length >= minimumFormLength && candidate !== word))];
}

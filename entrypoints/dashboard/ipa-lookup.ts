import { browser } from 'wxt/browser';
import type { ComponentIpa, DictionaryIpa } from '../../src/shared/dictionary';
import { maxIpaLength } from '../../src/shared/dictionary';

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
  if (candidate.label !== 'US' && candidate.label !== 'UK' && candidate.label !== 'General') {
    return false;
  }
  return typeof candidate.value === 'string'
    && candidate.value.trim().length > 0
    && candidate.value.length <= maxIpaLength;
}

/**
 * Mirrors `parseIpa`'s two-items-distinct-labels rule on the transport side: the
 * importer only ever produces that shape, but this response crosses
 * `browser.runtime.sendMessage`, so the guard re-establishes it rather than
 * trusting the sender. Keeps the first occurrence of a repeated label.
 */
function withoutDuplicateLabels(items: DictionaryIpa[]): DictionaryIpa[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.label)) return false;
    seen.add(item.label);
    return true;
  });
}

function isComponentIpa(value: unknown): value is ComponentIpa {
  if (typeof value !== 'object' || value === null) return false;

  // `ipa` is one transcription, not a collection. An array is rejected rather
  // than unwrapped: the background and this view ship in the same bundle so the
  // shape cannot legitimately arrive, and for a payload that shouldn't exist,
  // showing no chip beats guessing which element its sender meant.
  const candidate = value as ComponentIpa;
  return typeof candidate.query === 'string' && isDictionaryIpa(candidate.ipa);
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
    headwordIpa: withoutDuplicateLabels(candidate.headwordIpa.filter(isDictionaryIpa)).slice(0, 2),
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

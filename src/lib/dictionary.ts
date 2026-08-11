import type {
  ActiveDictionary,
  ComponentIpa,
  DictionaryAttribution,
  DictionaryComponentMatch,
  DictionaryDocumentV1,
  DictionaryEntry,
  DictionaryImportResult,
  DictionaryIpa,
  DictionaryLookupResult,
  DictionarySense,
  DictionarySource,
  IpaLabel,
  ShardedDictionary,
} from '../shared/dictionary';
import { ipaLabels, maxIpaLength } from '../shared/dictionary';
import { lemmaCandidates } from './lemma';
import { normalizeWordPhrase } from './normalize';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function parseAttribution(value: unknown): DictionaryAttribution | undefined {
  if (!isRecord(value)) return undefined;
  if (!isNonBlankString(value.name)) return undefined;
  if (!isNonBlankString(value.attribution)) return undefined;
  if (!isNonBlankString(value.license)) return undefined;

  return {
    name: value.name,
    attribution: value.attribution,
    license: value.license,
  };
}

function parseSense(value: unknown): DictionarySense | undefined {
  if (!isRecord(value) || !Array.isArray(value.meanings) || value.meanings.length === 0) {
    return undefined;
  }
  if (!value.meanings.every(isNonBlankString)) return undefined;
  if (value.partOfSpeech !== undefined && !isNonBlankString(value.partOfSpeech)) {
    return undefined;
  }

  return {
    meanings: [...value.meanings],
    ...(value.partOfSpeech === undefined ? {} : { partOfSpeech: value.partOfSpeech }),
  };
}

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

function parseEntry(value: unknown): DictionaryEntry | undefined {
  if (!isRecord(value) || !isNonBlankString(value.headword)) return undefined;
  if (!Array.isArray(value.senses) || value.senses.length === 0) return undefined;

  const senses = value.senses.map(parseSense);
  if (senses.some((sense) => sense === undefined)) return undefined;

  if (value.inflections !== undefined) {
    if (!Array.isArray(value.inflections) || !value.inflections.every(isNonBlankString)) {
      return undefined;
    }
  }

  const ipa = parseIpa(value.ipa);
  if (ipa === null) return undefined;

  return {
    headword: value.headword,
    senses: senses as DictionarySense[],
    ...(value.inflections === undefined ? {} : { inflections: [...value.inflections] }),
    ...(ipa === undefined ? {} : { ipa }),
  };
}

function hasDuplicateKeys(entries: DictionaryEntry[]): boolean {
  const keys = new Set<string>();

  for (const entry of entries) {
    const entryKeys = [entry.headword, ...(entry.inflections ?? [])];
    for (const key of entryKeys) {
      const normalized = normalizeWordPhrase(key);
      if (keys.has(normalized)) return true;
      keys.add(normalized);
    }
  }

  return false;
}

export function parseDictionaryDocument(text: string): DictionaryImportResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, code: 'INVALID_JSON' };
  }

  if (!isRecord(value) || value.format !== 'lexiviet.dictionary' || value.version !== 1) {
    return { ok: false, code: 'UNSUPPORTED_DOCUMENT' };
  }

  const source = parseAttribution(value.source);
  if (!source || !Array.isArray(value.entries) || value.entries.length === 0) {
    return { ok: false, code: 'INVALID_ENTRY' };
  }

  const entries = value.entries.map(parseEntry);
  if (entries.some((entry) => entry === undefined)) {
    return { ok: false, code: 'INVALID_ENTRY' };
  }

  const validEntries = entries as DictionaryEntry[];
  if (hasDuplicateKeys(validEntries)) {
    return { ok: false, code: 'DUPLICATE_KEY' };
  }

  return {
    ok: true,
    document: {
      format: 'lexiviet.dictionary',
      version: 1,
      source,
      entries: validEntries,
    },
  };
}

function emptyRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

export function buildDictionaryIndex(
  document: DictionaryDocumentV1,
  source: DictionarySource,
  activatedAt: number,
): ActiveDictionary {
  const headwords = emptyRecord<DictionaryEntry>();
  const inflections = emptyRecord<string>();

  for (const entry of document.entries) {
    const headwordKey = normalizeWordPhrase(entry.headword);
    headwords[headwordKey] = entry;
    for (const inflection of entry.inflections ?? []) {
      inflections[normalizeWordPhrase(inflection)] = headwordKey;
    }
  }

  return {
    format: 'lexiviet.dictionary',
    version: 1,
    source,
    attribution: document.source,
    activatedAt,
    entryCount: document.entries.length,
    headwords,
    inflections,
  };
}

/**
 * Fixed, and recorded in the metadata alongside the data it placed. A full
 * English-Vietnamese dictionary lands around 70 KB per shard, so a lookup reads
 * a few hundred kilobytes instead of the whole index.
 */
export const dictionaryShardCount = 256;

/**
 * FNV-1a. Any stable hash would do; what matters is that it is deterministic
 * across sessions — a key must land in the shard it was written to — and that
 * it spreads keys evenly, since one oversized shard would undo the split.
 */
export function dictionaryShardOf(key: string): number {
  let hash = 0x811c9dc5;
  for (let position = 0; position < key.length; position += 1) {
    hash ^= key.charCodeAt(position);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % dictionaryShardCount;
}

export function shardDictionaryIndex(index: ActiveDictionary): ShardedDictionary {
  const headwordShards: Record<number, Record<string, DictionaryEntry>> = {};
  const inflectionShards: Record<number, Record<string, string>> = {};

  for (let shard = 0; shard < dictionaryShardCount; shard += 1) {
    headwordShards[shard] = emptyRecord<DictionaryEntry>();
    inflectionShards[shard] = emptyRecord<string>();
  }

  for (const key of Object.keys(index.headwords)) {
    headwordShards[dictionaryShardOf(key)][key] = index.headwords[key];
  }
  for (const key of Object.keys(index.inflections)) {
    inflectionShards[dictionaryShardOf(key)][key] = index.inflections[key];
  }

  return {
    meta: {
      format: index.format,
      version: index.version,
      source: index.source,
      attribution: index.attribution,
      activatedAt: index.activatedAt,
      entryCount: index.entryCount,
      shardCount: dictionaryShardCount,
    },
    headwordShards,
    inflectionShards,
  };
}

/**
 * Every key `lookupDictionary` can probe for this text, so a caller can read
 * just those shards and hand back a slice the lookup cannot tell apart from the
 * whole index. Kept beside the lookup deliberately: if one learns to probe a
 * new key and the other does not, a sliced lookup starts missing matches.
 */
export function dictionaryLookupKeys(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];

  const keys = new Set<string>([normalizeWordPhrase(text)]);
  const components = trimmed.split(/\s+/);
  if (components.length > 1) {
    for (const component of components) keys.add(normalizeWordPhrase(component));
  }
  return [...keys];
}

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

function readOwn<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

function findEntry(index: ActiveDictionary, key: string): DictionaryEntry | undefined {
  return readOwn(index.headwords, key);
}

function findInflectedEntry(index: ActiveDictionary, key: string): DictionaryEntry | undefined {
  const headwordKey = readOwn(index.inflections, key);
  return headwordKey === undefined ? undefined : findEntry(index, headwordKey);
}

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

/**
 * A fresh array of fresh objects. Nothing hands out a reference into data it
 * owns: a caller that mutates a match must not be able to corrupt the index it
 * came from.
 */
function copyIpa(entry: DictionaryEntry): { ipa?: DictionaryIpa[] } {
  return entry.ipa === undefined ? {} : { ipa: entry.ipa.map((item) => ({ ...item })) };
}

/**
 * A fresh array of fresh sense objects, each with a fresh `meanings` array.
 * Nothing hands out a reference into data it owns: a caller that mutates a
 * match's senses, or a sense's `meanings` array, must not be able to corrupt
 * the index it came from.
 */
function copySenses(entry: DictionaryEntry): DictionarySense[] {
  return entry.senses.map((sense) => ({ ...sense, meanings: [...sense.meanings] }));
}

export function lookupDictionary(index: ActiveDictionary, text: string): DictionaryLookupResult {
  const normalizedText = normalizeWordPhrase(text);
  const exactEntry = findEntry(index, normalizedText);
  if (exactEntry) {
    return {
      kind: 'exact',
      query: text,
      headword: exactEntry.headword,
      senses: copySenses(exactEntry),
      ...copyIpa(exactEntry),
    };
  }

  const components = text.trim().length === 0 ? [] : text.trim().split(/\s+/);
  if (components.length === 1) {
    const baseEntry = findInflectedEntry(index, normalizedText)
      ?? findDerivedEntry(index, normalizedText);
    if (baseEntry) {
      return {
        kind: 'base-form',
        query: text,
        headword: baseEntry.headword,
        senses: copySenses(baseEntry),
        ...copyIpa(baseEntry),
      };
    }
  }

  if (components.length > 1) {
    const matches: DictionaryComponentMatch[] = [];
    for (const component of components) {
      const componentKey = normalizeWordPhrase(component);
      const componentEntry = findEntry(index, componentKey);
      if (componentEntry) {
        matches.push({
          kind: 'component',
          query: component,
          headword: componentEntry.headword,
          senses: copySenses(componentEntry),
          ...copyIpa(componentEntry),
        });
        continue;
      }

      const baseEntry = findInflectedEntry(index, componentKey)
        ?? findDerivedEntry(index, componentKey);
      if (baseEntry) {
        matches.push({
          kind: 'component-base-form',
          query: component,
          headword: baseEntry.headword,
          senses: copySenses(baseEntry),
          ...copyIpa(baseEntry),
        });
      }
    }

    if (matches.length > 0) {
      return { kind: 'component', query: text, matches };
    }
  }

  return { kind: 'none', query: text };
}

/**
 * The one transcription a component chip shows, or `undefined` when the entry
 * carries none.
 *
 * A chip renders no region label, so this choice is not an accident to be left
 * to array order. `ipaLabels` is that order — US, then UK, then General — and it
 * is the order the converter emits, so a chip shows what a lookup of that word
 * on its own would list first.
 *
 * Returns a fresh object: nothing hands out a reference into the index.
 */
function preferredIpa(ipa: DictionaryIpa[]): DictionaryIpa | undefined {
  for (const label of ipaLabels) {
    const match = ipa.find((item) => item.label === label);
    if (match) return { ...match };
  }
  return undefined;
}

/**
 * What the always-visible IPA slot needs, and only that.
 *
 * Not a projection of a `lookupDictionary` result, because of one case a
 * projection cannot serve: a phrase that is itself a headword but carries no
 * transcription. `lookupDictionary` returns `kind: 'exact'` and stops, so the
 * component matches were never computed. Probing the components here also makes
 * an inflected component resolve through to its base form's transcription.
 *
 * Every key probed below is already in `dictionaryLookupKeys(text)` or
 * `dictionaryLemmaKeys(text)`, so a sliced index answers identically to a whole
 * one. Adding a probe here without adding the key there would start missing
 * matches on a slice.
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
    const preferred = ipa === undefined ? undefined : preferredIpa(ipa);
    if (preferred) componentIpa.push({ query: component, ipa: preferred });
  }

  return { headwordIpa: [], componentIpa };
}

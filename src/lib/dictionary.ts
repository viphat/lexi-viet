import type {
  ActiveDictionary,
  DictionaryAttribution,
  DictionaryComponentMatch,
  DictionaryDocumentV1,
  DictionaryEntry,
  DictionaryImportResult,
  DictionaryLookupResult,
  DictionarySense,
  DictionarySource,
} from '../shared/dictionary';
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

  return {
    headword: value.headword,
    senses: senses as DictionarySense[],
    ...(value.inflections === undefined ? {} : { inflections: [...value.inflections] }),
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

export function lookupDictionary(index: ActiveDictionary, text: string): DictionaryLookupResult {
  const normalizedText = normalizeWordPhrase(text);
  const exactEntry = findEntry(index, normalizedText);
  if (exactEntry) {
    return {
      kind: 'exact',
      query: text,
      headword: exactEntry.headword,
      senses: exactEntry.senses,
    };
  }

  const components = text.trim().length === 0 ? [] : text.trim().split(/\s+/);
  if (components.length === 1) {
    const baseEntry = findInflectedEntry(index, normalizedText);
    if (baseEntry) {
      return {
        kind: 'base-form',
        query: text,
        headword: baseEntry.headword,
        senses: baseEntry.senses,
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
          senses: componentEntry.senses,
        });
        continue;
      }

      const baseEntry = findInflectedEntry(index, componentKey);
      if (baseEntry) {
        matches.push({
          kind: 'component-base-form',
          query: component,
          headword: baseEntry.headword,
          senses: baseEntry.senses,
        });
      }
    }

    if (matches.length > 0) {
      return { kind: 'component', query: text, matches };
    }
  }

  return { kind: 'none', query: text };
}

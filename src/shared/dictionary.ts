import type { EntryWordActionErrorCode } from './model';

export type DictionarySource = 'fvdp-default' | 'imported';

export interface DictionaryAttribution {
  name: string;
  attribution: string;
  license: string;
}

export interface DictionarySense {
  meanings: string[];
  partOfSpeech?: string;
}

export interface DictionaryEntry {
  headword: string;
  senses: DictionarySense[];
  inflections?: string[];
}

export interface DictionaryDocumentV1 {
  format: 'lexiviet.dictionary';
  version: 1;
  source: DictionaryAttribution;
  entries: DictionaryEntry[];
}

/**
 * Everything `DictionaryStatus` needs, and nothing that scales with the number
 * of entries. It is stored on its own so showing a headword count costs a
 * couple of hundred bytes instead of a read of the entire dictionary.
 */
export interface DictionaryMeta {
  format: 'lexiviet.dictionary';
  version: 1;
  source: DictionarySource;
  attribution: DictionaryAttribution;
  activatedAt: number;
  entryCount: number;
  /** Recorded with the data: a lookup must use the layout the data was written in. */
  shardCount: number;
}

/**
 * A dictionary split for storage. Every shard is present, empty ones included,
 * so writing a new dictionary cannot leave an old one's entries behind in a
 * bucket that would otherwise go untouched.
 */
export interface ShardedDictionary {
  meta: DictionaryMeta;
  headwordShards: Record<number, Record<string, DictionaryEntry>>;
  inflectionShards: Record<number, Record<string, string>>;
}

export interface ActiveDictionary {
  format: 'lexiviet.dictionary';
  version: 1;
  source: DictionarySource;
  attribution: DictionaryAttribution;
  activatedAt: number;
  entryCount: number;
  headwords: Record<string, DictionaryEntry>;
  inflections: Record<string, string>;
}

export type DictionaryImportErrorCode =
  | 'INVALID_JSON'
  | 'UNSUPPORTED_DOCUMENT'
  | 'INVALID_ENTRY'
  | 'DUPLICATE_KEY';

export type DictionaryImportResult =
  | { ok: true; document: DictionaryDocumentV1 }
  | { ok: false; code: DictionaryImportErrorCode };

export type DictionaryStatus =
  | { available: false }
  | {
      available: true;
      source: DictionarySource;
      attribution: DictionaryAttribution;
      activatedAt: number;
      entryCount: number;
    };

export interface DictionaryDirectMatch {
  kind: 'exact' | 'base-form';
  query: string;
  headword: string;
  senses: DictionarySense[];
}

export interface DictionaryComponentMatch {
  kind: 'component' | 'component-base-form';
  query: string;
  headword: string;
  senses: DictionarySense[];
}

export type DictionaryLookupResult =
  | DictionaryDirectMatch
  | { kind: 'component'; query: string; matches: DictionaryComponentMatch[] }
  | { kind: 'none'; query: string };

export type DictionaryRuntimeRequest =
  | { type: 'dictionary-status' }
  | { type: 'import-dictionary'; text: string }
  | { type: 'restore-default-dictionary' }
  | { type: 'lookup-dictionary'; entryId: string };

export type DictionaryImportRuntimeResult =
  | { ok: true; status: DictionaryStatus }
  | { ok: false; code: DictionaryImportErrorCode };

export type DictionaryDefaultRuntimeResult =
  | { ok: true; status: DictionaryStatus }
  | { ok: false; code: 'DEFAULT_UNAVAILABLE' };

export type DictionaryLookupRuntimeResult =
  | DictionaryLookupResult
  | {
      ok: false;
      code: 'DEFAULT_UNAVAILABLE' | EntryWordActionErrorCode;
    };

export type DictionaryRuntimeResult =
  | DictionaryStatus
  | DictionaryImportRuntimeResult
  | DictionaryDefaultRuntimeResult
  | DictionaryLookupRuntimeResult;

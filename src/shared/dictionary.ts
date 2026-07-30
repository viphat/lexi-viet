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
  | 'DUPLICATE_KEY'
  /**
   * The document parsed but could not be persisted. A real Kaikki conversion
   * builds a ~28MB index, so size is the likely cause even with
   * `unlimitedStorage` granted. Reported as a code rather than left to reject,
   * because a bare rejection reaches the UI as an uninterpretable catch-all.
   */
  | 'STORAGE_FAILED';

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

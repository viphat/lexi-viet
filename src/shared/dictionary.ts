import type { EntryWordActionErrorCode } from './model';

export type DictionarySource = 'fvdp-default' | 'imported';

export interface DictionaryAttribution {
  name: string;
  attribution: string;
  license: string;
}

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

export interface DictionarySense {
  meanings: string[];
  partOfSpeech?: string;
}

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
/**
 * One component word of a phrase and the single transcription its chip shows.
 *
 * Deliberately one `DictionaryIpa` rather than an array. A chip renders one
 * value and no region label — labelling every word of a five-word phrase repeats
 * a region that is almost always uniform — so an array would ship a
 * transcription nothing renders, and would leave the renderer indexing a
 * collection whose non-emptiness the type does not guarantee. `lookupIpa` picks
 * the one to show.
 */
export interface ComponentIpa {
  query: string;
  ipa: DictionaryIpa;
}

export type DictionaryLookupResult =
  | DictionaryDirectMatch
  | { kind: 'component'; query: string; matches: DictionaryComponentMatch[] }
  | { kind: 'none'; query: string };

export type DictionaryRuntimeRequest =
  | { type: 'dictionary-status' }
  | { type: 'import-dictionary'; text: string }
  | { type: 'restore-default-dictionary' }
  | { type: 'lookup-dictionary'; entryId: string }
  | { type: 'lookup-ipa'; entryId: string };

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

/**
 * Both arrays empty is a success with nothing to show, not a failure. The UI has
 * no use for the difference, and an automatic read that reports "no
 * transcription" as an error would put a banner on every selection.
 */
export type IpaLookupRuntimeResult =
  | { ok: true; headwordIpa: DictionaryIpa[]; componentIpa: ComponentIpa[] }
  | { ok: false; code: 'DEFAULT_UNAVAILABLE' | EntryWordActionErrorCode };

export type DictionaryRuntimeResult =
  | DictionaryStatus
  | DictionaryImportRuntimeResult
  | DictionaryDefaultRuntimeResult
  | DictionaryLookupRuntimeResult
  | IpaLookupRuntimeResult;

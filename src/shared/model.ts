import type { BackupRuntimeRequest } from './backup';
import type { DictionaryRuntimeRequest } from './dictionary';
import type {
  AiAnnotation,
  EnrichmentRuntimeRequest,
  GoogleTranslation,
} from './enrichment';
import type { Cloze, ReviewCard, ReviewRuntimeRequest } from './review';

export type Status = 'inbox' | 'archived';

export type CaptureKind = 'word' | 'sentence';

export interface Occurrence {
  sourceTitle: string;
  sourceUrl: string;
  sourceDomain: string;
  surrounding: string;
  capturedAt: number;
}

export interface WordEntry {
  kind: 'word';
  id: string;
  text: string;
  normalized: string;
  note: string;
  tags: string[];
  occurrences: Occurrence[];
  createdAt: number;
  updatedAt: number;
  status: Status;
  review?: ReviewCard;
  googleTranslation?: GoogleTranslation;
  aiAnnotation?: AiAnnotation;
}

export interface SentenceEntry {
  kind: 'sentence';
  id: string;
  text: string;
  note: string;
  tags: string[];
  source: Occurrence;
  createdAt: number;
  updatedAt: number;
  status: Status;
  clozes?: Cloze[];
  googleTranslation?: GoogleTranslation;
  aiAnnotation?: AiAnnotation;
}

export type Entry = WordEntry | SentenceEntry;

export interface RawCaptureSource {
  title: string;
  url: string;
  surrounding: string;
}

export interface CaptureInput {
  kind: CaptureKind;
  text: string;
  source: RawCaptureSource;
}

export type CaptureResult =
  | { ok: true; entry: Entry; duplicate: boolean }
  | { ok: false; code: 'EMPTY_SELECTION' | 'UNSUPPORTED_PAGE' };

export type PatchEntryInput = {
  id: string;
  note?: string;
  tags?: string[];
  status?: Status;
};

export type DeleteEntryResult =
  | { ok: true }
  | { ok: false; code: 'ENTRY_NOT_FOUND' };

export type LexiVietRequest =
  | { type: 'capture-active'; kind: CaptureKind }
  | { type: 'list-entries' }
  | { type: 'patch-entry'; input: PatchEntryInput }
  | { type: 'delete-entry'; entryId: string }
  | { type: 'open-dashboard' }
  | DictionaryRuntimeRequest
  | { type: 'play-pronunciation'; entryId: string }
  | ReviewRuntimeRequest
  | EnrichmentRuntimeRequest
  | BackupRuntimeRequest;

export type EntryWordActionErrorCode = 'ENTRY_NOT_FOUND' | 'ENTRY_NOT_WORD';

export type PronunciationResult =
  | { ok: true }
  | {
      ok: false;
      code: 'TTS_UNAVAILABLE' | 'TTS_FAILED' | EntryWordActionErrorCode;
    };

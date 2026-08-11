import type { AiSettings } from './enrichment';
import type { Entry } from './model';
import type { ReviewLogRecord, ReviewSettings } from './review';

export const backupFormat = 'lexiviet.backup';
export const backupVersion = 1;

/**
 * One read of the learner's own data. Assembled in `entry-store.ts` from four
 * NAMED getters, never by enumerating storage keys: the API key and the
 * dictionary are absent because nothing asked for them, which is what makes the
 * exclusion structural instead of a filter someone must remember to maintain.
 */
export interface BackupSnapshot {
  entries: Entry[];
  reviewLog: ReviewLogRecord[];
  reviewSettings: ReviewSettings;
  aiSettings: AiSettings;
  /**
   * Stamped by `entry-store.ts`, which is allowed to read the clock. It travels
   * with the snapshot so the dashboard never calls `Date.now()` — the clock is
   * read only in background-side code, and a filename stamp is not a reason to
   * break that.
   */
  exportedAt: number;
}

export interface BackupDocument {
  format: typeof backupFormat;
  version: typeof backupVersion;
  exportedAt: number;
  /** Informational for a human reading the file later. Never gates a restore. */
  appVersion: string;
  entries: Entry[];
  reviewLog: ReviewLogRecord[];
  reviewSettings: ReviewSettings;
  aiSettings: AiSettings;
}

/**
 * Per-field rather than one total so the panel can name what was lost.
 * "3 discarded" invites the learner to guess; "3 AI annotations discarded"
 * tells them what to request again.
 */
export interface DiscardCounts {
  review: number;
  clozes: number;
  googleTranslation: number;
  aiAnnotation: number;
  reviewSettings: number;
  aiSettings: number;
  reviewLogTrimmed: number;
  /** A review-log record present but malformed — dropped rather than kept. */
  reviewLogDropped: number;
}

export function emptyDiscardCounts(): DiscardCounts {
  return {
    review: 0,
    clozes: 0,
    googleTranslation: 0,
    aiAnnotation: 0,
    reviewSettings: 0,
    aiSettings: 0,
    reviewLogTrimmed: 0,
    reviewLogDropped: 0,
  };
}

export function totalDiscarded(counts: DiscardCounts): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

export type BackupParseErrorCode =
  | 'INVALID_JSON'
  | 'UNSUPPORTED_DOCUMENT'
  | 'INVALID_ENTRY'
  | 'DUPLICATE_ID';

/** Restore can additionally fail on the write. */
export type BackupErrorCode = BackupParseErrorCode | 'STORAGE_QUOTA_EXCEEDED';

/**
 * `EXPORT_EMPTY` and `EXPORT_TOO_LARGE` are deliberately absent: both are
 * decided in the dashboard or the ZIP writer before any request is sent, so
 * they never cross the runtime boundary.
 */
export type ExportErrorCode = 'EXPORT_EMPTY' | 'EXPORT_TOO_LARGE';

export type BackupParseResult =
  | { ok: true; document: BackupDocument; discarded: DiscardCounts }
  | { ok: false; code: BackupParseErrorCode };

export type RestoreBackupResult =
  | { ok: true; entries: number; discarded: DiscardCounts }
  | { ok: false; code: BackupErrorCode };

export type BackupRuntimeRequest =
  | { type: 'export-snapshot' }
  | { type: 'restore-backup'; text: string };

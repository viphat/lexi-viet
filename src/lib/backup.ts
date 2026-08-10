import {
  backupFormat,
  backupVersion,
  emptyDiscardCounts,
  type BackupDocument,
  type BackupParseResult,
  type BackupSnapshot,
  type DiscardCounts,
} from '../shared/backup';
import { defaultAiSettings, findProvider, type AiSettings } from '../shared/enrichment';
import type { Entry, Occurrence, Status } from '../shared/model';
import {
  defaultReviewSettings,
  maxDailyNewLimit,
  minDailyNewLimit,
  reviewGrades,
  reviewLogLimit,
  type CardState,
  type ReviewLogRecord,
  type ReviewSettings,
} from '../shared/review';

export function buildBackupDocument(
  snapshot: BackupSnapshot,
  appVersion: string,
): BackupDocument {
  return {
    format: backupFormat,
    version: backupVersion,
    exportedAt: snapshot.exportedAt,
    appVersion,
    entries: snapshot.entries,
    reviewLog: snapshot.reviewLog,
    reviewSettings: snapshot.reviewSettings,
    aiSettings: snapshot.aiSettings,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isStatus(value: unknown): value is Status {
  return value === 'inbox' || value === 'archived';
}

const cardStates: CardState[] = ['new', 'learning', 'review', 'relearning'];

function isCardState(value: unknown): value is CardState {
  return cardStates.includes(value as CardState);
}

function parseOccurrence(value: unknown): Occurrence | undefined {
  if (!isRecord(value)) return undefined;
  const { sourceTitle, sourceUrl, sourceDomain, surrounding, capturedAt } = value;

  if (
    typeof sourceTitle !== 'string' || typeof sourceUrl !== 'string'
    || typeof sourceDomain !== 'string' || typeof surrounding !== 'string'
    || !isFiniteNumber(capturedAt)
  ) {
    return undefined;
  }

  return { sourceTitle, sourceUrl, sourceDomain, surrounding, capturedAt };
}

/**
 * The fields every entry must have to be an entry at all. A failure here
 * rejects the whole file, because a record missing its text or id is not
 * salvageable — unlike an annotation, which Task 4 drops individually.
 */
interface RequiredEntryFields {
  id: string;
  text: string;
  note: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  status: Status;
}

function parseRequiredFields(value: Record<string, unknown>): RequiredEntryFields | undefined {
  const { id, text, note, tags, createdAt, updatedAt, status } = value;

  if (
    typeof id !== 'string' || id === ''
    || typeof text !== 'string' || text === ''
    || typeof note !== 'string'
    || !isStringArray(tags)
    || !isFiniteNumber(createdAt)
    || !isFiniteNumber(updatedAt)
    || !isStatus(status)
  ) {
    return undefined;
  }

  return { id, text, note, tags, createdAt, updatedAt, status };
}

/**
 * Returns the entry with every optional annotation stripped. Task 4 replaces
 * this with a version that salvages the valid ones and counts the rest.
 */
function parseEntry(value: unknown, _discarded: DiscardCounts): Entry | undefined {
  if (!isRecord(value)) return undefined;
  const required = parseRequiredFields(value);
  if (!required) return undefined;

  if (value.kind === 'word') {
    if (!Array.isArray(value.occurrences)) return undefined;
    const occurrences = value.occurrences.map(parseOccurrence);
    if (occurrences.some((occurrence) => occurrence === undefined)) return undefined;
    const normalized = typeof value.normalized === 'string' ? value.normalized : undefined;
    if (normalized === undefined) return undefined;

    return {
      kind: 'word',
      ...required,
      normalized,
      occurrences: occurrences as Occurrence[],
    };
  }

  if (value.kind === 'sentence') {
    const source = parseOccurrence(value.source);
    if (!source) return undefined;

    return { kind: 'sentence', ...required, source };
  }

  return undefined;
}

function parseReviewLog(value: unknown, discarded: DiscardCounts): ReviewLogRecord[] {
  if (!Array.isArray(value)) return [];

  const records = value.filter((record): record is ReviewLogRecord => {
    if (!isRecord(record)) return false;
    return typeof record.entryId === 'string'
      && (record.cardKind === 'word' || record.cardKind === 'cloze')
      && reviewGrades.includes(record.grade as ReviewLogRecord['grade'])
      && isFiniteNumber(record.reviewedAt)
      && isCardState(record.previousState)
      && isFiniteNumber(record.elapsedDays)
      && isFiniteNumber(record.scheduledDays)
      && (record.clozeId === undefined || typeof record.clozeId === 'string');
  });

  if (records.length <= reviewLogLimit) return records;

  // The store enforces this bound on every write, so trimming here matches what
  // storage would end up holding anyway.
  discarded.reviewLogTrimmed = records.length - reviewLogLimit;
  return records.slice(records.length - reviewLogLimit);
}

function parseReviewSettings(value: unknown, discarded: DiscardCounts): ReviewSettings {
  if (
    isRecord(value)
    && Number.isInteger(value.dailyNewLimit)
    && (value.dailyNewLimit as number) >= minDailyNewLimit
    && (value.dailyNewLimit as number) <= maxDailyNewLimit
  ) {
    return { dailyNewLimit: value.dailyNewLimit as number };
  }

  discarded.reviewSettings = 1;
  return { ...defaultReviewSettings };
}

function parseAiSettings(value: unknown, discarded: DiscardCounts): AiSettings {
  if (
    isRecord(value)
    && typeof value.provider === 'string'
    && findProvider(value.provider) !== undefined
    && typeof value.model === 'string'
    && value.model.trim() !== ''
  ) {
    return { provider: findProvider(value.provider)!.id, model: value.model };
  }

  discarded.aiSettings = 1;
  return defaultAiSettings();
}

export function parseBackupDocument(text: string): BackupParseResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, code: 'INVALID_JSON' };
  }

  if (!isRecord(value) || value.format !== backupFormat || value.version !== backupVersion) {
    return { ok: false, code: 'UNSUPPORTED_DOCUMENT' };
  }

  if (!Array.isArray(value.entries)) return { ok: false, code: 'INVALID_ENTRY' };

  const discarded = emptyDiscardCounts();
  const entries = value.entries.map((entry) => parseEntry(entry, discarded));
  if (entries.some((entry) => entry === undefined)) {
    return { ok: false, code: 'INVALID_ENTRY' };
  }

  const validEntries = entries as Entry[];
  if (new Set(validEntries.map((entry) => entry.id)).size !== validEntries.length) {
    return { ok: false, code: 'DUPLICATE_ID' };
  }

  return {
    ok: true,
    discarded,
    document: {
      format: backupFormat,
      version: backupVersion,
      exportedAt: isFiniteNumber(value.exportedAt) ? value.exportedAt : 0,
      appVersion: typeof value.appVersion === 'string' ? value.appVersion : 'unknown',
      entries: validEntries,
      reviewLog: parseReviewLog(value.reviewLog, discarded),
      reviewSettings: parseReviewSettings(value.reviewSettings, discarded),
      aiSettings: parseAiSettings(value.aiSettings, discarded),
    },
  };
}

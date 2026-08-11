import {
  backupFormat,
  backupVersion,
  emptyDiscardCounts,
  type BackupDocument,
  type BackupParseResult,
  type BackupSnapshot,
  type DiscardCounts,
} from '../shared/backup';
import {
  defaultAiSettings,
  findProvider,
  type AiAnnotation,
  type AiInsight,
  type AiSettings,
  type GoogleTranslation,
} from '../shared/enrichment';
import type { Entry, Occurrence, Status } from '../shared/model';
import {
  defaultReviewSettings,
  maxDailyNewLimit,
  minDailyNewLimit,
  reviewGrades,
  reviewLogLimit,
  type CardState,
  type Cloze,
  type ReviewCard,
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

function parseReviewCard(value: unknown): ReviewCard | undefined {
  if (!isRecord(value)) return undefined;
  if (!isCardState(value.state)) return undefined;

  const numeric = [
    'due', 'stability', 'difficulty', 'elapsedDays',
    'scheduledDays', 'learningSteps', 'reps', 'lapses',
  ] as const;
  if (numeric.some((field) => !isFiniteNumber(value[field]))) return undefined;
  if (value.lastReview !== undefined && !isFiniteNumber(value.lastReview)) return undefined;

  return {
    state: value.state,
    due: value.due as number,
    stability: value.stability as number,
    difficulty: value.difficulty as number,
    elapsedDays: value.elapsedDays as number,
    scheduledDays: value.scheduledDays as number,
    learningSteps: value.learningSteps as number,
    reps: value.reps as number,
    lapses: value.lapses as number,
    ...(value.lastReview === undefined ? {} : { lastReview: value.lastReview as number }),
  };
}

function parseCloze(value: unknown): Cloze | undefined {
  if (!isRecord(value)) return undefined;
  const review = parseReviewCard(value.review);

  if (
    typeof value.id !== 'string' || value.id === ''
    || !Number.isInteger(value.tokenStart) || !Number.isInteger(value.tokenEnd)
    || (value.tokenStart as number) < 0
    || (value.tokenStart as number) >= (value.tokenEnd as number)
    || !isFiniteNumber(value.createdAt)
    || !review
  ) {
    return undefined;
  }

  return {
    id: value.id,
    tokenStart: value.tokenStart as number,
    tokenEnd: value.tokenEnd as number,
    createdAt: value.createdAt,
    review,
  };
}

function parseGoogleTranslation(value: unknown): GoogleTranslation | undefined {
  if (!isRecord(value)) return undefined;
  const { text, detectedSourceLanguage, requestedAt } = value;

  if (
    typeof text !== 'string' || text === ''
    || typeof detectedSourceLanguage !== 'string'
    || !isFiniteNumber(requestedAt)
  ) {
    return undefined;
  }

  return { text, detectedSourceLanguage, requestedAt };
}

/** Absent rather than `''` when empty, matching how `ai.ts` writes it. */
function parseInsight(value: unknown): AiInsight | undefined {
  if (!isRecord(value)) return undefined;
  const strings = ['meaning', 'partOfSpeech', 'usage', 'example', 'exampleTranslation'] as const;
  if (strings.some((field) => typeof value[field] !== 'string')) return undefined;
  if (value.ipa !== undefined && typeof value.ipa !== 'string') return undefined;

  return {
    meaning: value.meaning as string,
    partOfSpeech: value.partOfSpeech as string,
    usage: value.usage as string,
    example: value.example as string,
    exampleTranslation: value.exampleTranslation as string,
    ...(value.ipa === undefined ? {} : { ipa: value.ipa as string }),
  };
}

function parseAiAnnotation(value: unknown): AiAnnotation | undefined {
  if (!isRecord(value)) return undefined;
  const { translation, insight, rawText, provider, model, requestedAt } = value;

  if (
    typeof translation !== 'string'
    || typeof rawText !== 'string'
    || typeof provider !== 'string' || findProvider(provider) === undefined
    || typeof model !== 'string'
    || !isFiniteNumber(requestedAt)
  ) {
    return undefined;
  }

  // `insight: null` is valid and load-bearing: the reply was not JSON and
  // `rawText` holds it. Rejecting it would discard the translation as well.
  const parsedInsight = insight === null ? null : parseInsight(insight);
  if (parsedInsight === undefined) return undefined;

  return {
    translation,
    insight: parsedInsight,
    rawText,
    provider: findProvider(provider)!.id,
    model,
    requestedAt,
  };
}

/** Present but malformed is a discard; absent is not. */
function salvage<T>(
  raw: unknown,
  parse: (value: unknown) => T | undefined,
  onDiscard: () => void,
): T | undefined {
  if (raw === undefined) return undefined;
  const parsed = parse(raw);
  if (parsed === undefined) onDiscard();
  return parsed;
}

/**
 * Required fields reject the file; optional annotations are dropped from the
 * single entry that carried one and counted. That asymmetry is the phase
 * design's rule: a record missing its text is not an entry, while a corrupt
 * translation is an entry that has simply lost an annotation.
 */
function parseEntry(value: unknown, discarded: DiscardCounts): Entry | undefined {
  if (!isRecord(value)) return undefined;
  const required = parseRequiredFields(value);
  if (!required) return undefined;

  const googleTranslation = salvage(
    value.googleTranslation, parseGoogleTranslation,
    () => { discarded.googleTranslation += 1; },
  );
  const aiAnnotation = salvage(
    value.aiAnnotation, parseAiAnnotation,
    () => { discarded.aiAnnotation += 1; },
  );
  const annotations = {
    ...(googleTranslation === undefined ? {} : { googleTranslation }),
    ...(aiAnnotation === undefined ? {} : { aiAnnotation }),
  };

  if (value.kind === 'word') {
    if (!Array.isArray(value.occurrences)) return undefined;
    const occurrences = value.occurrences.map(parseOccurrence);
    if (occurrences.some((occurrence) => occurrence === undefined)) return undefined;

    const review = salvage(
      value.review, parseReviewCard, () => { discarded.review += 1; },
    );

    // `WordEntry.normalized` is still required by src/shared/model.ts (that
    // field's removal is a later task); the parser intentionally no longer
    // produces it, so the object is cast rather than widening the type here.
    return {
      kind: 'word',
      ...required,
      occurrences: occurrences as Occurrence[],
      ...(review === undefined ? {} : { review }),
      ...annotations,
    } as Entry;
  }

  if (value.kind === 'sentence') {
    const source = parseOccurrence(value.source);
    if (!source) return undefined;

    let clozes: Cloze[] | undefined;
    if (Array.isArray(value.clozes)) {
      const parsed = value.clozes.map(parseCloze);
      discarded.clozes += parsed.filter((cloze) => cloze === undefined).length;
      clozes = parsed.filter((cloze): cloze is Cloze => cloze !== undefined);
    } else if (value.clozes !== undefined) {
      discarded.clozes += 1;
    }

    return {
      kind: 'sentence',
      ...required,
      source,
      ...(clozes === undefined ? {} : { clozes }),
      ...annotations,
    };
  }

  return undefined;
}

function isReviewLogRecord(record: unknown): record is ReviewLogRecord {
  if (!isRecord(record)) return false;
  return typeof record.entryId === 'string'
    && (record.cardKind === 'word' || record.cardKind === 'cloze')
    && reviewGrades.includes(record.grade as ReviewLogRecord['grade'])
    && isFiniteNumber(record.reviewedAt)
    && isCardState(record.previousState)
    && isFiniteNumber(record.elapsedDays)
    && isFiniteNumber(record.scheduledDays)
    && (record.clozeId === undefined || typeof record.clozeId === 'string');
}

/**
 * Every discard is counted and reported — a malformed review-log record is no
 * exception. Silently filtering it out would teach the learner to trust a
 * file that had already lost part of their review history.
 */
function parseReviewLog(value: unknown, discarded: DiscardCounts): ReviewLogRecord[] {
  if (!Array.isArray(value)) return [];

  const records = value.filter(isReviewLogRecord);
  discarded.reviewLogDropped = value.length - records.length;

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

  // Present but malformed is a discard; absent is not — a minimal hand-written
  // backup with no reviewSettings block at all never had settings to lose.
  if (value !== undefined) discarded.reviewSettings = 1;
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

  // Present but malformed is a discard; absent is not — same rule as settings.
  if (value !== undefined) discarded.aiSettings = 1;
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

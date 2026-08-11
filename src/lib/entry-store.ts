import { browser } from 'wxt/browser';
import type {
  ActiveDictionary,
  DictionaryDefaultRuntimeResult,
  DictionaryEntry,
  DictionaryImportRuntimeResult,
  DictionaryMeta,
  DictionaryStatus,
  ShardedDictionary,
} from '../shared/dictionary';
import type { BackupDocument, BackupSnapshot } from '../shared/backup';
import type { DeleteEntryResult, Entry, PatchEntryInput } from '../shared/model';
import {
  defaultReviewSettings,
  maxDailyNewLimit,
  minDailyNewLimit,
  reviewLogLimit,
  type Cloze,
  type ClozeMutationResult,
  type GradeCardResult,
  type ReviewGrade,
  type ReviewLogRecord,
  type ReviewSettings,
  type ReviewSettingsResult,
  type CardState,
  type ReviewCard,
} from '../shared/review';
import {
  defaultAiSettings,
  findProvider,
  type AiAnnotateResult,
  type AiAnnotation,
  type AiSettings,
  type ClearEnrichmentResult,
  type EnrichmentSlot,
  type GoogleTranslation,
  type TranslateEntryResult,
} from '../shared/enrichment';
import { buildCloze, validateClozeRange } from './cloze';
import { ensureReviewCard, gradeCard } from './srs';
import { loadDefaultDictionary } from './default-dictionary';
import {
  buildDictionaryIndex,
  dictionaryLookupKeys,
  dictionaryShardOf,
  parseDictionaryDocument,
  shardDictionaryIndex,
} from './dictionary';
import { lemmaCandidates } from './lemma';

const entriesKey = 'entries';
/** Pre-shard layout. Read once to migrate it, then removed. */
const activeDictionaryKey = 'activeDictionary';
const dictionaryMetaKey = 'dictionaryMeta';
const reviewLogKey = 'reviewLog';
const reviewSettingsKey = 'reviewSettings';
const aiSettingsKey = 'aiSettings';
const aiCredentialKey = 'aiCredential';
let tail: Promise<unknown> = Promise.resolve();

/**
 * Raised when `storage.local` is at its quota. Chrome refuses EVERY write past
 * that point, so a full store makes a forty-byte credential fail exactly like a
 * multi-megabyte dictionary. It is its own type so callers can name the real
 * cause instead of reporting the generic failure that a dead service worker,
 * a closed port, and a genuine bug all produce.
 */
export class StorageQuotaExceededError extends Error {
  constructor(cause: unknown) {
    super('storage.local is at its quota', { cause });
    this.name = 'StorageQuotaExceededError';
  }
}

// Chrome words this 'Resource::kQuotaBytes quota exceeded' and Firefox 'QuotaExceededError',
// neither of which is a stable code, so the shared substring is what there is to match on.
function isQuotaFailure(error: unknown): boolean {
  return error instanceof Error && /quota/i.test(error.message);
}

/** The single write path into `storage.local`, so no caller can skip the check. */
async function setLocal(items: Record<string, unknown>): Promise<void> {
  try {
    await browser.storage.local.set(items);
  } catch (error) {
    if (isQuotaFailure(error)) throw new StorageQuotaExceededError(error);
    throw error;
  }
}

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = tail.then(operation, operation);
  tail = result.then(() => undefined, () => undefined);
  return result;
}

export async function listEntries(): Promise<Entry[]> {
  return ((await browser.storage.local.get(entriesKey))[entriesKey] ?? []) as Entry[];
}

export async function getEntry(id: string): Promise<Entry | undefined> {
  return (await listEntries()).find((entry) => entry.id === id);
}

export function mutateEntries<T>(
  mutator: (entries: Entry[]) => T | Promise<T>,
): Promise<T> {
  return enqueue(async () => {
    const entries = await listEntries();
    const result = await mutator(entries);
    await setLocal({ [entriesKey]: entries });
    return result;
  });
}

function mutateEntriesConditionally<T>(
  mutator: (entries: Entry[]) => { commit: boolean; result: T },
): Promise<T> {
  return enqueue(async () => {
    const entries = await listEntries();
    const { commit, result } = mutator(entries);
    if (commit) await setLocal({ [entriesKey]: entries });
    return result;
  });
}

export function patchEntry(input: PatchEntryInput): Promise<Entry | null> {
  return mutateEntries((entries) => {
    const entry = entries.find(({ id }) => id === input.id);
    if (!entry) return null;

    if (input.note !== undefined) entry.note = input.note;
    if (input.tags !== undefined) {
      entry.tags = [...new Set(input.tags.map((tag) => tag.trim()).filter(Boolean))];
    }
    if (input.status !== undefined) entry.status = input.status;
    entry.updatedAt = Date.now();
    return entry;
  });
}

/**
 * Permanently removes one saved entry. The entry owns its word review card or
 * sentence clozes, so removing the parent removes that nested state as well.
 * Historical review-log records are deliberately retained as activity history.
 */
export function deleteEntry(entryId: string): Promise<DeleteEntryResult> {
  return mutateEntriesConditionally<DeleteEntryResult>((entries) => {
    const index = entries.findIndex(({ id }) => id === entryId);
    if (index === -1) {
      return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };
    }

    entries.splice(index, 1);
    return { commit: true, result: { ok: true } };
  });
}

const headwordShardKey = (shard: number) => `dictionaryShard:h:${shard}`;
const inflectionShardKey = (shard: number) => `dictionaryShard:i:${shard}`;

function dictionaryStatus(meta: DictionaryMeta | undefined): DictionaryStatus {
  if (!meta) return { available: false };

  const { source, attribution, activatedAt, entryCount } = meta;
  return { available: true, source, attribution, activatedAt, entryCount };
}

async function readMeta(): Promise<DictionaryMeta | undefined> {
  return (await browser.storage.local.get(dictionaryMetaKey))[dictionaryMetaKey] as
    | DictionaryMeta
    | undefined;
}

/**
 * A shard comes back from storage as an ordinary object, so `shard.__proto__`
 * would answer with Object.prototype for a headword a learner can legitimately
 * look up. Every read of shard contents goes through here.
 */
function ownValue<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

async function readShard<T>(key: string): Promise<Record<string, T>> {
  return ((await browser.storage.local.get(key))[key] ?? {}) as Record<string, T>;
}

/**
 * Writes the metadata last. A reader treats the metadata as the record that a
 * dictionary exists, so until every shard is down there is nothing to find —
 * an interrupted write leaves no half-readable dictionary behind.
 */
async function writeSharded(sharded: ShardedDictionary): Promise<void> {
  const items: Record<string, unknown> = {};
  for (let shard = 0; shard < sharded.meta.shardCount; shard += 1) {
    items[headwordShardKey(shard)] = sharded.headwordShards[shard];
    items[inflectionShardKey(shard)] = sharded.inflectionShards[shard];
  }

  await setLocal(items);
  await setLocal({ [dictionaryMetaKey]: sharded.meta });
}

/**
 * Rewrites a dictionary stored under the single pre-shard key, which held every
 * headword and inflection in one value and had to be deserialized in full for
 * any lookup — the same value that could fill `storage.local` and block every
 * other write. The old key is removed only after the shards are safely down, so
 * a failed rewrite is retried on the next read rather than losing the data.
 */
async function migrateLegacyDictionary(): Promise<DictionaryMeta | undefined> {
  const legacy = (await browser.storage.local.get(activeDictionaryKey))[activeDictionaryKey] as
    | ActiveDictionary
    | undefined;
  if (!legacy) return undefined;

  const sharded = shardDictionaryIndex(legacy);
  await writeSharded(sharded);
  await browser.storage.local.remove(activeDictionaryKey);
  return sharded.meta;
}

/**
 * The one entry point that guarantees callers see the sharded layout, whichever
 * layout the data was last written in.
 */
function currentMeta(): Promise<DictionaryMeta | undefined> {
  return enqueue(async () => await readMeta() ?? await migrateLegacyDictionary());
}

export function getDictionaryStatus(): Promise<DictionaryStatus> {
  return currentMeta().then(dictionaryStatus);
}

/**
 * The shards `text` could possibly match, assembled into the same shape as a
 * whole index so `lookupDictionary` runs against it unchanged. Two rounds of
 * reads because an inflection and the headword it resolves to are independent
 * keys, and nothing says they share a shard. The second round also fetches
 * derived bare-form candidates, but only for keys the first round left
 * unresolved — a surface-form hit must not pay for the fallback.
 */
export async function readDictionarySlice(
  text: string,
): Promise<ActiveDictionary | undefined> {
  const meta = await currentMeta();
  if (!meta) return undefined;

  const keys = dictionaryLookupKeys(text);
  // Null-prototype, matching the whole index: assigning a '__proto__' headword
  // into a plain object would set the object's prototype, not an entry.
  const headwords = Object.create(null) as Record<string, DictionaryEntry>;
  const inflections = Object.create(null) as Record<string, string>;

  const shards = [...new Set(keys.map(dictionaryShardOf))];
  const [headwordShards, inflectionShards] = await Promise.all([
    Promise.all(shards.map((shard) => readShard<DictionaryEntry>(headwordShardKey(shard)))),
    Promise.all(shards.map((shard) => readShard<string>(inflectionShardKey(shard)))),
  ]);

  for (const key of keys) {
    const position = shards.indexOf(dictionaryShardOf(key));
    const entry = ownValue(headwordShards[position], key);
    if (entry) headwords[key] = entry;

    const headwordKey = ownValue(inflectionShards[position], key);
    if (headwordKey !== undefined) inflections[key] = headwordKey;
  }

  // Both inputs to the second round are known once the first returns, so the
  // candidate reads join the round that already resolves inflection targets
  // rather than adding a third. The round-trip count is unchanged; only its
  // width grows, and only for keys the first round failed to resolve.
  const unmatched = keys.filter((key) =>
    ownValue(headwords, key) === undefined && ownValue(inflections, key) === undefined);
  const derived = [...new Set(unmatched.flatMap((key) => lemmaCandidates(key)))];
  const inflectionTargets = [...new Set(Object.values(inflections))];

  const pending = [...new Set([...inflectionTargets, ...derived])]
    .filter((key) => ownValue(headwords, key) === undefined);
  const resolved = await Promise.all(pending.map(async (key) => [
    key,
    ownValue(await readShard<DictionaryEntry>(headwordShardKey(dictionaryShardOf(key))), key),
  ] as const));
  for (const [key, entry] of resolved) {
    if (entry) headwords[key] = entry;
  }

  const { shardCount, ...rest } = meta;
  return { ...rest, headwords, inflections };
}

function storeDictionary(
  index: ActiveDictionary,
): Promise<{ ok: true; status: DictionaryStatus }> {
  return enqueue(async () => {
    const sharded = shardDictionaryIndex(index);
    await writeSharded(sharded);
    await browser.storage.local.remove(activeDictionaryKey);
    return { ok: true, status: dictionaryStatus(sharded.meta) };
  });
}

export function importDictionary(text: string): Promise<DictionaryImportRuntimeResult> {
  const parsed = parseDictionaryDocument(text);
  if (!parsed.ok) return Promise.resolve(parsed);

  return storeDictionary(buildDictionaryIndex(parsed.document, 'imported', Date.now()));
}

export async function ensureDefaultDictionary(): Promise<DictionaryDefaultRuntimeResult> {
  const existing = await currentMeta();
  if (existing) return { ok: true, status: dictionaryStatus(existing) };

  const loaded = await loadDefaultDictionary();
  if (!loaded.ok) return loaded;

  return storeDictionary(loaded.dictionary);
}

export async function restoreDefaultDictionary(): Promise<DictionaryDefaultRuntimeResult> {
  const loaded = await loadDefaultDictionary();
  if (!loaded.ok) return loaded;

  return storeDictionary(loaded.dictionary);
}

export async function listReviewLog(): Promise<ReviewLogRecord[]> {
  const stored = (await browser.storage.local.get(reviewLogKey))[reviewLogKey];
  return Array.isArray(stored) ? stored as ReviewLogRecord[] : [];
}

function isValidLimit(value: unknown): value is number {
  return Number.isInteger(value)
    && (value as number) >= minDailyNewLimit
    && (value as number) <= maxDailyNewLimit;
}

export async function getReviewSettings(): Promise<ReviewSettings> {
  const stored = (await browser.storage.local.get(reviewSettingsKey))[reviewSettingsKey] as
    | Partial<ReviewSettings>
    | undefined;
  const limit = stored?.dailyNewLimit;
  // A copy, never the shared `defaultReviewSettings` object: a caller that
  // mutates what it is handed must not corrupt the default for later callers.
  return isValidLimit(limit) ? { dailyNewLimit: limit } : { ...defaultReviewSettings };
}

export function saveReviewSettings(dailyNewLimit: number): Promise<ReviewSettingsResult> {
  if (!isValidLimit(dailyNewLimit)) {
    return Promise.resolve({ ok: false, code: 'INVALID_SETTING' });
  }

  return enqueue(async () => {
    const settings: ReviewSettings = { dailyNewLimit };
    await setLocal({ [reviewSettingsKey]: settings });
    return { ok: true, settings };
  });
}

// None of the three review writes below — `addCloze`, `removeCloze`, and
// `gradeEntryCard` — touches `entry.updatedAt`. That is required, not
// forgotten: the Phase 3 design holds notes, tags, timestamps, and occurrences
// unchanged by any review operation, so grading a card cannot reorder a
// recently-edited view. `patchEntry` remains the only writer of `updatedAt`.
// The consequence to know: adding or deleting a cloze will not surface its
// sentence in any list that sorts on `updatedAt`.
export function addCloze(
  entryId: string,
  tokenStart: number,
  tokenEnd: number,
): Promise<ClozeMutationResult> {
  return mutateEntriesConditionally<ClozeMutationResult>((entries) => {
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };
    if (entry.kind !== 'sentence') {
      return { commit: false, result: { ok: false, code: 'ENTRY_NOT_SENTENCE' } };
    }

    const validation = validateClozeRange(entry, tokenStart, tokenEnd);
    if (!validation.ok) return { commit: false, result: validation };

    const clozes: Cloze[] = [
      ...(entry.clozes ?? []),
      buildCloze(tokenStart, tokenEnd, Date.now()),
    ];
    entry.clozes = clozes;
    return { commit: true, result: { ok: true, clozes } };
  });
}

export function removeCloze(entryId: string, clozeId: string): Promise<ClozeMutationResult> {
  return mutateEntriesConditionally<ClozeMutationResult>((entries) => {
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };
    if (entry.kind !== 'sentence') {
      return { commit: false, result: { ok: false, code: 'ENTRY_NOT_SENTENCE' } };
    }

    const clozes = (entry.clozes ?? []).filter((cloze) => cloze.id !== clozeId);
    if (clozes.length === (entry.clozes ?? []).length) {
      return { commit: false, result: { ok: false, code: 'CLOZE_NOT_FOUND' } };
    }

    entry.clozes = clozes;
    return { commit: true, result: { ok: true, clozes } };
  });
}

export function gradeEntryCard(
  entryId: string,
  clozeId: string | undefined,
  grade: ReviewGrade,
): Promise<GradeCardResult> {
  return enqueue(async () => {
    const entries = await listEntries();
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { ok: false, code: 'ENTRY_NOT_FOUND' };

    const now = Date.now();
    let previousState: CardState;
    let graded: ReviewCard;

    if (clozeId === undefined) {
      if (entry.kind !== 'word') return { ok: false, code: 'ENTRY_NOT_WORD' };

      const previous = ensureReviewCard(entry.review, now);
      previousState = previous.state;
      graded = gradeCard(previous, grade, now);
      entry.review = graded;
    } else {
      if (entry.kind !== 'sentence') return { ok: false, code: 'ENTRY_NOT_SENTENCE' };

      const cloze = entry.clozes?.find(({ id }) => id === clozeId);
      if (!cloze) return { ok: false, code: 'CLOZE_NOT_FOUND' };

      const previous = ensureReviewCard(cloze.review, now);
      previousState = previous.state;
      graded = gradeCard(previous, grade, now);
      cloze.review = graded;
    }

    const record: ReviewLogRecord = {
      entryId,
      ...(clozeId === undefined ? {} : { clozeId }),
      cardKind: clozeId === undefined ? 'word' : 'cloze',
      grade,
      reviewedAt: now,
      previousState,
      elapsedDays: graded.elapsedDays,
      scheduledDays: graded.scheduledDays,
    };
    const log = [...(await listReviewLog()), record].slice(-reviewLogLimit);

    // One `set` for both keys, so a rejection — a quota failure with a large
    // imported dictionary is the realistic one — aborts the whole grade. There
    // is no state where a card advanced without its log record; the caller sees
    // the rejection and the learner is told the grade could not be saved.
    await setLocal({ [entriesKey]: entries, [reviewLogKey]: log });
    return { ok: true, card: graded };
  });
}

// Phase 4 enrichment. Like the Phase 3 review writes, none of these touches
// `entry.updatedAt`: `patchEntry` remains its only writer, so translating an
// entry cannot reorder a recently-edited view.

/**
 * One read that both authorizes the request and returns what the prompt needs.
 *
 * The background calls this BEFORE the network request, so an occupied slot or
 * a deleted entry costs nothing. The write functions below repeat the occupancy
 * check inside the serialized queue, which is the authoritative one.
 */
export async function readEnrichmentTarget(
  entryId: string,
  slot: EnrichmentSlot,
): Promise<
  | { ok: true; text: string; context: string }
  | { ok: false; code: 'ENTRY_NOT_FOUND' | 'SLOT_OCCUPIED' }
> {
  const entry = await getEntry(entryId);
  if (!entry) return { ok: false, code: 'ENTRY_NOT_FOUND' };

  const occupied = slot === 'google' ? entry.googleTranslation : entry.aiAnnotation;
  if (occupied) return { ok: false, code: 'SLOT_OCCUPIED' };

  return {
    ok: true,
    text: entry.text,
    context: entry.kind === 'word'
      ? entry.occurrences[0]?.surrounding ?? ''
      : entry.source.surrounding,
  };
}

export function writeGoogleTranslation(
  entryId: string,
  translation: GoogleTranslation,
): Promise<TranslateEntryResult> {
  return mutateEntriesConditionally<TranslateEntryResult>((entries) => {
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };
    if (entry.googleTranslation) {
      return { commit: false, result: { ok: false, code: 'SLOT_OCCUPIED' } };
    }

    entry.googleTranslation = translation;
    return { commit: true, result: { ok: true, translation } };
  });
}

export function writeAiAnnotation(
  entryId: string,
  annotation: AiAnnotation,
): Promise<AiAnnotateResult> {
  return mutateEntriesConditionally<AiAnnotateResult>((entries) => {
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };
    if (entry.aiAnnotation) {
      return { commit: false, result: { ok: false, code: 'SLOT_OCCUPIED' } };
    }

    entry.aiAnnotation = annotation;
    return { commit: true, result: { ok: true, annotation } };
  });
}

export function clearEnrichment(
  entryId: string,
  slot: EnrichmentSlot,
): Promise<ClearEnrichmentResult> {
  return mutateEntriesConditionally<ClearEnrichmentResult>((entries) => {
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };

    const present = slot === 'google' ? entry.googleTranslation : entry.aiAnnotation;
    if (!present) return { commit: false, result: { ok: false, code: 'SLOT_EMPTY' } };

    if (slot === 'google') delete entry.googleTranslation;
    else delete entry.aiAnnotation;

    return { commit: true, result: { ok: true } };
  });
}

function isAiSettings(value: unknown): value is AiSettings {
  if (typeof value !== 'object' || value === null) return false;

  const candidate = value as AiSettings;
  return Boolean(findProvider(candidate.provider))
    && typeof candidate.model === 'string'
    && candidate.model.trim().length > 0;
}

export async function getAiSettings(): Promise<AiSettings> {
  const stored = (await browser.storage.local.get(aiSettingsKey))[aiSettingsKey];
  // A copy, never the stored object and never a shared default: a caller that
  // mutates what it is handed must not corrupt later reads.
  return isAiSettings(stored) ? { ...stored } : defaultAiSettings();
}

export function saveAiSettings(
  provider: string,
  model: string,
): Promise<AiSettings | null> {
  const descriptor = findProvider(provider);
  const trimmed = model.trim();
  if (!descriptor || !trimmed) return Promise.resolve(null);

  return enqueue(async () => {
    const settings: AiSettings = { provider: descriptor.id, model: trimmed };
    await setLocal({ [aiSettingsKey]: settings });
    return settings;
  });
}

// The credential lives under its own storage key so Phase 5 backup and Phase 6
// sync can exclude it by an explicit allowlist. If either serialized
// `chrome.storage.local` wholesale, the key would land in a plaintext file the
// learner may share or sync.
export async function getAiKey(): Promise<string> {
  const stored = (await browser.storage.local.get(aiCredentialKey))[aiCredentialKey];
  return typeof stored === 'string' ? stored : '';
}

export function saveAiKey(key: string): Promise<boolean> {
  const trimmed = key.trim();
  if (!trimmed) return Promise.resolve(false);

  return enqueue(async () => {
    await setLocal({ [aiCredentialKey]: trimmed });
    return true;
  });
}

export function clearAiKey(): Promise<void> {
  return enqueue(() => browser.storage.local.remove(aiCredentialKey));
}

/**
 * Phase 5 backup read. Composed from four NAMED getters rather than by
 * enumerating storage keys, which is the whole mechanism keeping `aiCredential`
 * and the dictionary shards out of a backup: they are absent because nothing
 * asked for them. A denylist would leak whatever credential a later phase adds.
 */
export function readBackupSnapshot(): Promise<BackupSnapshot> {
  // Serialized through the same queue as every write: run outside it, these
  // four reads could straddle a concurrent write and pair pre-write entries
  // with a post-write review log.
  return enqueue(async () => {
    const [entries, reviewLog, reviewSettings, aiSettings] = await Promise.all([
      listEntries(),
      listReviewLog(),
      getReviewSettings(),
      getAiSettings(),
    ]);

    // Stamped here rather than in the dashboard: this module already reads the
    // clock, and the panel must not start.
    return { entries, reviewLog, reviewSettings, aiSettings, exportedAt: Date.now() };
  });
}

/**
 * Replaces the learner's collection with a validated document. Returns the
 * number of entries written.
 *
 * Every key goes down in ONE `setLocal` call so the write is atomic: split
 * across two calls, a quota failure between them would leave entries replaced
 * while the review log still described the collection that was there before.
 * `aiCredential` and every `dictionaryShard:` key are deliberately untouched,
 * so restoring a backup never disturbs a configured key or an imported
 * dictionary.
 */
export function restoreBackup(document: BackupDocument): Promise<number> {
  return enqueue(async () => {
    await setLocal({
      [entriesKey]: document.entries,
      [reviewLogKey]: document.reviewLog.slice(-reviewLogLimit),
      [reviewSettingsKey]: document.reviewSettings,
      [aiSettingsKey]: document.aiSettings,
    });

    return document.entries.length;
  });
}

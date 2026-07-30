import { browser } from 'wxt/browser';
import type {
  ActiveDictionary,
  DictionaryDefaultRuntimeResult,
  DictionaryImportRuntimeResult,
  DictionaryStatus,
} from '../shared/dictionary';
import type { Entry, PatchEntryInput } from '../shared/model';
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
import { buildDictionaryIndex, parseDictionaryDocument } from './dictionary';

const entriesKey = 'entries';
const activeDictionaryKey = 'activeDictionary';
const reviewLogKey = 'reviewLog';
const reviewSettingsKey = 'reviewSettings';
const aiSettingsKey = 'aiSettings';
const aiCredentialKey = 'aiCredential';
let tail: Promise<unknown> = Promise.resolve();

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
    await browser.storage.local.set({ [entriesKey]: entries });
    return result;
  });
}

function mutateEntriesConditionally<T>(
  mutator: (entries: Entry[]) => { commit: boolean; result: T },
): Promise<T> {
  return enqueue(async () => {
    const entries = await listEntries();
    const { commit, result } = mutator(entries);
    if (commit) await browser.storage.local.set({ [entriesKey]: entries });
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

export async function getActiveDictionary(): Promise<ActiveDictionary | undefined> {
  return (await browser.storage.local.get(activeDictionaryKey))[activeDictionaryKey] as
    | ActiveDictionary
    | undefined;
}

function dictionaryStatus(dictionary: ActiveDictionary | undefined): DictionaryStatus {
  if (!dictionary) return { available: false };

  const { source, attribution, activatedAt, entryCount } = dictionary;
  return { available: true, source, attribution, activatedAt, entryCount };
}

export async function getDictionaryStatus(): Promise<DictionaryStatus> {
  return dictionaryStatus(await getActiveDictionary());
}

export function importDictionary(text: string): Promise<DictionaryImportRuntimeResult> {
  const parsed = parseDictionaryDocument(text);
  if (!parsed.ok) return Promise.resolve(parsed);

  const activeDictionary = buildDictionaryIndex(parsed.document, 'imported', Date.now());
  return enqueue(async () => {
    // A dictionary is the one import large enough to fail the write on size, and
    // a bare rejection reaches the dashboard as its generic catch-all. Convert
    // it to a code the UI can explain. `set` is atomic, so a rejection has
    // written nothing and there is no partial state to undo.
    try {
      await browser.storage.local.set({ activeDictionary });
    } catch {
      return { ok: false, code: 'STORAGE_FAILED' };
    }
    return { ok: true, status: dictionaryStatus(activeDictionary) };
  });
}

export function ensureDefaultDictionary(): Promise<DictionaryDefaultRuntimeResult> {
  return enqueue(async () => {
    const existing = await getActiveDictionary();
    if (existing) return { ok: true, status: dictionaryStatus(existing) };

    const loaded = await loadDefaultDictionary();
    if (!loaded.ok) return loaded;

    const activeDictionary = loaded.dictionary;
    await browser.storage.local.set({ activeDictionary });
    return { ok: true, status: dictionaryStatus(activeDictionary) };
  });
}

export function restoreDefaultDictionary(): Promise<DictionaryDefaultRuntimeResult> {
  return enqueue(async () => {
    const loaded = await loadDefaultDictionary();
    if (!loaded.ok) return loaded;

    const activeDictionary = loaded.dictionary;
    await browser.storage.local.set({ activeDictionary });
    return { ok: true, status: dictionaryStatus(activeDictionary) };
  });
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
    await browser.storage.local.set({ [reviewSettingsKey]: settings });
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
    await browser.storage.local.set({ [entriesKey]: entries, [reviewLogKey]: log });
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
    await browser.storage.local.set({ [aiSettingsKey]: settings });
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
    await browser.storage.local.set({ [aiCredentialKey]: trimmed });
    return true;
  });
}

export function clearAiKey(): Promise<void> {
  return enqueue(() => browser.storage.local.remove(aiCredentialKey));
}

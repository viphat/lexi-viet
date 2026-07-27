import { browser } from 'wxt/browser';
import type {
  ActiveDictionary,
  DictionaryDefaultRuntimeResult,
  DictionaryImportRuntimeResult,
  DictionaryStatus,
} from '../shared/dictionary';
import type { Entry, PatchEntryInput } from '../shared/model';
import { loadDefaultDictionary } from './default-dictionary';
import { buildDictionaryIndex, parseDictionaryDocument } from './dictionary';

const entriesKey = 'entries';
const activeDictionaryKey = 'activeDictionary';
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
    await browser.storage.local.set({ activeDictionary });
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

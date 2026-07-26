import { browser } from 'wxt/browser';
import type { Entry, PatchEntryInput } from '../shared/model';

const key = 'entries';
let tail: Promise<unknown> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = tail.then(operation, operation);
  tail = result.then(() => undefined, () => undefined);
  return result;
}

export async function listEntries(): Promise<Entry[]> {
  return ((await browser.storage.local.get(key))[key] ?? []) as Entry[];
}

export function mutateEntries<T>(
  mutator: (entries: Entry[]) => T | Promise<T>,
): Promise<T> {
  return enqueue(async () => {
    const entries = await listEntries();
    const result = await mutator(entries);
    await browser.storage.local.set({ [key]: entries });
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

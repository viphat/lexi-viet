import { mutateEntries } from './entry-store';
import { dedupLemma } from './lemma';
import { sanitizeOccurrence } from './source';
import type {
  CaptureInput,
  CaptureResult,
  SentenceEntry,
  WordEntry,
} from '../shared/model';

export async function captureEntry(input: CaptureInput): Promise<CaptureResult> {
  const text = input.text.trim();
  if (!text) return { ok: false, code: 'EMPTY_SELECTION' };

  const occurrence = sanitizeOccurrence(input.source);

  return mutateEntries((entries): CaptureResult => {
    const now = Date.now();

    if (input.kind === 'word') {
      // Derived rather than stored: the key comes from the immutable
      // `entry.text`, so tuning the lemma rules re-keys existing entries
      // instead of leaving a stored key stale.
      const key = dedupLemma(text);
      const existing = entries.find((entry): entry is WordEntry =>
        entry.kind === 'word' && dedupLemma(entry.text) === key,
      );

      if (existing) {
        existing.occurrences.push(occurrence);
        existing.updatedAt = now;
        return { ok: true, entry: existing, duplicate: true };
      }

      const entry: WordEntry = {
        kind: 'word',
        id: crypto.randomUUID(),
        text,
        note: '',
        tags: [],
        occurrences: [occurrence],
        createdAt: now,
        updatedAt: now,
        status: 'inbox',
      };
      entries.push(entry);
      return { ok: true, entry, duplicate: false };
    }

    const entry: SentenceEntry = {
      kind: 'sentence',
      id: crypto.randomUUID(),
      text,
      note: '',
      tags: [],
      source: occurrence,
      createdAt: now,
      updatedAt: now,
      status: 'inbox',
    };
    entries.push(entry);
    return { ok: true, entry, duplicate: false };
  });
}

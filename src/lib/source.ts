import type { Occurrence, RawCaptureSource } from '../shared/model';

const blockedScheme = /^(about|chrome|chrome-extension|edge|moz-extension):/i;

export function sanitizeOccurrence(input: RawCaptureSource): Occurrence {
  const sourceUrl = !input.url || blockedScheme.test(input.url) ? '' : input.url;

  return {
    sourceTitle: sourceUrl ? input.title.trim() : '',
    sourceUrl,
    sourceDomain: sourceUrl ? new URL(sourceUrl).hostname : '',
    surrounding: input.surrounding.trim(),
    capturedAt: Date.now(),
  };
}

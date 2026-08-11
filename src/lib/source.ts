import type { Occurrence, RawCaptureSource } from '../shared/model';

/**
 * A capture's source is recorded only when the tab was somewhere the learner
 * could go back to: a page served over http(s), or a file they opened in the
 * browser. An allowlist rather than a blocklist, because the set of schemes a
 * browser can show its own UI on grows with every release, and each one missed
 * was stored as a citation — a `chrome-search://` URL, or an entire document
 * inlined into a `data:` URI.
 */
const sourceSchemes = new Set(['http:', 'https:', 'file:']);

function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    // An unparseable tab URL is not a source, and asking must not throw: this
    // threw out of `sanitizeOccurrence` and rejected the whole capture.
    return null;
  }
}

export function sanitizeOccurrence(input: RawCaptureSource): Occurrence {
  const parsed = parseUrl(input.url);
  const source = parsed && sourceSchemes.has(parsed.protocol) ? parsed : null;

  return {
    sourceTitle: source ? input.title.trim() : '',
    // Deliberately `input.url`, not `source.href`: `href` normalizes, and
    // stored http captures must not start growing trailing slashes.
    sourceUrl: source ? input.url : '',
    // `file:` URLs have no host, so this is empty for them by construction.
    sourceDomain: source?.hostname ?? '',
    surrounding: input.surrounding.trim(),
    capturedAt: Date.now(),
  };
}

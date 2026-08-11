import type { Occurrence, RawCaptureSource } from '../shared/model';

// Schemes eligible to render as a link (see `isLinkableSource`): the subset
// of source schemes that produce an address a browser can navigate to from an
// extension page.
const linkSchemes = new Set(['http:', 'https:']);

/**
 * A capture's source is recorded only when the tab was somewhere the learner
 * could go back to: a page served over http(s), or a file they opened in the
 * browser. An allowlist rather than a blocklist, because the set of schemes a
 * browser can show its own UI on grows with every release, and each one missed
 * was stored as a citation — a `chrome-search://` URL, or an entire document
 * inlined into a `data:` URI.
 *
 * Built from `linkSchemes` rather than listed on its own: the derivation
 * encodes that every linkable scheme is necessarily a source, but not the
 * reverse — `file:` is a source that is not linkable (see `isLinkableSource`).
 * Adding a scheme to `linkSchemes` therefore also makes it storable; there is
 * no way under this design to make something linkable without also making it
 * a source.
 */
const sourceSchemes = new Set([...linkSchemes, 'file:']);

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

/**
 * Whether a stored `sourceUrl` can be offered as a link. A `file://` path is
 * worth recording but Chrome refuses to navigate to it from an extension page,
 * so linking it produces a link that silently does nothing when clicked.
 *
 * This governs the DOM `href` case only. `isSafeLinkUrl` in `vault-export.ts`
 * answers the same "can this be a link target" question for Markdown output,
 * and is deliberately stricter: it string-matches `^https?:\/\/` instead of
 * parsing with `new URL()`, so (unlike here) it rejects a schema-technically-
 * valid `http:example.com` that lacks the `//`, and it also rejects any URL
 * containing whitespace, which would break Markdown link syntax itself. Do
 * not merge the two or assume updating one covers the other.
 */
export function isLinkableSource(url: string): boolean {
  const parsed = parseUrl(url);
  return parsed !== null && linkSchemes.has(parsed.protocol);
}

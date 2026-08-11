# Capture source allowlist design

## Purpose

A capture records where its text came from. That record is only meaningful when
the tab was a page a learner could return to. Today the guard in
`src/lib/source.ts` is a blocklist of five browser schemes, so anything it does
not name is stored verbatim as a citation: a `data:` URI, a `blob:` URL, a
`view-source:` or `devtools:` address, a `chrome-search:` search page, or a
scheme that ships in a future browser release. An unparseable tab URL is worse
than stored — it throws out of `new URL()` and fails the entire capture.

This design inverts the rule to an allowlist, so a source is recorded only when
the tab is somewhere a learner could go back to, and blanking is the default for
everything else.

## Scope

- Replace the scheme blocklist in `src/lib/source.ts` with an allowlist of
  `http:`, `https:`, and `file:`.
- Blank source identity, rather than throwing, when a tab URL cannot be parsed.
- Render a `file://` source as plain text in the Collection view instead of a
  link that cannot navigate.
- Cover both the sanitizing rule and the render rule with tests.

## Non-goals

- Changing `Occurrence`, `RawCaptureSource`, the entry store, or the capture
  request types. No field is added, removed, or renamed.
- Migrating or scrubbing entries already saved with a non-web source. The rule
  governs what gets written from now on.
- Refusing a capture because the page is not a real web page. A selection on any
  page a learner can select text on is still saved.
- Discarding `surrounding`. Study context is not source identity; see the
  recorded decisions.

## Design

### What counts as a source

`http:` and `https:` are pages. `file:` is a document the learner opened in the
browser — a downloaded article or PDF — which is a genuine source even though it
is local. Everything else is not a source: browser-internal UI, inline data,
developer tooling, and anything unparseable.

The allowlist is expressed as two sets, because the same scheme question is
asked twice with different answers:

~~~ts
// src/lib/source.ts
const linkSchemes = new Set(['http:', 'https:']);
// A file the learner opened in the browser is a real source, even though it is
// not one a link can reach.
const sourceSchemes = new Set([...linkSchemes, 'file:']);

function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null; // Unparseable is not a source, and asking must not throw.
  }
}

export function sanitizeOccurrence(input: RawCaptureSource): Occurrence {
  const parsed = parseUrl(input.url);
  const source = parsed && sourceSchemes.has(parsed.protocol) ? parsed : null;

  return {
    sourceTitle: source ? input.title.trim() : '',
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
 */
export function isLinkableSource(url: string): boolean {
  const parsed = parseUrl(url);
  return parsed !== null && linkSchemes.has(parsed.protocol);
}
~~~

`sanitizeOccurrence` is the only place a `RawCaptureSource` becomes a stored
`Occurrence`, so every capture gesture — context menu, keyboard shortcut, and
popup — inherits the rule without a per-path guard.

`sourceUrl` stores `input.url` rather than `parsed.href`, deliberately: `href`
normalizes, and existing http captures should not start acquiring trailing
slashes that the stored value never had.

Three behaviors change:

1. `data:`, `blob:`, `view-source:`, `devtools:`, `chrome-search:`,
   `chrome-untrusted:`, other vendors' internal schemes, and whatever ships next
   are no longer stored. The blocklist caught five schemes; the allowlist admits
   three and rejects the rest by default.
2. An unparseable tab URL blanks the source instead of rejecting the capture.
   The entry is still written.
3. `file:` is now explicitly a source rather than an unnamed pass-through. It
   was already stored, by omission from the blocklist; now it is stored on
   purpose, and rendered accordingly.

Unchanged on every path: `surrounding` and `capturedAt`.

### Rendering a source

`SourceList` in `entrypoints/dashboard/CollectionView.tsx` currently makes a
two-way choice between an anchor and a "No source URL" placeholder. It becomes a
three-way choice, extracted to its own component rather than nested in the list
item:

~~~tsx
function SourceLocation({ url }: { url: string }) {
  if (!url) return <span>No source URL</span>;
  if (!isLinkableSource(url)) return <span className="source-path">{url}</span>;

  return <a href={url} target="_blank" rel="noreferrer">{url}</a>;
}
~~~

Both the stored-or-not decision and the dashboard's linkable-or-not decision
read from `src/lib/source.ts`, so those two specifically cannot drift apart:
the dashboard cannot render a scheme as a link that does nothing, or fail to
link one that should be linkable, without also getting `sanitizeOccurrence`
wrong. This does not cover every place a stored `sourceUrl` is judged linkable
— `isSafeLinkUrl` in `src/lib/vault-export.ts` answers the same question again
for Markdown export output, deliberately separately, because Markdown link
syntax has its own rules (no whitespace in the target) that the DOM `href`
case does not share.

The dashboard already imports pure helpers from `src/lib` (`cloze`,
`tokenize`), so this adds no new dependency direction.

The `source-path` class exists for layout, not decoration: `.source-list a`
carries `overflow-wrap: anywhere`, and a long `file:///Users/...` path in a bare
span would overflow the grid column. `entrypoints/dashboard/style.css` splits
the wrap from the link color:

~~~css
.source-list a, .source-list .source-path { overflow-wrap: anywhere; }
.source-list a { color: var(--sky-700); }
~~~

No badge or "Local file" label. A path beginning `file:///` states its own
nature, and the domain line is already absent for it.

### Constraints

- `src/lib/source.ts` stays a pure module with no browser or storage access.
- No change to `src/shared/model.ts`, the entry store, the background request
  union, or manifest permissions.
- No new runtime dependency, network request, or visible non-English string.

## Testing

Test-driven: each case fails against the current implementation before the
change lands.

`tests/source.test.ts`:

- An `https` source keeps its title, URL, and hostname.
- A `file://` source keeps its title and path, with an empty `sourceDomain`.
- A `data:` URI blanks title, URL, and domain.
- `view-source:` and `devtools:` blank title, URL, and domain — schemes the
  blocklist admitted.
- An unparseable URL blanks the source and does not throw.
- The existing `chrome://` case continues to pass unchanged.
- `surrounding` survives every blanked case.
- `isLinkableSource` is true for `http:` and `https:`, false for `file:`,
  `data:`, `chrome:`, an unparseable string, and an empty string.

`tests/dashboard.test.tsx`:

- An `https` source renders an anchor whose `href` is the stored URL.
- A `file://` source renders its path as text, with no anchor in the source
  list.

## Recorded decisions and limits

- `surrounding` is kept even when source identity is blanked. It is the sentence
  the selection sat in — study context that feeds the AI enrichment prompt and
  the review card quote — not a claim about where the text came from. A word
  taken from a local PDF keeps its sentence and loses only the false citation.
- `file:` is a source. A learner reading a downloaded article in the browser has
  a real source; the stored value is a local path, which is why it is not
  linked.
- Existing entries are left alone. There is no schema version or migration path
  for entries, and introducing one to retire a rare stray `data:` URI costs more
  than the dirt it removes. A stray old source stays visible until the learner
  deletes the entry.
- A non-web page still yields a successful capture. Refusing the save would make
  a selection on such a page unsavable, which is a larger behavior change than
  the one being asked for.
- A `file://` link is dead rather than merely inelegant: Chrome refuses
  `file://` navigation initiated from an extension page. Rendering it as text is
  a correctness fix, not a style preference.

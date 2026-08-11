import type { Entry, Occurrence, WordEntry, SentenceEntry } from '../shared/model';
import { blankedSentence } from './cloze';
import { tokenizeSentence } from './tokenize';
import type { ZipFile } from './zip';

const slugMaxLength = 60;

/**
 * ASCII-only so a filename behaves identically on every filesystem. The cost is
 * that non-ASCII text degrades — `café` becomes `caf` — which is why callers
 * must handle an empty result rather than trusting one exists.
 */
export function slugify(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, slugMaxLength)
    .replace(/-+$/g, '');
}

/**
 * Frontmatter quoting is a security control, not formatting. Entry text, notes,
 * tags, URLs and AI output are untrusted: a value containing a newline could
 * open a new frontmatter line and assert a field the learner never wrote, and a
 * bare `"` could terminate the string early.
 */
export function quoteYaml(value: string): string {
  const flattened = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return `"${flattened.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Obsidian tags cannot contain whitespace, and a leading # is the sigil. */
function sanitizeTag(tag: string): string {
  return tag.replace(/^#+/, '').trim().replace(/\s+/g, '-');
}

/**
 * A bullet and an ATX heading (`# ...`) are both one-line constructs.
 * Collapsing whitespace turns an embedded newline into a space instead of
 * letting it start a new — potentially structural — line beneath the bullet
 * or heading.
 */
function singleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Neutralizes the two constructs that turn an untrusted body line into
 * document structure: a line-leading `#` (a heading) and a line consisting
 * only of `---` (a thematic break, or — immediately under the frontmatter —
 * a second frontmatter block). Only line-leading occurrences are touched:
 * this is a targeted control, not a general Markdown escaper, and escaping
 * more than this would make ordinary notes unreadable.
 */
function escapeBodyMarkdown(value: string): string {
  return value
    .split('\n')
    .map((line) => (
      line.trim() === '---'
        ? line.replace('---', '\\---')
        : line.replace(/^(\s*)#/, '$1\\#')
    ))
    .join('\n');
}

/**
 * Only http(s) is safe to embed as a Markdown link target: any other scheme
 * (`javascript:`, `data:`, a restored value with no scheme at all, …) can
 * execute or render in ways a plain-text label cannot. A target containing
 * whitespace is rejected too — a well-formed URL never contains raw
 * whitespace, and accepting one would let a newline inside `(...)` break the
 * link syntax and reintroduce the same structural-injection risk.
 *
 * `isLinkableSource` in `src/lib/source.ts` answers the sibling question for
 * the dashboard's DOM `href` case, by parsing the URL with `new URL()`. This
 * function adds rules on top that only matter for Markdown — rejecting
 * whitespace, and requiring the literal `//` rather than whatever `new URL()`
 * would normalize a scheme-only string into — so it deliberately does not
 * delegate to `isLinkableSource`. They are two separate decisions that happen
 * to agree most of the time; do not collapse them into one.
 */
function isSafeLinkUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) && !/\s/.test(url);
}

export function formatDate(epochMs: number): string {
  const at = new Date(epochMs);
  const month = String(at.getMonth() + 1).padStart(2, '0');
  const day = String(at.getDate()).padStart(2, '0');
  return `${at.getFullYear()}-${month}-${day}`;
}

function primaryOccurrence(entry: Entry): Occurrence {
  if (entry.kind === 'sentence') return entry.source;
  // Newest first, matching the note body below.
  return [...entry.occurrences].sort((a, b) => b.capturedAt - a.capturedAt)[0]
    ?? {
      sourceTitle: '', sourceUrl: '', sourceDomain: '',
      surrounding: '', capturedAt: entry.createdAt,
    };
}

function frontmatter(entry: Entry): string {
  const source = primaryOccurrence(entry);
  // A tag made only of `#` or whitespace sanitizes to '' — dropped rather than
  // emitted, so the tags array never carries an empty string an Obsidian tag
  // cannot represent anyway.
  const tags = ['lexiviet', ...entry.tags]
    .map(sanitizeTag)
    .filter((tag) => tag !== '')
    .map(quoteYaml)
    .join(', ');
  const lines = [
    `lexiviet: ${quoteYaml(entry.kind)}`,
    `tags: [${tags}]`,
    `source: ${quoteYaml(source.sourceUrl)}`,
    `domain: ${quoteYaml(source.sourceDomain)}`,
    `captured: ${quoteYaml(formatDate(entry.createdAt))}`,
    `status: ${quoteYaml(entry.status)}`,
  ];

  const card = entry.kind === 'word' ? entry.review : undefined;
  if (card) {
    lines.push(`review_state: ${quoteYaml(card.state)}`);
    lines.push(`review_due: ${quoteYaml(formatDate(card.due))}`);
  }

  return `---\n${lines.join('\n')}\n---`;
}

/** AI is preferred over Google: it was prompted with the entry's own context. */
function meaningOf(entry: Entry): string {
  return entry.aiAnnotation?.insight?.meaning
    ?? entry.aiAnnotation?.translation
    ?? entry.googleTranslation?.text
    ?? '';
}

function section(heading: string, body: string): string[] {
  return body.trim() === '' ? [] : [`## ${heading}\n${body.trim()}`];
}

function insightBullets(entry: Entry): string {
  const insight = entry.aiAnnotation?.insight;
  if (!insight) return '';

  return [
    insight.partOfSpeech && `- Từ loại: ${escapeBodyMarkdown(insight.partOfSpeech)}`,
    insight.usage && `- Cách dùng: ${escapeBodyMarkdown(insight.usage)}`,
    insight.example && `- Ví dụ: ${escapeBodyMarkdown(insight.example)}`,
    insight.exampleTranslation && `- Dịch ví dụ: ${escapeBodyMarkdown(insight.exampleTranslation)}`,
  ].filter(Boolean).join('\n');
}

function contextBullets(entry: Entry): string {
  const occurrences = entry.kind === 'sentence'
    ? [entry.source]
    : [...entry.occurrences].sort((a, b) => b.capturedAt - a.capturedAt);

  return occurrences
    .map((occurrence) => {
      const label = singleLine(occurrence.sourceDomain || occurrence.sourceTitle || 'source');
      const link = isSafeLinkUrl(occurrence.sourceUrl)
        ? `[${label}](${occurrence.sourceUrl})`
        : label;
      const surrounding = singleLine(occurrence.surrounding);
      return surrounding === ''
        ? `- ${link}`
        : `- ${link} — ${surrounding}`;
    })
    .join('\n');
}

function clozeBullets(entry: SentenceEntry): string {
  const clozes = entry.clozes ?? [];
  if (clozes.length === 0) return '';

  const tokens = tokenizeSentence(entry.text);
  return clozes.map((cloze) => `- ${blankedSentence(tokens, cloze)}`).join('\n');
}

function noteBody(entry: Entry): string {
  const meaning = escapeBodyMarkdown(meaningOf(entry));
  const bullets = insightBullets(entry);

  return [
    frontmatter(entry),
    `# ${singleLine(entry.text)}`,
    ...section('Nghĩa', bullets === '' ? meaning : `${meaning}\n\n${bullets}`.trim()),
    ...section('Phiên âm', entry.aiAnnotation?.insight?.ipa ?? ''),
    ...(entry.kind === 'sentence' ? section('Chỗ trống', clozeBullets(entry)) : []),
    ...section('Ngữ cảnh', contextBullets(entry)),
    ...section('Ghi chú', escapeBodyMarkdown(entry.note)),
  ].join('\n\n').concat('\n');
}

function readme(entries: Entry[], exportedAt: number): string {
  return [
    '# LexiViet vault export',
    '',
    `Exported ${formatDate(exportedAt)} — ${entries.length} entries.`,
    '',
    'Each note is one captured word, phrase, or sentence. Unzip this folder',
    'into an Obsidian vault, or read the Markdown anywhere.',
    '',
    '## This export is one-way',
    '',
    'LexiViet never reads these notes back. Editing them does not change your',
    'collection, and there is no import for them. To move your collection to',
    'another browser or recover it, use the JSON backup from the same Settings',
    'section instead.',
    '',
    '## Attribution',
    '',
    'Vietnamese meanings may come from a dictionary you imported. Dictionaries',
    'converted from Kaikki are derived from Vietnamese Wiktionary and licensed',
    'CC BY-SA 4.0; if you redistribute this folder, you carry that licence and',
    'its attribution and share-alike terms with it.',
    '',
  ].join('\n');
}

/**
 * `exportedAt` reaches only the README, never a note. Re-exporting an unchanged
 * collection therefore produces byte-identical notes, which keeps a vault
 * diffable in git and stops a sync client churning on unchanged content.
 */
export function buildVaultNotes(entries: Entry[], exportedAt: number): ZipFile[] {
  // Collision suffixes are assigned in a stable order so the same collection
  // always produces the same assignment, whatever order storage returned.
  const ordered = [...entries].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );

  const taken = new Set<string>();
  const notes: ZipFile[] = ordered.map((entry) => {
    const folder = entry.kind === 'word' ? 'words' : 'sentences';
    // `entry.id` is attacker-supplied after a restore (backup.ts validates it
    // only as a non-empty string), so it must go through the same character
    // class as the text slug rather than being trusted as a path component.
    const base = slugify(entry.text) || slugify(entry.id) || 'entry';

    // The suffix is appended after truncation: truncating it away would defeat
    // the only thing it is there to do.
    let candidate = base;
    let counter = 2;
    while (taken.has(`${folder}/${candidate}`)) {
      candidate = `${base}-${counter}`;
      counter += 1;
    }
    taken.add(`${folder}/${candidate}`);

    return {
      path: `${folder}/${candidate}.md`,
      text: noteBody(entry),
      modifiedAt: entry.createdAt,
    };
  });

  return [
    { path: 'README.md', text: readme(entries, exportedAt), modifiedAt: exportedAt },
    ...notes,
  ].sort((a, b) => a.path.localeCompare(b.path));
}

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
function tagValue(tag: string): string {
  return quoteYaml(tag.replace(/^#+/, '').trim().replace(/\s+/g, '-'));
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
  const tags = ['lexiviet', ...entry.tags].map(tagValue).join(', ');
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
    insight.partOfSpeech && `- Từ loại: ${insight.partOfSpeech}`,
    insight.usage && `- Cách dùng: ${insight.usage}`,
    insight.example && `- Ví dụ: ${insight.example}`,
    insight.exampleTranslation && `- Dịch ví dụ: ${insight.exampleTranslation}`,
  ].filter(Boolean).join('\n');
}

function contextBullets(entry: Entry): string {
  const occurrences = entry.kind === 'sentence'
    ? [entry.source]
    : [...entry.occurrences].sort((a, b) => b.capturedAt - a.capturedAt);

  return occurrences
    .map((occurrence) => {
      const label = occurrence.sourceDomain || occurrence.sourceTitle || 'source';
      const link = occurrence.sourceUrl === ''
        ? label
        : `[${label}](${occurrence.sourceUrl})`;
      return occurrence.surrounding === ''
        ? `- ${link}`
        : `- ${link} — ${occurrence.surrounding}`;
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
  const meaning = meaningOf(entry);
  const bullets = insightBullets(entry);

  return [
    frontmatter(entry),
    `# ${entry.text}`,
    ...section('Nghĩa', bullets === '' ? meaning : `${meaning}\n\n${bullets}`.trim()),
    ...section('Phiên âm', entry.aiAnnotation?.insight?.ipa ?? ''),
    ...(entry.kind === 'sentence' ? section('Chỗ trống', clozeBullets(entry)) : []),
    ...section('Ngữ cảnh', contextBullets(entry)),
    ...section('Ghi chú', entry.note),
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
    const base = slugify(entry.text) || entry.id;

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

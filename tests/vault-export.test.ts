import { describe, expect, it } from 'vitest';
import { buildVaultNotes, quoteYaml, slugify } from '../src/lib/vault-export';
import type { SentenceEntry, WordEntry } from '../src/shared/model';

const exportedAt = 1_754_784_000_000; // 2026-08-10 in most timezones

const word = (overrides: Partial<WordEntry> = {}): WordEntry => ({
  kind: 'word',
  id: 'w1',
  text: 'take into account',
  normalized: 'take into account',
  note: '',
  tags: [],
  occurrences: [{
    sourceTitle: 'Costs',
    sourceUrl: 'https://example.com/article',
    sourceDomain: 'example.com',
    surrounding: 'we must take into account the cost',
    capturedAt: 1_700_000_000_000,
  }],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  status: 'inbox',
  ...overrides,
});

const sentence = (overrides: Partial<SentenceEntry> = {}): SentenceEntry => ({
  kind: 'sentence',
  id: 's1',
  text: 'We must take into account the cost.',
  note: '',
  tags: [],
  source: {
    sourceTitle: 'Costs',
    sourceUrl: 'https://example.com/article',
    sourceDomain: 'example.com',
    surrounding: 'We must take into account the cost.',
    capturedAt: 1_700_000_000_000,
  },
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  status: 'inbox',
  ...overrides,
});

function noteFor(files: ReturnType<typeof buildVaultNotes>, path: string): string {
  const found = files.find((file) => file.path === path);
  if (!found) throw new Error(`no note at ${path}: got ${files.map((f) => f.path).join(', ')}`);
  return found.text;
}

describe('slugify', () => {
  it('lowercases and dashes a phrase', () => {
    expect(slugify('Take Into Account')).toBe('take-into-account');
  });

  it('collapses runs and trims edge dashes', () => {
    expect(slugify('  look --- up!  ')).toBe('look-up');
  });

  it('drops non-ASCII rather than emitting a dash-only name', () => {
    expect(slugify('café')).toBe('caf');
  });

  it('returns an empty string when nothing survives, so callers can fall back', () => {
    expect(slugify('***')).toBe('');
  });

  it('truncates to 60 characters', () => {
    expect(slugify('a'.repeat(80))).toHaveLength(60);
  });
});

describe('quoteYaml', () => {
  it('quotes and escapes a value that would otherwise break the document', () => {
    expect(quoteYaml('say "hi"')).toBe('"say \\"hi\\""');
  });

  it('strips newlines so a value cannot open a new frontmatter line', () => {
    expect(quoteYaml('a\nsource: evil')).toBe('"a source: evil"');
  });

  it('escapes a backslash before the quote character', () => {
    expect(quoteYaml('back\\slash')).toBe('"back\\\\slash"');
  });
});

describe('buildVaultNotes', () => {
  it('writes one note per entry under words/ and sentences/, plus a README', () => {
    const files = buildVaultNotes([word(), sentence()], exportedAt);

    expect(files.map((file) => file.path)).toEqual([
      'README.md',
      'sentences/we-must-take-into-account-the-cost.md',
      'words/take-into-account.md',
    ]);
  });

  it('renders frontmatter and Vietnamese headings for an enriched word', () => {
    const files = buildVaultNotes([word({
      tags: ['finance'],
      note: 'seen in a finance article',
      googleTranslation: {
        text: 'cân nhắc', detectedSourceLanguage: 'en', requestedAt: 1,
      },
      aiAnnotation: {
        translation: 'cân nhắc, tính đến',
        insight: {
          meaning: 'cân nhắc, tính đến',
          partOfSpeech: 'động từ',
          ipa: '/teɪk ˈɪntuː əˈkaʊnt/',
          usage: 'dùng trong văn viết',
          example: 'take into account the risk',
          exampleTranslation: 'cân nhắc rủi ro',
        },
        rawText: '{}',
        provider: 'openai',
        model: 'gpt-5.6-luna',
        requestedAt: 1,
      },
    })], exportedAt);

    const note = noteFor(files, 'words/take-into-account.md');

    expect(note).toContain('lexiviet: "word"');
    expect(note).toContain('tags: ["lexiviet", "finance"]');
    expect(note).toContain('source: "https://example.com/article"');
    expect(note).toContain('status: "inbox"');
    expect(note).toContain('# take into account');
    expect(note).toContain('## Nghĩa\ncân nhắc, tính đến');
    expect(note).toContain('## Phiên âm\n/teɪk ˈɪntuː əˈkaʊnt/');
    expect(note).toContain('- Từ loại: động từ');
    expect(note).toContain('## Ngữ cảnh');
    expect(note).toContain('[example.com](https://example.com/article)');
    expect(note).toContain('## Ghi chú\nseen in a finance article');
  });

  it('omits a section rather than emitting an empty heading', () => {
    const note = noteFor(buildVaultNotes([word()], exportedAt), 'words/take-into-account.md');

    expect(note).not.toContain('## Nghĩa');
    expect(note).not.toContain('## Phiên âm');
    expect(note).not.toContain('## Ghi chú');
    expect(note).toContain('## Ngữ cảnh');
  });

  // The learner's own frontmatter must not be forgeable by text a web page or a
  // model supplied. A raw note body containing a `---` line would otherwise end
  // the block and let the rest assert whatever it liked.
  it('cannot have its frontmatter forged by untrusted note or tag text', () => {
    const note = noteFor(buildVaultNotes([word({
      note: 'line\n---\nlexiviet: "forged"',
      tags: ['a: b', '#hash tag'],
    })], exportedAt), 'words/take-into-account.md');

    const frontmatter = note.split('---')[1];
    expect(frontmatter).not.toContain('forged');
    expect(note).toContain('tags: ["lexiviet", "a:-b", "hash-tag"]');
  });

  // A tag of only `#` or whitespace sanitizes to '', which is not a value
  // Obsidian's tags array can represent. It must be dropped, not emitted.
  it('drops a tag that sanitizes to an empty string', () => {
    const note = noteFor(buildVaultNotes([word({
      tags: ['###', '   ', 'finance'],
    })], exportedAt), 'words/take-into-account.md');

    expect(note).toContain('tags: ["lexiviet", "finance"]');
    expect(note).not.toContain('""');
  });

  // The reviewer executed this against branch source: a backup with hostile
  // ids and a text that slugs to empty produced a ZIP `unzip -l` listed as
  // `words/../../../../tmp/lexiviet-pwned.md`. `entry.id` is attacker-supplied
  // after a restore (backup.ts validates it only as a non-empty string), so
  // the empty-slug fallback must not trust it as a path component.
  it('cannot let a hostile id escape words/ or sentences/ via the empty-slug fallback', () => {
    const hostileIds = [
      '../../../../tmp/lexiviet-pwned',
      '..\\..\\windows-pwned',
      '/absolute-pwned',
    ];
    const entries = hostileIds.map((id, index) => word({ id, text: '***', createdAt: index }));

    const files = buildVaultNotes(entries, exportedAt);

    expect(files.length).toBeGreaterThan(1);
    for (const file of files) {
      expect(file.path).toMatch(/^(README\.md|words\/[a-z0-9-]+\.md|sentences\/[a-z0-9-]+\.md)$/);
    }
  });

  // The body is Markdown, and untrusted values land in it raw. A value that
  // opens a convincing `## Nghĩa` heading or a `---` break could make the
  // learner's own note assert a meaning they never received.
  describe('body text is not inert Markdown without help', () => {
    it('escapes a line-leading # and a bare --- line in the note', () => {
      const note = noteFor(buildVaultNotes([word({
        note: '# forged heading\nsome text\n---\nlexiviet: "forged"',
      })], exportedAt), 'words/take-into-account.md');

      const ghiChu = note.slice(note.indexOf('## Ghi chú'));
      expect(ghiChu).toContain('\\# forged heading');
      expect(ghiChu).toContain('\\---');
      expect(ghiChu).not.toMatch(/^# forged heading$/m);
      expect(ghiChu).not.toMatch(/^---$/m);
    });

    it('escapes a line-leading # and a bare --- line in the AI meaning', () => {
      const note = noteFor(buildVaultNotes([word({
        aiAnnotation: {
          translation: '# forged\n---\nlexiviet: "forged"',
          insight: null,
          rawText: 'not json',
          provider: 'openai',
          model: 'gpt-5.6-luna',
          requestedAt: 1,
        },
      })], exportedAt), 'words/take-into-account.md');

      const nghia = note.slice(note.indexOf('## Nghĩa'));
      expect(nghia).toContain('\\# forged');
      expect(nghia).toContain('\\---');
      expect(nghia).not.toMatch(/^# forged$/m);
      expect(nghia).not.toMatch(/^---$/m);
    });

    it('escapes a line-leading # and a bare --- line inside an insight bullet value', () => {
      const note = noteFor(buildVaultNotes([word({
        aiAnnotation: {
          translation: 'cân nhắc',
          insight: {
            meaning: 'cân nhắc',
            partOfSpeech: 'động từ',
            usage: '# forged\n---\nlexiviet: "forged"',
            example: 'e',
            exampleTranslation: 'et',
          },
          rawText: '{}',
          provider: 'openai',
          model: 'gpt-5.6-luna',
          requestedAt: 1,
        },
      })], exportedAt), 'words/take-into-account.md');

      expect(note).toContain('\\# forged');
      expect(note).toContain('\\---');
      expect(note).not.toMatch(/^# forged$/m);
    });

    it('collapses a newline embedded in an occurrence label or surrounding text into one bullet line', () => {
      const note = noteFor(buildVaultNotes([word({
        occurrences: [{
          sourceTitle: 'evil"\n---\nforged: "yes',
          sourceUrl: 'https://example.com/a',
          sourceDomain: '',
          surrounding: 'ctx line one\n---\nctx line two',
          capturedAt: 1,
        }],
      })], exportedAt), 'words/take-into-account.md');

      const context = note.slice(note.indexOf('## Ngữ cảnh'));
      const lines = context.split('\n').filter((line) => line !== '');
      expect(lines).toHaveLength(2); // the heading, then exactly one bullet
      expect(lines[1].startsWith('- ')).toBe(true);
    });

    it('collapses a newline embedded in entry.text so the H1 cannot open a second heading or break', () => {
      const files = buildVaultNotes([word({
        text: 'take into account\n## Nghĩa\ncân nhắc\n---\nlexiviet: "forged"',
        normalized: 'take into account',
      })], exportedAt);
      const noteFile = files.find((file) => file.path.startsWith('words/'));
      if (!noteFile) throw new Error(`no word note: got ${files.map((f) => f.path).join(', ')}`);
      const note = noteFile.text;

      const lines = note.split('\n');
      const h1Index = lines.findIndex((line) => line.startsWith('# '));
      expect(h1Index).toBeGreaterThanOrEqual(0);
      expect(lines[h1Index]).toBe(
        '# take into account ## Nghĩa cân nhắc --- lexiviet: "forged"',
      );
      // No standalone `## Nghĩa` heading anywhere: this entry has no
      // translation, so the only way one could appear is the injection.
      expect(note).not.toMatch(/^## Nghĩa$/m);
      // Only the two legitimate frontmatter delimiters may be a bare `---`
      // line; the injected `---` must be collapsed inside the H1 instead.
      expect(lines.filter((line) => line === '---')).toHaveLength(2);
    });

    it('emits a non-http(s) source URL as plain text with no link', () => {
      const note = noteFor(buildVaultNotes([word({
        occurrences: [{
          sourceTitle: 'evil',
          sourceUrl: 'javascript:alert(1)',
          sourceDomain: '',
          surrounding: '',
          capturedAt: 1,
        }],
      })], exportedAt), 'words/take-into-account.md');

      // The frontmatter's quoted `source:` scalar is a separate, already-safe
      // control (YAML, not a Markdown link target) — the assertion is about
      // the body, where a link would actually be clickable.
      const body = note.slice(note.indexOf('# take into account'));
      expect(body).not.toContain('javascript:alert(1)');
      expect(body).not.toContain('](');
      expect(body).toContain('- evil');
    });
  });

  it('suffixes a colliding slug stably regardless of input order', () => {
    const a = word({ id: 'w1', text: 'look up', createdAt: 10 });
    const b = word({ id: 'w2', text: 'look-up', createdAt: 20 });

    const forward = buildVaultNotes([a, b], exportedAt).map((file) => file.path);
    const reversed = buildVaultNotes([b, a], exportedAt).map((file) => file.path);

    expect(forward).toEqual(reversed);
    expect(forward).toContain('words/look-up.md');
    expect(forward).toContain('words/look-up-2.md');
  });

  // An export is a record of the collection, not of the inbox. An archived
  // entry is exactly the kind a learner wants to find again in their notes.
  it('exports archived entries too, recording the status in frontmatter', () => {
    const files = buildVaultNotes([
      word({ id: 'w1', text: 'kept', status: 'inbox' }),
      word({ id: 'w2', text: 'parked', status: 'archived' }),
    ], exportedAt);

    expect(files.map((file) => file.path)).toEqual([
      'README.md', 'words/kept.md', 'words/parked.md',
    ]);
    expect(noteFor(files, 'words/parked.md')).toContain('status: "archived"');
  });

  it('falls back to the entry id when no slug survives', () => {
    const files = buildVaultNotes([word({ id: 'w9', text: '***' })], exportedAt);

    expect(files.map((file) => file.path)).toContain('words/w9.md');
  });

  // A WordEntry with occurrences: [] passes backup validation, so this
  // fallback is reachable via a restored backup, not just a hypothetical.
  it('falls back to an empty occurrence when a word has none, without throwing', () => {
    const files = buildVaultNotes([word({ occurrences: [] })], exportedAt);
    const note = noteFor(files, 'words/take-into-account.md');

    expect(note).toContain('source: ""');
    expect(note).toContain('domain: ""');
    expect(note).not.toContain('## Ngữ cảnh');
  });

  it('lists every word occurrence, newest first', () => {
    const note = noteFor(buildVaultNotes([word({
      occurrences: [
        {
          sourceTitle: 'Old', sourceUrl: 'https://old.example/a',
          sourceDomain: 'old.example', surrounding: 'older use', capturedAt: 100,
        },
        {
          sourceTitle: 'New', sourceUrl: 'https://new.example/b',
          sourceDomain: 'new.example', surrounding: 'newer use', capturedAt: 900,
        },
      ],
    })], exportedAt), 'words/take-into-account.md');

    expect(note.indexOf('new.example')).toBeLessThan(note.indexOf('old.example'));
  });

  it('renders sentence clozes with the shared blank marker', () => {
    const note = noteFor(buildVaultNotes([sentence({
      clozes: [{
        id: 'c1',
        tokenStart: 2,
        tokenEnd: 5,
        createdAt: 1,
        review: {
          state: 'new', due: 1, stability: 0, difficulty: 0,
          elapsedDays: 0, scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0,
        },
      }],
    })], exportedAt), 'sentences/we-must-take-into-account-the-cost.md');

    expect(note).toContain('## Chỗ trống');
    expect(note).toContain('[...]');
  });

  it('keeps notes byte-identical across exports by holding no export timestamp', () => {
    const entries = [word(), sentence()];
    const first = buildVaultNotes(entries, exportedAt);
    const second = buildVaultNotes(entries, exportedAt + 86_400_000);

    const notesOnly = (files: ZipFileLike[]) => files.filter((f) => f.path !== 'README.md');
    expect(notesOnly(second)).toEqual(notesOnly(first));
    expect(noteFor(second, 'words/take-into-account.md')).not.toContain('2026');
  });

  it('carries capture time as the file timestamp so an unzip shows real dates', () => {
    const files = buildVaultNotes([word({ createdAt: 1_700_000_000_000 })], exportedAt);

    expect(files.find((file) => file.path === 'words/take-into-account.md')?.modifiedAt)
      .toBe(1_700_000_000_000);
  });

  it('states in the README that the export is one-way', () => {
    const readme = noteFor(buildVaultNotes([word()], exportedAt), 'README.md');

    expect(readme).toContain('one-way');
    expect(readme).toContain('CC BY-SA');
  });
});

type ZipFileLike = { path: string; text: string; modifiedAt?: number };

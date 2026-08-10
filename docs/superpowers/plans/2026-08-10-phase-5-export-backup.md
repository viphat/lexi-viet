# Phase 5 Export and Backup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a learner export their collection as an Obsidian-ready vault ZIP and as a versioned backup JSON, and restore that backup.

**Architecture:** Three pure modules do the interesting work — `zip.ts` writes a stored-method archive, `vault-export.ts` renders Markdown notes, `backup.ts` builds and validates the backup document. `entry-store.ts` gains one snapshot read and one atomic restore write. The dashboard assembles artifacts and performs the object-URL download, because a download click needs a user gesture in a page.

**Tech Stack:** TypeScript, WXT, React 19, Vitest with jsdom and `wxt/testing/fake-browser`, Testing Library. No new dependency.

**Design spec:** `docs/superpowers/specs/2026-08-10-phase-5-export-backup-design.md`

## Global Constraints

Every task's requirements implicitly include this section.

- **No new runtime dependency.** Runtime deps stay exactly `react`, `react-dom`, `ts-fsrs`.
- **No new manifest permission.** The array stays `['activeTab', 'contextMenus', 'scripting', 'storage', 'tts', 'unlimitedStorage']`. Do not add `downloads`.
- **No network request.** `src/lib/net.ts` remains the only module that calls `fetch`. Phase 5 adds none.
- **`src/lib/entry-store.ts` is the only module that touches `browser.storage.local`.** `tests/architecture.test.ts` enforces this mechanically.
- **`zip.ts`, `vault-export.ts`, and `backup.ts` must be pure:** no `wxt/browser` import, no `Date.now()`. They take `now`/`exportedAt` as a parameter. Task 8 enforces this with a test.
- **All visible UI strings are English.** Only *exported note content* uses Vietnamese headings (`## Nghĩa`, `## Phiên âm`, `## Ngữ cảnh`, `## Ghi chú`, `## Chỗ trống`).
- **`@testing-library/jest-dom` is NOT installed and must not be added.** Use plain DOM assertions: `expect(el.textContent).toContain('x')`, `expect(button.disabled).toBe(true)`, `expect(el).toBeTruthy()`.
- **`tsconfig.json` excludes `tests`,** so `npm run typecheck` does not check test files. Fixtures are not compiler-checked — get them right by hand.
- **A rejected request writes nothing.** Validate fully before any `set`.
- **Untrusted text stays inert.** Entry text, notes, tags, URLs, and AI output appear in exports only through the YAML quoting rules in Task 2.
- **Follow TDD:** write the failing test, watch it fail, implement, watch it pass, commit.

## File Structure

| File | Responsibility | Task |
| --- | --- | --- |
| `src/lib/zip.ts` | Create. Stored-method ZIP container and CRC-32. | 1 |
| `tests/zip.test.ts` | Create. Byte offsets, CRC check value, real `unzip -t`, bounds. | 1 |
| `src/lib/vault-export.ts` | Create. Slugs, YAML quoting, note rendering, README. | 2 |
| `tests/vault-export.test.ts` | Create. Collisions, injection, byte stability, omitted sections. | 2 |
| `src/shared/backup.ts` | Create. Document, snapshot, request, result, and error types. | 3 |
| `src/lib/backup.ts` | Create then extend. Document build and validation. | 3, 4 |
| `tests/backup.test.ts` | Create then extend. Round-trip, rejections, salvage counts. | 3, 4 |
| `src/lib/entry-store.ts` | Modify. Add `readBackupSnapshot` and `restoreBackup`. | 5 |
| `tests/backup-store.test.ts` | Create. Credential absence, single `set`, untouched keys. | 5 |
| `src/shared/model.ts` | Modify. Add `BackupRuntimeRequest` to `LexiVietRequest`. | 6 |
| `entrypoints/background.ts` | Modify. Route `export-snapshot` and `restore-backup`. | 6 |
| `tests/backup-background.test.ts` | Create. Route wiring and quota mapping. | 6 |
| `entrypoints/dashboard/download.ts` | Create. Object-URL anchor click. | 7 |
| `entrypoints/dashboard/BackupPanel.tsx` | Create. Settings section with three actions. | 7 |
| `entrypoints/dashboard/SettingsView.tsx` | Modify. Render `<BackupPanel />`. | 7 |
| `tests/backup-panel.test.tsx` | Create. Confirmation gate, error sentences, no-op export. | 7 |
| `tests/config.test.ts` | Modify. Assert `downloads` absent. | 8 |
| `tests/architecture.test.ts` | Modify. Assert builder purity. | 8 |
| `README.md`, `AGENTS.md` | Modify. Document Phase 5. | 8 |

---

### Task 1: ZIP container writer

A stored-method ZIP needs CRC-32 and three record layouts. Hand-rolling it is what keeps the phase dependency-free.

**Files:**
- Create: `src/lib/zip.ts`
- Test: `tests/zip.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `interface ZipFile { path: string; text: string; modifiedAt?: number }`, `type ZipBuildResult = { ok: true; bytes: Uint8Array } | { ok: false; code: 'EXPORT_TOO_LARGE' }`, `function buildZip(files: ZipFile[]): ZipBuildResult`, `function crc32(bytes: Uint8Array): number`, `const zipMaxFiles = 65_535`.

- [ ] **Step 1: Write the failing CRC-32 and structure test**

Create `tests/zip.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { buildZip, crc32, zipMaxFiles } from '../src/lib/zip';

const encoder = new TextEncoder();

function u16(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset).getUint16(offset, true);
}

function u32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset).getUint32(offset, true);
}

describe('crc32', () => {
  // 0xCBF43926 is the published check value for CRC-32/ISO-HDLC, the variant
  // ZIP uses. Asserting it means a table or shift bug cannot pass silently.
  it('matches the standard check value for "123456789"', () => {
    expect(crc32(encoder.encode('123456789'))).toBe(0xcbf43926);
  });

  it('returns 0 for empty input', () => {
    expect(crc32(new Uint8Array())).toBe(0);
  });
});

describe('buildZip', () => {
  it('writes a local header, a central directory, and an EOCD', () => {
    const result = buildZip([{ path: 'a.md', text: 'hello' }]);
    if (!result.ok) throw new Error('expected ok');
    const bytes = result.bytes;

    expect(u32(bytes, 0)).toBe(0x04034b50);          // local file header
    expect(u16(bytes, 8)).toBe(0);                    // stored, no compression
    expect(u32(bytes, 14)).toBe(crc32(encoder.encode('hello')));
    expect(u32(bytes, 18)).toBe(5);                   // compressed size
    expect(u32(bytes, 22)).toBe(5);                   // uncompressed size
    expect(u16(bytes, 26)).toBe(4);                   // 'a.md'

    const eocd = bytes.length - 22;
    expect(u32(bytes, eocd)).toBe(0x06054b50);
    expect(u16(bytes, eocd + 10)).toBe(1);            // one entry
    expect(u32(bytes, u32(bytes, eocd + 16))).toBe(0x02014b50); // CD at its offset
  });

  it('stores file bytes verbatim after the header', () => {
    const result = buildZip([{ path: 'a.md', text: 'hello' }]);
    if (!result.ok) throw new Error('expected ok');

    const body = result.bytes.slice(30 + 4, 30 + 4 + 5);
    expect(new TextDecoder().decode(body)).toBe('hello');
  });

  it('sets the UTF-8 name flag so non-ASCII content is unambiguous', () => {
    const result = buildZip([{ path: 'a.md', text: 'Nghĩa' }]);
    if (!result.ok) throw new Error('expected ok');

    expect(u16(result.bytes, 6) & 0x0800).toBe(0x0800);
  });

  it('produces identical bytes for identical input', () => {
    const files = [{ path: 'a.md', text: 'one', modifiedAt: 1_700_000_000_000 }];

    expect(buildZip(files)).toEqual(buildZip(files));
  });

  it('refuses more files than the 16-bit entry count can address', () => {
    const files = Array.from({ length: zipMaxFiles + 1 }, (_unused, index) => ({
      path: `n${index}.md`, text: 'x',
    }));

    expect(buildZip(files)).toEqual({ ok: false, code: 'EXPORT_TOO_LARGE' });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/zip.test.ts`
Expected: FAIL — `Failed to resolve import "../src/lib/zip"`.

- [ ] **Step 3: Implement the ZIP writer**

Create `src/lib/zip.ts`:

```ts
/**
 * A stored-method (uncompressed) ZIP writer. Hand-rolled so Phase 5 adds no
 * runtime dependency: a ZIP holding uncompressed files needs only CRC-32 and
 * three fixed record layouts.
 *
 * Moving to deflate (method 8) via `CompressionStream('deflate-raw')` would
 * change the method field and the compressed-size field and leave everything
 * else here intact.
 */

export interface ZipFile {
  path: string;
  text: string;
  /**
   * Epoch ms written as the entry's DOS timestamp. Passed in rather than read
   * from the clock so a repeated export of unchanged data is byte-identical.
   * Absent means the 1980 DOS epoch.
   */
  modifiedAt?: number;
}

export type ZipBuildResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; code: 'EXPORT_TOO_LARGE' };

/** The end-of-central-directory entry count is 16-bit. */
export const zipMaxFiles = 65_535;
/** Local-header offsets in the central directory are 32-bit. */
export const zipMaxBytes = 0xffff_ffff;

const localHeaderSize = 30;
const centralHeaderSize = 46;
const eocdSize = 22;
const utf8NameFlag = 0x0800;
const versionNeeded = 20;

const crcTable = buildCrcTable();

function buildCrcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = crcTable[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * DOS date/time, which counts years from 1980 and seconds in units of two.
 * Anything earlier clamps to the epoch rather than writing a negative year.
 */
function dosDateTime(epochMs: number | undefined): { date: number; time: number } {
  if (epochMs === undefined) return { date: 0x0021, time: 0 };
  const at = new Date(epochMs);
  const year = at.getFullYear();
  if (!Number.isFinite(year) || year < 1980) return { date: 0x0021, time: 0 };

  return {
    date: ((year - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
  };
}

class ByteWriter {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  private offset = 0;

  constructor(size: number) {
    this.bytes = new Uint8Array(size);
    this.view = new DataView(this.bytes.buffer);
  }

  get position(): number {
    return this.offset;
  }

  u16(value: number): void {
    this.view.setUint16(this.offset, value, true);
    this.offset += 2;
  }

  u32(value: number): void {
    this.view.setUint32(this.offset, value >>> 0, true);
    this.offset += 4;
  }

  raw(value: Uint8Array): void {
    this.bytes.set(value, this.offset);
    this.offset += value.length;
  }
}

export function buildZip(files: ZipFile[]): ZipBuildResult {
  if (files.length > zipMaxFiles) return { ok: false, code: 'EXPORT_TOO_LARGE' };

  const encoder = new TextEncoder();
  const records = files.map((file) => {
    const nameBytes = encoder.encode(file.path);
    const body = encoder.encode(file.text);
    return { nameBytes, body, crc: crc32(body), ...dosDateTime(file.modifiedAt) };
  });

  const total = records.reduce(
    (sum, record) =>
      sum
      + localHeaderSize + record.nameBytes.length + record.body.length
      + centralHeaderSize + record.nameBytes.length,
    eocdSize,
  );
  if (total > zipMaxBytes) return { ok: false, code: 'EXPORT_TOO_LARGE' };

  const writer = new ByteWriter(total);
  const offsets: number[] = [];

  for (const record of records) {
    offsets.push(writer.position);
    writer.u32(0x04034b50);
    writer.u16(versionNeeded);
    writer.u16(utf8NameFlag);
    writer.u16(0);                       // stored
    writer.u16(record.time);
    writer.u16(record.date);
    writer.u32(record.crc);
    writer.u32(record.body.length);      // compressed size == uncompressed
    writer.u32(record.body.length);
    writer.u16(record.nameBytes.length);
    writer.u16(0);                       // no extra field
    writer.raw(record.nameBytes);
    writer.raw(record.body);
  }

  const centralStart = writer.position;

  records.forEach((record, index) => {
    writer.u32(0x02014b50);
    writer.u16(versionNeeded);           // version made by
    writer.u16(versionNeeded);
    writer.u16(utf8NameFlag);
    writer.u16(0);
    writer.u16(record.time);
    writer.u16(record.date);
    writer.u32(record.crc);
    writer.u32(record.body.length);
    writer.u32(record.body.length);
    writer.u16(record.nameBytes.length);
    writer.u16(0);                       // extra
    writer.u16(0);                       // comment
    writer.u16(0);                       // disk number start
    writer.u16(0);                       // internal attributes
    writer.u32(0);                       // external attributes
    writer.u32(offsets[index]);
    writer.raw(record.nameBytes);
  });

  const centralSize = writer.position - centralStart;

  writer.u32(0x06054b50);
  writer.u16(0);                         // this disk
  writer.u16(0);                         // disk with the central directory
  writer.u16(records.length);
  writer.u16(records.length);
  writer.u32(centralSize);
  writer.u32(centralStart);
  writer.u16(0);                         // no archive comment

  return { ok: true, bytes: writer.bytes };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/zip.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Add the external unzip oracle**

A self-consistent format writer can be confidently wrong. Append to `tests/zip.test.ts`:

```ts
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function unzipAvailable(): boolean {
  try {
    execFileSync('unzip', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Skipped rather than failed where `unzip` is absent: a missing system tool is
// not a defect in this module. Every environment that has it gets the check.
describe.skipIf(!unzipAvailable())('buildZip external validation', () => {
  it('produces an archive the operating system unzip accepts', () => {
    const result = buildZip([
      { path: 'README.md', text: '# LexiViet' },
      { path: 'words/take-into-account.md', text: '# take into account\n\n## Nghĩa\ncân nhắc' },
    ]);
    if (!result.ok) throw new Error('expected ok');

    const dir = mkdtempSync(join(tmpdir(), 'lexiviet-zip-'));
    const archive = join(dir, 'vault.zip');
    writeFileSync(archive, result.bytes);

    // -t tests every CRC in the archive; a wrong CRC or size fails here.
    expect(() => execFileSync('unzip', ['-t', archive], { stdio: 'pipe' })).not.toThrow();

    const listing = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' });
    expect(listing.split('\n').filter(Boolean).sort())
      .toEqual(['README.md', 'words/take-into-account.md']);
  });
});
```

- [ ] **Step 6: Run the whole file to verify the oracle passes**

Run: `npx vitest run tests/zip.test.ts`
Expected: PASS. If `unzip` is unavailable the last block reports as skipped, which is acceptable.

- [ ] **Step 7: Commit**

```bash
git add src/lib/zip.ts tests/zip.test.ts
git commit -m "feat: add a dependency-free stored-method ZIP writer"
```

---

### Task 2: Vault note builder

**Files:**
- Create: `src/lib/vault-export.ts`
- Test: `tests/vault-export.test.ts`

**Interfaces:**
- Consumes: `ZipFile` from Task 1; `Entry`, `WordEntry`, `SentenceEntry`, `Occurrence` from `src/shared/model`; `blankedSentence` from `src/lib/cloze`; `tokenizeSentence` from `src/lib/tokenize`.
- Produces: `function buildVaultNotes(entries: Entry[], exportedAt: number): ZipFile[]`, `function slugify(text: string): string`, `function quoteYaml(value: string): string`.

- [ ] **Step 1: Write the failing test**

Create `tests/vault-export.test.ts`:

```ts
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/vault-export.test.ts`
Expected: FAIL — `Failed to resolve import "../src/lib/vault-export"`.

- [ ] **Step 3: Implement the note builder**

Create `src/lib/vault-export.ts`:

```ts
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

function formatDate(epochMs: number): string {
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/vault-export.test.ts`
Expected: PASS. If the collision test fails on ordering, check that `buildVaultNotes` sorts by `createdAt` **before** assigning names and sorts by `path` only at the end.

- [ ] **Step 5: Commit**

```bash
git add src/lib/vault-export.ts tests/vault-export.test.ts
git commit -m "feat: render captured entries as Obsidian vault notes"
```

---

### Task 3: Backup types, document build, and required-data validation

This task rejects malformed **required** data. Task 4 adds salvage of malformed **optional** annotations.

**Files:**
- Create: `src/shared/backup.ts`, `src/lib/backup.ts`
- Test: `tests/backup.test.ts`

**Interfaces:**
- Consumes: `Entry`, `Occurrence` from `src/shared/model`; `ReviewLogRecord`, `ReviewSettings`, `defaultReviewSettings`, `reviewLogLimit` from `src/shared/review`; `AiSettings`, `defaultAiSettings` from `src/shared/enrichment`.
- Produces: `backupFormat`, `backupVersion`, `BackupSnapshot`, `BackupDocument`, `DiscardCounts`, `BackupParseErrorCode`, `BackupErrorCode`, `BackupParseResult`, `RestoreBackupResult`, `BackupRuntimeRequest`, `emptyDiscardCounts()`, `totalDiscarded(counts)`, `buildBackupDocument(snapshot, appVersion)`, `parseBackupDocument(text)`.

- [ ] **Step 1: Write the failing test**

Create `tests/backup.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { buildBackupDocument, parseBackupDocument } from '../src/lib/backup';
import type { BackupSnapshot } from '../src/shared/backup';
import { defaultReviewSettings } from '../src/shared/review';
import type { WordEntry } from '../src/shared/model';

const word = (overrides: Partial<WordEntry> = {}): WordEntry => ({
  kind: 'word',
  id: 'w1',
  text: 'take into account',
  normalized: 'take into account',
  note: '',
  tags: ['finance'],
  occurrences: [{
    sourceTitle: 'Costs',
    sourceUrl: 'https://example.com/a',
    sourceDomain: 'example.com',
    surrounding: 'we must take into account the cost',
    capturedAt: 100,
  }],
  createdAt: 100,
  updatedAt: 200,
  status: 'inbox',
  ...overrides,
});

const snapshot = (overrides: Partial<BackupSnapshot> = {}): BackupSnapshot => ({
  entries: [word()],
  reviewLog: [{
    entryId: 'w1', cardKind: 'word', grade: 'good',
    reviewedAt: 300, previousState: 'new', elapsedDays: 0, scheduledDays: 1,
  }],
  reviewSettings: { dailyNewLimit: 30 },
  aiSettings: { provider: 'openai', model: 'gpt-5.6-luna' },
  exportedAt: 1_754_784_000_000,
  ...overrides,
});

const documentText = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ ...buildBackupDocument(snapshot(), '0.2.0'), ...overrides });

describe('buildBackupDocument', () => {
  it('stamps the format, version, export time, and app version', () => {
    const document = buildBackupDocument(snapshot(), '0.2.0');

    expect(document.format).toBe('lexiviet.backup');
    expect(document.version).toBe(1);
    expect(document.exportedAt).toBe(1_754_784_000_000);
    expect(document.appVersion).toBe('0.2.0');
  });

  it('carries entries, log, review settings, and AI settings verbatim', () => {
    const source = snapshot();
    const document = buildBackupDocument(source, '0.2.0');

    expect(document.entries).toEqual(source.entries);
    expect(document.reviewLog).toEqual(source.reviewLog);
    expect(document.reviewSettings).toEqual(source.reviewSettings);
    expect(document.aiSettings).toEqual(source.aiSettings);
  });
});

describe('parseBackupDocument', () => {
  it('round-trips a document it built', () => {
    const result = parseBackupDocument(documentText());
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.entries).toEqual(snapshot().entries);
    expect(result.document.reviewLog).toEqual(snapshot().reviewLog);
    expect(result.document.reviewSettings).toEqual({ dailyNewLimit: 30 });
  });

  it('rejects text that is not JSON', () => {
    expect(parseBackupDocument('{not json')).toEqual({ ok: false, code: 'INVALID_JSON' });
  });

  it('rejects another document format', () => {
    expect(parseBackupDocument(JSON.stringify({
      format: 'lexiviet.dictionary', version: 1,
    }))).toEqual({ ok: false, code: 'UNSUPPORTED_DOCUMENT' });
  });

  it('rejects a future document version rather than guessing at it', () => {
    expect(parseBackupDocument(documentText({ version: 2 })))
      .toEqual({ ok: false, code: 'UNSUPPORTED_DOCUMENT' });
  });

  it('accepts a document whose appVersion is unknown', () => {
    expect(parseBackupDocument(documentText({ appVersion: '9.9.9' })).ok).toBe(true);
  });

  it('rejects a missing entries array', () => {
    expect(parseBackupDocument(documentText({ entries: 'nope' })))
      .toEqual({ ok: false, code: 'INVALID_ENTRY' });
  });

  it('accepts an empty collection', () => {
    expect(parseBackupDocument(documentText({ entries: [], reviewLog: [] })).ok).toBe(true);
  });

  it.each([
    ['kind', { kind: 'paragraph' }],
    ['id', { id: 42 }],
    ['text', { text: null }],
    ['note', { note: 7 }],
    ['tags', { tags: 'finance' }],
    ['createdAt', { createdAt: 'yesterday' }],
    ['status', { status: 'deleted' }],
    ['occurrences', { occurrences: [{ sourceUrl: 'https://x.example' }] }],
  ])('rejects an entry with a malformed required %s', (_field, override) => {
    expect(parseBackupDocument(documentText({
      entries: [{ ...word(), ...override }],
    }))).toEqual({ ok: false, code: 'INVALID_ENTRY' });
  });

  it('rejects a sentence entry with no source', () => {
    expect(parseBackupDocument(documentText({
      entries: [{
        kind: 'sentence', id: 's1', text: 'A sentence.', note: '', tags: [],
        createdAt: 1, updatedAt: 1, status: 'inbox',
      }],
    }))).toEqual({ ok: false, code: 'INVALID_ENTRY' });
  });

  it('rejects two entries claiming one id', () => {
    expect(parseBackupDocument(documentText({
      entries: [word({ id: 'dup' }), word({ id: 'dup' })],
    }))).toEqual({ ok: false, code: 'DUPLICATE_ID' });
  });

  it('drops a malformed review log record rather than the whole file', () => {
    const result = parseBackupDocument(documentText({
      reviewLog: [{ entryId: 'w1', grade: 'sideways' }],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.reviewLog).toEqual([]);
  });

  it('falls back to default review settings when they are malformed', () => {
    const result = parseBackupDocument(documentText({
      reviewSettings: { dailyNewLimit: 9_000 },
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.reviewSettings).toEqual(defaultReviewSettings);
    expect(result.discarded.reviewSettings).toBe(1);
  });

  it('falls back to default AI settings for an unknown provider', () => {
    const result = parseBackupDocument(documentText({
      aiSettings: { provider: 'nonesuch', model: 'x' },
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.aiSettings.provider).toBe('openai');
    expect(result.discarded.aiSettings).toBe(1);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/backup.test.ts`
Expected: FAIL — `Failed to resolve import "../src/lib/backup"`.

- [ ] **Step 3: Write the shared types**

Create `src/shared/backup.ts`:

```ts
import type { AiSettings } from './enrichment';
import type { Entry } from './model';
import type { ReviewLogRecord, ReviewSettings } from './review';

export const backupFormat = 'lexiviet.backup';
export const backupVersion = 1;

/**
 * One read of the learner's own data. Assembled in `entry-store.ts` from four
 * NAMED getters, never by enumerating storage keys: the API key and the
 * dictionary are absent because nothing asked for them, which is what makes the
 * exclusion structural instead of a filter someone must remember to maintain.
 */
export interface BackupSnapshot {
  entries: Entry[];
  reviewLog: ReviewLogRecord[];
  reviewSettings: ReviewSettings;
  aiSettings: AiSettings;
  /**
   * Stamped by `entry-store.ts`, which is allowed to read the clock. It travels
   * with the snapshot so the dashboard never calls `Date.now()` — the clock is
   * read only in background-side code, and a filename stamp is not a reason to
   * break that.
   */
  exportedAt: number;
}

export interface BackupDocument {
  format: typeof backupFormat;
  version: typeof backupVersion;
  exportedAt: number;
  /** Informational for a human reading the file later. Never gates a restore. */
  appVersion: string;
  entries: Entry[];
  reviewLog: ReviewLogRecord[];
  reviewSettings: ReviewSettings;
  aiSettings: AiSettings;
}

/**
 * Per-field rather than one total so the panel can name what was lost.
 * "3 discarded" invites the learner to guess; "3 AI annotations discarded"
 * tells them what to request again.
 */
export interface DiscardCounts {
  review: number;
  clozes: number;
  googleTranslation: number;
  aiAnnotation: number;
  reviewSettings: number;
  aiSettings: number;
  reviewLogTrimmed: number;
}

export function emptyDiscardCounts(): DiscardCounts {
  return {
    review: 0,
    clozes: 0,
    googleTranslation: 0,
    aiAnnotation: 0,
    reviewSettings: 0,
    aiSettings: 0,
    reviewLogTrimmed: 0,
  };
}

export function totalDiscarded(counts: DiscardCounts): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

export type BackupParseErrorCode =
  | 'INVALID_JSON'
  | 'UNSUPPORTED_DOCUMENT'
  | 'INVALID_ENTRY'
  | 'DUPLICATE_ID';

/** Restore can additionally fail on the write. */
export type BackupErrorCode = BackupParseErrorCode | 'STORAGE_QUOTA_EXCEEDED';

/**
 * `EXPORT_EMPTY` and `EXPORT_TOO_LARGE` are deliberately absent: both are
 * decided in the dashboard or the ZIP writer before any request is sent, so
 * they never cross the runtime boundary.
 */
export type ExportErrorCode = 'EXPORT_EMPTY' | 'EXPORT_TOO_LARGE';

export type BackupParseResult =
  | { ok: true; document: BackupDocument; discarded: DiscardCounts }
  | { ok: false; code: BackupParseErrorCode };

export type RestoreBackupResult =
  | { ok: true; entries: number; discarded: DiscardCounts }
  | { ok: false; code: BackupErrorCode };

export type BackupRuntimeRequest =
  | { type: 'export-snapshot' }
  | { type: 'restore-backup'; text: string };
```

- [ ] **Step 4: Implement build and required-data validation**

Create `src/lib/backup.ts`:

```ts
import {
  backupFormat,
  backupVersion,
  emptyDiscardCounts,
  type BackupDocument,
  type BackupParseResult,
  type BackupSnapshot,
  type DiscardCounts,
} from '../shared/backup';
import { defaultAiSettings, findProvider, type AiSettings } from '../shared/enrichment';
import type { Entry, Occurrence, Status } from '../shared/model';
import {
  defaultReviewSettings,
  maxDailyNewLimit,
  minDailyNewLimit,
  reviewGrades,
  reviewLogLimit,
  type ReviewLogRecord,
  type ReviewSettings,
} from '../shared/review';

export function buildBackupDocument(
  snapshot: BackupSnapshot,
  appVersion: string,
): BackupDocument {
  return {
    format: backupFormat,
    version: backupVersion,
    exportedAt: snapshot.exportedAt,
    appVersion,
    entries: snapshot.entries,
    reviewLog: snapshot.reviewLog,
    reviewSettings: snapshot.reviewSettings,
    aiSettings: snapshot.aiSettings,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isStatus(value: unknown): value is Status {
  return value === 'inbox' || value === 'archived';
}

function parseOccurrence(value: unknown): Occurrence | undefined {
  if (!isRecord(value)) return undefined;
  const { sourceTitle, sourceUrl, sourceDomain, surrounding, capturedAt } = value;

  if (
    typeof sourceTitle !== 'string' || typeof sourceUrl !== 'string'
    || typeof sourceDomain !== 'string' || typeof surrounding !== 'string'
    || !isFiniteNumber(capturedAt)
  ) {
    return undefined;
  }

  return { sourceTitle, sourceUrl, sourceDomain, surrounding, capturedAt };
}

/**
 * The fields every entry must have to be an entry at all. A failure here
 * rejects the whole file, because a record missing its text or id is not
 * salvageable — unlike an annotation, which Task 4 drops individually.
 */
interface RequiredEntryFields {
  id: string;
  text: string;
  note: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  status: Status;
}

function parseRequiredFields(value: Record<string, unknown>): RequiredEntryFields | undefined {
  const { id, text, note, tags, createdAt, updatedAt, status } = value;

  if (
    typeof id !== 'string' || id === ''
    || typeof text !== 'string' || text === ''
    || typeof note !== 'string'
    || !isStringArray(tags)
    || !isFiniteNumber(createdAt)
    || !isFiniteNumber(updatedAt)
    || !isStatus(status)
  ) {
    return undefined;
  }

  return { id, text, note, tags, createdAt, updatedAt, status };
}

/**
 * Returns the entry with every optional annotation stripped. Task 4 replaces
 * this with a version that salvages the valid ones and counts the rest.
 */
function parseEntry(value: unknown, _discarded: DiscardCounts): Entry | undefined {
  if (!isRecord(value)) return undefined;
  const required = parseRequiredFields(value);
  if (!required) return undefined;

  if (value.kind === 'word') {
    if (!Array.isArray(value.occurrences)) return undefined;
    const occurrences = value.occurrences.map(parseOccurrence);
    if (occurrences.some((occurrence) => occurrence === undefined)) return undefined;
    const normalized = typeof value.normalized === 'string' ? value.normalized : undefined;
    if (normalized === undefined) return undefined;

    return {
      kind: 'word',
      ...required,
      normalized,
      occurrences: occurrences as Occurrence[],
    };
  }

  if (value.kind === 'sentence') {
    const source = parseOccurrence(value.source);
    if (!source) return undefined;

    return { kind: 'sentence', ...required, source };
  }

  return undefined;
}

function parseReviewLog(value: unknown, discarded: DiscardCounts): ReviewLogRecord[] {
  if (!Array.isArray(value)) return [];

  const records = value.filter((record): record is ReviewLogRecord => {
    if (!isRecord(record)) return false;
    return typeof record.entryId === 'string'
      && (record.cardKind === 'word' || record.cardKind === 'cloze')
      && reviewGrades.includes(record.grade as ReviewLogRecord['grade'])
      && isFiniteNumber(record.reviewedAt)
      && typeof record.previousState === 'string'
      && isFiniteNumber(record.elapsedDays)
      && isFiniteNumber(record.scheduledDays)
      && (record.clozeId === undefined || typeof record.clozeId === 'string');
  });

  if (records.length <= reviewLogLimit) return records;

  // The store enforces this bound on every write, so trimming here matches what
  // storage would end up holding anyway.
  discarded.reviewLogTrimmed = records.length - reviewLogLimit;
  return records.slice(records.length - reviewLogLimit);
}

function parseReviewSettings(value: unknown, discarded: DiscardCounts): ReviewSettings {
  if (
    isRecord(value)
    && Number.isInteger(value.dailyNewLimit)
    && (value.dailyNewLimit as number) >= minDailyNewLimit
    && (value.dailyNewLimit as number) <= maxDailyNewLimit
  ) {
    return { dailyNewLimit: value.dailyNewLimit as number };
  }

  discarded.reviewSettings = 1;
  return { ...defaultReviewSettings };
}

function parseAiSettings(value: unknown, discarded: DiscardCounts): AiSettings {
  if (
    isRecord(value)
    && typeof value.provider === 'string'
    && findProvider(value.provider) !== undefined
    && typeof value.model === 'string'
    && value.model.trim() !== ''
  ) {
    return { provider: findProvider(value.provider)!.id, model: value.model };
  }

  discarded.aiSettings = 1;
  return defaultAiSettings();
}

export function parseBackupDocument(text: string): BackupParseResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, code: 'INVALID_JSON' };
  }

  if (!isRecord(value) || value.format !== backupFormat || value.version !== backupVersion) {
    return { ok: false, code: 'UNSUPPORTED_DOCUMENT' };
  }

  if (!Array.isArray(value.entries)) return { ok: false, code: 'INVALID_ENTRY' };

  const discarded = emptyDiscardCounts();
  const entries = value.entries.map((entry) => parseEntry(entry, discarded));
  if (entries.some((entry) => entry === undefined)) {
    return { ok: false, code: 'INVALID_ENTRY' };
  }

  const validEntries = entries as Entry[];
  if (new Set(validEntries.map((entry) => entry.id)).size !== validEntries.length) {
    return { ok: false, code: 'DUPLICATE_ID' };
  }

  return {
    ok: true,
    discarded,
    document: {
      format: backupFormat,
      version: backupVersion,
      exportedAt: isFiniteNumber(value.exportedAt) ? value.exportedAt : 0,
      appVersion: typeof value.appVersion === 'string' ? value.appVersion : 'unknown',
      entries: validEntries,
      reviewLog: parseReviewLog(value.reviewLog, discarded),
      reviewSettings: parseReviewSettings(value.reviewSettings, discarded),
      aiSettings: parseAiSettings(value.aiSettings, discarded),
    },
  };
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run tests/backup.test.ts`
Expected: PASS.

- [ ] **Step 6: Type-check**

Run: `npm run typecheck`
Expected: no output.

- [ ] **Step 7: Commit**

```bash
git add src/shared/backup.ts src/lib/backup.ts tests/backup.test.ts
git commit -m "feat: build and validate a versioned backup document"
```

---

### Task 4: Salvage optional annotations and count discards

The spec's asymmetry: required data rejects the file, a malformed optional annotation is dropped from its one entry and counted.

**Files:**
- Modify: `src/lib/backup.ts` (replace `parseEntry` and add annotation parsers)
- Test: `tests/backup.test.ts` (append a describe block)

**Interfaces:**
- Consumes: everything from Task 3.
- Produces: no new exported names. `parseBackupDocument` now populates `discarded.review`, `.clozes`, `.googleTranslation`, `.aiAnnotation`.

- [ ] **Step 1: Write the failing test**

Append to `tests/backup.test.ts`:

```ts
const card = {
  state: 'review', due: 5_000, stability: 3.1, difficulty: 5.2,
  elapsedDays: 1, scheduledDays: 4, learningSteps: 0, reps: 3, lapses: 0,
};

describe('parseBackupDocument optional annotations', () => {
  it('keeps a valid review card, cloze, translation, and AI annotation', () => {
    const result = parseBackupDocument(documentText({
      entries: [
        word({
          review: card,
          googleTranslation: {
            text: 'cân nhắc', detectedSourceLanguage: 'en', requestedAt: 1,
          },
          aiAnnotation: {
            translation: 'cân nhắc',
            insight: {
              meaning: 'cân nhắc', partOfSpeech: 'động từ', usage: 'u',
              example: 'e', exampleTranslation: 'et',
            },
            rawText: '{}', provider: 'openai', model: 'gpt-5.6-luna', requestedAt: 2,
          },
        }),
        {
          kind: 'sentence', id: 's1', text: 'A sentence here.', note: '', tags: [],
          createdAt: 1, updatedAt: 1, status: 'inbox',
          source: {
            sourceTitle: 't', sourceUrl: 'https://x.example', sourceDomain: 'x.example',
            surrounding: 's', capturedAt: 1,
          },
          clozes: [{ id: 'c1', tokenStart: 0, tokenEnd: 1, createdAt: 1, review: card }],
        },
      ],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    const [first, second] = result.document.entries;
    expect(first.kind === 'word' && first.review?.state).toBe('review');
    expect(first.googleTranslation?.text).toBe('cân nhắc');
    expect(first.aiAnnotation?.insight?.partOfSpeech).toBe('động từ');
    expect(second.kind === 'sentence' && second.clozes).toHaveLength(1);
    expect(result.discarded).toMatchObject({
      review: 0, clozes: 0, googleTranslation: 0, aiAnnotation: 0,
    });
  });

  it('drops a malformed review card but keeps the entry and counts the loss', () => {
    const result = parseBackupDocument(documentText({
      entries: [word({ review: { state: 'sideways', due: 'soon' } })],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    const [entry] = result.document.entries;
    expect(entry.id).toBe('w1');
    expect(entry.kind === 'word' && entry.review).toBeUndefined();
    expect(result.discarded.review).toBe(1);
  });

  it('drops a malformed AI annotation but keeps a valid Google translation', () => {
    const result = parseBackupDocument(documentText({
      entries: [word({
        googleTranslation: {
          text: 'cân nhắc', detectedSourceLanguage: 'en', requestedAt: 1,
        },
        aiAnnotation: { translation: 42 },
      })],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    const [entry] = result.document.entries;
    expect(entry.googleTranslation?.text).toBe('cân nhắc');
    expect(entry.aiAnnotation).toBeUndefined();
    expect(result.discarded.aiAnnotation).toBe(1);
    expect(result.discarded.googleTranslation).toBe(0);
  });

  // A null insight is valid: the AI reply did not yield JSON and `rawText`
  // holds it. Dropping the whole annotation would lose the translation too.
  it('keeps an AI annotation whose insight is null', () => {
    const result = parseBackupDocument(documentText({
      entries: [word({
        aiAnnotation: {
          translation: 'cân nhắc', insight: null, rawText: 'not json',
          provider: 'deepseek', model: 'deepseek-v4-flash', requestedAt: 1,
        },
      })],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    expect(result.document.entries[0].aiAnnotation?.insight).toBeNull();
    expect(result.discarded.aiAnnotation).toBe(0);
  });

  it('drops only the malformed clozes and counts each one', () => {
    const result = parseBackupDocument(documentText({
      entries: [{
        kind: 'sentence', id: 's1', text: 'A sentence here.', note: '', tags: [],
        createdAt: 1, updatedAt: 1, status: 'inbox',
        source: {
          sourceTitle: 't', sourceUrl: 'https://x.example', sourceDomain: 'x.example',
          surrounding: 's', capturedAt: 1,
        },
        clozes: [
          { id: 'c1', tokenStart: 0, tokenEnd: 1, createdAt: 1, review: card },
          { id: 'c2', tokenStart: 'two', tokenEnd: 3, createdAt: 1, review: card },
          { id: 'c3', tokenStart: 1, tokenEnd: 2, createdAt: 1 },
        ],
      }],
    }));
    if (!result.ok) throw new Error(`expected ok, got ${result.code}`);

    const [entry] = result.document.entries;
    expect(entry.kind === 'sentence' && entry.clozes?.map((cloze) => cloze.id)).toEqual(['c1']);
    expect(result.discarded.clozes).toBe(2);
  });

  it('never throws on a wildly malformed optional field', () => {
    expect(() => parseBackupDocument(documentText({
      entries: [word({
        review: [] as never,
        googleTranslation: 'nope' as never,
        aiAnnotation: 0 as never,
      })],
    }))).not.toThrow();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/backup.test.ts`
Expected: FAIL — the "keeps a valid review card…" test fails because Task 3's `parseEntry` strips every annotation.

- [ ] **Step 3: Add the annotation parsers**

In `src/lib/backup.ts`, add these above `parseEntry`, and extend the imports with `type AiAnnotation`, `type AiInsight`, `type GoogleTranslation` from `../shared/enrichment` and `type Cloze`, `type CardState`, `type ReviewCard` from `../shared/review`:

```ts
const cardStates: CardState[] = ['new', 'learning', 'review', 'relearning'];

function parseReviewCard(value: unknown): ReviewCard | undefined {
  if (!isRecord(value)) return undefined;
  if (!cardStates.includes(value.state as CardState)) return undefined;

  const numeric = [
    'due', 'stability', 'difficulty', 'elapsedDays',
    'scheduledDays', 'learningSteps', 'reps', 'lapses',
  ] as const;
  if (numeric.some((field) => !isFiniteNumber(value[field]))) return undefined;
  if (value.lastReview !== undefined && !isFiniteNumber(value.lastReview)) return undefined;

  return {
    state: value.state as CardState,
    due: value.due as number,
    stability: value.stability as number,
    difficulty: value.difficulty as number,
    elapsedDays: value.elapsedDays as number,
    scheduledDays: value.scheduledDays as number,
    learningSteps: value.learningSteps as number,
    reps: value.reps as number,
    lapses: value.lapses as number,
    ...(value.lastReview === undefined ? {} : { lastReview: value.lastReview as number }),
  };
}

function parseCloze(value: unknown): Cloze | undefined {
  if (!isRecord(value)) return undefined;
  const review = parseReviewCard(value.review);

  if (
    typeof value.id !== 'string' || value.id === ''
    || !Number.isInteger(value.tokenStart) || !Number.isInteger(value.tokenEnd)
    || (value.tokenStart as number) < 0
    || (value.tokenStart as number) >= (value.tokenEnd as number)
    || !isFiniteNumber(value.createdAt)
    || !review
  ) {
    return undefined;
  }

  return {
    id: value.id,
    tokenStart: value.tokenStart as number,
    tokenEnd: value.tokenEnd as number,
    createdAt: value.createdAt,
    review,
  };
}

function parseGoogleTranslation(value: unknown): GoogleTranslation | undefined {
  if (!isRecord(value)) return undefined;
  const { text, detectedSourceLanguage, requestedAt } = value;

  if (
    typeof text !== 'string' || text === ''
    || typeof detectedSourceLanguage !== 'string'
    || !isFiniteNumber(requestedAt)
  ) {
    return undefined;
  }

  return { text, detectedSourceLanguage, requestedAt };
}

/** Absent rather than `''` when empty, matching how `ai.ts` writes it. */
function parseInsight(value: unknown): AiInsight | undefined {
  if (!isRecord(value)) return undefined;
  const strings = ['meaning', 'partOfSpeech', 'usage', 'example', 'exampleTranslation'] as const;
  if (strings.some((field) => typeof value[field] !== 'string')) return undefined;
  if (value.ipa !== undefined && typeof value.ipa !== 'string') return undefined;

  return {
    meaning: value.meaning as string,
    partOfSpeech: value.partOfSpeech as string,
    usage: value.usage as string,
    example: value.example as string,
    exampleTranslation: value.exampleTranslation as string,
    ...(value.ipa === undefined ? {} : { ipa: value.ipa as string }),
  };
}

function parseAiAnnotation(value: unknown): AiAnnotation | undefined {
  if (!isRecord(value)) return undefined;
  const { translation, insight, rawText, provider, model, requestedAt } = value;

  if (
    typeof translation !== 'string'
    || typeof rawText !== 'string'
    || typeof provider !== 'string' || findProvider(provider) === undefined
    || typeof model !== 'string'
    || !isFiniteNumber(requestedAt)
  ) {
    return undefined;
  }

  // `insight: null` is valid and load-bearing: the reply was not JSON and
  // `rawText` holds it. Rejecting it would discard the translation as well.
  const parsedInsight = insight === null ? null : parseInsight(insight);
  if (parsedInsight === undefined) return undefined;

  return {
    translation,
    insight: parsedInsight,
    rawText,
    provider: findProvider(provider)!.id,
    model,
    requestedAt,
  };
}

/** Present but malformed is a discard; absent is not. */
function salvage<T>(
  raw: unknown,
  parse: (value: unknown) => T | undefined,
  onDiscard: () => void,
): T | undefined {
  if (raw === undefined) return undefined;
  const parsed = parse(raw);
  if (parsed === undefined) onDiscard();
  return parsed;
}
```

- [ ] **Step 4: Replace `parseEntry` so it salvages instead of stripping**

Replace the whole `parseEntry` function in `src/lib/backup.ts` with:

```ts
/**
 * Required fields reject the file; optional annotations are dropped from the
 * single entry that carried one and counted. That asymmetry is the phase
 * design's rule: a record missing its text is not an entry, while a corrupt
 * translation is an entry that has simply lost an annotation.
 */
function parseEntry(value: unknown, discarded: DiscardCounts): Entry | undefined {
  if (!isRecord(value)) return undefined;
  const required = parseRequiredFields(value);
  if (!required) return undefined;

  const googleTranslation = salvage(
    value.googleTranslation, parseGoogleTranslation,
    () => { discarded.googleTranslation += 1; },
  );
  const aiAnnotation = salvage(
    value.aiAnnotation, parseAiAnnotation,
    () => { discarded.aiAnnotation += 1; },
  );
  const annotations = {
    ...(googleTranslation === undefined ? {} : { googleTranslation }),
    ...(aiAnnotation === undefined ? {} : { aiAnnotation }),
  };

  if (value.kind === 'word') {
    if (!Array.isArray(value.occurrences)) return undefined;
    const occurrences = value.occurrences.map(parseOccurrence);
    if (occurrences.some((occurrence) => occurrence === undefined)) return undefined;
    if (typeof value.normalized !== 'string') return undefined;

    const review = salvage(
      value.review, parseReviewCard, () => { discarded.review += 1; },
    );

    return {
      kind: 'word',
      ...required,
      normalized: value.normalized,
      occurrences: occurrences as Occurrence[],
      ...(review === undefined ? {} : { review }),
      ...annotations,
    };
  }

  if (value.kind === 'sentence') {
    const source = parseOccurrence(value.source);
    if (!source) return undefined;

    let clozes: Cloze[] | undefined;
    if (Array.isArray(value.clozes)) {
      const parsed = value.clozes.map(parseCloze);
      discarded.clozes += parsed.filter((cloze) => cloze === undefined).length;
      clozes = parsed.filter((cloze): cloze is Cloze => cloze !== undefined);
    } else if (value.clozes !== undefined) {
      discarded.clozes += 1;
    }

    return {
      kind: 'sentence',
      ...required,
      source,
      ...(clozes === undefined ? {} : { clozes }),
      ...annotations,
    };
  }

  return undefined;
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run tests/backup.test.ts`
Expected: PASS, all Task 3 and Task 4 tests.

- [ ] **Step 6: Type-check**

Run: `npm run typecheck`
Expected: no output.

- [ ] **Step 7: Commit**

```bash
git add src/lib/backup.ts tests/backup.test.ts
git commit -m "feat: salvage valid annotations from a damaged backup and count the rest"
```

---

### Task 5: Snapshot read and atomic restore in the entry store

**Files:**
- Modify: `src/lib/entry-store.ts`
- Test: `tests/backup-store.test.ts`

**Interfaces:**
- Consumes: `BackupDocument`, `BackupSnapshot` from `src/shared/backup`.
- Produces: `function readBackupSnapshot(): Promise<BackupSnapshot>`, `function restoreBackup(document: BackupDocument): Promise<number>` returning the entry count written. It throws `StorageQuotaExceededError` on a full store, which Task 6 maps to a code.

- [ ] **Step 1: Write the failing test**

Create `tests/backup-store.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  getAiKey,
  getAiSettings,
  getDictionaryStatus,
  importDictionary,
  listEntries,
  listReviewLog,
  mutateEntries,
  readBackupSnapshot,
  restoreBackup,
  saveAiKey,
  saveReviewSettings,
} from '../src/lib/entry-store';
import { backupFormat, backupVersion, type BackupDocument } from '../src/shared/backup';
import type { WordEntry } from '../src/shared/model';

const validImportText = JSON.stringify({
  format: 'lexiviet.dictionary',
  version: 1,
  source: { name: 'Test', attribution: 'Test', license: 'Test' },
  entries: [{ headword: 'run', inflections: ['running'], senses: [{ meanings: ['chạy'] }] }],
});

const word = (id: string): WordEntry => ({
  kind: 'word',
  id,
  text: id,
  normalized: id,
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
});

const document = (entries: WordEntry[]): BackupDocument => ({
  format: backupFormat,
  version: backupVersion,
  exportedAt: 10,
  appVersion: '0.2.0',
  entries,
  reviewLog: [{
    entryId: 'restored', cardKind: 'word', grade: 'good',
    reviewedAt: 5, previousState: 'new', elapsedDays: 0, scheduledDays: 1,
  }],
  reviewSettings: { dailyNewLimit: 7 },
  aiSettings: { provider: 'deepseek', model: 'deepseek-v4-flash' },
});

beforeEach(() => fakeBrowser.reset());
afterEach(() => vi.restoreAllMocks());

describe('readBackupSnapshot', () => {
  it('returns entries, log, and both settings blocks', async () => {
    await mutateEntries((entries) => entries.push(word('a')));
    await saveReviewSettings(42);

    const snapshot = await readBackupSnapshot();

    expect(snapshot.entries.map((entry) => entry.id)).toEqual(['a']);
    expect(snapshot.reviewSettings).toEqual({ dailyNewLimit: 42 });
    expect(snapshot.aiSettings).toEqual(await getAiSettings());
    expect(snapshot.reviewLog).toEqual([]);
  });

  // The panel names its download file from this, so the clock stays on the
  // background side of the boundary where the invariant requires it.
  it('stamps the export time so the dashboard never reads the clock', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_754_784_000_000);

    expect((await readBackupSnapshot()).exportedAt).toBe(1_754_784_000_000);
  });

  // The strongest available form of this assertion: not "the field is absent"
  // but "the saved secret's value appears nowhere in the serialized snapshot".
  it('never carries a configured API key, by value', async () => {
    await saveAiKey('sk-super-secret-value');
    await mutateEntries((entries) => entries.push(word('a')));

    const serialized = JSON.stringify(await readBackupSnapshot());

    expect(serialized).not.toContain('sk-super-secret-value');
    expect(await getAiKey()).toBe('sk-super-secret-value');
  });

  it('never carries dictionary data', async () => {
    await importDictionary(validImportText);

    const serialized = JSON.stringify(await readBackupSnapshot());

    expect(serialized).not.toContain('dictionaryShard');
    expect(serialized).not.toContain('chạy');
  });
});

describe('restoreBackup', () => {
  it('replaces entries, log, and settings with the document contents', async () => {
    await mutateEntries((entries) => entries.push(word('stale')));

    const written = await restoreBackup(document([word('restored')]));

    expect(written).toBe(1);
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['restored']);
    expect(await listReviewLog()).toHaveLength(1);
    expect(await getAiSettings()).toEqual({
      provider: 'deepseek', model: 'deepseek-v4-flash',
    });
  });

  // One `set` is applied atomically. Two would let a quota failure land between
  // them, leaving entries replaced while the log still describes the old ones.
  it('writes every key in a single storage set', async () => {
    const set = vi.spyOn(fakeBrowser.storage.local, 'set');

    await restoreBackup(document([word('restored')]));

    expect(set).toHaveBeenCalledTimes(1);
    expect(Object.keys(set.mock.calls[0][0] as Record<string, unknown>).sort())
      .toEqual(['aiSettings', 'entries', 'reviewLog', 'reviewSettings']);
  });

  it('leaves a configured key and an imported dictionary untouched', async () => {
    await saveAiKey('sk-keep-me');
    await importDictionary(validImportText);

    await restoreBackup(document([word('restored')]));

    expect(await getAiKey()).toBe('sk-keep-me');
    expect((await getDictionaryStatus()).state).not.toBe('absent');
  });

  it('reports a full store as a quota failure and writes nothing', async () => {
    await mutateEntries((entries) => entries.push(word('stale')));
    vi.spyOn(fakeBrowser.storage.local, 'set')
      .mockRejectedValueOnce(new Error('Resource::kQuotaBytes quota exceeded'));

    await expect(restoreBackup(document([word('restored')])))
      .rejects.toThrow(/quota/i);
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['stale']);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/backup-store.test.ts`
Expected: FAIL — `readBackupSnapshot is not a function`.

- [ ] **Step 3: Implement both functions**

Add to the end of `src/lib/entry-store.ts`, and add `import type { BackupDocument, BackupSnapshot } from '../shared/backup';` to its imports:

```ts
/**
 * Phase 5 backup read. Composed from four NAMED getters rather than by
 * enumerating storage keys, which is the whole mechanism keeping `aiCredential`
 * and the dictionary shards out of a backup: they are absent because nothing
 * asked for them. A denylist would leak whatever credential a later phase adds.
 */
export async function readBackupSnapshot(): Promise<BackupSnapshot> {
  const [entries, reviewLog, reviewSettings, aiSettings] = await Promise.all([
    listEntries(),
    listReviewLog(),
    getReviewSettings(),
    getAiSettings(),
  ]);

  // Stamped here rather than in the dashboard: this module already reads the
  // clock, and the panel must not start.
  return { entries, reviewLog, reviewSettings, aiSettings, exportedAt: Date.now() };
}

/**
 * Replaces the learner's collection with a validated document. Returns the
 * number of entries written.
 *
 * Every key goes down in ONE `setLocal` call so the write is atomic: split
 * across two calls, a quota failure between them would leave entries replaced
 * while the review log still described the collection that was there before.
 * `aiCredential` and every `dictionaryShard:` key are deliberately untouched,
 * so restoring a backup never disturbs a configured key or an imported
 * dictionary.
 */
export function restoreBackup(document: BackupDocument): Promise<number> {
  return enqueue(async () => {
    await setLocal({
      [entriesKey]: document.entries,
      [reviewLogKey]: document.reviewLog.slice(-reviewLogLimit),
      [reviewSettingsKey]: document.reviewSettings,
      [aiSettingsKey]: document.aiSettings,
    });

    return document.entries.length;
  });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/backup-store.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the full suite to check nothing regressed**

Run: `npm run test:run`
Expected: PASS, all files.

- [ ] **Step 6: Commit**

```bash
git add src/lib/entry-store.ts tests/backup-store.test.ts
git commit -m "feat: read a backup snapshot and restore one atomically"
```

---

### Task 6: Background routes

**Files:**
- Modify: `src/shared/model.ts` (extend `LexiVietRequest`)
- Modify: `entrypoints/background.ts`
- Test: `tests/backup-background.test.ts`

**Interfaces:**
- Consumes: `readBackupSnapshot`, `restoreBackup`, `StorageQuotaExceededError` from `src/lib/entry-store`; `parseBackupDocument` from `src/lib/backup`; `BackupRuntimeRequest`, `RestoreBackupResult` from `src/shared/backup`.
- Produces: request types `{ type: 'export-snapshot' }` returning `BackupSnapshot`, and `{ type: 'restore-backup'; text: string }` returning `RestoreBackupResult`.

- [ ] **Step 1: Write the failing test**

Create `tests/backup-background.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleRequest } from '../entrypoints/background';
import { mutateEntries, getAiKey, listEntries, saveAiKey } from '../src/lib/entry-store';
import { backupFormat, backupVersion, type RestoreBackupResult } from '../src/shared/backup';
import type { BackupSnapshot } from '../src/shared/backup';
import type { WordEntry } from '../src/shared/model';

const word = (id: string): WordEntry => ({
  kind: 'word',
  id,
  text: id,
  normalized: id,
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
});

const documentText = (overrides: Record<string, unknown> = {}) => JSON.stringify({
  format: backupFormat,
  version: backupVersion,
  exportedAt: 1,
  appVersion: '0.2.0',
  entries: [word('restored')],
  reviewLog: [],
  reviewSettings: { dailyNewLimit: 20 },
  aiSettings: { provider: 'openai', model: 'gpt-5.6-luna' },
  ...overrides,
});

beforeEach(() => fakeBrowser.reset());
afterEach(() => vi.restoreAllMocks());

describe('export-snapshot', () => {
  it('returns the learner snapshot', async () => {
    await mutateEntries((entries) => entries.push(word('a')));

    const snapshot = await handleRequest({ type: 'export-snapshot' }) as BackupSnapshot;

    expect(snapshot.entries.map((entry) => entry.id)).toEqual(['a']);
    expect(snapshot.reviewSettings).toEqual({ dailyNewLimit: 20 });
  });

  it('returns a snapshot that does not contain a configured key', async () => {
    await saveAiKey('sk-secret-in-background');

    const snapshot = await handleRequest({ type: 'export-snapshot' });

    expect(JSON.stringify(snapshot)).not.toContain('sk-secret-in-background');
  });
});

describe('restore-backup', () => {
  it('validates and writes, reporting the entry count', async () => {
    await mutateEntries((entries) => entries.push(word('stale')));

    const result = await handleRequest({
      type: 'restore-backup', text: documentText(),
    }) as RestoreBackupResult;

    expect(result).toMatchObject({ ok: true, entries: 1 });
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['restored']);
  });

  it('reports a discard count from a damaged document', async () => {
    const result = await handleRequest({
      type: 'restore-backup',
      text: documentText({
        entries: [{ ...word('restored'), review: { state: 'nope' } }],
      }),
    }) as RestoreBackupResult;

    expect(result.ok && result.discarded.review).toBe(1);
  });

  it('rejects an invalid document and writes nothing', async () => {
    await mutateEntries((entries) => entries.push(word('stale')));

    const result = await handleRequest({ type: 'restore-backup', text: '{oops' });

    expect(result).toEqual({ ok: false, code: 'INVALID_JSON' });
    expect((await listEntries()).map((entry) => entry.id)).toEqual(['stale']);
  });

  it('leaves a configured key in place across a restore', async () => {
    await saveAiKey('sk-survives');

    await handleRequest({ type: 'restore-backup', text: documentText() });

    expect(await getAiKey()).toBe('sk-survives');
  });

  it('maps a full store to STORAGE_QUOTA_EXCEEDED', async () => {
    vi.spyOn(fakeBrowser.storage.local, 'set')
      .mockRejectedValueOnce(new Error('Resource::kQuotaBytes quota exceeded'));

    expect(await handleRequest({ type: 'restore-backup', text: documentText() }))
      .toEqual({ ok: false, code: 'STORAGE_QUOTA_EXCEEDED' });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/backup-background.test.ts`
Expected: FAIL. `handleRequest` has no case for either type, so the switch falls through and returns `undefined`; the first assertion fails reading `.entries` of `undefined`.

- [ ] **Step 3: Extend the request union**

In `src/shared/model.ts`, add the import and the union member:

```ts
import type { BackupRuntimeRequest } from './backup';
```

```ts
export type LexiVietRequest =
  | { type: 'capture-active'; kind: CaptureKind }
  | { type: 'list-entries' }
  | { type: 'patch-entry'; input: PatchEntryInput }
  | { type: 'delete-entry'; entryId: string }
  | { type: 'open-dashboard' }
  | DictionaryRuntimeRequest
  | { type: 'play-pronunciation'; entryId: string }
  | ReviewRuntimeRequest
  | EnrichmentRuntimeRequest
  | BackupRuntimeRequest;
```

- [ ] **Step 4: Add the two routes**

In `entrypoints/background.ts`, add to the imports:

```ts
import { parseBackupDocument } from '../src/lib/backup';
import type { RestoreBackupResult } from '../src/shared/backup';
```

Add `readBackupSnapshot` and `restoreBackup` to the existing `../src/lib/entry-store` import list, keeping it alphabetical.

Add this helper next to `aiSettingsView`:

```ts
/**
 * Validation runs here rather than in the dashboard because this is where the
 * write is decided: the panel sends file text and never a document it could
 * have adjusted on the way. A parse failure returns before any `set`.
 */
async function restoreFromText(text: string): Promise<RestoreBackupResult> {
  const parsed = parseBackupDocument(text);
  if (!parsed.ok) return { ok: false, code: parsed.code };

  try {
    const entries = await restoreBackup(parsed.document);
    return { ok: true, entries, discarded: parsed.discarded };
  } catch (error) {
    if (error instanceof StorageQuotaExceededError) {
      return { ok: false, code: 'STORAGE_QUOTA_EXCEEDED' };
    }
    throw error;
  }
}
```

Add the cases to the `handleRequest` switch, after `case 'clear-ai-key':`:

```ts
    case 'export-snapshot':
      return readBackupSnapshot();
    case 'restore-backup':
      return restoreFromText(request.text);
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run tests/backup-background.test.ts`
Expected: PASS.

- [ ] **Step 6: Type-check and run the full suite**

Run: `npm run typecheck && npm run test:run`
Expected: no typecheck output; all tests pass.

- [ ] **Step 7: Commit**

```bash
git add src/shared/model.ts entrypoints/background.ts tests/backup-background.test.ts
git commit -m "feat: route backup export and restore through the background"
```

---

### Task 7: Settings panel and download helper

**Files:**
- Create: `entrypoints/dashboard/download.ts`, `entrypoints/dashboard/BackupPanel.tsx`
- Modify: `entrypoints/dashboard/SettingsView.tsx:140-206` (render `<BackupPanel />` inside the `settings-view` section)
- Test: `tests/backup-panel.test.tsx`

**Interfaces:**
- Consumes: `buildZip` (Task 1), `buildVaultNotes` (Task 2), `buildBackupDocument`, `totalDiscarded` (Tasks 3–4), the two runtime requests (Task 6).
- Produces: `function downloadBytes(name: string, bytes: Uint8Array, mimeType: string): void`, `function BackupPanel(): JSX.Element`.

- [ ] **Step 1: Write the failing test**

Create `tests/backup-panel.test.tsx`:

```tsx
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { BackupPanel } from '../entrypoints/dashboard/BackupPanel';
import type { WordEntry } from '../src/shared/model';

const word = (id: string): WordEntry => ({
  kind: 'word',
  id,
  text: id,
  normalized: id,
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  status: 'inbox',
});

const snapshot = (entries: WordEntry[]) => ({
  entries,
  reviewLog: [],
  reviewSettings: { dailyNewLimit: 20 },
  aiSettings: { provider: 'openai', model: 'gpt-5.6-luna' },
  // The background stamps this, so the panel never calls Date.now().
  exportedAt: 1_754_784_000_000,
});

let created: string[];

beforeEach(() => {
  fakeBrowser.reset();
  created = [];
  // jsdom implements neither object URLs nor navigation, so the download is
  // observed through the anchor click rather than a real file write.
  URL.createObjectURL = vi.fn(() => {
    created.push('blob:url');
    return 'blob:url';
  });
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function fileInput(): HTMLInputElement {
  const input = document.querySelector('input[type="file"]');
  if (!input) throw new Error('no file input rendered');
  return input as HTMLInputElement;
}

describe('BackupPanel', () => {
  it('states that a backup excludes the key and the dictionary', () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([]));
    render(<BackupPanel />);

    expect(screen.getByText(/does not include your API key/i)).toBeTruthy();
    expect(screen.getByText(/or your imported dictionary/i)).toBeTruthy();
  });

  it('downloads a vault archive built from the snapshot', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([word('a')]));
    render(<BackupPanel />);

    await userEvent.click(screen.getByRole('button', { name: 'Export vault (.zip)' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'export-snapshot' });
    expect(created).toHaveLength(1);
    expect((await screen.findByRole('status')).textContent).toContain('1 entry');
  });

  it('downloads a backup document', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([word('a'), word('b')]));
    render(<BackupPanel />);

    await userEvent.click(screen.getByRole('button', { name: 'Download backup (.json)' }));

    expect(created).toHaveLength(1);
    expect((await screen.findByRole('status')).textContent).toContain('2 entries');
  });

  it('refuses to export an empty collection instead of writing an empty file', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([]));
    render(<BackupPanel />);

    await userEvent.click(screen.getByRole('button', { name: 'Export vault (.zip)' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Nothing to export yet.');
    expect(created).toHaveLength(0);
  });

  // Replace-all destroys data, so the confirmation is a gate rather than a
  // notice: the file input must not be usable until it is acknowledged.
  it('keeps the restore input disabled until the warning is acknowledged', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([word('a')]));
    render(<BackupPanel />);

    expect(fileInput().disabled).toBe(true);

    await userEvent.click(screen.getByLabelText(/I understand/i));

    expect(fileInput().disabled).toBe(false);
  });

  it('sends the chosen file text and reports what was restored', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(snapshot([word('a')]))
      .mockResolvedValueOnce({
        ok: true,
        entries: 3,
        discarded: {
          review: 0, clozes: 0, googleTranslation: 0, aiAnnotation: 0,
          reviewSettings: 0, aiSettings: 0, reviewLogTrimmed: 0,
        },
      });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{"format":"lexiviet.backup"}'], 'backup.json', { type: 'application/json' }),
    );

    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: 'restore-backup', text: '{"format":"lexiviet.backup"}',
    });
    expect((await screen.findByRole('status')).textContent).toContain('Restored 3 entries');
  });

  it('names what was discarded rather than reporting a clean restore', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(snapshot([word('a')]))
      .mockResolvedValueOnce({
        ok: true,
        entries: 3,
        discarded: {
          review: 2, clozes: 0, googleTranslation: 0, aiAnnotation: 1,
          reviewSettings: 0, aiSettings: 0, reviewLogTrimmed: 0,
        },
      });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{}'], 'backup.json', { type: 'application/json' }),
    );

    const status = (await screen.findByRole('status')).textContent ?? '';
    expect(status).toContain('Restored 3 entries');
    expect(status).toContain('2 review cards');
    expect(status).toContain('1 AI annotation');
  });

  it.each([
    ['INVALID_JSON', 'not valid JSON'],
    ['UNSUPPORTED_DOCUMENT', 'not a LexiViet backup'],
    ['INVALID_ENTRY', 'a damaged entry'],
    ['DUPLICATE_ID', 'the same entry twice'],
    ['STORAGE_QUOTA_EXCEEDED', 'Browser storage is full'],
  ])('reports %s in plain words', async (code, expected) => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(snapshot([word('a')]))
      .mockResolvedValueOnce({ ok: false, code });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{}'], 'backup.json', { type: 'application/json' }),
    );

    expect((await screen.findByRole('alert')).textContent).toContain(expected);
  });

  it('reports a snapshot read failure without crashing', async () => {
    chrome.runtime.sendMessage = vi.fn().mockRejectedValue(new Error('closed'));
    render(<BackupPanel />);

    await userEvent.click(screen.getByRole('button', { name: 'Export vault (.zip)' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Could not read your collection.');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/backup-panel.test.tsx`
Expected: FAIL — `Failed to resolve import "../entrypoints/dashboard/BackupPanel"`.

- [ ] **Step 3: Write the download helper**

Create `entrypoints/dashboard/download.ts`:

```ts
/**
 * Saves bytes without the `downloads` permission. An extension page can create
 * an object URL and click an anchor at it, which keeps the manifest permission
 * array unchanged — `chrome.downloads` would add the install warning "Manage
 * your downloads" for a Save As dialog. The cost is that the browser names the
 * file from the anchor and drops it in the default download folder.
 *
 * This is the only DOM-coupled piece of Phase 5, which is why it is a module of
 * its own rather than something the pure builders reach for.
 */
export function downloadBytes(name: string, bytes: Uint8Array, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Revoked immediately: the click has already handed the blob to the browser,
  // and holding the URL would pin the whole archive in memory.
  URL.revokeObjectURL(url);
}
```

- [ ] **Step 4: Write the panel**

Create `entrypoints/dashboard/BackupPanel.tsx`:

```tsx
import { useState, type ChangeEvent } from 'react';
import { browser } from 'wxt/browser';
import { buildBackupDocument } from '../../src/lib/backup';
import { buildVaultNotes } from '../../src/lib/vault-export';
import { buildZip } from '../../src/lib/zip';
import {
  totalDiscarded,
  type BackupErrorCode,
  type BackupSnapshot,
  type DiscardCounts,
  type RestoreBackupResult,
} from '../../src/shared/backup';
import { downloadBytes } from './download';

const appVersion = '0.2.0';

type Feedback = { kind: 'success' | 'error'; message: string };

function restoreErrorMessage(code: BackupErrorCode): string {
  switch (code) {
    case 'INVALID_JSON':
      return 'That file is not valid JSON.';
    case 'UNSUPPORTED_DOCUMENT':
      return 'That file is not a LexiViet backup.';
    case 'INVALID_ENTRY':
      return 'That backup contains a damaged entry, so nothing was restored.';
    case 'DUPLICATE_ID':
      return 'That backup lists the same entry twice, so nothing was restored.';
    case 'STORAGE_QUOTA_EXCEEDED':
      return 'Browser storage is full, so nothing was restored. '
        + 'Importing a smaller dictionary frees space.';
  }
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

/** "entry" does not pluralise by adding an s, so it gets its own helper. */
function entryCount(count: number): string {
  return count === 1 ? '1 entry' : `${count} entries`;
}

/**
 * Named per field rather than totalled: "3 discarded" makes the learner guess,
 * while "2 review cards, 1 AI annotation" tells them what to request again.
 */
function discardSummary(discarded: DiscardCounts): string {
  const parts = [
    discarded.review > 0 && plural(discarded.review, 'review card'),
    discarded.clozes > 0 && plural(discarded.clozes, 'cloze'),
    discarded.googleTranslation > 0 && plural(discarded.googleTranslation, 'translation'),
    discarded.aiAnnotation > 0 && plural(discarded.aiAnnotation, 'AI annotation'),
    discarded.reviewSettings > 0 && 'your review settings',
    discarded.aiSettings > 0 && 'your AI provider settings',
    discarded.reviewLogTrimmed > 0
      && `${discarded.reviewLogTrimmed} older review log records`,
  ].filter((part): part is string => typeof part === 'string');

  return parts.join(', ');
}

function stamp(exportedAt: number): string {
  const at = new Date(exportedAt);
  const month = String(at.getMonth() + 1).padStart(2, '0');
  const day = String(at.getDate()).padStart(2, '0');
  return `${at.getFullYear()}-${month}-${day}`;
}

export function BackupPanel() {
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);

  const readSnapshot = async (): Promise<BackupSnapshot | null> => {
    try {
      return await browser.runtime.sendMessage({
        type: 'export-snapshot',
      }) as BackupSnapshot;
    } catch {
      setFeedback({ kind: 'error', message: 'Could not read your collection.' });
      return null;
    }
  };

  const exportVault = async () => {
    setFeedback(null);
    const snapshot = await readSnapshot();
    if (!snapshot) return;
    if (snapshot.entries.length === 0) {
      setFeedback({ kind: 'error', message: 'Nothing to export yet.' });
      return;
    }

    const archive = buildZip(buildVaultNotes(snapshot.entries, snapshot.exportedAt));
    if (!archive.ok) {
      setFeedback({
        kind: 'error',
        message: 'Your collection is too large for one archive.',
      });
      return;
    }

    downloadBytes(
      `lexiviet-vault-${stamp(snapshot.exportedAt)}.zip`, archive.bytes, 'application/zip',
    );
    setFeedback({ kind: 'success', message: `Exported ${entryCount(snapshot.entries.length)}.` });
  };

  const exportBackup = async () => {
    setFeedback(null);
    const snapshot = await readSnapshot();
    if (!snapshot) return;
    if (snapshot.entries.length === 0) {
      setFeedback({ kind: 'error', message: 'Nothing to export yet.' });
      return;
    }

    const document = buildBackupDocument(snapshot, appVersion);
    const bytes = new TextEncoder().encode(JSON.stringify(document));

    downloadBytes(
      `lexiviet-backup-${stamp(snapshot.exportedAt)}.json`, bytes, 'application/json',
    );
    setFeedback({
      kind: 'success',
      message: `Saved a backup of ${entryCount(snapshot.entries.length)}.`,
    });
  };

  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;

    setFeedback(null);
    setBusy(true);
    try {
      const result = await browser.runtime.sendMessage({
        type: 'restore-backup', text: await file.text(),
      }) as RestoreBackupResult;

      if (!result.ok) {
        setFeedback({ kind: 'error', message: restoreErrorMessage(result.code) });
        return;
      }

      const restored = `Restored ${entryCount(result.entries)}.`;
      setFeedback({
        kind: 'success',
        message: totalDiscarded(result.discarded) === 0
          ? restored
          : `${restored} Discarded ${discardSummary(result.discarded)}.`,
      });
    } catch {
      setFeedback({ kind: 'error', message: 'Could not restore that file.' });
    } finally {
      setBusy(false);
      // Cleared so choosing the same file again re-triggers the change event.
      input.value = '';
    }
  };

  return (
    <section className="settings-surface" aria-labelledby="backup-heading">
      <h2 id="backup-heading">Export and backup</h2>

      <p className="settings-hint">
        A backup restores your entries, review scheduling, and review history. It
        does not include your API key, or your imported dictionary — keep the
        dictionary file you imported.
      </p>

      <div className="settings-actions">
        <button type="button" disabled={busy} onClick={() => void exportVault()}>
          Export vault (.zip)
        </button>
        <button type="button" disabled={busy} onClick={() => void exportBackup()}>
          Download backup (.json)
        </button>
      </div>

      <p className="settings-hint">
        The vault export is Markdown notes for reading in Obsidian. It is one-way:
        editing those notes does not change your collection.
      </p>

      <h3>Restore from backup</h3>
      <p className="settings-hint">
        Restoring <strong>replaces</strong> your current entries, review
        scheduling, and review history with the file&apos;s contents. Anything not
        in the file is lost. Your API key and imported dictionary are untouched.
      </p>
      <label>
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(event) => setAcknowledged(event.target.checked)}
        />
        I understand this replaces my current collection
      </label>
      <label>
        Backup file
        <input
          type="file"
          accept="application/json,.json"
          disabled={!acknowledged || busy}
          onChange={(event) => void restore(event)}
        />
      </label>

      {feedback && (
        <p
          className={feedback.kind === 'error' ? 'error' : 'success'}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          {feedback.message}
        </p>
      )}
    </section>
  );
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run tests/backup-panel.test.tsx`
Expected: PASS.

- [ ] **Step 6: Render the panel in Settings**

In `entrypoints/dashboard/SettingsView.tsx`, add the import:

```tsx
import { BackupPanel } from './BackupPanel';
```

Then add the panel as the last child of the outer `settings-view` section, immediately before its closing `</section>`:

```tsx
      <BackupPanel />
    </section>
  );
```

- [ ] **Step 7: Run the settings tests to confirm nothing regressed**

Run: `npx vitest run tests/settings-view.test.tsx tests/backup-panel.test.tsx`
Expected: PASS. `SettingsView` tests mock `sendMessage` with an AI-settings reply, and `BackupPanel` only sends on a click, so the existing tests are unaffected.

- [ ] **Step 8: Commit**

```bash
git add entrypoints/dashboard/download.ts entrypoints/dashboard/BackupPanel.tsx \
  entrypoints/dashboard/SettingsView.tsx tests/backup-panel.test.tsx
git commit -m "feat: export a vault and a backup, and restore one from Settings"
```

---

### Task 8: Mechanical guards and documentation

The decisions that are easiest to erode later — no new permission, pure builders — get tests. Then the docs catch up.

**Files:**
- Modify: `tests/config.test.ts`
- Modify: `tests/architecture.test.ts`
- Modify: `README.md`, `AGENTS.md`

**Interfaces:**
- Consumes: everything from Tasks 1–7.
- Produces: no code.

- [ ] **Step 1: Write the failing permission guard**

Append inside the `describe('WXT configuration', ...)` block in `tests/config.test.ts`:

```ts
  // Phase 5 saves files with an object-URL anchor click, which needs no
  // permission. `chrome.downloads` would add the install warning "Manage your
  // downloads" in exchange for a Save As dialog, which is not worth it for an
  // extension whose README sells a five-permission footprint.
  it('adds no permission for export and backup', () => {
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts', 'unlimitedStorage',
    ]);
    expect(config.manifest?.permissions).not.toContain('downloads');
  });
```

- [ ] **Step 2: Write the failing purity guard**

In `tests/architecture.test.ts`, add the allowlist constant beside the existing two:

```ts
/**
 * Phase 5's three builders are pure by design: bytes in, bytes out. Keeping the
 * browser API out of them is what lets them be tested with byte assertions and
 * no mocks, so it is asserted rather than trusted.
 */
const pureBuilders = ['src/lib/zip.ts', 'src/lib/vault-export.ts', 'src/lib/backup.ts'];

/**
 * The export time is stamped in `entry-store.ts` and travels on the snapshot,
 * so the export surface has no reason to read the clock. Left unasserted, a
 * `Date.now()` for a filename would quietly reintroduce the thing the
 * background-only clock rule exists to prevent.
 */
const clocklessExportFiles = [
  ...pureBuilders,
  'entrypoints/dashboard/BackupPanel.tsx',
  'entrypoints/dashboard/download.ts',
];
```

Then add both tests inside `describe('architecture boundaries', ...)`:

```ts
  it('keeps the export and backup builders free of any browser API', () => {
    const offenders = pureBuilders.filter((relativePath) => {
      const source = readFileSync(join(projectRoot, relativePath), 'utf8');
      return /from 'wxt\/browser'/.test(source) || /\b(?:chrome|browser)\./.test(source);
    });

    expect(
      offenders,
      `browser API found in pure builders: ${offenders.join(', ') || '(none)'}`,
    ).toEqual([]);
  });

  it('reads no clock anywhere in the export and backup surface', () => {
    const offenders = clocklessExportFiles.filter((relativePath) =>
      /Date\.now\(\)/.test(readFileSync(join(projectRoot, relativePath), 'utf8')),
    );

    expect(
      offenders,
      `Date.now() found outside background-side code in: ${offenders.join(', ') || '(none)'}`,
    ).toEqual([]);
  });
```

- [ ] **Step 3: Run both guard files**

Run: `npx vitest run tests/config.test.ts tests/architecture.test.ts`
Expected: PASS. If the purity test fails, the offending builder is reading the clock or the browser — pass the value in as a parameter instead.

- [ ] **Step 4: Update the README**

In `README.md`, change the phase table row for 5–6:

```md
| 5 | Obsidian-ready Markdown/ZIP export and versioned backup/restore |
| 6 | Encrypted folder sync (not yet built) |
```

Then add this section after the Pronunciation section:

```md
## Export and backup

The dashboard's **Settings** tab offers two downloads and one restore.

**Export vault (.zip)** writes one Markdown note per entry, with Vietnamese
headings and YAML frontmatter carrying tags, source URL, capture date, and
review state. Unzip it into an Obsidian vault or read the Markdown anywhere. It
is one-way: LexiViet never reads those notes back, and editing them changes
nothing in the extension.

**Download backup (.json)** writes a versioned document holding your entries,
review scheduling, review history, and AI provider choice. This is the restore
path.

A backup **excludes your API key and your imported dictionary**. The key is left
out so a backup is not a credential you have to guard; the dictionary is left out
because it is far larger than everything else combined, you already have the file
you imported, and a backup carrying Kaikki-derived text would make you a
redistributor under CC BY-SA. Keep your dictionary file alongside your backup.

**Restoring replaces.** Your entries, review scheduling, and review history
become exactly what the file holds, after you confirm. Your API key and imported
dictionary are untouched. A backup whose optional annotations are damaged still
restores: the malformed ones are discarded and reported by kind, so a partial
recovery never presents itself as a clean one. Malformed *required* data rejects
the file and writes nothing.

Export and backup add **no permission** and make no network request. Files are
saved with an object-URL anchor click, so they land in your browser's default
download folder.
```

- [ ] **Step 5: Update AGENTS.md**

Add these rows to the "Where things live" table, keeping the file's order:

```md
| `src/lib/zip.ts` | Stored-method ZIP container and CRC-32. Pure. |
| `src/lib/vault-export.ts` | Entry-to-Markdown note rendering. Pure. |
| `src/lib/backup.ts` | Backup document build and validation. Pure. |
```

Then add this invariant to the "Architecture invariants" list:

```md
- **A backup is composed from named getters, never from a storage dump.**
  `readBackupSnapshot` calls `listEntries`, `listReviewLog`, `getReviewSettings`,
  and `getAiSettings` by name. The API key and dictionary are absent because
  nothing asked for them — an allowlist, not a filter. A denylist would leak
  whatever credential a later phase adds. `restoreBackup` writes all four keys in
  one `setLocal` call so a quota failure cannot half-apply, and touches neither
  `aiCredential` nor any `dictionaryShard:` key.
- **`zip.ts`, `vault-export.ts`, and `backup.ts` are pure.** No browser API, no
  clock read: they take `exportedAt`/`modifiedAt` as parameters.
  `tests/architecture.test.ts` enforces this.
- **Exported frontmatter is quoted as a security control.** Entry text, notes,
  tags, and AI output are untrusted; a value containing a newline could forge a
  frontmatter field. Every scalar is double-quoted with `"` and `\` escaped and
  control characters stripped. This is the export-side counterpart of rendering
  untrusted text only as a plain React text node.
```

- [ ] **Step 6: Run the full verification the project requires before handoff**

Run: `npm run typecheck && npm run test:run && npm run build`
Expected: no typecheck output; every test passes; the build reports a bundled extension.

- [ ] **Step 7: Commit**

```bash
git add tests/config.test.ts tests/architecture.test.ts README.md AGENTS.md
git commit -m "test: guard the Phase 5 permission and purity decisions"
```

- [ ] **Step 8: Bump the version and tag**

Phase 5 is a completed phase, so the minor bumps per the versioning rule in
`AGENTS.md`. Edit `package.json` to `"version": "0.3.0"`, and update the
`appVersion` constant in `entrypoints/dashboard/BackupPanel.tsx` to `'0.3.0'` so
a backup records the build that wrote it.

```bash
npm run typecheck && npm run test:run && npm run build
git add package.json entrypoints/dashboard/BackupPanel.tsx
git commit -m "chore: release 0.3.0 with export and backup"
git tag -a v0.3.0 -m "LexiViet 0.3.0 — Obsidian vault export and versioned backup/restore"
```

---

## Manual verification

Automated tests cannot exercise a real download or a real unzip into Obsidian. After Task 8, load the extension and confirm:

1. `npm run build`, then load `.output/chrome-mv3` unpacked at `chrome://extensions`.
2. Capture two words and one sentence from any page; add a cloze to the sentence.
3. Settings → **Export vault (.zip)**. Unzip it. Confirm `words/`, `sentences/`, and `README.md`, and that a note opens in Obsidian with its frontmatter parsed as properties rather than shown as text.
4. Settings → **Download backup (.json)**. Open it in a text editor and search for your API key's value: it must not appear.
5. Delete an entry, then restore the backup. Confirm the entry returns and its review scheduling is intact.
6. Confirm the API key still shows "Key configured" and the imported dictionary still resolves a lookup.
7. Re-export the vault and diff the two archives' note files: they must be identical.

## Follow-up, explicitly out of scope

- Deflate compression via `CompressionStream('deflate-raw')`.
- Merge-on-restore, which is Phase 6's conflict-safe merge.
- Reading edited vault notes back into LexiViet.
- Exporting dictionary IPA, which would need a dictionary read per entry.

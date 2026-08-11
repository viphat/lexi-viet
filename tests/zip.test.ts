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

  // The name-length field `u16` writes is 16-bit and DataView.setUint16
  // truncates modulo 2^16 rather than throwing. An unbounded name (reachable
  // once C1's empty-slug fallback can carry an attacker-controlled id) would
  // otherwise silently corrupt the central-directory offset chain for the
  // whole archive, not just the one oversized entry.
  it('refuses a file name whose UTF-8 byte length overflows the 16-bit name field', () => {
    const files = [{ path: `${'a'.repeat(70_000)}.md`, text: 'x' }];

    expect(buildZip(files)).toEqual({ ok: false, code: 'EXPORT_TOO_LARGE' });
  });
});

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

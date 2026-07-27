import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { convertFvdpRows, main } from '../scripts/convert-fvdp.mjs';
import { parseDictionaryDocument } from '../src/lib/dictionary';

describe('convertFvdpRows', () => {
  it('groups duplicate headwords into one V1 entry and preserves Vietnamese text', () => {
    expect(convertFvdpRows([
      'look up\t- tra cứu',
      'look up\t- tìm kiếm',
    ])).toMatchObject({
      format: 'lexiviet.dictionary',
      version: 1,
      source: { name: 'Free Vietnamese Dictionary Project (FVDP)' },
      entries: [{
        headword: 'look up',
        senses: [{ meanings: ['tra cứu', 'tìm kiếm'] }],
      }],
    });
  });

  it('preserves definition hyphens that are not followed by whitespace', () => {
    expect(convertFvdpRows([
      'hyphenated\t-definition',
      'bare hyphen\t-',
    ]).entries).toEqual([
      { headword: 'hyphenated', senses: [{ meanings: ['-definition'] }] },
      { headword: 'bare hyphen', senses: [{ meanings: ['-'] }] },
    ]);
  });

  it('reconciles normalized headword collisions into an importable entry', () => {
    const document = convertFvdpRows([
      "Don't\t- không",
      'ＤＯＮ’T\t- đừng',
    ]);

    expect(document.entries).toEqual([{
      headword: "Don't",
      senses: [{ meanings: ['không', 'đừng'] }],
    }]);
    expect(parseDictionaryDocument(JSON.stringify(document))).toMatchObject({ ok: true });
  });
});

describe('main', () => {
  it('rejects an input with no matching directory files without writing output', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lexiviet-fvdp-'));
    const input = join(root, 'input');
    const output = join(root, 'fvdp-v1.json');

    try {
      await mkdir(join(input, 'dictionary'), { recursive: true });

      await expect(main(['--input', input, '--output', output])).rejects.toThrow();
      await expect(access(output)).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects input with no valid rows without writing output', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lexiviet-fvdp-'));
    const input = join(root, 'input');
    const output = join(root, 'fvdp-v1.json');

    try {
      const dictionaryDirectory = join(input, 'dictionary');
      await mkdir(dictionaryDirectory, { recursive: true });
      await writeFile(
        join(dictionaryDirectory, 'directoryEng1.csv'),
        'no tab\n\tmissing headword\nmissing meaning\t\n',
        'utf8',
      );

      await expect(main(['--input', input, '--output', output])).rejects.toThrow();
      await expect(access(output)).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

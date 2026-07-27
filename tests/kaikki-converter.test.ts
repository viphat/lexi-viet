import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { convertKaikkiLines, main } from '../scripts/convert-kaikki.mjs';
import { parseDictionaryDocument } from '../src/lib/dictionary';

describe('convertKaikkiLines', () => {
  it('keeps English entries with Vietnamese glosses and their inflected forms', async () => {
    const document = await convertKaikkiLines([
      JSON.stringify({
        word: 'run',
        lang_code: 'en',
        pos: 'verb',
        forms: [{ form: 'running', tags: ['present', 'participle'] }],
        senses: [{ glosses: ['chạy'] }],
      }),
      JSON.stringify({
        word: 'nhà',
        lang_code: 'vi',
        pos: 'noun',
        senses: [{ glosses: ['house'] }],
      }),
    ]);

    expect(document.entries).toEqual([{
      headword: 'run',
      inflections: ['running'],
      senses: [{ partOfSpeech: 'verb', meanings: ['chạy'] }],
    }]);
  });

  it('groups the same headword and part of speech while deduplicating forms and meanings', async () => {
    const document = await convertKaikkiLines([
      JSON.stringify({
        word: 'run',
        lang_code: 'en',
        pos: 'verb',
        forms: [{ form: 'running' }, { form: 'running' }, { form: 'runs' }],
        senses: [{ glosses: ['chạy', 'chạy'] }, { glosses: ['vận hành'] }],
      }),
      JSON.stringify({
        word: 'run',
        lang_code: 'en',
        pos: 'verb',
        forms: [{ form: 'ran' }],
        senses: [{ glosses: ['chạy', 'điều hành'] }],
      }),
      JSON.stringify({
        word: 'run',
        lang_code: 'en',
        pos: 'noun',
        forms: [{ form: 'runs' }],
        senses: [{ glosses: ['lượt chạy'] }],
      }),
      JSON.stringify({
        word: 'empty',
        lang_code: 'en',
        pos: 'adjective',
        forms: [{ form: 'emptier' }],
        senses: [{ glosses: ['', '   '] }],
      }),
      '',
    ]);

    expect(document.entries).toEqual([{
      headword: 'run',
      inflections: ['running', 'runs', 'ran'],
      senses: [
        { partOfSpeech: 'verb', meanings: ['chạy', 'vận hành', 'điều hành'] },
        { partOfSpeech: 'noun', meanings: ['lượt chạy'] },
      ],
    }]);
  });

  it('reconciles normalized headword and inflection collisions into an importable document', async () => {
    const document = await convertKaikkiLines([
      JSON.stringify({
        word: "Don't",
        lang_code: 'en',
        pos: 'verb',
        forms: [
          { form: 'DIDN’T' },
          { form: "didn't" },
          { form: 'running' },
          { form: 'ＲＵＮＳ' },
        ],
        senses: [{ glosses: ['không'] }],
      }),
      JSON.stringify({
        word: 'ＤＯＮ’T',
        lang_code: 'en',
        pos: 'verb',
        senses: [{ glosses: ['đừng'] }],
      }),
      JSON.stringify({
        word: 'runs',
        lang_code: 'en',
        pos: 'noun',
        senses: [{ glosses: ['các lượt chạy'] }],
      }),
      JSON.stringify({
        word: 'sprint',
        lang_code: 'en',
        pos: 'verb',
        forms: [{ form: 'RUNNING' }],
        senses: [{ glosses: ['chạy nước rút'] }],
      }),
    ]);

    expect(document.entries).toEqual([
      {
        headword: "Don't",
        inflections: ['DIDN’T'],
        senses: [{ partOfSpeech: 'verb', meanings: ['không', 'đừng'] }],
      },
      {
        headword: 'runs',
        senses: [{ partOfSpeech: 'noun', meanings: ['các lượt chạy'] }],
      },
      {
        headword: 'sprint',
        senses: [{ partOfSpeech: 'verb', meanings: ['chạy nước rút'] }],
      },
    ]);
    expect(parseDictionaryDocument(JSON.stringify(document)))
      .toEqual({ ok: true, document });
  });
});

describe('main', () => {
  it('converts a JSONL file into an importable DictionaryDocumentV1', async () => {
    const input = join(import.meta.dirname, 'fixtures/kaikki/en-sample.jsonl');
    const output = join(tmpdir(), `lexiviet-kaikki-${process.pid}-${Date.now()}.json`);

    try {
      await main(['--input', input, '--output', output]);

      const text = await readFile(output, 'utf8');
      const parsed = parseDictionaryDocument(text);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) throw new Error('expected valid dictionary fixture');
      expect(parsed.document).toEqual({
        format: 'lexiviet.dictionary',
        version: 1,
        source: {
          name: 'Vietnamese Wiktionary via Wiktextract/Kaikki',
          attribution: 'Vietnamese Wiktionary contributors; extracted with Wiktextract. See the source file for dump date and attribution.',
          license: 'CC BY-SA 4.0',
        },
        entries: [{
          headword: 'look up',
          inflections: ['looks up', 'looked up'],
          senses: [{ partOfSpeech: 'verb', meanings: ['tra cứu', 'tìm kiếm'] }],
        }],
      });
    } finally {
      await rm(output, { force: true });
    }
  });

  it('rejects input without Vietnamese glosses instead of writing an invalid document', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lexiviet-kaikki-'));
    const input = join(root, 'empty.jsonl');
    const output = join(root, 'kaikki-v1.json');

    try {
      await writeFile(input, `${JSON.stringify({
        word: 'empty',
        lang_code: 'en',
        pos: 'adjective',
        senses: [{ glosses: [] }],
      })}\n`, 'utf8');

      await expect(main(['--input', input, '--output', output])).rejects.toThrow();
      await expect(access(output)).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

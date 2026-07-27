import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE = {
  name: 'Free Vietnamese Dictionary Project (FVDP)',
  attribution: 'Free Vietnamese Dictionary Project, DictionaryForMIDs EngVie 3.0.0 109k.',
  license: 'Use subject to the licence recorded in third_party/fvdp/COPYING and third_party/fvdp/NOTICE.md.',
};

function normalizeDictionaryKey(value) {
  return value
    .normalize('NFKC')
    .replaceAll('\u2018', "'")
    .replaceAll('\u2019', "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function convertFvdpRows(rows) {
  const entriesByHeadword = new Map();

  for (const row of rows) {
    if (!row.trim()) {
      continue;
    }

    const tabIndex = row.indexOf('\t');
    if (tabIndex === -1) {
      continue;
    }

    const headword = row.slice(0, tabIndex).trim();
    const meaning = row.slice(tabIndex + 1).trimStart().replace(/^-\s+/, '').trim();
    if (!headword || !meaning) {
      continue;
    }

    const headwordKey = normalizeDictionaryKey(headword);
    let entry = entriesByHeadword.get(headwordKey);
    if (!entry) {
      entry = { headword, meanings: [] };
      entriesByHeadword.set(headwordKey, entry);
    }
    if (!entry.meanings.includes(meaning)) entry.meanings.push(meaning);
  }

  return {
    format: 'lexiviet.dictionary',
    version: 1,
    source: SOURCE,
    entries: Array.from(entriesByHeadword.values(), ({ headword, meanings }) => ({
      headword,
      senses: [{ meanings }],
    })),
  };
}

function parseArguments(args) {
  const inputIndex = args.indexOf('--input');
  const outputIndex = args.indexOf('--output');
  const input = inputIndex === -1 ? undefined : args[inputIndex + 1];
  const output = outputIndex === -1 ? undefined : args[outputIndex + 1];

  if (!input || !output) {
    throw new Error('Usage: node scripts/convert-fvdp.mjs --input <unpacked-jar-directory> --output <output-file>');
  }

  return { input, output };
}

export async function main(args = process.argv.slice(2)) {
  const { input, output } = parseArguments(args);
  const dictionaryDirectory = join(input, 'dictionary');
  const filenames = (await readdir(dictionaryDirectory))
    .filter((filename) => /^directoryEng.*\.csv$/.test(filename))
    .sort();
  if (filenames.length === 0) {
    throw new Error('No FVDP directory files found.');
  }

  const rows = [];
  for (const filename of filenames) {
    rows.push(...(await readFile(join(dictionaryDirectory, filename), 'utf8')).split(/\r?\n/));
  }

  const document = convertFvdpRows(rows);
  if (document.entries.length === 0) {
    throw new Error('No valid FVDP dictionary entries found.');
  }

  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

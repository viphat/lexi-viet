import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const SOURCE = {
  name: 'Vietnamese Wiktionary via Wiktextract/Kaikki',
  attribution: 'Vietnamese Wiktionary contributors; extracted with Wiktextract. See the source file for dump date and attribution.',
  license: 'CC BY-SA 4.0',
};

function nonEmptyStrings(values) {
  if (!Array.isArray(values)) {
    return [];
  }

  return values
    .filter((value) => typeof value === 'string')
    .map((value) => value.trim())
    .filter(Boolean);
}

function normalizeDictionaryKey(value) {
  return value
    .normalize('NFKC')
    .replaceAll('\u2018', "'")
    .replaceAll('\u2019', "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// Mirrors `maxIpaLength` in src/shared/dictionary.ts. A Node script cannot
// import a TypeScript module, so the value is repeated and pinned by
// tests/kaikki-converter.test.ts rather than shared.
const maxIpaLength = 60;

// Deliberately a small allowlist rather than a pattern. Kaikki tags carry
// regions, registers, and narrow-transcription markers in one array, and only a
// named subset means "this is the standard US/UK form".
const ipaLabelsByTag = new Map([
  ['us', 'US'], ['general-american', 'US'], ['ga', 'US'], ['american', 'US'],
  ['uk', 'UK'], ['received-pronunciation', 'UK'], ['rp', 'UK'], ['british', 'UK'],
]);

const regionLabels = ['US', 'UK'];

function usableIpa(sound) {
  if (!sound || typeof sound !== 'object') return '';

  const value = typeof sound.ipa === 'string' ? sound.ipa.trim() : '';
  return value && value.length <= maxIpaLength ? value : '';
}

/**
 * Labelled transcriptions for one Kaikki record, keyed by label so a headword's
 * several part-of-speech records can be merged without re-deciding a label.
 * `enpr`, `audio`, `rhymes`, and `homophone` items are other notations, not IPA.
 */
export function extractIpa(sounds) {
  const byLabel = new Map();
  if (!Array.isArray(sounds)) return byLabel;

  let untagged = '';
  for (const sound of sounds) {
    const value = usableIpa(sound);
    if (!value) continue;
    if (!untagged) untagged = value;

    for (const tag of nonEmptyStrings(sound.tags)) {
      const label = ipaLabelsByTag.get(tag.toLowerCase());
      if (label && !byLabel.has(label)) byLabel.set(label, value);
    }
  }

  if (byLabel.size === 0 && untagged) byLabel.set('General', untagged);
  return byLabel;
}

export async function convertKaikkiLines(lines) {
  const entriesByHeadword = new Map();

  for await (const line of lines) {
    if (!line.trim()) {
      continue;
    }

    const record = JSON.parse(line);
    if (!record || typeof record !== 'object' || record.lang_code !== 'en') {
      continue;
    }

    const headword = typeof record.word === 'string' ? record.word.trim() : '';
    const partOfSpeech = typeof record.pos === 'string' ? record.pos.trim() : '';
    const meanings = Array.isArray(record.senses)
      ? record.senses.flatMap((sense) => nonEmptyStrings(sense?.glosses))
      : [];
    if (!headword || meanings.length === 0) {
      continue;
    }

    const headwordKey = normalizeDictionaryKey(headword);
    let entry = entriesByHeadword.get(headwordKey);
    if (!entry) {
      entry = { headword, inflections: new Map(), senses: new Map(), ipa: new Map() };
      entriesByHeadword.set(headwordKey, entry);
    }

    const forms = Array.isArray(record.forms)
      ? record.forms.flatMap((form) => nonEmptyStrings([form?.form]))
      : [];
    for (const form of forms) {
      const formKey = normalizeDictionaryKey(form);
      if (!entry.inflections.has(formKey)) entry.inflections.set(formKey, form);
    }

    for (const [label, value] of extractIpa(record.sounds)) {
      if (!entry.ipa.has(label)) entry.ipa.set(label, value);
    }

    let sense = entry.senses.get(partOfSpeech);
    if (!sense) {
      sense = { meanings: [], meaningSet: new Set() };
      entry.senses.set(partOfSpeech, sense);
    }
    for (const meaning of meanings) {
      if (!sense.meaningSet.has(meaning)) {
        sense.meaningSet.add(meaning);
        sense.meanings.push(meaning);
      }
    }
  }

  const headwordKeys = new Set(entriesByHeadword.keys());
  const inflectionOwners = new Map();
  for (const [headwordKey, entry] of entriesByHeadword) {
    for (const formKey of entry.inflections.keys()) {
      if (headwordKeys.has(formKey)) continue;
      if (!inflectionOwners.has(formKey)) {
        inflectionOwners.set(formKey, headwordKey);
      } else if (inflectionOwners.get(formKey) !== headwordKey) {
        inflectionOwners.set(formKey, undefined);
      }
    }
  }

  return {
    format: 'lexiviet.dictionary',
    version: 1,
    source: SOURCE,
    entries: Array.from(entriesByHeadword, ([headwordKey, entry]) => {
      const inflections = Array.from(entry.inflections)
        .filter(([formKey]) => inflectionOwners.get(formKey) === headwordKey)
        .map(([, form]) => form);

      // Merging across records can accumulate both a region label and
      // `General`, which the importer rejects: `General` means "no region was
      // given" and cannot coexist with one. Prefer the regions when both exist.
      const emittedLabels = regionLabels.some((label) => entry.ipa.has(label))
        ? regionLabels
        : ['General'];
      const ipa = emittedLabels
        .filter((label) => entry.ipa.has(label))
        .map((label) => ({ label, value: entry.ipa.get(label) }));

      return {
        headword: entry.headword,
        ...(inflections.length > 0 ? { inflections } : {}),
        ...(ipa.length > 0 ? { ipa } : {}),
        senses: Array.from(entry.senses, ([partOfSpeech, sense]) => ({
          ...(partOfSpeech ? { partOfSpeech } : {}),
          meanings: sense.meanings,
        })),
      };
    }),
  };
}

function parseArguments(args) {
  const inputIndex = args.indexOf('--input');
  const outputIndex = args.indexOf('--output');
  const input = inputIndex === -1 ? undefined : args[inputIndex + 1];
  const output = outputIndex === -1 ? undefined : args[outputIndex + 1];

  if (!input || !output) {
    throw new Error('Usage: node scripts/convert-kaikki.mjs --input <kaikki-jsonl-file> --output <output-file>');
  }

  return { input, output };
}

export async function main(args = process.argv.slice(2)) {
  const { input, output } = parseArguments(args);
  const inputStream = createReadStream(input, { encoding: 'utf8' });
  const lines = createInterface({ input: inputStream, crlfDelay: Infinity });
  const document = await convertKaikkiLines(lines);
  if (document.entries.length === 0) {
    throw new Error('No English Kaikki entries with Vietnamese glosses found.');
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

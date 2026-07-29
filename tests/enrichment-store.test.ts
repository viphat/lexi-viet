import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  captureEntry,
} from '../src/lib/capture-service';
import {
  clearAiKey,
  clearEnrichment,
  getAiKey,
  getAiSettings,
  listEntries,
  mutateEntries,
  patchEntry,
  readEnrichmentTarget,
  saveAiKey,
  saveAiSettings,
  writeAiAnnotation,
  writeGoogleTranslation,
} from '../src/lib/entry-store';
import type { AiAnnotation, GoogleTranslation } from '../src/shared/enrichment';
import type { Entry } from '../src/shared/model';

const translation: GoogleTranslation = {
  text: 'cân nhắc',
  detectedSourceLanguage: 'en',
  requestedAt: 100,
};

const annotation: AiAnnotation = {
  translation: 'cân nhắc',
  insight: {
    meaning: 'suy nghĩ kỹ',
    partOfSpeech: 'phrase',
    usage: 'Trang trọng.',
    example: 'Take it into account.',
    exampleTranslation: 'Hãy cân nhắc điều đó.',
  },
  rawText: '',
  provider: 'deepseek',
  model: 'deepseek-v4-flash',
  requestedAt: 200,
};

async function seedWord(): Promise<void> {
  await mutateEntries((entries) => entries.push({
    kind: 'word',
    id: 'word-1',
    text: 'take into account',
    normalized: 'take into account',
    note: 'my note',
    tags: ['idiom'],
    occurrences: [{
      sourceTitle: 'Article',
      sourceUrl: 'https://example.com/a',
      sourceDomain: 'example.com',
      surrounding: 'We take it into account.',
      capturedAt: 1,
    }],
    createdAt: 1,
    updatedAt: 1,
    status: 'inbox',
  }));
}

async function seedSentence(): Promise<void> {
  await mutateEntries((entries) => entries.push({
    kind: 'sentence',
    id: 'sentence-1',
    text: 'We take it into account.',
    note: '',
    tags: [],
    source: {
      sourceTitle: 'Article',
      sourceUrl: 'https://example.com/a',
      sourceDomain: 'example.com',
      surrounding: 'Full paragraph context.',
      capturedAt: 1,
    },
    createdAt: 1,
    updatedAt: 1,
    status: 'inbox',
  }));
}

function first(entries: Entry[]): Entry {
  return entries[0];
}

beforeEach(() => fakeBrowser.reset());

describe('readEnrichmentTarget', () => {
  it('returns a word entry text with its first occurrence context', async () => {
    await seedWord();

    await expect(readEnrichmentTarget('word-1', 'google')).resolves.toEqual({
      ok: true,
      text: 'take into account',
      context: 'We take it into account.',
    });
  });

  it('returns a sentence entry text with its own source context', async () => {
    await seedSentence();

    await expect(readEnrichmentTarget('sentence-1', 'ai')).resolves.toEqual({
      ok: true,
      text: 'We take it into account.',
      context: 'Full paragraph context.',
    });
  });

  it('reports a missing entry', async () => {
    await expect(readEnrichmentTarget('nope', 'google'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
  });

  it('reports an occupied slot so no request is spent', async () => {
    await seedWord();
    await writeGoogleTranslation('word-1', translation);

    await expect(readEnrichmentTarget('word-1', 'google'))
      .resolves.toEqual({ ok: false, code: 'SLOT_OCCUPIED' });
    await expect(readEnrichmentTarget('word-1', 'ai')).resolves.toMatchObject({ ok: true });
  });

  it('treats a word with no occurrences as having empty context', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'word', id: 'word-2', text: 'bare', normalized: 'bare',
      note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1, status: 'inbox',
    }));

    await expect(readEnrichmentTarget('word-2', 'google'))
      .resolves.toEqual({ ok: true, text: 'bare', context: '' });
  });
});

describe('slot writes', () => {
  it('writes each slot independently without either overwriting the other', async () => {
    await seedWord();

    await expect(writeGoogleTranslation('word-1', translation))
      .resolves.toEqual({ ok: true, translation });
    await expect(writeAiAnnotation('word-1', annotation))
      .resolves.toEqual({ ok: true, annotation });

    const entry = first(await listEntries());
    expect(entry.googleTranslation).toEqual(translation);
    expect(entry.aiAnnotation).toEqual(annotation);
  });

  it('refuses to overwrite an occupied slot', async () => {
    await seedWord();
    await writeGoogleTranslation('word-1', translation);

    await expect(writeGoogleTranslation('word-1', { ...translation, text: 'khác' }))
      .resolves.toEqual({ ok: false, code: 'SLOT_OCCUPIED' });
    expect(first(await listEntries()).googleTranslation?.text).toBe('cân nhắc');
  });

  it('reports a missing entry and writes nothing', async () => {
    await seedWord();
    const before = await listEntries();

    await expect(writeGoogleTranslation('nope', translation))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    await expect(writeAiAnnotation('nope', annotation))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    expect(await listEntries()).toEqual(before);
  });

  it('leaves text, note, tags, occurrences, and updatedAt untouched', async () => {
    await seedWord();
    const before = first(await listEntries());

    await writeGoogleTranslation('word-1', translation);
    await writeAiAnnotation('word-1', annotation);
    const after = first(await listEntries());

    expect(after.text).toBe(before.text);
    expect(after.note).toBe(before.note);
    expect(after.tags).toEqual(before.tags);
    expect(after.updatedAt).toBe(before.updatedAt);
    expect(after.kind === 'word' && after.occurrences)
      .toEqual(before.kind === 'word' && before.occurrences);
  });

  it('serializes a slot write against a concurrent capture', async () => {
    await seedWord();

    await Promise.all([
      writeGoogleTranslation('word-1', translation),
      captureEntry({
        kind: 'word',
        text: 'brand new',
        source: { title: 'T', url: 'https://example.com/b', surrounding: 'ctx' },
      }),
    ]);

    const entries = await listEntries();
    expect(entries).toHaveLength(2);
    expect(entries.find(({ id }) => id === 'word-1')?.googleTranslation)
      .toEqual(translation);
  });
});

describe('clearEnrichment', () => {
  it('clears one slot and leaves the other in place', async () => {
    await seedWord();
    await writeGoogleTranslation('word-1', translation);
    await writeAiAnnotation('word-1', annotation);

    await expect(clearEnrichment('word-1', 'google')).resolves.toEqual({ ok: true });

    const entry = first(await listEntries());
    expect(entry.googleTranslation).toBeUndefined();
    expect(entry.aiAnnotation).toEqual(annotation);
  });

  it('permits a fresh request after clearing', async () => {
    await seedWord();
    await writeGoogleTranslation('word-1', translation);
    await clearEnrichment('word-1', 'google');

    await expect(writeGoogleTranslation('word-1', { ...translation, text: 'mới' }))
      .resolves.toMatchObject({ ok: true });
    expect(first(await listEntries()).googleTranslation?.text).toBe('mới');
  });

  it('reports an already-empty slot and a missing entry', async () => {
    await seedWord();

    await expect(clearEnrichment('word-1', 'ai'))
      .resolves.toEqual({ ok: false, code: 'SLOT_EMPTY' });
    await expect(clearEnrichment('nope', 'google'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
  });

  it('does not touch updatedAt', async () => {
    await seedWord();
    await writeGoogleTranslation('word-1', translation);
    await patchEntry({ id: 'word-1', note: 'edited' });
    const stamped = first(await listEntries()).updatedAt;

    await clearEnrichment('word-1', 'google');

    expect(first(await listEntries()).updatedAt).toBe(stamped);
  });
});

describe('AI settings', () => {
  it('defaults to the first registry provider and its seed model', async () => {
    await expect(getAiSettings()).resolves.toEqual({
      provider: 'openai',
      model: 'gpt-5.6-luna',
    });
  });

  it('round-trips a provider and model', async () => {
    await expect(saveAiSettings('deepseek', ' deepseek-v4-pro '))
      .resolves.toEqual({ provider: 'deepseek', model: 'deepseek-v4-pro' });
    await expect(getAiSettings())
      .resolves.toEqual({ provider: 'deepseek', model: 'deepseek-v4-pro' });
  });

  it.each([
    ['an unknown provider', 'gemini', 'some-model'],
    ['a blank model', 'openai', '   '],
    ['an empty model', 'openai', ''],
  ])('rejects %s without writing', async (_label, provider, model) => {
    await expect(saveAiSettings(provider, model)).resolves.toBeNull();
    await expect(getAiSettings()).resolves.toEqual({
      provider: 'openai',
      model: 'gpt-5.6-luna',
    });
  });

  it.each([
    ['a malformed record', { provider: 'nope', model: 5 }],
    ['a non-object record', 'garbage'],
    ['a record with a blank model', { provider: 'openai', model: '  ' }],
  ])('falls back to the default for %s', async (_label, stored) => {
    await fakeBrowser.storage.local.set({ aiSettings: stored });

    await expect(getAiSettings()).resolves.toEqual({
      provider: 'openai',
      model: 'gpt-5.6-luna',
    });
  });

  it('hands back a fresh object each time so a caller cannot corrupt the default', async () => {
    const settings = await getAiSettings();
    settings.model = 'mutated';

    await expect(getAiSettings()).resolves.toEqual({
      provider: 'openai',
      model: 'gpt-5.6-luna',
    });
  });
});

describe('AI credential', () => {
  it('round-trips a trimmed key', async () => {
    await expect(saveAiKey('  sk-secret  ')).resolves.toBe(true);
    await expect(getAiKey()).resolves.toBe('sk-secret');
  });

  it('refuses a blank key', async () => {
    await expect(saveAiKey('   ')).resolves.toBe(false);
    await expect(getAiKey()).resolves.toBe('');
  });

  it('clears the key', async () => {
    await saveAiKey('sk-secret');
    await clearAiKey();

    await expect(getAiKey()).resolves.toBe('');
  });

  it('stores the key under its own storage key so later phases can exclude it', async () => {
    await saveAiKey('sk-secret');

    const stored = await fakeBrowser.storage.local.get(null);
    expect(stored.aiCredential).toBe('sk-secret');
    expect(JSON.stringify(stored.entries ?? [])).not.toContain('sk-secret');
  });
});

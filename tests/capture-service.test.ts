import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { captureEntry } from '../src/lib/capture-service';
import { listEntries } from '../src/lib/entry-store';

const source = {
  title: 'Article',
  url: 'https://example.com/a',
  surrounding: 'We take it into account.',
};

beforeEach(() => fakeBrowser.reset());

describe('captureEntry', () => {
  it('deduplicates word/phrase captures and preserves occurrences', async () => {
    await captureEntry({ kind: 'word', text: 'Take into account', source });
    const result = await captureEntry({
      kind: 'word',
      text: ' take into account ',
      source: { ...source, surrounding: 'Please take it into account.' },
    });

    expect(result).toMatchObject({ ok: true, duplicate: true });
    expect(await listEntries()).toMatchObject([
      {
        kind: 'word',
        occurrences: [
          { surrounding: 'We take it into account.' },
          { surrounding: 'Please take it into account.' },
        ],
      },
    ]);
  });

  it('stores each sentence as a standalone parked record', async () => {
    await captureEntry({
      kind: 'sentence',
      text: 'The committee took several factors into account.',
      source,
    });
    await captureEntry({
      kind: 'sentence',
      text: 'The committee took several factors into account.',
      source,
    });

    expect(await listEntries()).toMatchObject([
      { kind: 'sentence', status: 'inbox' },
      { kind: 'sentence', status: 'inbox' },
    ]);
  });

  it('rejects a whitespace-only selection', async () => {
    await expect(captureEntry({ kind: 'word', text: '  ', source }))
      .resolves.toEqual({ ok: false, code: 'EMPTY_SELECTION' });
  });

  it('folds a plural capture into the entry for its bare form', async () => {
    await captureEntry({ kind: 'word', text: 'cloze', source });
    const second = await captureEntry({
      kind: 'word',
      text: 'clozes',
      source: { ...source, surrounding: 'Nested clozes are harder.' },
    });

    expect(second).toMatchObject({ ok: true, duplicate: true });
    // The first capture keeps the displayed text; the second only adds an occurrence.
    expect(await listEntries()).toMatchObject([
      {
        kind: 'word',
        text: 'cloze',
        occurrences: [
          { surrounding: 'We take it into account.' },
          { surrounding: 'Nested clozes are harder.' },
        ],
      },
    ]);
  });

  it('keeps words apart when the suffix has no unambiguous bare form', async () => {
    await captureEntry({ kind: 'word', text: 'will', source });
    const second = await captureEntry({ kind: 'word', text: 'willing', source });

    expect(second).toMatchObject({ ok: true, duplicate: false });
    expect(await listEntries()).toHaveLength(2);
  });

  it('stores no derived key on the entry', async () => {
    await captureEntry({ kind: 'word', text: 'clozes', source });

    expect((await listEntries())[0]).not.toHaveProperty('normalized');
  });
});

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
});

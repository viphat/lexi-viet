import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { listEntries, mutateEntries, patchEntry } from '../src/lib/entry-store';

const word = (id: string) => ({
  kind: 'word' as const,
  id,
  text: id,
  normalized: id,
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox' as const,
});

beforeEach(() => fakeBrowser.reset());

describe('entry store', () => {
  it('patches one entry without changing another', async () => {
    await mutateEntries((entries) => entries.push(word('a'), word('b')));
    await patchEntry({ id: 'a', note: 'remember this' });

    expect(await listEntries()).toMatchObject([
      { id: 'a', note: 'remember this' },
      { id: 'b', note: '' },
    ]);
  });

  it('serializes overlapping mutations', async () => {
    await Promise.all([
      mutateEntries((entries) => entries.push(word('a'))),
      mutateEntries((entries) => entries.push(word('b'))),
    ]);

    expect((await listEntries()).map((entry) => entry.id)).toEqual(['a', 'b']);
  });
});

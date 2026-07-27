import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleRequest, handleRuntimeRequest } from '../entrypoints/background';
import { listEntries, mutateEntries } from '../src/lib/entry-store';

const importedDictionary = JSON.stringify({
  format: 'lexiviet.dictionary',
  version: 1,
  source: {
    name: 'Test dictionary',
    attribution: 'Test attribution',
    license: 'Test licence',
  },
  entries: [
    { headword: 'run', inflections: ['running'], senses: [{ meanings: ['chạy'] }] },
  ],
});

beforeEach(() => {
  fakeBrowser.reset();
  chrome.tts = {
    getVoices: vi.fn(),
    speak: vi.fn(),
  } as unknown as typeof chrome.tts;
});

describe('handleRequest', () => {
  it('rejects active capture without a tab id', async () => {
    await expect(handleRequest({ type: 'capture-active', kind: 'word' }))
      .resolves.toEqual({ ok: false, code: 'UNSUPPORTED_PAGE' });
  });

  it('captures the active tab for a popup request without a sender tab', async () => {
    chrome.tabs.query = vi.fn().mockResolvedValue([{ id: 3 }]);
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3,
      title: 'Article',
      url: 'https://example.com/a',
    });
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      {
        result: {
          text: 'take into account',
          surrounding: 'We take it into account.',
        },
      },
    ]);

    await expect(handleRuntimeRequest(
      { type: 'capture-active', kind: 'word' },
      {},
    )).resolves.toMatchObject({ ok: true, duplicate: false });
  });

  it('routes dictionary import and status requests', async () => {
    await expect(handleRequest({
      type: 'import-dictionary',
      text: importedDictionary,
    })).resolves.toMatchObject({
      ok: true,
      status: { available: true, source: 'imported', entryCount: 1 },
    });

    await expect(handleRequest({ type: 'dictionary-status' })).resolves.toMatchObject({
      available: true,
      source: 'imported',
      entryCount: 1,
    });
  });

  it('reports the unavailable default through the restore request', async () => {
    await expect(handleRequest({ type: 'restore-default-dictionary' })).resolves.toEqual({
      ok: false,
      code: 'DEFAULT_UNAVAILABLE',
    });
  });

  it('looks up a word through the background without mutating entries', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'word',
      id: 'word-1',
      text: 'running',
      normalized: 'running',
      note: '',
      tags: [],
      occurrences: [],
      createdAt: 1,
      updatedAt: 1,
      status: 'inbox',
    }));
    await handleRequest({ type: 'import-dictionary', text: importedDictionary });
    const entriesBeforeLookup = await listEntries();

    await expect(handleRequest({ type: 'lookup-dictionary', entryId: 'word-1' }))
      .resolves.toMatchObject({ kind: 'base-form', headword: 'run' });

    expect(await listEntries()).toEqual(entriesBeforeLookup);
  });

  it('returns a normal no-result object for an unmatched lookup', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'word',
      id: 'word-missing',
      text: 'missing',
      normalized: 'missing',
      note: '',
      tags: [],
      occurrences: [],
      createdAt: 1,
      updatedAt: 1,
      status: 'inbox',
    }));
    await handleRequest({ type: 'import-dictionary', text: importedDictionary });

    await expect(handleRequest({ type: 'lookup-dictionary', entryId: 'word-missing' }))
      .resolves.toEqual({ kind: 'none', query: 'missing' });
  });

  it.each([
    ['lookup-dictionary', 'sentence-1', 'ENTRY_NOT_WORD'],
    ['lookup-dictionary', 'missing', 'ENTRY_NOT_FOUND'],
    ['play-pronunciation', 'sentence-1', 'ENTRY_NOT_WORD'],
    ['play-pronunciation', 'missing', 'ENTRY_NOT_FOUND'],
  ] as const)('rejects %s for an unauthorized entry', async (type, entryId, code) => {
    await mutateEntries((entries) => entries.push({
      kind: 'sentence',
      id: 'sentence-1',
      text: 'Do not use this sentence.',
      note: '',
      tags: [],
      source: {
        sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
      },
      createdAt: 1,
      updatedAt: 1,
      status: 'inbox',
    }));

    await expect(handleRequest({ type, entryId })).resolves.toEqual({ ok: false, code });
    expect(chrome.tts.getVoices).not.toHaveBeenCalled();
  });

  it('routes pronunciation requests to local English speech', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'word',
      id: 'word-1',
      text: 'take into account',
      normalized: 'take into account',
      note: '',
      tags: [],
      occurrences: [],
      createdAt: 1,
      updatedAt: 1,
      status: 'inbox',
    }));
    chrome.tts.getVoices = vi.fn().mockResolvedValue([
      { lang: 'en-GB', voiceName: 'English voice', extensionId: 'local-engine' },
    ]);
    chrome.tts.speak = vi.fn().mockResolvedValue(undefined);

    await expect(handleRequest({
      type: 'play-pronunciation',
      entryId: 'word-1',
    })).resolves.toEqual({ ok: true });
    expect(chrome.tts.speak).toHaveBeenCalledWith('take into account', {
      lang: 'en-US',
      voiceName: 'English voice',
      extensionId: 'local-engine',
    });
  });
});

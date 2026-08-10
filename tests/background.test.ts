import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleCaptureGesture, handleRequest, handleRuntimeRequest } from '../entrypoints/background';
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

const ipaDictionary = JSON.stringify({
  format: 'lexiviet.dictionary',
  version: 1,
  source: { name: 'Test dictionary', attribution: 'Test attribution', license: 'Test licence' },
  entries: [
    { headword: 'take into account', senses: [{ meanings: ['cân nhắc'] }] },
    { headword: 'take', senses: [{ meanings: ['lấy'] }], ipa: [{ label: 'US', value: '/teɪk/' }] },
    {
      headword: 'account',
      inflections: ['accounts'],
      senses: [{ meanings: ['tài khoản'] }],
      ipa: [{ label: 'US', value: '/əˈkaʊnt/' }],
    },
  ],
});

const savedWord = (id: string, text: string) => ({
  kind: 'word' as const,
  id,
  text,
  normalized: text,
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox' as const,
});

beforeEach(() => {
  fakeBrowser.reset();
  chrome.tts = {
    getVoices: vi.fn(),
    speak: vi.fn(),
  } as unknown as typeof chrome.tts;
  chrome.permissions = {
    contains: vi.fn().mockResolvedValue(false),
    request: vi.fn().mockResolvedValue(false),
  } as unknown as typeof chrome.permissions;
  globalThis.fetch = vi.fn().mockRejectedValue(new Error('unexpected fetch')) as unknown as typeof fetch;
});

describe('handleRequest', () => {
  it('permanently deletes a saved entry through the typed request', async () => {
    await mutateEntries((entries) => entries.push(savedWord('word-1', 'account')));

    await expect(handleRequest({ type: 'delete-entry', entryId: 'word-1' }))
      .resolves.toEqual({ ok: true });
    expect(await listEntries()).toEqual([]);
  });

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

  // Telling a learner to select text on a page LexiViet was never allowed to
  // read sends them to try the same thing again forever.
  it('names a page that refuses injection instead of blaming the selection', async () => {
    chrome.tabs.get = vi.fn().mockResolvedValue({ id: 3, title: '', url: '' });
    chrome.scripting.executeScript = vi.fn().mockRejectedValue(new Error('blocked'));

    await expect(handleRequest({ type: 'capture-active', kind: 'word' }, 3))
      .resolves.toEqual({ ok: false, code: 'UNSUPPORTED_PAGE' });
    expect(await listEntries()).toEqual([]);
  });

  // The popup and the shortcut have no resolved selection to fall back on, so
  // reading only the top frame made an iframe selection unsavable.
  it('captures a popup selection made inside an iframe', async () => {
    chrome.tabs.query = vi.fn().mockResolvedValue([{ id: 3 }]);
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3, title: 'Article', url: 'https://example.com/a',
    });
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { frameId: 0, result: { text: '', surrounding: '' } },
      { frameId: 4, result: { text: 'account', surrounding: 'An account.' } },
    ]);

    await expect(handleRuntimeRequest({ type: 'capture-active', kind: 'word' }, {}))
      .resolves.toMatchObject({ ok: true, duplicate: false });

    const [entry] = await listEntries();
    expect(entry.text).toBe('account');
  });

  it('still reports an injected page with nothing selected as an empty selection', async () => {
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3, title: 'Article', url: 'https://example.com/a',
    });
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { result: { text: '   ', surrounding: '' } },
    ]);

    await expect(handleRequest({ type: 'capture-active', kind: 'word' }, 3))
      .resolves.toEqual({ ok: false, code: 'EMPTY_SELECTION' });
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

  it('answers lookup-ipa with the headword transcription of a word', async () => {
    await mutateEntries((entries) => entries.push(savedWord('word-ipa', 'account')));
    await handleRequest({ type: 'import-dictionary', text: ipaDictionary });

    await expect(handleRequest({ type: 'lookup-ipa', entryId: 'word-ipa' })).resolves.toEqual({
      ok: true,
      headwordIpa: [{ label: 'US', value: '/əˈkaʊnt/' }],
      componentIpa: [],
    });
  });

  it('answers lookup-ipa with component chips for a phrase with no transcription', async () => {
    await mutateEntries((entries) => entries.push(savedWord('phrase-ipa', 'take into account')));
    await handleRequest({ type: 'import-dictionary', text: ipaDictionary });

    await expect(handleRequest({ type: 'lookup-ipa', entryId: 'phrase-ipa' })).resolves.toEqual({
      ok: true,
      headwordIpa: [],
      componentIpa: [
        { query: 'take', ipa: { label: 'US', value: '/teɪk/' } },
        { query: 'account', ipa: { label: 'US', value: '/əˈkaʊnt/' } },
      ],
    });
  });

  it('resolves an inflected component across shards', async () => {
    await mutateEntries((entries) => entries.push(savedWord('inflected-ipa', 'take accounts')));
    await handleRequest({ type: 'import-dictionary', text: ipaDictionary });

    await expect(handleRequest({ type: 'lookup-ipa', entryId: 'inflected-ipa' })).resolves.toEqual({
      ok: true,
      headwordIpa: [],
      componentIpa: [
        { query: 'take', ipa: { label: 'US', value: '/teɪk/' } },
        { query: 'accounts', ipa: { label: 'US', value: '/əˈkaʊnt/' } },
      ],
    });
  });

  it('answers lookup-ipa successfully with nothing when the dictionary has no transcription', async () => {
    await mutateEntries((entries) => entries.push(savedWord('plain-ipa', 'running')));
    await handleRequest({ type: 'import-dictionary', text: importedDictionary });

    await expect(handleRequest({ type: 'lookup-ipa', entryId: 'plain-ipa' }))
      .resolves.toEqual({ ok: true, headwordIpa: [], componentIpa: [] });
  });

  it('reports lookup-ipa as unavailable with no dictionary imported', async () => {
    await mutateEntries((entries) => entries.push(savedWord('no-dict-ipa', 'account')));

    await expect(handleRequest({ type: 'lookup-ipa', entryId: 'no-dict-ipa' }))
      .resolves.toEqual({ ok: false, code: 'DEFAULT_UNAVAILABLE' });
  });

  it('writes nothing while answering lookup-ipa', async () => {
    await mutateEntries((entries) => entries.push(savedWord('word-ipa', 'account')));
    await handleRequest({ type: 'import-dictionary', text: ipaDictionary });
    const before = await listEntries();

    // `listEntries` only reads the `entries` bucket, so comparing it before and
    // after would miss a regression that wrote to any other storage.local key
    // (dictionary meta, a shard, review state, ...). Spying on the write path
    // itself proves the literal claim in this test's name. Installed after the
    // seeding import above, which legitimately writes, so it only observes the
    // `lookup-ipa` call under test — do not "simplify" this back to the
    // listEntries-only comparison, it cannot catch a write to another key.
    const set = vi.spyOn(chrome.storage.local, 'set');
    const remove = vi.spyOn(chrome.storage.local, 'remove');

    try {
      await handleRequest({ type: 'lookup-ipa', entryId: 'word-ipa' });

      expect(set).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      expect(await listEntries()).toEqual(before);
    } finally {
      set.mockRestore();
      remove.mockRestore();
    }
  });

  it.each([
    ['lookup-dictionary', 'sentence-1', 'ENTRY_NOT_WORD'],
    ['lookup-dictionary', 'missing', 'ENTRY_NOT_FOUND'],
    ['lookup-ipa', 'sentence-1', 'ENTRY_NOT_WORD'],
    ['lookup-ipa', 'missing', 'ENTRY_NOT_FOUND'],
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

  it('returns an empty queue with no entries', async () => {
    await expect(handleRequest({ type: 'list-review-queue' })).resolves.toMatchObject({
      cards: [], dueCount: 0, newAdmitted: 0, nextDue: null,
    });
  });

  it('queues a captured word as a new card and grades it', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'word', id: 'word-1', text: 'account', normalized: 'account',
      note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1, status: 'inbox',
    }));

    const queue = await handleRequest({ type: 'list-review-queue' }) as {
      cards: Array<{ entryId: string; cardKind: string }>;
    };
    expect(queue.cards).toMatchObject([{ entryId: 'word-1', cardKind: 'word' }]);

    await expect(handleRequest({ type: 'grade-card', entryId: 'word-1', grade: 'good' }))
      .resolves.toMatchObject({ ok: true, card: { state: 'learning' } });
  });

  it('creates, queues, grades, and deletes a sentence cloze', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'sentence', id: 'sentence-1', text: 'We take it into account.',
      note: '', tags: [],
      source: {
        sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
      },
      createdAt: 1, updatedAt: 1, status: 'inbox',
    }));

    const created = await handleRequest({
      type: 'create-cloze', entryId: 'sentence-1', tokenStart: 1, tokenEnd: 2,
    }) as { ok: true; clozes: Array<{ id: string }> };
    expect(created.ok).toBe(true);
    const clozeId = created.clozes[0].id;

    const queue = await handleRequest({ type: 'list-review-queue' }) as {
      cards: Array<{ cardKind: string; clozeId?: string; tokens: string[] }>;
    };
    expect(queue.cards[0]).toMatchObject({ cardKind: 'cloze', clozeId });
    expect(queue.cards[0].tokens).toEqual(['We', 'take', 'it', 'into', 'account.']);

    await expect(handleRequest({
      type: 'grade-card', entryId: 'sentence-1', clozeId, grade: 'easy',
    })).resolves.toMatchObject({ ok: true });

    await expect(handleRequest({ type: 'delete-cloze', entryId: 'sentence-1', clozeId }))
      .resolves.toEqual({ ok: true, clozes: [] });
  });

  it('rejects a cloze on a word entry and an invalid cloze range', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'word', id: 'word-1', text: 'account', normalized: 'account',
      note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1, status: 'inbox',
    }));

    await expect(handleRequest({
      type: 'create-cloze', entryId: 'word-1', tokenStart: 0, tokenEnd: 1,
    })).resolves.toEqual({ ok: false, code: 'ENTRY_NOT_SENTENCE' });
    await expect(handleRequest({
      type: 'create-cloze', entryId: 'missing', tokenStart: 0, tokenEnd: 1,
    })).resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
  });

  it('rejects grading a sentence as a word card', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'sentence', id: 'sentence-1', text: 'We take it into account.',
      note: '', tags: [],
      source: {
        sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
      },
      createdAt: 1, updatedAt: 1, status: 'inbox',
    }));

    await expect(handleRequest({ type: 'grade-card', entryId: 'sentence-1', grade: 'good' }))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_WORD' });
  });

  it('reports statistics and round-trips the daily new limit', async () => {
    await expect(handleRequest({ type: 'review-stats' })).resolves.toMatchObject({
      dueNow: 0, streakDays: 0, passRate: null, trimmed: false,
    });
    await expect(handleRequest({ type: 'review-settings' }))
      .resolves.toEqual({ dailyNewLimit: 20 });
    await expect(handleRequest({ type: 'update-review-settings', dailyNewLimit: 7 }))
      .resolves.toEqual({ ok: true, settings: { dailyNewLimit: 7 } });
    await expect(handleRequest({ type: 'review-settings' }))
      .resolves.toEqual({ dailyNewLimit: 7 });
    await expect(handleRequest({ type: 'update-review-settings', dailyNewLimit: 900 }))
      .resolves.toEqual({ ok: false, code: 'INVALID_SETTING' });
  });

  const seedTranslatableWord = () => mutateEntries((entries) => entries.push({
    kind: 'word', id: 'word-t', text: 'account', normalized: 'account',
    note: '', tags: [],
    occurrences: [{
      sourceTitle: 'T', sourceUrl: 'https://example.com/a', sourceDomain: 'example.com',
      surrounding: 'We take it into account.', capturedAt: 1,
    }],
    createdAt: 1, updatedAt: 1, status: 'inbox',
  }));

  const grantAllOrigins = () => {
    chrome.permissions = {
      contains: vi.fn().mockResolvedValue(true),
      request: vi.fn().mockResolvedValue(true),
    } as unknown as typeof chrome.permissions;
  };

  const denyAllOrigins = () => {
    chrome.permissions = {
      contains: vi.fn().mockResolvedValue(false),
      request: vi.fn().mockResolvedValue(false),
    } as unknown as typeof chrome.permissions;
  };

  const respondOnce = (body: string) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true, status: 200, text: () => Promise.resolve(body),
    }) as unknown as typeof fetch;
  };

  const translationBody = JSON.stringify([
    [['tài khoản', 'account', null, null, 1]], null, 'en',
  ]);

  const aiBody = JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          translation: 'tài khoản',
          meaning: 'nghĩa ở đây',
          partOfSpeech: 'noun',
          usage: 'ghi chú',
          example: 'Open an account.',
          exampleTranslation: 'Mở một tài khoản.',
        }),
      },
    }],
  });

  it('translates an entry and stores it in the Google slot', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    respondOnce(translationBody);

    await expect(handleRequest({ type: 'translate-entry', entryId: 'word-t' }))
      .resolves.toMatchObject({ ok: true, translation: { text: 'tài khoản' } });

    const entry = (await listEntries()).find(({ id }) => id === 'word-t');
    expect(entry?.googleTranslation?.text).toBe('tài khoản');
    expect(entry?.aiAnnotation).toBeUndefined();
  });

  it('refuses an occupied slot without spending a request', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    respondOnce(translationBody);
    await handleRequest({ type: 'translate-entry', entryId: 'word-t' });

    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    await expect(handleRequest({ type: 'translate-entry', entryId: 'word-t' }))
      .resolves.toEqual({ ok: false, code: 'SLOT_OCCUPIED' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('refuses a missing entry without spending a request', async () => {
    grantAllOrigins();
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    await expect(handleRequest({ type: 'translate-entry', entryId: 'nope' }))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    await expect(handleRequest({ type: 'ai-annotate-entry', entryId: 'nope' }))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('refuses an ungranted host without spending a request', async () => {
    await seedTranslatableWord();
    denyAllOrigins();
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    await expect(handleRequest({ type: 'translate-entry', entryId: 'word-t' }))
      .resolves.toEqual({ ok: false, code: 'HOST_PERMISSION_DENIED' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('refuses an AI request with no key, before the permission check', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    await expect(handleRequest({ type: 'ai-annotate-entry', entryId: 'word-t' }))
      .resolves.toEqual({ ok: false, code: 'AI_KEY_MISSING' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('annotates an entry with provenance from the configured provider', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    await handleRequest({ type: 'set-ai-key', key: 'sk-test' });
    await handleRequest({
      type: 'update-ai-settings', provider: 'deepseek', model: 'deepseek-v4-flash',
    });
    respondOnce(aiBody);

    await expect(handleRequest({ type: 'ai-annotate-entry', entryId: 'word-t' }))
      .resolves.toMatchObject({
        ok: true,
        annotation: {
          translation: 'tài khoản',
          provider: 'deepseek',
          model: 'deepseek-v4-flash',
          rawText: '',
        },
      });

    const [url, init] = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer sk-test',
    });
    expect((init as RequestInit).body).toContain('We take it into account.');
  });

  it('refuses an occupied AI slot without spending', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    await handleRequest({ type: 'set-ai-key', key: 'sk-test' });
    respondOnce(aiBody);

    await handleRequest({ type: 'ai-annotate-entry', entryId: 'word-t' });

    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    await expect(handleRequest({ type: 'ai-annotate-entry', entryId: 'word-t' }))
      .resolves.toEqual({ ok: false, code: 'SLOT_OCCUPIED' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('refuses an ungranted AI host without spending', async () => {
    await seedTranslatableWord();
    await handleRequest({ type: 'set-ai-key', key: 'sk-test' });
    denyAllOrigins();
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    await expect(handleRequest({ type: 'ai-annotate-entry', entryId: 'word-t' }))
      .resolves.toEqual({ ok: false, code: 'HOST_PERMISSION_DENIED' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('rejects a duplicate in-flight request for the same entry and slot', async () => {
    await seedTranslatableWord();
    grantAllOrigins();

    let release: (value: unknown) => void = () => {};
    globalThis.fetch = vi.fn().mockReturnValue(new Promise((resolve) => {
      release = resolve;
    })) as unknown as typeof fetch;

    const firstCall = handleRequest({ type: 'translate-entry', entryId: 'word-t' });
    const secondCall = handleRequest({ type: 'translate-entry', entryId: 'word-t' });

    await expect(secondCall).resolves.toEqual({ ok: false, code: 'REQUEST_IN_FLIGHT' });

    release({ ok: true, status: 200, text: () => Promise.resolve(translationBody) });
    await expect(firstCall).resolves.toMatchObject({ ok: true });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('releases the in-flight key after a failure so a retry is possible', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('offline')) as unknown as typeof fetch;

    await expect(handleRequest({ type: 'translate-entry', entryId: 'word-t' }))
      .resolves.toEqual({ ok: false, code: 'NETWORK_FAILED' });

    respondOnce(translationBody);
    await expect(handleRequest({ type: 'translate-entry', entryId: 'word-t' }))
      .resolves.toMatchObject({ ok: true });
  });

  it('clears a slot and permits a fresh request', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    respondOnce(translationBody);
    await handleRequest({ type: 'translate-entry', entryId: 'word-t' });

    await expect(handleRequest({
      type: 'clear-enrichment', entryId: 'word-t', slot: 'google',
    })).resolves.toEqual({ ok: true });
    await expect(handleRequest({
      type: 'clear-enrichment', entryId: 'word-t', slot: 'google',
    })).resolves.toEqual({ ok: false, code: 'SLOT_EMPTY' });
  });

  it('never returns the credential through any read path', async () => {
    await handleRequest({ type: 'set-ai-key', key: 'sk-super-secret' });

    const settings = await handleRequest({ type: 'ai-settings' });
    expect(JSON.stringify(settings)).not.toContain('sk-super-secret');
    expect(settings).toEqual({
      provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: true,
    });

    await expect(handleRequest({ type: 'clear-ai-key' })).resolves.toEqual({ ok: true });
    await expect(handleRequest({ type: 'ai-settings' })).resolves.toMatchObject({
      keyConfigured: false,
    });
  });

  it('validates provider and model on update', async () => {
    await expect(handleRequest({
      type: 'update-ai-settings', provider: 'openrouter', model: 'openai/gpt-5.6-luna',
    })).resolves.toEqual({
      ok: true,
      settings: {
        provider: 'openrouter', model: 'openai/gpt-5.6-luna', keyConfigured: false,
      },
    });

    await expect(handleRequest({
      type: 'update-ai-settings', provider: 'nope' as 'openai', model: 'x',
    })).resolves.toEqual({ ok: false, code: 'INVALID_AI_SETTING' });
    await expect(handleRequest({
      type: 'update-ai-settings', provider: 'openai', model: '   ',
    })).resolves.toEqual({ ok: false, code: 'INVALID_AI_SETTING' });
    await expect(handleRequest({ type: 'set-ai-key', key: '  ' }))
      .resolves.toEqual({ ok: false, code: 'INVALID_AI_SETTING' });
  });
});

// The menu and shortcut paths open no window of their own. Before this, they
// discarded the CaptureResult, so a refused capture and a saved word looked
// exactly the same to a learner: nothing happened.
describe('handleCaptureGesture', () => {
  const action = () => chrome.action as unknown as {
    setBadgeText: ReturnType<typeof vi.fn>;
    setBadgeBackgroundColor: ReturnType<typeof vi.fn>;
    setTitle: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    chrome.action = {
      setBadgeText: vi.fn().mockResolvedValue(undefined),
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
      setTitle: vi.fn().mockResolvedValue(undefined),
    } as unknown as typeof chrome.action;
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3, title: 'Article', url: 'https://example.com/a',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Chrome resolves `info.selectionText` before it opens the menu, in whichever
  // frame holds the selection. Re-reading the page by injection could only lose.
  it('captures the selection Chrome resolved even when injection is blocked', async () => {
    chrome.scripting.executeScript = vi.fn().mockRejectedValue(new Error('blocked'));

    await expect(handleCaptureGesture('word', 3, 'take into account'))
      .resolves.toMatchObject({ ok: true, duplicate: false });

    const [entry] = await listEntries();
    expect(entry.text).toBe('take into account');
  });

  it('prefers the resolved selection over the injected read', async () => {
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { result: { text: 'stale', surrounding: 'We take it into account.' } },
    ]);

    await handleCaptureGesture('word', 3, 'take into account');

    const [entry] = await listEntries();
    expect(entry.text).toBe('take into account');
    expect(entry.kind === 'word' && entry.occurrences[0].surrounding)
      .toBe('We take it into account.');
  });

  it('falls back to the injected read when Chrome resolved nothing', async () => {
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { result: { text: 'account', surrounding: 'An account.' } },
    ]);

    await handleCaptureGesture('word', 3, '   ');

    const [entry] = await listEntries();
    expect(entry.text).toBe('account');
  });

  it('badges the tab on a saved capture and clears it again', async () => {
    vi.useFakeTimers();
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { result: { text: 'account', surrounding: 'An account.' } },
    ]);

    await handleCaptureGesture('word', 3, undefined);

    expect(action().setBadgeText).toHaveBeenCalledWith({ tabId: 3, text: '✓' });
    expect(action().setTitle).toHaveBeenCalledWith({
      tabId: 3, title: 'LexiViet — Saved to your collection',
    });

    await vi.runAllTimersAsync();
    expect(action().setBadgeText).toHaveBeenLastCalledWith({ tabId: 3, text: '' });
    expect(action().setTitle).toHaveBeenLastCalledWith({ tabId: 3, title: 'LexiViet' });
  });

  it('badges a refused capture with the reason it was refused', async () => {
    vi.useFakeTimers();
    chrome.scripting.executeScript = vi.fn().mockRejectedValue(new Error('blocked'));

    await expect(handleCaptureGesture('word', 3, undefined))
      .resolves.toEqual({ ok: false, code: 'UNSUPPORTED_PAGE' });

    expect(action().setBadgeText).toHaveBeenCalledWith({ tabId: 3, text: '!' });
    expect(action().setTitle).toHaveBeenCalledWith({
      tabId: 3, title: 'LexiViet — This page does not support capture',
    });
  });

  it('refuses a gesture with no tab and badges nothing', async () => {
    await expect(handleCaptureGesture('word', undefined, 'account'))
      .resolves.toEqual({ ok: false, code: 'UNSUPPORTED_PAGE' });
    expect(action().setBadgeText).not.toHaveBeenCalled();
  });

  // A tab closed between the capture and the report must not take the capture
  // down with it: the entry is already written.
  it('survives a tab that closes before the badge is drawn', async () => {
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { result: { text: 'account', surrounding: 'An account.' } },
    ]);
    chrome.action.setBadgeText = vi.fn().mockRejectedValue(new Error('No tab with id: 3'));

    await expect(handleCaptureGesture('word', 3, undefined))
      .resolves.toMatchObject({ ok: true });
    expect(await listEntries()).toHaveLength(1);
  });
});

// A `storage.local` at its quota refuses every write, so the few dozen bytes of
// an AI setting fail exactly like a multi-megabyte one. Left to propagate, that
// rejection closes the message port and the dashboard cannot tell it apart from
// a dead service worker, which is what made a full dictionary present itself as
// "Could not save the key".
describe('handleRequest under a full storage quota', () => {
  const quotaExceeded = () => vi.spyOn(chrome.storage.local, 'set')
    .mockRejectedValue(new Error('Resource::kQuotaBytes quota exceeded'));

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('names the quota as the reason a key could not be saved', async () => {
    quotaExceeded();

    await expect(handleRequest({ type: 'set-ai-key', key: 'sk-test' }))
      .resolves.toEqual({ ok: false, code: 'STORAGE_QUOTA_EXCEEDED' });
  });

  it('names the quota as the reason a provider could not be saved', async () => {
    quotaExceeded();

    await expect(handleRequest({
      type: 'update-ai-settings', provider: 'deepseek', model: 'deepseek-v4-flash',
    })).resolves.toEqual({ ok: false, code: 'STORAGE_QUOTA_EXCEEDED' });
  });

  it('still rejects invalid input before it reaches storage', async () => {
    quotaExceeded();

    await expect(handleRequest({ type: 'set-ai-key', key: '  ' }))
      .resolves.toEqual({ ok: false, code: 'INVALID_AI_SETTING' });
  });

  it('propagates a non-quota storage failure rather than mislabelling it', async () => {
    vi.spyOn(chrome.storage.local, 'set')
      .mockRejectedValue(new Error('disk I/O error'));

    await expect(handleRequest({ type: 'set-ai-key', key: 'sk-test' }))
      .rejects.toThrow('disk I/O error');
  });
});

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardApp } from '../entrypoints/dashboard/App';

const wordEntry = {
  id: 'w1', kind: 'word' as const, text: 'running account',
  normalized: 'running account', note: '', tags: ['work'],
  occurrences: [], status: 'inbox' as const, createdAt: 1, updatedAt: 1,
};

const secondWordEntry = {
  ...wordEntry,
  id: 'w2',
  text: 'second word',
  normalized: 'second word',
};

const staleLookupResult = {
  kind: 'exact' as const,
  query: 'running account',
  headword: 'running account',
  senses: [{ meanings: ['stale meaning'] }],
};

// Fixtures for Vietnamese collection search: a learner remembers the
// Vietnamese meaning but not the English word, so search must also match
// against stored enrichment, not just `text`/`note`/`tags`/source fields.
const googleMatchEntry = {
  ...wordEntry,
  id: 'v-google', text: 'alpha entry', normalized: 'alpha entry', tags: [],
  googleTranslation: { text: 'táo tàu', detectedSourceLanguage: 'en', requestedAt: 1 },
};

const aiTranslationMatchEntry = {
  ...wordEntry,
  id: 'v-ai-translation', text: 'beta entry', normalized: 'beta entry', tags: [],
  aiAnnotation: {
    translation: 'táo tàu', insight: null, rawText: '',
    provider: 'openai' as const, model: 'gpt-5.6-luna', requestedAt: 1,
  },
};

const aiMeaningMatchEntry = {
  ...wordEntry,
  id: 'v-ai-meaning', text: 'gamma entry', normalized: 'gamma entry', tags: [],
  aiAnnotation: {
    translation: '',
    insight: {
      meaning: 'táo tàu nghĩa là gì', partOfSpeech: '', usage: '', example: '', exampleTranslation: '',
    },
    rawText: '', provider: 'openai' as const, model: 'gpt-5.6-luna', requestedAt: 1,
  },
};

const aiRawTextOnlyEntry = {
  ...wordEntry,
  id: 'v-ai-rawtext', text: 'delta entry', normalized: 'delta entry', tags: [],
  aiAnnotation: {
    translation: '', insight: null, rawText: 'táo tàu',
    provider: 'openai' as const, model: 'gpt-5.6-luna', requestedAt: 1,
  },
};

const noEnrichmentEntry = {
  ...wordEntry,
  id: 'v-none', text: 'epsilon entry', normalized: 'epsilon entry', tags: [],
};

const sentenceEntry = {
  id: 's1', kind: 'sentence' as const, text: 'Sentence text for later.',
  note: '', tags: [], status: 'inbox' as const, createdAt: 1, updatedAt: 1,
  source: {
    sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
  },
};

const importedStatus = {
  available: true as const,
  source: 'imported' as const,
  attribution: {
    name: 'Kaikki',
    attribution: 'Wiktionary contributors',
    license: 'CC BY-SA 4.0',
  },
  activatedAt: 1,
  entryCount: 2,
};

const defaultStatus = {
  available: true as const,
  source: 'fvdp-default' as const,
  attribution: {
    name: 'Free Vietnamese Dictionary Project (FVDP)',
    attribution: 'FVDP contributors',
    license: 'GPL-2.0-or-later',
  },
  activatedAt: 2,
  entryCount: 42,
};

function installRuntime(
  handler: (request: { type: string; [key: string]: unknown }) => unknown,
) {
  const sendMessage = vi.fn((request: { type: string; [key: string]: unknown }) =>
    Promise.resolve(handler(request)));
  chrome.runtime.sendMessage = sendMessage as typeof chrome.runtime.sendMessage;
  return sendMessage;
}

function installBasicRuntime(options?: {
  entries?: Array<typeof wordEntry | typeof sentenceEntry>;
  status?: typeof importedStatus | typeof defaultStatus | { available: false };
  extra?: (request: { type: string; [key: string]: unknown }) => unknown;
}) {
  return installRuntime((request) => {
    if (request.type === 'list-entries') return options?.entries ?? [wordEntry];
    if (request.type === 'dictionary-status') return options?.status ?? { available: false };
    return options?.extra?.(request);
  });
}

/**
 * Scopes a query to the entry list.
 *
 * The selected entry's text renders in both the list and the detail-pane
 * heading, so an unscoped `getByText(entry.text)` is ambiguous. Filter tests
 * mean "this entry is in the filtered list", which is what this asserts —
 * unscoped queries would also be satisfied by the detail pane, which keeps
 * showing the selected entry even when the filter excludes it.
 */
async function entryList() {
  return within(await screen.findByRole('region', { name: 'Entries' }));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DashboardApp', () => {
  it('lists entries and sends a focused archive patch', async () => {
    const sendMessage = installBasicRuntime({
      extra: (request) => request.type === 'patch-entry'
        ? { ...wordEntry, status: 'archived' }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    expect((await entryList()).getByText('running account')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: /archive/i }));

    expect(sendMessage).toHaveBeenCalledWith({
      type: 'patch-entry', input: { id: 'w1', status: 'archived' },
    });
  });

  it('sends selected JSON text to the background and displays imported attribution', async () => {
    const sendMessage = installBasicRuntime({
      extra: (request) => request.type === 'import-dictionary'
        ? { ok: true, status: importedStatus }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.upload(
      await screen.findByLabelText('Import dictionary'),
      new File(['{}'], 'dictionary.json', { type: 'application/json' }),
    );

    expect(sendMessage).toHaveBeenCalledWith({ type: 'import-dictionary', text: '{}' });
    expect(await screen.findByText('Kaikki')).not.toBeNull();
    expect(screen.getByText('Wiktionary contributors')).not.toBeNull();
    expect(screen.getByText('CC BY-SA 4.0')).not.toBeNull();
  });

  it('does not show dictionary actions for a sentence', async () => {
    installBasicRuntime({ entries: [sentenceEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: /sentence text/i }));

    expect(screen.queryByRole('button', { name: 'Look up dictionary' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play pronunciation' })).toBeNull();
  });

  it('displays FVDP source attribution and licence from dictionary status', async () => {
    installBasicRuntime({ status: defaultStatus });
    render(<DashboardApp />);

    expect(await screen.findByText('Free Vietnamese Dictionary Project (FVDP)')).not.toBeNull();
    expect(screen.getByText('FVDP contributors')).not.toBeNull();
    expect(screen.getByText('GPL-2.0-or-later')).not.toBeNull();
    expect(screen.getByText('42')).not.toBeNull();
    expect(screen.getByText(new Date(defaultStatus.activatedAt).toLocaleString())).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Use default dictionary' })).toBeNull();
  });

  it('shows invalid-import feedback without replacing the current dictionary status', async () => {
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'import-dictionary'
        ? { ok: false, code: 'INVALID_JSON' }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.upload(
      await screen.findByLabelText('Import dictionary'),
      new File(['{'], 'broken.json', { type: 'application/json' }),
    );

    expect((await screen.findByRole('alert')).textContent)
      .toContain('The selected file is not valid dictionary JSON.');
    expect(screen.getByText('Kaikki')).not.toBeNull();
  });

  it('renders an exact dictionary match with its part of speech and meanings', async () => {
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'lookup-dictionary'
        ? {
            kind: 'exact', query: 'run', headword: 'run',
            senses: [{ partOfSpeech: 'verb', meanings: ['to move quickly', 'to operate'] }],
          }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

    expect(await screen.findByText('Exact match: run')).not.toBeNull();
    expect(screen.getByText('verb')).not.toBeNull();
    expect(screen.getByText('to move quickly')).not.toBeNull();
    expect(screen.getByText('to operate')).not.toBeNull();
  });

  it('renders a base-form dictionary match', async () => {
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'lookup-dictionary'
        ? { kind: 'base-form', query: 'running', headword: 'run', senses: [{ meanings: ['chạy'] }] }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

    expect(await screen.findByText('Base-form match: run')).not.toBeNull();
    expect(screen.getByText('chạy')).not.toBeNull();
  });

  it('renders component and component-base-form dictionary matches', async () => {
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'lookup-dictionary'
        ? {
            kind: 'component', query: 'running account', matches: [
              { kind: 'component-base-form', query: 'running', headword: 'run', senses: [{ meanings: ['chạy'] }] },
              { kind: 'component', query: 'account', headword: 'account', senses: [{ partOfSpeech: 'noun', meanings: ['tài khoản'] }] },
            ],
          }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

    expect(await screen.findByText('Component base form: running -> run')).not.toBeNull();
    expect(screen.getByText('Component: account -> account')).not.toBeNull();
    expect(screen.getByText('chạy')).not.toBeNull();
    expect(screen.getByText('tài khoản')).not.toBeNull();
  });

  it('renders a direct component query and its canonical headword', async () => {
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'lookup-dictionary'
        ? {
            kind: 'component', query: 'running Account', matches: [
              { kind: 'component', query: 'Account', headword: 'account', senses: [{ meanings: ['tài khoản'] }] },
            ],
          }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

    expect(await screen.findByText('Component: Account -> account')).not.toBeNull();
  });

  it('renders normal no-result feedback', async () => {
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'lookup-dictionary'
        ? { kind: 'none', query: 'running account' }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

    expect(await screen.findByText('No dictionary entry found.')).not.toBeNull();
  });

  it('shows recoverable feedback when lookup cannot load the unavailable default dictionary', async () => {
    installBasicRuntime({
      extra: (request) => request.type === 'lookup-dictionary'
        ? { ok: false, code: 'DEFAULT_UNAVAILABLE' }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('The default dictionary is unavailable. Import a dictionary to look up entries.');
  });

  it('ignores a pending lookup response after selecting another entry', async () => {
    const pendingLookup = deferred<typeof staleLookupResult>();
    installBasicRuntime({
      entries: [wordEntry, secondWordEntry],
      status: importedStatus,
      extra: (request) => request.type === 'lookup-dictionary' ? pendingLookup.promise : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));
    await user.click(screen.getByRole('button', { name: /second word/i }));
    await act(async () => {
      pendingLookup.resolve(staleLookupResult);
      await pendingLookup.promise;
    });

    expect(screen.queryByText('stale meaning')).toBeNull();
  });

  it('ignores a pending lookup response after importing a dictionary', async () => {
    const pendingLookup = deferred<typeof staleLookupResult>();
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => {
        if (request.type === 'lookup-dictionary') return pendingLookup.promise;
        if (request.type === 'import-dictionary') return { ok: true, status: importedStatus };
        return undefined;
      },
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));
    await user.upload(
      screen.getByLabelText('Import dictionary'),
      new File(['{}'], 'dictionary.json', { type: 'application/json' }),
    );
    expect(await screen.findByText('Dictionary imported.')).not.toBeNull();
    await act(async () => {
      pendingLookup.resolve(staleLookupResult);
      await pendingLookup.promise;
    });

    expect(screen.queryByText('stale meaning')).toBeNull();
  });

  it('ignores a pending lookup response after restoring the default dictionary', async () => {
    const pendingLookup = deferred<typeof staleLookupResult>();
    let status = importedStatus as typeof importedStatus | typeof defaultStatus;
    installRuntime((request) => {
      if (request.type === 'list-entries') return [wordEntry];
      if (request.type === 'dictionary-status') return status;
      if (request.type === 'lookup-dictionary') return pendingLookup.promise;
      if (request.type === 'restore-default-dictionary') {
        status = defaultStatus;
        return { ok: true, status: defaultStatus };
      }
      return undefined;
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));
    await user.click(screen.getByRole('button', { name: 'Use default dictionary' }));
    expect(await screen.findByText('Free Vietnamese Dictionary Project (FVDP)')).not.toBeNull();
    await act(async () => {
      pendingLookup.resolve(staleLookupResult);
      await pendingLookup.promise;
    });

    expect(screen.queryByText('stale meaning')).toBeNull();
  });

  it('renders imported dictionary strings as plain text', async () => {
    const unsafeText = '<img src=x onerror=alert(1)>';
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'lookup-dictionary'
        ? { kind: 'exact', query: 'run', headword: 'run', senses: [{ meanings: [unsafeText] }] }
        : undefined,
    });
    const user = userEvent.setup();
    const { container } = render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

    expect(await screen.findByText(unsafeText)).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });

  it('cancels default restore when confirmation is declined', async () => {
    const sendMessage = installBasicRuntime({ status: importedStatus });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Use default dictionary' }));

    expect(window.confirm).toHaveBeenCalledWith('Replace the imported dictionary with the default dictionary?');
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'restore-default-dictionary' });
  });

  it('requests confirmed restore, refreshes status, and clears stale lookup output', async () => {
    let status = importedStatus as typeof importedStatus | typeof defaultStatus;
    const sendMessage = installRuntime((request) => {
      if (request.type === 'list-entries') return [wordEntry];
      if (request.type === 'dictionary-status') return status;
      if (request.type === 'lookup-dictionary') {
        return { kind: 'exact', query: 'run', headword: 'run', senses: [{ meanings: ['stale meaning'] }] };
      }
      if (request.type === 'restore-default-dictionary') {
        status = defaultStatus;
        return { ok: true, status: defaultStatus };
      }
      return undefined;
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));
    expect(await screen.findByText('stale meaning')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Use default dictionary' }));

    expect(sendMessage).toHaveBeenCalledWith({ type: 'restore-default-dictionary' });
    expect(await screen.findByText('Free Vietnamese Dictionary Project (FVDP)')).not.toBeNull();
    await waitFor(() => expect(screen.queryByText('stale meaning')).toBeNull());
    expect(sendMessage.mock.calls.filter(([request]) => request.type === 'dictionary-status')).toHaveLength(2);
  });

  it('shows recoverable feedback when the default dictionary is unavailable', async () => {
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => {
        if (request.type === 'restore-default-dictionary') return { ok: false, code: 'DEFAULT_UNAVAILABLE' };
        return undefined;
      },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Use default dictionary' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('The default dictionary is not available yet.');
    expect(screen.getByText('Kaikki')).not.toBeNull();
  });

  it('requests pronunciation for the selected word and reports local TTS failure', async () => {
    const sendMessage = installBasicRuntime({
      extra: (request) => request.type === 'play-pronunciation'
        ? { ok: false, code: 'TTS_UNAVAILABLE' }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Play pronunciation' }));

    expect(sendMessage).toHaveBeenCalledWith({ type: 'play-pronunciation', entryId: 'w1' });
    expect((await screen.findByRole('alert')).textContent)
      .toContain('Pronunciation is not available on this device.');
  });

  it('requests dictionary lookup by selected entry id', async () => {
    const sendMessage = installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'lookup-dictionary'
        ? { kind: 'none', query: 'running account' }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

    expect(sendMessage).toHaveBeenCalledWith({ type: 'lookup-dictionary', entryId: 'w1' });
  });

  // The licensing gate keeps LexiViet from bundling or fetching dictionary
  // data, which left a fresh install with no answer to "where do I get one?".
  // An outbound link to the upstream project is the answer: the learner
  // obtains the extract under upstream terms and converts it locally, so
  // LexiViet still redistributes and requests nothing.
  it('points to the upstream dictionary source without offering data for download', async () => {
    installBasicRuntime({ status: { available: false } });
    render(<DashboardApp />);

    const link = await screen.findByRole('link', { name: /kaikki/i });
    // The Vietnamese Wiktionary edition, not the English one: convert-kaikki.mjs
    // keeps `lang_code === 'en'` records, and only in this edition do those
    // carry Vietnamese glosses. The English edition would convert without error
    // into an English-defined dictionary — silently useless.
    expect(link.getAttribute('href')).toBe('https://kaikki.org/viwiktionary/');
    // An extension page opening an outbound tab must not leak its URL.
    expect(link.getAttribute('rel')).toContain('noreferrer');
    expect(link.getAttribute('target')).toBe('_blank');

    // The converter, not a download, is what makes an extract importable.
    expect(screen.getByText(/convert-kaikki\.mjs/)).not.toBeNull();
  });

  // FVDP has no link on purpose: its data redistribution terms are unresolved
  // (third_party/fvdp/NOTICE.md) and no verified primary project page hosts it.
  it('offers no link that serves dictionary data straight from a host', async () => {
    installBasicRuntime({ status: { available: false } });
    render(<DashboardApp />);

    await screen.findByRole('link', { name: /kaikki/i });
    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href') ?? '');

    expect(hrefs.filter((href) => /\.(zip|jsonl|json|jar|gz|tar)(\?|$)/i.test(href))).toEqual([]);
    expect(hrefs.filter((href) => /sourceforge\.net/i.test(href))).toEqual([]);
  });

  // `kind · status` belongs to the list item, which sits beside the pane and
  // already carries it for every entry. Repeating it verbatim in the detail
  // heading told the learner nothing they were not already looking at, and the
  // Archive/Restore button label already reflects the status.
  it('does not repeat the list item subtitle in the detail pane', async () => {
    installBasicRuntime({ entries: [wordEntry] });
    render(<DashboardApp />);

    expect(await screen.findByRole('heading', { level: 2, name: 'running account' })).toBeTruthy();
    expect((await entryList()).getByText('word · inbox')).not.toBeNull();
    expect(screen.getAllByText('word · inbox')).toHaveLength(1);
  });

  // The detail pane heading is the only place a word entry's own text can
  // appear: the list shows it, but the pane itself renders source context,
  // enrichment, and lookup actions — never `text`. A static label there leaves
  // the learner reading a definition with no confirmation of which word it is
  // for, and tells the `aria-live` region nothing when the selection changes.
  it('names the detail pane after the selected entry, not a static label', async () => {
    installBasicRuntime({ entries: [wordEntry, secondWordEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    expect(await screen.findByRole('heading', { level: 2, name: 'running account' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Selected entry' })).toBeNull();

    await user.click(screen.getByRole('button', { name: /second word/ }));

    expect(await screen.findByRole('heading', { level: 2, name: 'second word' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2, name: 'running account' })).toBeNull();
  });

  it('shows Collection first and switches to the Review and Statistics tabs', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue([]);
    const user = userEvent.setup();
    render(<DashboardApp />);

    expect(await screen.findByRole('tab', { name: 'Collection', selected: true })).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: 'Review' }));
    expect(screen.getByRole('tab', { name: 'Review', selected: true })).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: 'Statistics' }));
    expect(screen.getByRole('tab', { name: 'Statistics', selected: true })).toBeTruthy();
  });

  it('keeps Collection state when switching tabs and returning', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue([]);
    const user = userEvent.setup();
    render(<DashboardApp />);

    const search = await screen.findByLabelText('Search');
    await user.type(search, 'account');
    expect((search as HTMLInputElement).value).toBe('account');

    await user.click(screen.getByRole('tab', { name: 'Statistics' }));
    await user.click(screen.getByRole('tab', { name: 'Collection' }));

    expect((screen.getByLabelText('Search') as HTMLInputElement).value).toBe('account');
  });

  it('finds an entry via its Google translation when searching in Vietnamese', async () => {
    installBasicRuntime({ entries: [googleMatchEntry, noEnrichmentEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.type(await screen.findByLabelText('Search'), 'táo tàu');

    const list = await entryList();
    expect(list.getByText('alpha entry')).not.toBeNull();
    expect(list.queryByText('epsilon entry')).toBeNull();
  });

  it('finds an entry via its AI translation when searching in Vietnamese', async () => {
    installBasicRuntime({ entries: [aiTranslationMatchEntry, noEnrichmentEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.type(await screen.findByLabelText('Search'), 'táo tàu');

    const list = await entryList();
    expect(list.getByText('beta entry')).not.toBeNull();
    expect(list.queryByText('epsilon entry')).toBeNull();
  });

  it('finds an entry via its AI insight meaning when searching in Vietnamese', async () => {
    installBasicRuntime({ entries: [aiMeaningMatchEntry, noEnrichmentEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.type(await screen.findByLabelText('Search'), 'táo tàu');

    const list = await entryList();
    expect(list.getByText('gamma entry')).not.toBeNull();
    expect(list.queryByText('epsilon entry')).toBeNull();
  });

  // Deliberate spec decision: `aiAnnotation.rawText` is unstructured output of
  // unknown language from the provider and must not be searchable as
  // Vietnamese. This guards against that exclusion being "helpfully" reverted.
  it('does not find an entry via its unstructured AI rawText reply', async () => {
    installBasicRuntime({ entries: [aiRawTextOnlyEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.type(await screen.findByLabelText('Search'), 'táo tàu');

    const list = await entryList();
    expect(list.queryByText('delta entry')).toBeNull();
    expect(list.getByText('No entries match these filters.')).not.toBeNull();
  });

  it('searches without breaking on an entry with no enrichment at all', async () => {
    installBasicRuntime({ entries: [noEnrichmentEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.type(await screen.findByLabelText('Search'), 'epsilon');

    expect((await entryList()).getByText('epsilon entry')).not.toBeNull();
  });

  // Regression test for the fix that keyed the note/tags re-seeding effect on
  // `selectedId` instead of `selected`. `selected` is recomputed via
  // `entries.find(...)` on every render, so it gets a new object identity
  // whenever `entries` changes for any reason -- including
  // EnrichmentPanel's `onEntryChanged` rebuilding it after a successful
  // translate/annotate call for the entry that is already selected. Keying
  // on `selected` would re-run the effect and discard an unsaved draft.
  it('keeps an unsaved note draft when an entries rebuild recomputes the selected entry', async () => {
    chrome.permissions = {
      contains: vi.fn().mockResolvedValue(true),
      request: vi.fn().mockResolvedValue(true),
    } as unknown as typeof chrome.permissions;
    const translation = { text: 'tài khoản', detectedSourceLanguage: 'en', requestedAt: 1 };
    installBasicRuntime({
      extra: (request) => request.type === 'translate-entry'
        ? { ok: true, translation }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    const note = await screen.findByLabelText('Note');
    await user.type(note, 'unsaved draft');
    expect((note as HTMLTextAreaElement).value).toBe('unsaved draft');

    await user.click(await screen.findByRole('button', { name: 'Translate' }));

    expect(await screen.findByLabelText('Google translation')).not.toBeNull();
    expect((screen.getByLabelText('Note') as HTMLTextAreaElement).value).toBe('unsaved draft');
  });
});

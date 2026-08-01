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

// The fixtures carry the full queue shape because clicking through to Review
// mounts `ReviewView`, whose own `isReviewQueue` guard rejects a partial object.
const workload = (overrides: Record<string, unknown> = {}) => ({
  cards: [], dueCount: 0, newAdmitted: 0, newAllowanceRemaining: 20, nextDue: null,
  ...overrides,
});

// The detail pane is headed by the selected entry's own text, so an entry can
// legitimately appear twice on screen. These scope "is it listed?" assertions
// to the results list, which is what they were always asking.
const results = () => within(screen.getByRole('region', { name: 'Collection results' }));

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
  it('shows the decorative Horizon Book mark beside the LexiViet wordmark', () => {
    installBasicRuntime();
    render(<DashboardApp />);

    const heading = screen.getByRole('heading', { name: 'LexiViet' });
    const mark = heading.querySelector('img');
    expect(mark?.getAttribute('src')).toBe('/icon/32.png');
    expect(mark?.getAttribute('alt')).toBe('');
  });

  it('lists entries and sends a focused archive patch', async () => {
    const sendMessage = installBasicRuntime({
      extra: (request) => request.type === 'patch-entry'
        ? { ...wordEntry, status: 'archived' }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    expect(await results().findByText('running account')).not.toBeNull();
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
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

    const meaning = await screen.findByText(unsafeText);
    expect(meaning.textContent).toBe(unsafeText);
    expect(meaning.querySelector('img')).toBeNull();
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

  it('keeps the selected Collection tab and panel linked after the shell redesign', async () => {
    installBasicRuntime();
    render(<DashboardApp />);

    const tab = screen.getByRole('tab', { name: 'Collection' });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(tab.getAttribute('aria-controls')).toBe('panel-collection');
    expect(document.getElementById('panel-collection')?.hidden).toBe(false);
  });

  it('keeps collection controls in named workspace landmarks', async () => {
    installBasicRuntime();
    render(<DashboardApp />);

    expect(await screen.findByRole('region', { name: 'Collection workspace' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Collection results' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Selected entry details' })).toBeTruthy();
  });

  it('names the detail pane with the entry itself, not a generic label', async () => {
    installBasicRuntime({ entries: [wordEntry, sentenceEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    expect((await screen.findByRole('heading', { level: 2, name: 'running account' }))).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /sentence text/i }));

    expect(screen.getByRole('heading', { level: 2, name: 'Sentence text for later.' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Selected entry' })).toBeNull();
  });

  // `EnrichmentPanel` and `ClozeEditor` are siblings in one children array.
  // Giving both the bare `selected.id` made React's keyed reconciliation
  // duplicate them on every switch between entries, so a learner who clicked
  // around ended up with a stack of identical Vietnamese panels.
  it('keeps one enrichment panel when switching between entries repeatedly', async () => {
    installBasicRuntime({ entries: [wordEntry, sentenceEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    const sentence = await screen.findByRole('button', { name: /sentence text/i });
    const word = screen.getByRole('button', { name: /running account/i });
    await user.click(sentence);
    await user.click(word);
    await user.click(sentence);
    await user.click(word);
    await user.click(sentence);

    expect(screen.getAllByRole('heading', { name: 'Vietnamese' })).toHaveLength(1);
    expect(screen.getAllByRole('heading', { name: 'Clozes' })).toHaveLength(1);
  });

  it('marks the selected entry row without relying on colour alone', async () => {
    installBasicRuntime({ entries: [wordEntry, secondWordEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    const first = await screen.findByRole('button', { name: /running account/i });
    expect(first.getAttribute('aria-current')).toBe('true');

    await user.click(screen.getByRole('button', { name: /second word/i }));

    expect(screen.getByRole('button', { name: /second word/i }).getAttribute('aria-current'))
      .toBe('true');
    expect(screen.getByRole('button', { name: /running account/i }).getAttribute('aria-current'))
      .toBeNull();
  });

  it('shows the waiting review workload in the Blue Horizon header', async () => {
    const sendMessage = installBasicRuntime({
      extra: (request) => request.type === 'list-review-queue'
        ? workload({ dueCount: 9, newAdmitted: 3 })
        : undefined,
    });
    render(<DashboardApp />);

    expect(await screen.findByText('12 to review')).toBeTruthy();
    expect(sendMessage).toHaveBeenCalledWith({ type: 'list-review-queue' });
    expect(screen.getByRole('tablist', { name: 'Dashboard sections' })).toBeTruthy();
  });

  it('omits the pill when the queue response is malformed', async () => {
    installBasicRuntime({
      extra: (request) => request.type === 'list-review-queue' ? { cards: [] } : undefined,
    });
    render(<DashboardApp />);

    await results().findByText('running account');
    expect(screen.queryByText(/to review$/)).toBeNull();
  });

  // `dueCount` alone would render "0 to review" for a learner whose entire
  // session is new cards, because `buildReviewQueue` excludes `new` state from
  // it. Counting `newAdmitted` too is what makes the zero here truthful.
  it('omits the pill when no work is waiting', async () => {
    installBasicRuntime({
      extra: (request) => request.type === 'list-review-queue' ? workload() : undefined,
    });
    render(<DashboardApp />);

    await results().findByText('running account');
    expect(screen.queryByText(/to review$/)).toBeNull();
  });

  it('refreshes the header count once the learner leaves Review', async () => {
    let queue = workload({ dueCount: 4 });
    installBasicRuntime({
      extra: (request) => request.type === 'list-review-queue' ? queue : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    expect(await screen.findByText('4 to review')).toBeTruthy();
    queue = workload();
    await user.click(screen.getByRole('tab', { name: 'Review' }));
    await user.click(screen.getByRole('tab', { name: 'Collection' }));

    await waitFor(() => expect(screen.queryByText(/to review$/)).toBeNull());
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

    expect(results().getByText('alpha entry')).not.toBeNull();
    expect(results().queryByText('epsilon entry')).toBeNull();
  });

  it('finds an entry via its AI translation when searching in Vietnamese', async () => {
    installBasicRuntime({ entries: [aiTranslationMatchEntry, noEnrichmentEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.type(await screen.findByLabelText('Search'), 'táo tàu');

    expect(results().getByText('beta entry')).not.toBeNull();
    expect(results().queryByText('epsilon entry')).toBeNull();
  });

  it('finds an entry via its AI insight meaning when searching in Vietnamese', async () => {
    installBasicRuntime({ entries: [aiMeaningMatchEntry, noEnrichmentEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.type(await screen.findByLabelText('Search'), 'táo tàu');

    expect(results().getByText('gamma entry')).not.toBeNull();
    expect(results().queryByText('epsilon entry')).toBeNull();
  });

  // Deliberate spec decision: `aiAnnotation.rawText` is unstructured output of
  // unknown language from the provider and must not be searchable as
  // Vietnamese. This guards against that exclusion being "helpfully" reverted.
  it('does not find an entry via its unstructured AI rawText reply', async () => {
    installBasicRuntime({ entries: [aiRawTextOnlyEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.type(await screen.findByLabelText('Search'), 'táo tàu');

    expect(results().queryByText('delta entry')).toBeNull();
    expect(results().getByText('No entries match these filters.')).not.toBeNull();
  });

  it('searches without breaking on an entry with no enrichment at all', async () => {
    installBasicRuntime({ entries: [noEnrichmentEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.type(await screen.findByLabelText('Search'), 'epsilon');

    expect(results().getByText('epsilon entry')).not.toBeNull();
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

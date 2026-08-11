import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardApp } from '../entrypoints/dashboard/App';
import type { Occurrence } from '../src/shared/model';

const wordEntry = {
  id: 'w1', kind: 'word' as const, text: 'running account',
  normalized: 'running account', note: '', tags: ['work'],
  occurrences: [] as Occurrence[], status: 'inbox' as const, createdAt: 1, updatedAt: 1,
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

// Distinct capture times, handed to the view in an order that is neither
// newest-first nor oldest-first, so an ordering assertion cannot pass by the
// view merely echoing back the order storage returned.
const olderCapture = {
  ...wordEntry,
  id: 'c-old', text: 'older capture', normalized: 'older capture', tags: [],
  createdAt: 100, updatedAt: 100,
};

const middleCapture = {
  ...olderCapture,
  id: 'c-mid', text: 'middle capture', normalized: 'middle capture',
  createdAt: 200, updatedAt: 200,
};

const newestCapture = {
  ...olderCapture,
  id: 'c-new', text: 'newest capture', normalized: 'newest capture',
  createdAt: 300, updatedAt: 300,
};

const sentenceEntry = {
  id: 's1', kind: 'sentence' as const, text: 'Sentence text for later.',
  note: '', tags: [], status: 'inbox' as const, createdAt: 1, updatedAt: 1,
  source: {
    sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
  },
};

const capture = (sourceUrl: string, sourceDomain: string): Occurrence => ({
  sourceTitle: 'Guide', sourceUrl, sourceDomain,
  surrounding: 'A running account of the day.', capturedAt: 1,
});

const webSourceEntry = {
  ...wordEntry,
  id: 'w-web',
  occurrences: [capture('https://example.com/a', 'example.com')],
};

// A `file://` source has no host, which is why `sourceDomain` is empty here.
const fileSourceEntry = {
  ...wordEntry,
  id: 'w-file',
  occurrences: [capture('file:///Users/reader/Documents/Guide.pdf', '')],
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

// Each result row is `<span>{text}</span><small>{kind · status}</small>`, so the
// span is the captured text on its own -- what an ordering assertion is about.
const listedTexts = () => results().getAllByRole('button')
  .map((button) => button.querySelector('span')?.textContent);

/**
 * The filter and dictionary panels are native `<details>`, so "collapsed" is
 * that element's own `open` property. It is not something a query for hidden
 * content could establish here: jsdom does not apply the user agent's
 * closed-`<details>` hiding, so the fields inside stay queryable either way.
 *
 * `level: 2` is load-bearing: the detail pane's own "Dictionary details" is an
 * `h3` that a name match alone would pick up as well.
 */
function panel(name: RegExp) {
  const heading = screen.getByRole('heading', { level: 2, name });
  const details = heading.closest('details');
  if (!details) throw new Error(`No disclosure panel wraps the ${name} heading.`);
  return { heading, details };
}

/**
 * Because jsdom leaves closed-`<details>` content queryable, a test could act
 * on a filter or dictionary control without ever opening its panel — and would
 * then keep passing even if the disclosure were broken in a real browser. Every
 * test that acts as a learner on those controls opens the panel through here.
 */
async function openPanel(user: UserEvent, name: RegExp) {
  await user.click(panel(name).heading);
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

  // The first entry is selected on load, so the Source section of the detail
  // pane is rendered without any clicking.
  it('links an http source', async () => {
    installBasicRuntime({ entries: [webSourceEntry] });
    render(<DashboardApp />);

    await results().findByText('running account');

    const link = within(screen.getByRole('region', { name: 'Source' }))
      .getByRole('link', { name: 'https://example.com/a' });
    expect(link.getAttribute('href')).toBe('https://example.com/a');
  });

  // Chrome refuses `file://` navigation from an extension page, so a link here
  // would look clickable and do nothing.
  it('shows a local file source as text rather than a dead link', async () => {
    installBasicRuntime({ entries: [fileSourceEntry] });
    render(<DashboardApp />);

    await results().findByText('running account');

    const source = within(screen.getByRole('region', { name: 'Source' }));
    expect(source.getByText('file:///Users/reader/Documents/Guide.pdf')).toBeTruthy();
    expect(source.queryByRole('link')).toBeNull();
  });

  // The third `SourceLocation` branch: no source at all. Nothing else in this
  // file asserts it, so deleting it would fail no test.
  it('shows the no-source placeholder for an entry with no source URL', async () => {
    installBasicRuntime({ entries: [sentenceEntry] });
    render(<DashboardApp />);

    await results().findByText('Sentence text for later.');

    const source = within(screen.getByRole('region', { name: 'Source' }));
    expect(source.getByText('No source URL')).toBeTruthy();
    expect(source.queryByRole('link')).toBeNull();
  });

  it('cancels permanent deletion without sending a request', async () => {
    const sendMessage = installBasicRuntime();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const user = userEvent.setup();
    render(<DashboardApp />);

    await results().findByText('running account');
    await user.click(screen.getByRole('button', { name: 'Delete' }));

    expect(window.confirm).toHaveBeenCalledWith(
      'Permanently delete "running account"? This cannot be undone.',
    );
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'delete-entry', entryId: 'w1' });
    expect(results().getByText('running account')).toBeTruthy();
  });

  it('removes a confirmed entry and selects the following visible entry', async () => {
    const sendMessage = installBasicRuntime({
      entries: [wordEntry, secondWordEntry],
      extra: (request) => request.type === 'delete-entry' ? { ok: true } : undefined,
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<DashboardApp />);

    await results().findByText('running account');
    await user.click(screen.getByRole('button', { name: 'Delete' }));

    expect(sendMessage).toHaveBeenCalledWith({ type: 'delete-entry', entryId: 'w1' });
    await waitFor(() => expect(results().queryByText('running account')).toBeNull());
    expect(results().getByRole('button', { name: /second word/ }).getAttribute('aria-current'))
      .toBe('true');
    expect(screen.getByRole('heading', { name: 'second word' })).toBeTruthy();
  });

  it('selects a visible result when deleting an entry hidden by the active filter', async () => {
    const sendMessage = installBasicRuntime({
      entries: [{ ...wordEntry }, { ...secondWordEntry, status: 'archived' as const }],
      extra: (request) => request.type === 'delete-entry' ? { ok: true } : undefined,
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<DashboardApp />);

    await results().findByText('running account');
    await openPanel(user, /^Filters/);
    await user.selectOptions(screen.getByLabelText('Status'), 'archived');
    expect(results().getByText('second word')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Delete' }));

    expect(sendMessage).toHaveBeenCalledWith({ type: 'delete-entry', entryId: 'w1' });
    await waitFor(() => expect(results().getByRole('button', { name: /second word/ })
      .getAttribute('aria-current')).toBe('true'));
  });

  it('keeps the entry and reports a delete failure when it is already missing', async () => {
    installBasicRuntime({
      extra: (request) => request.type === 'delete-entry'
        ? { ok: false, code: 'ENTRY_NOT_FOUND' }
        : undefined,
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<DashboardApp />);

    await results().findByText('running account');
    await user.click(screen.getByRole('button', { name: 'Delete' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Could not delete this entry.');
    expect(results().getByText('running account')).toBeTruthy();
  });

  it('sends selected JSON text to the background and displays imported attribution', async () => {
    const sendMessage = installBasicRuntime({
      extra: (request) => request.type === 'import-dictionary'
        ? { ok: true, status: importedStatus }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await results().findByText('running account');
    await openPanel(user, /^Dictionary/);
    await user.upload(
      screen.getByLabelText('Import dictionary'),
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

    await results().findByText('running account');
    await openPanel(user, /^Dictionary/);
    await user.upload(
      screen.getByLabelText('Import dictionary'),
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
    await openPanel(user, /^Dictionary/);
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
    await openPanel(user, /^Dictionary/);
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

    await results().findByText('running account');
    await openPanel(user, /^Dictionary/);
    await user.click(screen.getByRole('button', { name: 'Use default dictionary' }));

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
    await openPanel(user, /^Dictionary/);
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

    await results().findByText('running account');
    await openPanel(user, /^Dictionary/);
    await user.click(screen.getByRole('button', { name: 'Use default dictionary' }));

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

    await openPanel(user, /^Filters/);
    const search = screen.getByLabelText('Search');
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

    await openPanel(user, /^Filters/);
    await user.type(screen.getByLabelText('Search'), 'táo tàu');

    expect(results().getByText('alpha entry')).not.toBeNull();
    expect(results().queryByText('epsilon entry')).toBeNull();
  });

  it('finds an entry via its AI translation when searching in Vietnamese', async () => {
    installBasicRuntime({ entries: [aiTranslationMatchEntry, noEnrichmentEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await openPanel(user, /^Filters/);
    await user.type(screen.getByLabelText('Search'), 'táo tàu');

    expect(results().getByText('beta entry')).not.toBeNull();
    expect(results().queryByText('epsilon entry')).toBeNull();
  });

  it('finds an entry via its AI insight meaning when searching in Vietnamese', async () => {
    installBasicRuntime({ entries: [aiMeaningMatchEntry, noEnrichmentEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await openPanel(user, /^Filters/);
    await user.type(screen.getByLabelText('Search'), 'táo tàu');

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

    await openPanel(user, /^Filters/);
    await user.type(screen.getByLabelText('Search'), 'táo tàu');

    expect(results().queryByText('delta entry')).toBeNull();
    expect(results().getByText('No entries match these filters.')).not.toBeNull();
  });

  it('searches without breaking on an entry with no enrichment at all', async () => {
    installBasicRuntime({ entries: [noEnrichmentEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await openPanel(user, /^Filters/);
    await user.type(screen.getByLabelText('Search'), 'epsilon');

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

  // Captures are appended to storage, so `list-entries` answers oldest-first.
  // The most recent capture is the one a learner just made and wants to work
  // on, so the collection reverses that on the way in.
  it('lists captures newest first whatever order storage returns', async () => {
    installBasicRuntime({ entries: [olderCapture, newestCapture, middleCapture] });
    render(<DashboardApp />);

    await results().findByText('newest capture');

    expect(listedTexts()).toEqual(['newest capture', 'middle capture', 'older capture']);
  });

  it('preselects the newest capture rather than the oldest stored entry', async () => {
    installBasicRuntime({ entries: [olderCapture, newestCapture, middleCapture] });
    render(<DashboardApp />);

    expect(await screen.findByRole('heading', { level: 2, name: 'newest capture' })).toBeTruthy();
    expect(results().getByRole('button', { name: /newest capture/ }).getAttribute('aria-current'))
      .toBe('true');
  });

  // Sort stability matters: entries captured in the same millisecond, and the
  // pre-`createdAt` fixtures throughout this file, must keep storage order
  // rather than being shuffled by the comparator.
  it('keeps storage order for captures sharing a timestamp', async () => {
    installBasicRuntime({ entries: [wordEntry, secondWordEntry] });
    render(<DashboardApp />);

    await results().findByText('running account');

    expect(listedTexts()).toEqual(['running account', 'second word']);
  });

  it('starts with the filter panel collapsed and opens it on request', async () => {
    installBasicRuntime();
    const user = userEvent.setup();
    render(<DashboardApp />);

    await results().findByText('running account');
    const filters = panel(/^Filters/);
    expect(filters.details.open).toBe(false);

    await user.click(filters.heading);

    expect(filters.details.open).toBe(true);
    expect(screen.getByLabelText('Search')).toBeTruthy();
  });

  it('starts with the dictionary panel collapsed and opens it on request', async () => {
    installBasicRuntime({ status: importedStatus });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await screen.findByText('Kaikki');
    const dictionary = panel(/^Dictionary/);
    expect(dictionary.details.open).toBe(false);

    await user.click(dictionary.heading);

    expect(dictionary.details.open).toBe(true);
    expect(screen.getByLabelText('Import dictionary')).toBeTruthy();
  });

  // Status defaults to Inbox, so a collapsed panel would otherwise hide the
  // reason archived entries are missing from the list.
  it('names the narrowing filters on the collapsed filter panel', async () => {
    installBasicRuntime({ entries: [wordEntry] });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await results().findByText('running account');
    expect(panel(/^Filters/).heading.textContent).toContain('Inbox');

    await user.click(panel(/^Filters/).heading);
    await user.type(screen.getByLabelText('Search'), 'account');
    await user.selectOptions(screen.getByLabelText('Type'), 'word');
    await user.selectOptions(screen.getByLabelText('Tag'), 'work');

    expect(panel(/^Filters/).heading.textContent)
      .toContain('"account" · Words · Inbox · work');
  });

  it('says so on the collapsed filter panel when nothing is narrowed', async () => {
    installBasicRuntime();
    const user = userEvent.setup();
    render(<DashboardApp />);

    await results().findByText('running account');
    await user.click(panel(/^Filters/).heading);
    await user.selectOptions(screen.getByLabelText('Status'), 'all');

    expect(panel(/^Filters/).heading.textContent).toContain('All entries');
  });

  // Collapsing the card puts CC BY-SA attribution behind a disclosure, so the
  // source name stays on the summary that is always visible.
  it('names the active dictionary source on the collapsed panel', async () => {
    installBasicRuntime({ status: importedStatus });
    render(<DashboardApp />);

    await screen.findByText('Kaikki');

    expect(panel(/^Dictionary/).heading.textContent).toContain('Kaikki');
  });

  it('reports an unavailable dictionary on the collapsed panel', async () => {
    installBasicRuntime();
    render(<DashboardApp />);

    await results().findByText('running account');

    expect(panel(/^Dictionary/).heading.textContent).toContain('Not available');
  });

  const ipaResponse = {
    ok: true,
    headwordIpa: [{ label: 'US', value: '/ˈrʌnɪŋ əˈkaʊnt/' }],
    componentIpa: [],
  };

  it('shows the IPA of the selected word without an explicit lookup', async () => {
    const sendMessage = installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'lookup-ipa' ? ipaResponse : undefined,
    });
    render(<DashboardApp />);

    expect((await screen.findByText('/ˈrʌnɪŋ əˈkaʊnt/')).getAttribute('lang')).toBe('en-fonipa');
    expect(sendMessage).toHaveBeenCalledWith({ type: 'lookup-ipa', entryId: 'w1' });
  });

  it('shows one chip per component word for a phrase with no transcription', async () => {
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'lookup-ipa'
        ? {
            ok: true,
            headwordIpa: [],
            componentIpa: [
              { query: 'running', ipa: { label: 'US', value: '/ˈrʌnɪŋ/' } },
              { query: 'account', ipa: { label: 'US', value: '/əˈkaʊnt/' } },
            ],
          }
        : undefined,
    });
    const { container } = render(<DashboardApp />);

    await screen.findByText('/ˈrʌnɪŋ/');
    expect([...container.querySelectorAll('.ipa-chip')].map((chip) => chip.textContent))
      .toEqual(['running/ˈrʌnɪŋ/', 'account/əˈkaʊnt/']);
  });

  it('shows no IPA and no banner when no dictionary is imported', async () => {
    const sendMessage = installBasicRuntime({
      extra: (request) => request.type === 'lookup-ipa'
        ? { ok: false, code: 'DEFAULT_UNAVAILABLE' }
        : undefined,
    });
    const { container } = render(<DashboardApp />);

    await screen.findByRole('button', { name: 'Look up dictionary' });
    await waitFor(() => expect(sendMessage)
      .toHaveBeenCalledWith({ type: 'lookup-ipa', entryId: 'w1' }));
    expect(container.querySelector('.ipa-line')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('falls back to the stored AI transcription and marks it', async () => {
    const aiIpaEntry = {
      ...wordEntry,
      id: 'w-ai',
      aiAnnotation: {
        translation: 'tài khoản',
        insight: {
          meaning: 'nghĩa', partOfSpeech: '', ipa: '/əˈkaʊnt/',
          usage: '', example: '', exampleTranslation: '',
        },
        rawText: '', provider: 'openai' as const, model: 'gpt-5.6-luna', requestedAt: 1,
      },
    };
    installBasicRuntime({
      entries: [aiIpaEntry],
      status: importedStatus,
      extra: (request) => request.type === 'lookup-ipa'
        ? { ok: true, headwordIpa: [], componentIpa: [] }
        : undefined,
    });
    render(<DashboardApp />);

    // The AI transcription now also appears in the AI panel's own "IPA"
    // field (restored below), so the marker is what makes this assertion
    // specific to the always-visible slot: only `IpaLine` ever renders it.
    const note = await screen.findByRole('note', {
      name: 'Pronunciation from an AI annotation, not the dictionary',
    });
    const slot = note.closest('.ipa-line');
    expect(within(slot as HTMLElement).getByText('/əˈkaʊnt/', { selector: '.ipa-value' }))
      .toBeTruthy();
  });

  it('prefers the dictionary transcription over a stored AI one', async () => {
    const aiIpaEntry = {
      ...wordEntry,
      aiAnnotation: {
        translation: 'tài khoản',
        insight: {
          meaning: 'nghĩa', partOfSpeech: '', ipa: '/ai-value/',
          usage: '', example: '', exampleTranslation: '',
        },
        rawText: '', provider: 'openai' as const, model: 'gpt-5.6-luna', requestedAt: 1,
      },
    };
    installBasicRuntime({
      entries: [aiIpaEntry],
      status: importedStatus,
      extra: (request) => request.type === 'lookup-ipa' ? ipaResponse : undefined,
    });
    const { container } = render(<DashboardApp />);

    await screen.findByText('/ˈrʌnɪŋ əˈkaʊnt/');
    // `/ai-value/` legitimately appears elsewhere on screen now: the AI
    // panel's own "IPA" field (restored below) shows it unconditionally.
    // What this test must prove is narrower — that the always-visible slot
    // specifically prefers the dictionary value and never falls back to the
    // AI one, so everything here is scoped to `.ipa-line`.
    const slot = container.querySelector('.ipa-line') as HTMLElement;
    expect(within(slot).getByText('/ˈrʌnɪŋ əˈkaʊnt/', { selector: '.ipa-value' }))
      .toBeTruthy();
    expect(within(slot).queryByText('/ai-value/')).toBeNull();
    expect(within(slot).queryByRole('note')).toBeNull();
  });

  it('does not render a stale transcription after the selection changes', async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const sendMessage = installRuntime((request) => {
      if (request.type === 'list-entries') return [wordEntry, secondWordEntry];
      if (request.type === 'dictionary-status') return importedStatus;
      if (request.type === 'lookup-ipa') {
        return request.entryId === 'w1'
          ? new Promise((resolve) => { resolveFirst = resolve; })
          : { ok: true, headwordIpa: [{ label: 'US', value: '/second/' }], componentIpa: [] };
      }
      return undefined;
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: /second word/ }));
    await screen.findByText('/second/');

    await act(async () => {
      resolveFirst({ ok: true, headwordIpa: [{ label: 'US', value: '/stale/' }], componentIpa: [] });
    });

    expect(screen.queryByText('/stale/')).toBeNull();
    expect(screen.getByText('/second/')).toBeTruthy();
    expect(sendMessage).toHaveBeenCalledWith({ type: 'lookup-ipa', entryId: 'w2' });
  });

  it('shows the transcription of each dictionary lookup match', async () => {
    installBasicRuntime({
      status: importedStatus,
      extra: (request) => request.type === 'lookup-dictionary'
        ? {
            kind: 'exact',
            query: 'running account',
            headword: 'running account',
            senses: [{ meanings: ['tài khoản đang hoạt động'] }],
            ipa: [{ label: 'UK', value: '/lookup-value/' }],
          }
        : undefined,
    });
    const user = userEvent.setup();
    render(<DashboardApp />);

    await user.click(await screen.findByRole('button', { name: 'Look up dictionary' }));

    const match = await screen.findByText('/lookup-value/');
    expect(match.closest('.dictionary-match')).toBeTruthy();
  });
});

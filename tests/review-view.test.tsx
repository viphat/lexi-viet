import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ReviewView } from '../entrypoints/dashboard/ReviewView';
import type { DictionaryLookupResult } from '../src/shared/dictionary';
import type { ReviewCard, ReviewQueue } from '../src/shared/review';

const card: ReviewCard = {
  state: 'new', due: 1, stability: 0, difficulty: 0, elapsedDays: 0,
  scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0,
};

const queue = (overrides: Partial<ReviewQueue> = {}): ReviewQueue => ({
  cards: [],
  dueCount: 0,
  newAdmitted: 0,
  newAllowanceRemaining: 20,
  nextDue: null,
  ...overrides,
});

const wordCard = {
  cardKind: 'word' as const,
  entryId: 'word-1',
  card,
  createdAt: 1,
  text: 'take into account',
  note: 'Remember this one.',
  surrounding: '',
  googleTranslation: '',
  aiTranslation: '',
  aiMeaning: '',
  aiIpa: '',
};

const wordCard2 = {
  ...wordCard,
  entryId: 'word-2',
  text: 'bear in mind',
};

const lookupResult: DictionaryLookupResult = {
  kind: 'exact',
  query: 'take into account',
  headword: 'take into account',
  senses: [{ meanings: ['tính đến'] }],
};

const clozeCard = {
  cardKind: 'cloze' as const,
  entryId: 'sentence-1',
  clozeId: 'cloze-1',
  card,
  createdAt: 2,
  tokens: ['We', 'take', 'it', 'into', 'account.'],
  tokenStart: 1,
  tokenEnd: 3,
  note: '',
  surrounding: '',
  googleTranslation: '',
  aiTranslation: '',
  aiMeaning: '',
};

/**
 * A word card fetches its transcription on mount, so a bare
 * `mockResolvedValueOnce` chain would hand a queued queue-or-grade response to
 * the IPA request instead. Every mock answers by request type, and `lookup-ipa`
 * is answered out of band.
 */
function installRuntime(handler: (message: { type: string; [key: string]: unknown }) => unknown) {
  const sendMessage = vi.fn((message: { type: string; [key: string]: unknown }) =>
    message.type === 'lookup-ipa'
      ? Promise.resolve({ ok: true, headwordIpa: [], componentIpa: [] })
      : Promise.resolve(handler(message)));
  chrome.runtime.sendMessage = sendMessage as typeof chrome.runtime.sendMessage;
  return sendMessage;
}

/** Answers each non-IPA request with the next response, repeating the last. */
function installSequence(...responses: unknown[]) {
  const remaining = [...responses];
  return installRuntime(() => remaining.length > 1 ? remaining.shift() : remaining[0]);
}

beforeEach(() => fakeBrowser.reset());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ReviewView', () => {
  it('states the queue context in words and keeps Show answer as the only pre-reveal action', async () => {
    installSequence(queue({
      cards: [wordCard], dueCount: 3, newAdmitted: 1, newAllowanceRemaining: 19,
    }));
    const { container } = render(<ReviewView />);

    expect(await screen.findByText(
      '3 due · 1 new in this session · 19 new still allowed today',
    )).toBeTruthy();
    expect(container.querySelector('.review-progress')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show answer' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Good' })).toBeNull();
  });

  it('reports an empty queue with the next due time', async () => {
    installSequence(queue({ nextDue: Date.UTC(2026, 6, 29, 8, 0, 0) }));
    render(<ReviewView />);

    expect(await screen.findByText('Nothing is due right now.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Good' })).toBeNull();
  });

  it('says the daily new-card limit is reached when no allowance remains', async () => {
    installSequence(queue({ newAllowanceRemaining: 0 }));
    render(<ReviewView />);

    expect(await screen.findByText('Daily new-card limit reached.')).toBeTruthy();
  });

  it('hides the answer until it is revealed, then grades the card', async () => {
    const sendMessage = installSequence(
      queue({ cards: [wordCard], newAdmitted: 1 }),
      { ok: true, card: { ...card, state: 'learning' } },
      queue(),
    );
    const user = userEvent.setup();
    render(<ReviewView />);

    expect(await screen.findByText('take into account')).toBeTruthy();
    expect(screen.queryByText('Remember this one.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Good' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.getByText('Remember this one.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Good' }));
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'grade-card', entryId: 'word-1', grade: 'good',
    });
  });

  it('blanks a cloze span and reveals it, sending the cloze id when grading', async () => {
    const sendMessage = installSequence(
      queue({ cards: [clozeCard], newAdmitted: 1 }),
      { ok: true, card },
      queue(),
    );
    const user = userEvent.setup();
    render(<ReviewView />);

    expect(await screen.findByText('We [...] into account.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.getByText('take it')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Again' }));
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'grade-card', entryId: 'sentence-1', clozeId: 'cloze-1', grade: 'again',
    });
  });

  it('shows the sentence note and source context on a revealed cloze card', async () => {
    installSequence(queue({
      cards: [{
        ...clozeCard,
        note: 'A formal register.',
        surrounding: 'We take it into account every time.',
      }],
      newAdmitted: 1,
    }));
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('We [...] into account.');
    expect(screen.queryByText('A formal register.')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.getByText('A formal register.')).toBeTruthy();
    expect(screen.getByText('We take it into account every time.')).toBeTruthy();
  });

  it('filters the queue to one card kind without issuing a request', async () => {
    const sendMessage = installSequence(queue({ cards: [wordCard, clozeCard], newAdmitted: 2 }));
    const queueCalls = () => sendMessage.mock.calls
      .filter(([message]) => (message as { type: string }).type === 'list-review-queue');
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    expect(queueCalls()).toHaveLength(1);

    await user.selectOptions(screen.getByLabelText('Card type'), 'cloze');
    expect(await screen.findByText('We [...] into account.')).toBeTruthy();
    expect(queueCalls()).toHaveLength(1);
  });

  it('drops a card that no longer exists and reports it', async () => {
    installSequence(
      queue({ cards: [wordCard], newAdmitted: 1 }),
      { ok: false, code: 'ENTRY_NOT_FOUND' },
    );
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Good' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('That card is no longer available.');
    expect(screen.queryByText('take into account')).toBeNull();
  });

  it('slides the next card into place when grading the current one fails', async () => {
    installSequence(
      queue({ cards: [wordCard, wordCard2], newAdmitted: 2 }),
      { ok: false, code: 'ENTRY_NOT_FOUND' },
    );
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Good' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('That card is no longer available.');
    expect(screen.queryByText('take into account')).toBeNull();
    expect(screen.getByText('bear in mind')).toBeTruthy();
  });

  it('offers dictionary lookup and pronunciation on a revealed word card', async () => {
    installSequence(queue({ cards: [wordCard], newAdmitted: 1 }));
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));

    expect(screen.getByRole('button', { name: 'Look up dictionary' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play pronunciation' })).toBeTruthy();
  });

  it('looks up the dictionary for the revealed word card and renders the definition', async () => {
    const sendMessage = installSequence(
      queue({ cards: [wordCard], newAdmitted: 1 }),
      lookupResult,
    );
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Look up dictionary' }));

    expect(sendMessage).toHaveBeenLastCalledWith({
      type: 'lookup-dictionary', entryId: 'word-1',
    });
    expect(await screen.findByText('tính đến')).toBeTruthy();
  });

  it('plays pronunciation for the revealed word card', async () => {
    const sendMessage = installSequence(
      queue({ cards: [wordCard], newAdmitted: 1 }),
      { ok: true },
    );
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Play pronunciation' }));

    expect(sendMessage).toHaveBeenLastCalledWith({
      type: 'play-pronunciation', entryId: 'word-1',
    });
  });

  it('offers no dictionary or pronunciation action on a revealed cloze card', async () => {
    installSequence(queue({ cards: [clozeCard], newAdmitted: 1 }));
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('We [...] into account.');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));

    expect(screen.queryByRole('button', { name: 'Look up dictionary' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play pronunciation' })).toBeNull();
  });

  it('refetches the queue when grading the last card drains the session', async () => {
    const soon = Date.UTC(2026, 6, 29, 8, 0, 0);
    const sendMessage = installSequence(
      queue({ cards: [wordCard], dueCount: 1, newAdmitted: 1 }),
      { ok: true, card: { ...card, state: 'learning' } },
      queue({ dueCount: 0, newAdmitted: 0, nextDue: soon }),
    );
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Again' }));

    // The card just graded `Again` comes due in about a minute. Its due time is
    // only knowable from a queue built after the grade landed.
    expect(await screen.findByText('Nothing is due right now.')).toBeTruthy();
    expect(screen.getByText(new Date(soon).toLocaleString())).toBeTruthy();
    expect(
      sendMessage.mock.calls
        .filter(([message]) => (message as { type: string }).type === 'list-review-queue'),
    ).toHaveLength(2);
  });

  it('keeps serving cards without refetching until the last one is graded', async () => {
    const sendMessage = installSequence(
      queue({ cards: [wordCard, wordCard2], newAdmitted: 2 }),
      { ok: true, card: { ...card, state: 'learning' } },
    );
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Good' }));

    expect(await screen.findByText('bear in mind')).toBeTruthy();
    expect(
      sendMessage.mock.calls
        .filter(([message]) => (message as { type: string }).type === 'list-review-queue'),
    ).toHaveLength(1);
  });

  it('reports a malformed queue response instead of crashing the tab', async () => {
    installSequence({ cards: [] });
    render(<ReviewView />);

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Could not load the review queue.');
  });

  it('prevents a double submit while a grade request is in flight', async () => {
    let resolveGrade: (value: unknown) => void = () => {};
    const deferred = new Promise((resolve) => {
      resolveGrade = resolve;
    });
    let queueCall = 0;
    installRuntime((message) => {
      if (message.type === 'list-review-queue') {
        queueCall += 1;
        return queueCall === 1 ? queue({ cards: [wordCard], newAdmitted: 1 }) : queue();
      }
      return deferred;
    });
    const user = userEvent.setup();
    render(<ReviewView />);

    await screen.findByText('take into account');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));

    const goodButton = screen.getByRole('button', { name: 'Good' }) as HTMLButtonElement;
    await user.click(goodButton);
    await user.click(goodButton);

    expect(
      (chrome.runtime.sendMessage as ReturnType<typeof vi.fn>).mock.calls
        .filter(([message]) => (message as { type: string }).type === 'grade-card'),
    ).toHaveLength(1);
    expect(goodButton.disabled).toBe(true);

    resolveGrade({ ok: true, card: { ...card, state: 'learning' } });
    await screen.findByText('Nothing is due right now.');
  });

  it('shows stored Vietnamese read-only on reveal, with no request buttons', async () => {
    installSequence({
      cards: [{
        cardKind: 'word',
        entryId: 'word-1',
        card: {
          state: 'new', due: 0, stability: 0, difficulty: 0, elapsedDays: 0,
          scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0,
        },
        createdAt: 1,
        text: 'account',
        note: '',
        surrounding: '',
        googleTranslation: 'tài khoản',
        aiTranslation: 'tài khoản (AI)',
        aiMeaning: 'nghĩa tiếng Việt',
        aiIpa: '',
      }],
      dueCount: 0,
      newAdmitted: 1,
      newAllowanceRemaining: 19,
      nextDue: null,
    });
    render(<ReviewView />);

    await userEvent.click(await screen.findByRole('button', { name: 'Show answer' }));

    // ReviewView deliberately prefers the AI translation over the Google one
    // when both are present. `toContain('tài khoản')` would pass whether the
    // AI or Google value rendered, since one is a prefix of the other; `toBe`
    // actually asserts the preference.
    expect(screen.getByLabelText('Translation').textContent).toBe('tài khoản (AI)');
    expect(screen.getByLabelText('Meaning').textContent).toBe('nghĩa tiếng Việt');
    expect(screen.queryByRole('button', { name: 'Translate' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Explain with AI' })).toBeNull();
  });

  it('renders no transcription row when neither the dictionary nor the card has one', async () => {
    const sendMessage = installRuntime((message) => message.type === 'list-review-queue'
      ? queue({ cards: [wordCard], newAdmitted: 1 })
      : undefined);
    const { container } = render(<ReviewView />);

    await screen.findByText('take into account');
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith({ type: 'lookup-ipa', entryId: 'word-1' }));
    expect(container.querySelector('.ipa-line')).toBeNull();
  });

  it('renders the dictionary transcription under the prompt', async () => {
    const sendMessage = vi.fn((message: { type: string; entryId?: string }) => Promise.resolve(
      message.type === 'lookup-ipa'
        ? { ok: true, headwordIpa: [{ label: 'UK', value: '/teɪk ɪn əˈkaʊnt/' }], componentIpa: [] }
        : queue({ cards: [wordCard], newAdmitted: 1 }),
    ));
    chrome.runtime.sendMessage = sendMessage as typeof chrome.runtime.sendMessage;
    render(<ReviewView />);

    expect(await screen.findByText('/teɪk ɪn əˈkaʊnt/')).toBeTruthy();
    expect(sendMessage).toHaveBeenCalledWith({ type: 'lookup-ipa', entryId: 'word-1' });
  });

  it('falls back to the card AI transcription and marks it', async () => {
    installRuntime((message) => message.type === 'list-review-queue'
      ? queue({ cards: [{ ...wordCard, aiIpa: '/əˈkaʊnt/' }], newAdmitted: 1 })
      : undefined);
    render(<ReviewView />);

    expect(await screen.findByText('/əˈkaʊnt/')).toBeTruthy();
    expect(screen.getByRole('note', {
      name: 'Pronunciation from an AI annotation, not the dictionary',
    })).toBeTruthy();
  });

  it('shows no transcription on a cloze card', async () => {
    const sendMessage = installRuntime((message) => message.type === 'list-review-queue'
      ? queue({ cards: [clozeCard], newAdmitted: 1 })
      : undefined);
    const { container } = render(<ReviewView />);

    await screen.findByText('We [...] into account.');
    expect(container.querySelector('.ipa-line')).toBeNull();
    expect(sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'lookup-ipa' }),
    );
  });
});

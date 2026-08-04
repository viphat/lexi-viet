import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { EnrichmentPanel } from '../entrypoints/dashboard/EnrichmentPanel';
import type { AiAnnotation, GoogleTranslation } from '../src/shared/enrichment';
import type { Entry } from '../src/shared/model';

const translation: GoogleTranslation = {
  text: 'tài khoản', detectedSourceLanguage: 'en', requestedAt: 1,
};

const annotation: AiAnnotation = {
  translation: 'tài khoản',
  insight: {
    meaning: 'nghĩa tiếng Việt',
    partOfSpeech: 'noun',
    usage: 'ghi chú cách dùng',
    example: 'Open an account.',
    exampleTranslation: 'Mở một tài khoản.',
  },
  rawText: '',
  provider: 'deepseek',
  model: 'deepseek-v4-flash',
  requestedAt: 2,
};

const word = (overrides: Partial<Entry> = {}): Entry => ({
  kind: 'word',
  id: 'word-1',
  text: 'account',
  normalized: 'account',
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
  ...overrides,
} as Entry);

function grantPermissions(granted = true) {
  chrome.permissions = {
    contains: vi.fn().mockResolvedValue(granted),
    request: vi.fn().mockResolvedValue(granted),
  } as unknown as typeof chrome.permissions;
}

// Every test now triggers a mount-time `ai-settings` call, so a bare
// `mockResolvedValue` from before this fix would answer that call the same
// way as any other message. This keyed dispatcher lets each test control the
// `ai-settings` reply independently of the action-specific reply.
function installRuntime(
  handler: (request: { type: string; [key: string]: unknown }) => unknown,
) {
  const sendMessage = vi.fn((request: { type: string; [key: string]: unknown }) =>
    Promise.resolve(handler(request)));
  chrome.runtime.sendMessage = sendMessage as typeof chrome.runtime.sendMessage;
  return sendMessage;
}

beforeEach(() => {
  fakeBrowser.reset();
  grantPermissions();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('EnrichmentPanel', () => {
  it('translates an entry and reports the result to its parent', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValue({ ok: true, translation });
    const onEntryChanged = vi.fn();
    render(<EnrichmentPanel entry={word()} onEntryChanged={onEntryChanged} />);

    await userEvent.click(screen.getByRole('button', { name: 'Translate' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'translate-entry', entryId: 'word-1',
    });
    expect(onEntryChanged).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'word-1', googleTranslation: translation }),
    );
  });

  it('requests the host permission before translating and stops when declined', async () => {
    grantPermissions(false);
    const sendMessage = installRuntime(() => undefined);
    render(<EnrichmentPanel entry={word()} onEntryChanged={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Translate' }));

    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['https://translate.googleapis.com/*'],
    });
    expect(sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'translate-entry' }),
    );
    expect((await screen.findByRole('alert')).textContent)
      .toContain('Permission for that service was not granted.');
  });

  it('requests the configured AI provider host before annotating', async () => {
    // `contains` must be false here so `ensureOrigin` actually calls
    // `request` instead of short-circuiting on an already-granted origin.
    chrome.permissions = {
      contains: vi.fn().mockResolvedValue(false),
      request: vi.fn().mockResolvedValue(true),
    } as unknown as typeof chrome.permissions;
    const sendMessage = installRuntime((request) => {
      if (request.type === 'ai-settings') {
        return { provider: 'deepseek', model: 'deepseek-v4-flash', keyConfigured: true };
      }
      if (request.type === 'ai-annotate-entry') return { ok: true, annotation };
      return undefined;
    });
    const onEntryChanged = vi.fn();
    render(<EnrichmentPanel entry={word()} onEntryChanged={onEntryChanged} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Explain with AI' }));

    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['https://api.deepseek.com/*'],
    });
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'ai-annotate-entry', entryId: 'word-1',
    });
    expect(onEntryChanged).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'word-1', aiAnnotation: annotation }),
    );
  });

  it('stops the AI request when the configured provider host grant is declined', async () => {
    grantPermissions(false);
    const sendMessage = installRuntime((request) => {
      if (request.type === 'ai-settings') {
        return { provider: 'deepseek', model: 'deepseek-v4-flash', keyConfigured: true };
      }
      return undefined;
    });
    render(<EnrichmentPanel entry={word()} onEntryChanged={vi.fn()} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Explain with AI' }));

    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['https://api.deepseek.com/*'],
    });
    expect(sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ai-annotate-entry' }),
    );
    expect((await screen.findByRole('alert')).textContent)
      .toContain('Permission for that service was not granted.');
  });

  it('renders a structured insight with its provenance', () => {
    render(
      <EnrichmentPanel entry={word({ aiAnnotation: annotation })} onEntryChanged={vi.fn()} />,
    );

    expect(screen.getByLabelText('AI translation').textContent).toBe('tài khoản');
    expect(screen.getByLabelText('Meaning').textContent).toBe('nghĩa tiếng Việt');
    expect(screen.getByLabelText('Part of speech').textContent).toBe('noun');
    expect(screen.getByLabelText('Usage').textContent).toBe('ghi chú cách dùng');
    expect(screen.getByLabelText('Example').textContent).toContain('Open an account.');
    expect(screen.getByLabelText('Example').textContent).toContain('Mở một tài khoản.');
    expect(screen.getByLabelText('Produced by').textContent)
      .toContain('deepseek-v4-flash');
  });

  it('renders the raw fallback when the reply was not JSON', () => {
    render(
      <EnrichmentPanel
        entry={word({
          aiAnnotation: {
            ...annotation, translation: '', insight: null, rawText: 'free text reply',
          },
        })}
        onEntryChanged={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Unstructured reply').textContent)
      .toBe('free text reply');
    expect(screen.queryByLabelText('Meaning')).toBeNull();
  });

  it('shows the Google translation with its detected language', () => {
    render(
      <EnrichmentPanel
        entry={word({ googleTranslation: translation })}
        onEntryChanged={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Google translation').textContent).toBe('tài khoản');
  });

  it('hides a request button while its slot is filled and offers a clear', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true });
    const onEntryChanged = vi.fn();
    render(
      <EnrichmentPanel
        entry={word({ googleTranslation: translation })}
        onEntryChanged={onEntryChanged}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Translate' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Clear translation' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'clear-enrichment', entryId: 'word-1', slot: 'google',
    });
    expect(onEntryChanged).toHaveBeenCalledWith(
      expect.objectContaining({ googleTranslation: undefined }),
    );
  });

  it.each([
    ['AI_KEY_MISSING', 'Add an API key in Settings first.'],
    ['AI_KEY_REJECTED', 'The provider rejected your API key.'],
    ['PROVIDER_RATE_LIMITED', 'The provider is rate limiting. Try again shortly.'],
    ['PROVIDER_REJECTED', 'The provider rejected the request. Check the model name in Settings.'],
    ['PROVIDER_UNAVAILABLE', 'The provider is unavailable right now.'],
    ['NETWORK_FAILED', 'Could not reach the provider.'],
    ['RESPONSE_UNREADABLE', 'The reply could not be read.'],
    ['TEXT_TOO_LONG', 'This entry is too long to send.'],
    ['REQUEST_IN_FLIGHT', 'That request is already running.'],
    ['ENTRY_NOT_FOUND', 'This entry is no longer available.'],
  ] as const)('reports %s with a specific message', async (code, message) => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: false, code });
    render(<EnrichmentPanel entry={word()} onEntryChanged={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Explain with AI' }));

    expect((await screen.findByRole('alert')).textContent).toContain(message);
  });

  it('reports a thrown message failure without crashing', async () => {
    chrome.runtime.sendMessage = vi.fn().mockRejectedValue(new Error('port closed'));
    render(<EnrichmentPanel entry={word()} onEntryChanged={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Translate' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Something went wrong.');
  });

  it('disables both actions while a request is running', async () => {
    let release: (value: unknown) => void = () => {};
    chrome.runtime.sendMessage = vi.fn().mockReturnValue(
      new Promise((resolve) => { release = resolve; }),
    );
    render(<EnrichmentPanel entry={word()} onEntryChanged={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Translate' }));

    expect(screen.getByRole('button', { name: 'Translate' }).hasAttribute('disabled'))
      .toBe(true);
    expect(screen.getByRole('button', { name: 'Explain with AI' }).hasAttribute('disabled'))
      .toBe(true);

    release({ ok: true, translation });
  });

  // The Collection view's IpaLine (Task 7) is the sourced, dictionary-vs-AI-
  // marked display of `insight.ipa`; this panel does not render a second,
  // unmarked copy of it. This test only pins the negative, since there is no
  // longer a positive case for this field in this component.
  it('does not render a raw IPA field for a stored AI transcription', () => {
    installRuntime(() => undefined);
    render(
      <EnrichmentPanel
        entry={word({
          aiAnnotation: {
            ...annotation,
            insight: { ...annotation.insight!, ipa: '/əˈkaʊnt/' },
          },
        })}
        onEntryChanged={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Meaning')).toBeTruthy();
    expect(screen.queryByLabelText('IPA')).toBeNull();
  });
});

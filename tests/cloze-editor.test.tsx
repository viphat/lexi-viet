import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ClozeEditor } from '../entrypoints/dashboard/ClozeEditor';
import type { SentenceEntry } from '../src/shared/model';

const entry: SentenceEntry = {
  kind: 'sentence',
  id: 'sentence-1',
  text: 'We take it into account.',
  note: '',
  tags: [],
  source: {
    sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
  },
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
};

beforeEach(() => fakeBrowser.reset());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ClozeEditor', () => {
  it('sends the selected contiguous token span', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, clozes: [] });
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'take' }));
    await user.click(screen.getByRole('button', { name: 'it' }));
    await user.click(screen.getByRole('button', { name: 'Add cloze' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'create-cloze', entryId: 'sentence-1', tokenStart: 1, tokenEnd: 3,
    });
  });

  it('extends the selection leftwards from the token before it', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, clozes: [] });
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'it' }));
    await user.click(screen.getByRole('button', { name: 'take' }));
    await user.click(screen.getByRole('button', { name: 'Add cloze' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'create-cloze', entryId: 'sentence-1', tokenStart: 1, tokenEnd: 3,
    });
  });

  it('shrinks the selection from its left edge', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, clozes: [] });
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'take' }));
    await user.click(screen.getByRole('button', { name: 'it' }));
    await user.click(screen.getByRole('button', { name: 'take' }));
    await user.click(screen.getByRole('button', { name: 'Add cloze' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'create-cloze', entryId: 'sentence-1', tokenStart: 2, tokenEnd: 3,
    });
  });

  it('shrinks the selection from its right edge', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, clozes: [] });
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'take' }));
    await user.click(screen.getByRole('button', { name: 'it' }));
    await user.click(screen.getByRole('button', { name: 'it' }));
    await user.click(screen.getByRole('button', { name: 'Add cloze' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'create-cloze', entryId: 'sentence-1', tokenStart: 1, tokenEnd: 2,
    });
  });

  it('restarts the selection at a clicked middle token', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, clozes: [] });
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'take' }));
    await user.click(screen.getByRole('button', { name: 'it' }));
    await user.click(screen.getByRole('button', { name: 'into' }));
    expect(screen.getByRole('button', { name: 'take' }).getAttribute('aria-pressed'))
      .toBe('true');

    await user.click(screen.getByRole('button', { name: 'it' }));
    expect(screen.getByRole('button', { name: 'take' }).getAttribute('aria-pressed'))
      .toBe('false');

    await user.click(screen.getByRole('button', { name: 'Add cloze' }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'create-cloze', entryId: 'sentence-1', tokenStart: 2, tokenEnd: 3,
    });
  });

  it('replaces the selection when a non-adjacent token is clicked', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, clozes: [] });
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'We' }));
    await user.click(screen.getByRole('button', { name: 'account.' }));
    await user.click(screen.getByRole('button', { name: 'Add cloze' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'create-cloze', entryId: 'sentence-1', tokenStart: 4, tokenEnd: 5,
    });
  });

  it('deselects a single selected token and disables the add action', async () => {
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    const token = screen.getByRole('button', { name: 'take' });
    await user.click(token);
    const add = screen.getByRole('button', { name: 'Add cloze' }) as HTMLButtonElement;
    expect(add.disabled).toBe(false);

    await user.click(token);
    expect((screen.getByRole('button', { name: 'Add cloze' }) as HTMLButtonElement).disabled)
      .toBe(true);
  });

  it('reports a rejected span without clearing the selection', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValue({ ok: false, code: 'CLOZE_DUPLICATE' });
    const user = userEvent.setup();
    render(<ClozeEditor entry={entry} onClozesChanged={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'take' }));
    await user.click(screen.getByRole('button', { name: 'Add cloze' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('That cloze already exists on this sentence.');
  });

  it('lists existing clozes with their blanked preview and deletes one', async () => {
    const onClozesChanged = vi.fn();
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, clozes: [] });
    const withCloze: SentenceEntry = {
      ...entry,
      clozes: [{
        id: 'cloze-1', tokenStart: 1, tokenEnd: 3, createdAt: 5,
        review: {
          state: 'new', due: 5, stability: 0, difficulty: 0, elapsedDays: 0,
          scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0,
        },
      }],
    };
    const user = userEvent.setup();
    render(<ClozeEditor entry={withCloze} onClozesChanged={onClozesChanged} />);

    expect(screen.getByText('We [...] into account.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete cloze' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'delete-cloze', entryId: 'sentence-1', clozeId: 'cloze-1',
    });
    expect(onClozesChanged).toHaveBeenCalledWith([]);
  });
});

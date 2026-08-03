import { describe, expect, it, vi } from 'vitest';
import { readActiveSelection } from '../src/lib/active-selection';

describe('readActiveSelection', () => {
  it('combines injected selection with active-tab source metadata', async () => {
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      {
        result: {
          text: 'take into account',
          surrounding: 'We take it into account.',
        },
      },
    ]);
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3,
      title: 'Article',
      url: 'https://example.com/a',
    });

    await expect(readActiveSelection(3)).resolves.toEqual({
      text: 'take into account',
      surrounding: 'We take it into account.',
      title: 'Article',
      url: 'https://example.com/a',
      injected: true,
    });
  });

  it('reports a blocked injection rather than an empty selection', async () => {
    chrome.scripting.executeScript = vi.fn().mockRejectedValue(new Error('blocked'));
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3,
      title: 'New Tab',
      url: 'chrome://newtab/',
    });

    await expect(readActiveSelection(3)).resolves.toEqual({
      text: '',
      surrounding: '',
      title: 'New Tab',
      url: 'chrome://newtab/',
      injected: false,
    });
  });

  it('reports an injected page that carries no selection as injected', async () => {
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { result: { text: '', surrounding: '' } },
    ]);
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3,
      title: 'Article',
      url: 'https://example.com/a',
    });

    await expect(readActiveSelection(3)).resolves.toMatchObject({
      text: '',
      injected: true,
    });
  });

  it('reads every frame, so a selection inside an iframe is not invisible', async () => {
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { frameId: 0, result: { text: '', surrounding: '' } },
      { frameId: 7, result: { text: 'take into account', surrounding: 'We take it into account.' } },
    ]);
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3, title: 'Article', url: 'https://example.com/a',
    });

    await expect(readActiveSelection(3)).resolves.toMatchObject({
      text: 'take into account',
      surrounding: 'We take it into account.',
      injected: true,
    });
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 3, allFrames: true } }),
    );
  });

  // Each frame keeps its own selection object, so a subframe can still be
  // holding one the learner has since moved away from.
  it('prefers the main frame when more than one frame reports a selection', async () => {
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { frameId: 9, result: { text: 'stale', surrounding: 'Stale.' } },
      { frameId: 0, result: { text: 'account', surrounding: 'An account.' } },
    ]);
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3, title: 'Article', url: 'https://example.com/a',
    });

    await expect(readActiveSelection(3)).resolves.toMatchObject({ text: 'account' });
  });

  // Frames we are not allowed to script are omitted from the results rather
  // than failing the call, so they must not decide the outcome either.
  it('ignores frames that returned nothing', async () => {
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([
      { frameId: 0, result: null },
      { frameId: 7, result: { text: 'account', surrounding: 'An account.' } },
    ]);
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3, title: 'Article', url: 'https://example.com/a',
    });

    await expect(readActiveSelection(3)).resolves.toMatchObject({
      text: 'account',
      injected: true,
    });
  });

  // A frame list that comes back without a result is a failed injection wearing
  // a resolved promise: the function never ran, so the selection is unknown.
  it('treats a resultless frame as a blocked injection', async () => {
    chrome.scripting.executeScript = vi.fn().mockResolvedValue([]);
    chrome.tabs.get = vi.fn().mockResolvedValue({
      id: 3,
      title: 'Article',
      url: 'https://example.com/a',
    });

    await expect(readActiveSelection(3)).resolves.toMatchObject({
      text: '',
      injected: false,
    });
  });
});

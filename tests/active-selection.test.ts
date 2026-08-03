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

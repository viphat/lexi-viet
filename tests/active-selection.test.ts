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
    });
  });

  it('returns an empty selection when script injection is blocked', async () => {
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
    });
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleRequest, handleRuntimeRequest } from '../entrypoints/background';

beforeEach(() => fakeBrowser.reset());

describe('handleRequest', () => {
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
});

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PopupApp } from '../entrypoints/popup/App';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PopupApp', () => {
  it('shows the decorative Horizon Book mark beside the LexiViet wordmark', () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, duplicate: false, entry: { text: 'example' } });
    render(<PopupApp />);

    const heading = screen.getByRole('heading', { name: 'LexiViet' });
    const mark = heading.querySelector('img');
    expect(mark?.getAttribute('src')).toBe('/icon/32.png');
    expect(mark?.getAttribute('alt')).toBe('');
  });

  it('keeps both capture actions and the dashboard action in labeled popup regions', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, duplicate: false, entry: { text: 'example' } });
    render(<PopupApp />);

    expect(screen.getByRole('banner', { name: 'LexiViet capture' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Capture actions' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Ready to save');
  });

  it('opens the dashboard through the background', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<PopupApp />);

    await user.click(screen.getByRole('button', { name: 'Open dashboard' }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'open-dashboard' });
  });

  it('sends word capture through the background', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      ok: true, duplicate: false, entry: { text: 'example' },
    });
    const user = userEvent.setup();
    render(<PopupApp />);
    await user.click(screen.getByRole('button', { name: /save word/i }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'capture-active', kind: 'word',
    });
  });
});

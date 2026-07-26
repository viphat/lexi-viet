import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PopupApp } from '../entrypoints/popup/App';

describe('PopupApp', () => {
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

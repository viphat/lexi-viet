import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DashboardApp } from '../entrypoints/dashboard/App';

describe('DashboardApp', () => {
  it('lists entries and sends a focused archive patch', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue([
      {
        id: 'w1', kind: 'word', text: 'take into account',
        normalized: 'take into account', note: '', tags: ['work'],
        occurrences: [], status: 'inbox', createdAt: 1, updatedAt: 1,
      },
    ]);
    const user = userEvent.setup();
    render(<DashboardApp />);
    expect(await screen.findByText('take into account')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: /archive/i }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'patch-entry', input: { id: 'w1', status: 'archived' },
    });
  });
});

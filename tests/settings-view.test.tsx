import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { SettingsView } from '../entrypoints/dashboard/SettingsView';

beforeEach(() => {
  fakeBrowser.reset();
  chrome.permissions = {
    contains: vi.fn().mockResolvedValue(true),
    request: vi.fn().mockResolvedValue(true),
  } as unknown as typeof chrome.permissions;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SettingsView', () => {
  it('keeps the local credential storage warning visible in its own settings surface', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
    });
    render(<SettingsView />);

    expect(await screen.findByRole('region', { name: 'API key' })).toBeTruthy();
    expect(screen.getByText(/not encrypted at rest/i)).toBeTruthy();
  });

  it('loads the stored provider, model, and credential status', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      provider: 'deepseek', model: 'deepseek-v4-flash', keyConfigured: true,
    });
    render(<SettingsView />);

    expect((await screen.findByLabelText('Provider') as HTMLSelectElement).value)
      .toBe('deepseek');
    expect((screen.getByLabelText('Model') as HTMLInputElement).value)
      .toBe('deepseek-v4-flash');
    expect(screen.getByLabelText('Key status').textContent).toBe('Key configured');
  });

  it('never renders the key itself', async () => {
    // The mocked reply carries a `key` field the real background response
    // never would (AiSettingsView only ever exposes `keyConfigured`). If the
    // component ever read `snapshot.key`, this is what would leak into the
    // DOM; without it, rendering `snapshot.key` would just print `undefined`
    // and this test would pass regardless of whether the boundary held.
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: true, key: 'sk-leaked-value',
    });
    render(<SettingsView />);
    await screen.findByLabelText('Key status');

    expect(document.body.textContent).not.toContain('sk-leaked-value');
    for (const input of document.querySelectorAll('input')) {
      expect((input as HTMLInputElement).value).not.toBe('sk-leaked-value');
    }
  });

  it('saves a provider and model, requesting the provider host first', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({
        provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
      })
      .mockResolvedValueOnce({
        ok: true,
        settings: {
          provider: 'openrouter', model: 'openai/gpt-5.6-luna', keyConfigured: false,
        },
      });
    render(<SettingsView />);

    await userEvent.selectOptions(await screen.findByLabelText('Provider'), 'openrouter');
    const model = screen.getByLabelText('Model');
    await userEvent.clear(model);
    await userEvent.type(model, 'openai/gpt-5.6-luna');
    await userEvent.click(screen.getByRole('button', { name: 'Save provider' }));

    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['https://openrouter.ai/*'],
    });
    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: 'update-ai-settings',
      provider: 'openrouter',
      model: 'openai/gpt-5.6-luna',
    });
    expect((await screen.findByRole('status')).textContent).toContain('Provider saved.');
  });

  it('reports an invalid model without saving', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({
        provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
      })
      .mockResolvedValueOnce({ ok: false, code: 'INVALID_AI_SETTING' });
    render(<SettingsView />);

    const model = await screen.findByLabelText('Model');
    await userEvent.clear(model);
    await userEvent.click(screen.getByRole('button', { name: 'Save provider' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Enter a model name.');
  });

  it('rejects a blank model before ever prompting for a host permission', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
    });
    render(<SettingsView />);

    const model = await screen.findByLabelText('Model');
    await userEvent.clear(model);
    await userEvent.type(model, '   ');
    await userEvent.click(screen.getByRole('button', { name: 'Save provider' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Enter a model name.');
    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'update-ai-settings' }),
    );
  });

  it('reverts the provider dropdown to storage when a host grant is declined', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
    });
    chrome.permissions.request = vi.fn().mockResolvedValue(false);
    render(<SettingsView />);

    await userEvent.selectOptions(await screen.findByLabelText('Provider'), 'deepseek');
    const model = screen.getByLabelText('Model');
    await userEvent.clear(model);
    await userEvent.type(model, 'deepseek-v4-flash');
    await userEvent.click(screen.getByRole('button', { name: 'Save provider' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Permission for that provider was not granted.');
    expect((screen.getByLabelText('Provider') as HTMLSelectElement).value).toBe('openai');
    expect((screen.getByLabelText('Model') as HTMLInputElement).value).toBe('gpt-5.6-luna');
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'update-ai-settings' }),
    );
  });

  it('saves and then clears a key', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({
        provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
      })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true });
    render(<SettingsView />);

    // The credential surface is a region named "API key" and the field inside
    // it keeps that same visible label, so the query has to name the control.
    const field = await screen.findByLabelText('API key', { selector: 'input' });
    await userEvent.type(field, 'sk-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Save key' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'set-ai-key', key: 'sk-secret',
    });
    expect((await screen.findByLabelText('Key status')).textContent)
      .toBe('Key configured');
    expect((field as HTMLInputElement).value).toBe('');

    await userEvent.click(screen.getByRole('button', { name: 'Remove key' }));

    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({ type: 'clear-ai-key' });
    expect((await screen.findByLabelText('Key status')).textContent)
      .toBe('No key configured');
  });

  // A full store is not a typo in the field, so it must not be reported as one.
  // "Enter an API key." next to a key the learner did type sends them editing
  // input that was never the problem.
  it('names a full store rather than blaming the key that was typed', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({
        provider: 'deepseek', model: 'deepseek-v4-flash', keyConfigured: false,
      })
      .mockResolvedValueOnce({ ok: false, code: 'STORAGE_QUOTA_EXCEEDED' });
    render(<SettingsView />);

    const field = await screen.findByLabelText('API key', { selector: 'input' });
    await userEvent.type(field, 'sk-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Save key' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Browser storage is full');
    expect((await screen.findByLabelText('Key status')).textContent)
      .toBe('No key configured');
  });

  it('names a full store rather than blaming the model that was typed', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({
        provider: 'deepseek', model: 'deepseek-v4-flash', keyConfigured: false,
      })
      .mockResolvedValueOnce({ ok: false, code: 'STORAGE_QUOTA_EXCEEDED' });
    render(<SettingsView />);

    await userEvent.click(await screen.findByRole('button', { name: 'Save provider' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Browser storage is full');
  });

  it('uses a password field so the key is not shoulder-surfed', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
    });
    render(<SettingsView />);

    expect((await screen.findByLabelText('API key', { selector: 'input' }) as HTMLInputElement).type)
      .toBe('password');
  });

  it('reports a load failure without crashing', async () => {
    chrome.runtime.sendMessage = vi.fn().mockRejectedValue(new Error('closed'));
    render(<SettingsView />);

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Could not load settings.');
  });
});

import { describe, expect, it } from 'vitest';
import config from '../wxt.config';

describe('WXT configuration', () => {
  it('keeps the required permission array unchanged', () => {
    expect(config.manifest?.description).toBe(
      'Capture English vocabulary from web reading context.',
    );
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts',
    ]);
    expect(config.manifest?.commands).toMatchObject({
      'capture-word': expect.any(Object),
      'capture-sentence': expect.any(Object),
    });
  });

  it('introduces no new required permission for translation or AI', () => {
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts',
    ]);
    expect(config.manifest?.permissions).not.toContain('alarms');
    expect(config.manifest?.permissions).not.toContain('notifications');
    expect((config.manifest as Record<string, unknown>)?.host_permissions)
      .toBeUndefined();
  });

  it('declares exactly the four expected optional hosts and no wildcard', () => {
    const optional = (config.manifest as Record<string, unknown>)
      ?.optional_host_permissions as string[];

    expect(optional).toEqual([
      'https://api.deepseek.com/*',
      'https://api.openai.com/*',
      'https://openrouter.ai/*',
      'https://translate.googleapis.com/*',
    ]);
    expect(optional.some((origin) => origin.startsWith('*://'))).toBe(false);
    expect(optional).not.toContain('<all_urls>');
  });
});

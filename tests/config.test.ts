import { describe, expect, it } from 'vitest';
import config from '../wxt.config';

describe('WXT configuration', () => {
  it('adds only local text-to-speech to the existing permissions', () => {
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

  it('introduces no new permission for review', () => {
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts',
    ]);
    expect(config.manifest?.permissions).not.toContain('alarms');
    expect(config.manifest?.permissions).not.toContain('notifications');
    expect((config.manifest as Record<string, unknown>)?.host_permissions).toBeUndefined();
  });
});

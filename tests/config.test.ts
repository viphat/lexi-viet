import { describe, expect, it } from 'vitest';
import config from '../wxt.config';

describe('WXT configuration', () => {
  it('declares only Phase 1 permissions and capture commands', () => {
    expect(config.manifest?.description).toBe(
      'Capture English vocabulary from web reading context.',
    );
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage',
    ]);
    expect(config.manifest?.commands).toMatchObject({
      'capture-word': expect.any(Object),
      'capture-sentence': expect.any(Object),
    });
  });
});

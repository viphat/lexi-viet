import { describe, expect, it } from 'vitest';
import config from '../wxt.config';
import { aiProviders, translationOrigin } from '../src/shared/enrichment';

describe('WXT configuration', () => {
  it('declares the Horizon Book icon set for the package and toolbar action', () => {
    const iconSet = {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    };

    expect(config.manifest?.icons).toEqual(iconSet);
    expect(config.manifest?.action?.default_icon).toEqual(iconSet);
  });

  it('keeps the required permission array unchanged', () => {
    expect(config.manifest?.description).toBe(
      'Capture English vocabulary from web reading context.',
    );
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts', 'unlimitedStorage',
    ]);
    expect(config.manifest?.commands).toMatchObject({
      'capture-word': expect.any(Object),
      'capture-sentence': expect.any(Object),
    });
  });

  // An imported dictionary index is a single `activeDictionary` value holding
  // every headword and inflection, so it alone can pass the 10 MB default
  // `chrome.storage.local` cap. Past that cap Chrome rejects EVERY write with
  // `Resource::kQuotaBytes quota exceeded` — including the few dozen bytes of
  // the AI provider record and the API key, which is how a full dictionary
  // surfaced as "Could not save the key". `unlimitedStorage` lifts the cap and
  // shows no install-time permission warning.
  it('requests unlimitedStorage so a large dictionary cannot block small writes', () => {
    expect(config.manifest?.permissions).toContain('unlimitedStorage');
  });

  it('introduces no new required permission for translation or AI', () => {
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts', 'unlimitedStorage',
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

  it('keeps the manifest optional hosts in sync with the provider registry', () => {
    const optional = (config.manifest as Record<string, unknown>)
      ?.optional_host_permissions as string[];

    const expectedProviderOrigins = aiProviders.map(
      (provider) => `${provider.origin}/*`,
    );

    for (const origin of expectedProviderOrigins) {
      expect(optional).toContain(origin);
    }

    expect(new Set(optional)).toEqual(
      new Set([...expectedProviderOrigins, `${translationOrigin}/*`]),
    );
  });

  // Phase 5 saves files with an object-URL anchor click, which needs no
  // permission. `chrome.downloads` would add the install warning "Manage your
  // downloads" in exchange for a Save As dialog, which is not worth it for an
  // extension whose README sells a five-permission footprint.
  it('adds no permission for export and backup', () => {
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts', 'unlimitedStorage',
    ]);
    expect(config.manifest?.permissions).not.toContain('downloads');
  });
});

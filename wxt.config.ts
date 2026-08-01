import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'LexiViet',
    description: 'Capture English vocabulary from web reading context.',
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    action: {
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
    },
    // `unlimitedStorage` lifts the 10 MB `chrome.storage.local` cap. An
    // imported dictionary is one value holding every headword and inflection,
    // and past the cap Chrome rejects every write — the AI provider record and
    // API key included — so without this a large dictionary silently locks the
    // whole extension out of saving. It carries no install-time warning.
    permissions: [
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts', 'unlimitedStorage',
    ],
    optional_host_permissions: [
      'https://api.deepseek.com/*',
      'https://api.openai.com/*',
      'https://openrouter.ai/*',
      'https://translate.googleapis.com/*',
    ],
    commands: {
      'capture-word': {
        suggested_key: { default: 'Ctrl+Shift+Y', mac: 'Command+Shift+Y' },
        description: 'Save selected word or phrase',
      },
      'capture-sentence': {
        suggested_key: { default: 'Ctrl+Shift+U', mac: 'Command+Shift+U' },
        description: 'Save selected sentence',
      },
    },
  },
});

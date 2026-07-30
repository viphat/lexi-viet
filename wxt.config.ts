import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'LexiViet',
    description: 'Capture English vocabulary from web reading context.',
    // `unlimitedStorage` lifts the 10MB local-storage quota. A full Kaikki
    // Vietnamese-Wiktionary conversion builds a ~28MB index, so without it
    // every real dictionary import fails on the write. It grants no host access
    // and reads no data.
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

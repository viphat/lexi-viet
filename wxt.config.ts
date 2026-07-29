import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'LexiViet',
    description: 'Capture English vocabulary from web reading context.',
    permissions: ['activeTab', 'contextMenus', 'scripting', 'storage', 'tts'],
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

import { browser } from 'wxt/browser';
import { readActiveSelection } from '../src/lib/active-selection';
import { captureEntry } from '../src/lib/capture-service';
import { lookupDictionary } from '../src/lib/dictionary';
import {
  ensureDefaultDictionary,
  getActiveDictionary,
  getDictionaryStatus,
  importDictionary,
  listEntries,
  patchEntry,
  restoreDefaultDictionary,
} from '../src/lib/entry-store';
import { playPronunciation } from '../src/lib/pronunciation';
import type { LexiVietRequest } from '../src/shared/model';

export async function handleRequest(
  request: LexiVietRequest,
  tabId?: number,
): Promise<unknown> {
  switch (request.type) {
    case 'capture-active': {
      if (tabId === undefined) {
        return { ok: false, code: 'UNSUPPORTED_PAGE' };
      }

      const { text, ...source } = await readActiveSelection(tabId);
      return captureEntry({ kind: request.kind, text, source });
    }
    case 'list-entries':
      return listEntries();
    case 'patch-entry':
      return patchEntry(request.input);
    case 'open-dashboard':
      return browser.tabs.create({ url: browser.runtime.getURL('/dashboard.html') });
    case 'dictionary-status':
      return getDictionaryStatus();
    case 'import-dictionary':
      return importDictionary(request.text);
    case 'restore-default-dictionary':
      return restoreDefaultDictionary();
    case 'lookup-dictionary': {
      const ensured = await ensureDefaultDictionary();
      if (!ensured.ok) return ensured;

      const dictionary = await getActiveDictionary();
      if (!dictionary) return { ok: false, code: 'DEFAULT_UNAVAILABLE' };
      return lookupDictionary(dictionary, request.text);
    }
    case 'play-pronunciation':
      return playPronunciation(request.text);
  }
}

export async function handleRuntimeRequest(
  request: LexiVietRequest,
  sender: { tab?: { id?: number } },
): Promise<unknown> {
  if (request.type !== 'capture-active' || sender.tab?.id !== undefined) {
    return handleRequest(request, sender.tab?.id);
  }

  const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  return handleRequest(request, activeTab?.id);
}

export default defineBackground({
  main() {
    browser.runtime.onInstalled.addListener(() => {
      browser.contextMenus.create({
        id: 'capture-word',
        title: 'Save word or phrase',
        contexts: ['selection'],
      });
      browser.contextMenus.create({
        id: 'capture-sentence',
        title: 'Save sentence',
        contexts: ['selection'],
      });
    });

    browser.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId === 'capture-word') {
        void handleRequest({ type: 'capture-active', kind: 'word' }, tab?.id);
      }
      if (info.menuItemId === 'capture-sentence') {
        void handleRequest({ type: 'capture-active', kind: 'sentence' }, tab?.id);
      }
    });

    browser.commands.onCommand.addListener((command, tab) => {
      if (command === 'capture-word') {
        void handleRequest({ type: 'capture-active', kind: 'word' }, tab?.id);
      }
      if (command === 'capture-sentence') {
        void handleRequest({ type: 'capture-active', kind: 'sentence' }, tab?.id);
      }
    });

    browser.runtime.onMessage.addListener((request, sender) =>
      handleRuntimeRequest(request as LexiVietRequest, sender),
    );
  },
});

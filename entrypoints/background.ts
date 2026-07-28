import { browser } from 'wxt/browser';
import { readActiveSelection } from '../src/lib/active-selection';
import { captureEntry } from '../src/lib/capture-service';
import { lookupDictionary } from '../src/lib/dictionary';
import {
  addCloze,
  ensureDefaultDictionary,
  getEntry,
  getActiveDictionary,
  getDictionaryStatus,
  getReviewSettings,
  gradeEntryCard,
  importDictionary,
  listEntries,
  listReviewLog,
  patchEntry,
  removeCloze,
  restoreDefaultDictionary,
  saveReviewSettings,
} from '../src/lib/entry-store';
import { playPronunciation } from '../src/lib/pronunciation';
import { buildReviewQueue, deriveStatistics } from '../src/lib/review-queue';
import type { LexiVietRequest } from '../src/shared/model';

async function getWordEntry(entryId: string) {
  const entry = await getEntry(entryId);
  if (!entry) return { ok: false as const, code: 'ENTRY_NOT_FOUND' as const };
  if (entry.kind !== 'word') return { ok: false as const, code: 'ENTRY_NOT_WORD' as const };
  return { ok: true as const, entry };
}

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
      const entryResult = await getWordEntry(request.entryId);
      if (!entryResult.ok) return entryResult;

      const ensured = await ensureDefaultDictionary();
      if (!ensured.ok) return ensured;

      const dictionary = await getActiveDictionary();
      if (!dictionary) return { ok: false, code: 'DEFAULT_UNAVAILABLE' };
      return lookupDictionary(dictionary, entryResult.entry.text);
    }
    case 'play-pronunciation': {
      const entryResult = await getWordEntry(request.entryId);
      if (!entryResult.ok) return entryResult;
      return playPronunciation(entryResult.entry.text);
    }
    case 'list-review-queue':
      return buildReviewQueue({
        entries: await listEntries(),
        log: await listReviewLog(),
        settings: await getReviewSettings(),
        now: Date.now(),
      });
    case 'grade-card':
      return gradeEntryCard(request.entryId, request.clozeId, request.grade);
    case 'create-cloze':
      return addCloze(request.entryId, request.tokenStart, request.tokenEnd);
    case 'delete-cloze':
      return removeCloze(request.entryId, request.clozeId);
    case 'review-stats':
      return deriveStatistics({
        entries: await listEntries(),
        log: await listReviewLog(),
        now: Date.now(),
      });
    case 'review-settings':
      return getReviewSettings();
    case 'update-review-settings':
      return saveReviewSettings(request.dailyNewLimit);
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

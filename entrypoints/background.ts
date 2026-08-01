import { browser } from 'wxt/browser';
import { readActiveSelection } from '../src/lib/active-selection';
import { fetchAiAnnotation } from '../src/lib/ai';
import { captureEntry } from '../src/lib/capture-service';
import { lookupDictionary } from '../src/lib/dictionary';
import {
  addCloze,
  clearAiKey,
  clearEnrichment,
  ensureDefaultDictionary,
  getAiKey,
  getAiSettings,
  getEntry,
  getDictionaryStatus,
  getReviewSettings,
  gradeEntryCard,
  importDictionary,
  listEntries,
  listReviewLog,
  patchEntry,
  readDictionarySlice,
  readEnrichmentTarget,
  removeCloze,
  restoreDefaultDictionary,
  saveAiKey,
  saveAiSettings,
  saveReviewSettings,
  StorageQuotaExceededError,
  writeAiAnnotation,
  writeGoogleTranslation,
} from '../src/lib/entry-store';
import { playPronunciation } from '../src/lib/pronunciation';
import { buildReviewQueue, deriveStatistics } from '../src/lib/review-queue';
import { fetchTranslation } from '../src/lib/translate';
import {
  aiProviders,
  findProvider,
  translationOrigin,
  type AiAnnotateResult,
  type AiSettingsView,
  type TranslateEntryResult,
} from '../src/shared/enrichment';
import type { LexiVietRequest } from '../src/shared/model';

async function getWordEntry(entryId: string) {
  const entry = await getEntry(entryId);
  if (!entry) return { ok: false as const, code: 'ENTRY_NOT_FOUND' as const };
  if (entry.kind !== 'word') return { ok: false as const, code: 'ENTRY_NOT_WORD' as const };
  return { ok: true as const, entry };
}

// Keyed `slot:entryId`. A learner double-clicking Translate must not be billed
// twice, and the key is released on every outcome so a failure can be retried.
const inFlight = new Set<string>();

async function guarded<T>(key: string, busy: T, operation: () => Promise<T>): Promise<T> {
  if (inFlight.has(key)) return busy;

  inFlight.add(key);
  try {
    return await operation();
  } finally {
    inFlight.delete(key);
  }
}

async function hasHostPermission(origin: string): Promise<boolean> {
  try {
    return await browser.permissions.contains({ origins: [`${origin}/*`] });
  } catch {
    return false;
  }
}

/**
 * Turns a full store into a reported code rather than a thrown rejection. A
 * rejection here closes the message port, and the dashboard cannot distinguish
 * that from a terminated service worker — which is how a dictionary filling
 * `storage.local` surfaced as an unexplained "Could not save the key". Anything
 * that is not a quota failure still throws: only the known cause gets a name.
 */
async function quotaAware<T>(
  operation: () => Promise<T>,
): Promise<T | { ok: false; code: 'STORAGE_QUOTA_EXCEEDED' }> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof StorageQuotaExceededError) {
      return { ok: false, code: 'STORAGE_QUOTA_EXCEEDED' };
    }
    throw error;
  }
}

async function aiSettingsView(): Promise<AiSettingsView> {
  const [settings, key] = await Promise.all([getAiSettings(), getAiKey()]);
  return { ...settings, keyConfigured: key !== '' };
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

      // Only the shards this text could match, never the whole dictionary.
      const slice = await readDictionarySlice(entryResult.entry.text);
      if (!slice) return { ok: false, code: 'DEFAULT_UNAVAILABLE' };
      return lookupDictionary(slice, entryResult.entry.text);
    }
    case 'play-pronunciation': {
      const entryResult = await getWordEntry(request.entryId);
      if (!entryResult.ok) return entryResult;
      return playPronunciation(entryResult.entry.text);
    }
    // The two derived-read paths below read outside the entry store's mutation
    // queue, so a grade landing mid-read can pair pre-grade entries with a
    // post-grade log. `Promise.all` narrows that window, and the outcome is
    // bounded anyway: both requests are read-only and re-issued on every call,
    // so the worst case is briefly showing a just-graded card as still new. It
    // cannot corrupt the daily allowance, because a second grade re-reads
    // storage inside the queue and logs the state it actually finds.
    case 'list-review-queue': {
      const [entries, log, settings] = await Promise.all([
        listEntries(), listReviewLog(), getReviewSettings(),
      ]);
      return buildReviewQueue({ entries, log, settings, now: Date.now() });
    }
    case 'grade-card':
      return gradeEntryCard(request.entryId, request.clozeId, request.grade);
    case 'create-cloze':
      return addCloze(request.entryId, request.tokenStart, request.tokenEnd);
    case 'delete-cloze':
      return removeCloze(request.entryId, request.clozeId);
    case 'review-stats': {
      const [entries, log] = await Promise.all([listEntries(), listReviewLog()]);
      return deriveStatistics({ entries, log, now: Date.now() });
    }
    case 'review-settings':
      return getReviewSettings();
    case 'update-review-settings':
      return saveReviewSettings(request.dailyNewLimit);
    case 'translate-entry':
      return guarded<TranslateEntryResult>(
        `google:${request.entryId}`,
        { ok: false, code: 'REQUEST_IN_FLIGHT' },
        async () => {
          const target = await readEnrichmentTarget(request.entryId, 'google');
          if (!target.ok) return target;

          if (!await hasHostPermission(translationOrigin)) {
            return { ok: false, code: 'HOST_PERMISSION_DENIED' };
          }

          const fetched = await fetchTranslation(target.text, Date.now());
          if (!fetched.ok) return fetched;
          return writeGoogleTranslation(request.entryId, fetched.translation);
        },
      );
    case 'ai-annotate-entry':
      return guarded<AiAnnotateResult>(
        `ai:${request.entryId}`,
        { ok: false, code: 'REQUEST_IN_FLIGHT' },
        async () => {
          const target = await readEnrichmentTarget(request.entryId, 'ai');
          if (!target.ok) return target;

          const key = await getAiKey();
          if (!key) return { ok: false, code: 'AI_KEY_MISSING' };

          const settings = await getAiSettings();
          // `getAiSettings` already validated the provider; the fallback is only
          // here so the descriptor is non-optional for the type checker.
          const descriptor = findProvider(settings.provider) ?? aiProviders[0];

          if (!await hasHostPermission(descriptor.origin)) {
            return { ok: false, code: 'HOST_PERMISSION_DENIED' };
          }

          const fetched = await fetchAiAnnotation(
            descriptor, settings.model, key, target.text, target.context, Date.now(),
          );
          if (!fetched.ok) return fetched;
          return writeAiAnnotation(request.entryId, fetched.annotation);
        },
      );
    case 'clear-enrichment':
      return clearEnrichment(request.entryId, request.slot);
    case 'ai-settings':
      return aiSettingsView();
    case 'update-ai-settings':
      return quotaAware(async () => {
        const saved = await saveAiSettings(request.provider, request.model);
        if (!saved) return { ok: false, code: 'INVALID_AI_SETTING' };
        return { ok: true, settings: await aiSettingsView() };
      });
    case 'set-ai-key':
      return quotaAware(async () => (await saveAiKey(request.key)
        ? { ok: true }
        : { ok: false, code: 'INVALID_AI_SETTING' }));
    case 'clear-ai-key':
      await clearAiKey();
      return { ok: true };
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

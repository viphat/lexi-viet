import { browser } from 'wxt/browser';
import { readActiveSelection } from '../src/lib/active-selection';
import { fetchAiAnnotation } from '../src/lib/ai';
import { parseBackupDocument } from '../src/lib/backup';
import { captureEntry } from '../src/lib/capture-service';
import { lookupDictionary, lookupIpa } from '../src/lib/dictionary';
import {
  addCloze,
  clearAiKey,
  clearEnrichment,
  deleteEntry,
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
  readBackupSnapshot,
  readDictionarySlice,
  readEnrichmentTarget,
  removeCloze,
  restoreBackup,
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
import type { RestoreBackupResult } from '../src/shared/backup';
import {
  aiProviders,
  findProvider,
  translationOrigin,
  type AiAnnotateResult,
  type AiSettingsView,
  type TranslateEntryResult,
} from '../src/shared/enrichment';
import type { CaptureKind, CaptureResult, LexiVietRequest } from '../src/shared/model';

/**
 * `resolved` is the selection Chrome itself handed us with a context-menu click.
 * It outranks the injected read on every axis: Chrome resolves it before the
 * menu opens, in whichever frame holds the selection, and it survives a page we
 * are not allowed to script at all. Injection then only supplies the
 * surrounding sentence, and losing that costs context, not the capture.
 *
 * Chrome caps `selectionText` at roughly 1024 characters, which is far past any
 * word or sentence worth studying. An empty one still falls back to the
 * injected read rather than overriding it with nothing.
 */
async function captureActive(
  kind: CaptureKind,
  tabId: number,
  resolved?: string,
): Promise<CaptureResult> {
  const { text, injected, ...source } = await readActiveSelection(tabId);
  const selected = resolved?.trim() ? resolved : text;

  // A page that refused injection has an unknown selection, not an empty one.
  if (!selected.trim() && !injected) return { ok: false, code: 'UNSUPPORTED_PAGE' };

  return captureEntry({ kind, text: selected, source });
}

function captureBadge(result: CaptureResult): { text: string; color: string; title: string } {
  if (result.ok) {
    return result.duplicate
      ? { text: '✓', color: '#1f6f4a', title: 'Merged with an existing entry' }
      : { text: '✓', color: '#1f6f4a', title: 'Saved to your collection' };
  }
  return result.code === 'EMPTY_SELECTION'
    ? { text: '!', color: '#b3261e', title: 'Select text on the page, then try again' }
    : { text: '!', color: '#b3261e', title: 'This page does not support capture' };
}

const badgeHoldMs = 4000;

/**
 * A menu or shortcut capture owns no window, so the action badge is the only
 * surface that can answer "did that work?". It is scoped to the tab, so it
 * leaves with the page and never bleeds into another one.
 *
 * The clear runs on a timer the service worker may not outlive. That is
 * accepted rather than overlooked: a stale badge is overwritten by the next
 * capture on that tab, and `alarms` is not worth a manifest permission for a
 * four-second countdown.
 */
async function reportCapture(result: CaptureResult, tabId: number): Promise<void> {
  const badge = captureBadge(result);

  try {
    await browser.action.setBadgeBackgroundColor({ tabId, color: badge.color });
    await browser.action.setBadgeText({ tabId, text: badge.text });
    await browser.action.setTitle({ tabId, title: `LexiViet — ${badge.title}` });
  } catch {
    // The tab closed between the capture and the report. The entry is written;
    // there is simply nowhere left to draw.
    return;
  }

  setTimeout(() => {
    void browser.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    void browser.action.setTitle({ tabId, title: 'LexiViet' }).catch(() => {});
  }, badgeHoldMs);
}

/**
 * The capture path for gestures that have no popup to report into: the context
 * menu and the keyboard shortcuts.
 */
export async function handleCaptureGesture(
  kind: CaptureKind,
  tabId: number | undefined,
  resolved?: string,
): Promise<CaptureResult> {
  if (tabId === undefined) return { ok: false, code: 'UNSUPPORTED_PAGE' };

  const result = await captureActive(kind, tabId, resolved);
  await reportCapture(result, tabId);
  return result;
}

// Menu item ids and command names are deliberately the same strings, so one
// table routes both gestures.
const captureGestures: Record<string, CaptureKind> = {
  'capture-word': 'word',
  'capture-sentence': 'sentence',
};

async function getWordEntry(entryId: string) {
  const entry = await getEntry(entryId);
  if (!entry) return { ok: false as const, code: 'ENTRY_NOT_FOUND' as const };
  if (entry.kind !== 'word') return { ok: false as const, code: 'ENTRY_NOT_WORD' as const };
  return { ok: true as const, entry };
}

/**
 * The three things both dictionary read paths need before they can answer:
 * the saved word entry, an activated dictionary, and the bounded slice of
 * shards that entry's text could match. Shared so the guard sequence cannot
 * drift between the two cases that depend on it.
 */
async function resolveWordSlice(entryId: string) {
  const entryResult = await getWordEntry(entryId);
  if (!entryResult.ok) return entryResult;

  const ensured = await ensureDefaultDictionary();
  if (!ensured.ok) return ensured;

  // Only the shards this text could match, never the whole dictionary.
  const slice = await readDictionarySlice(entryResult.entry.text);
  if (!slice) return { ok: false as const, code: 'DEFAULT_UNAVAILABLE' as const };

  return { ok: true as const, entry: entryResult.entry, slice };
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

/**
 * Validation runs here rather than in the dashboard because this is where the
 * write is decided: the panel sends file text and never a document it could
 * have adjusted on the way. A parse failure returns before any `set`.
 */
async function restoreFromText(text: string): Promise<RestoreBackupResult> {
  const parsed = parseBackupDocument(text);
  if (!parsed.ok) return { ok: false, code: parsed.code };

  try {
    const entries = await restoreBackup(parsed.document);
    return { ok: true, entries, discarded: parsed.discarded };
  } catch (error) {
    if (error instanceof StorageQuotaExceededError) {
      return { ok: false, code: 'STORAGE_QUOTA_EXCEEDED' };
    }
    throw error;
  }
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

      return captureActive(request.kind, tabId);
    }
    case 'list-entries':
      return listEntries();
    case 'patch-entry':
      return patchEntry(request.input);
    case 'delete-entry':
      return deleteEntry(request.entryId);
    case 'open-dashboard':
      return browser.tabs.create({ url: browser.runtime.getURL('/dashboard.html') });
    case 'dictionary-status':
      return getDictionaryStatus();
    case 'import-dictionary':
      return importDictionary(request.text);
    case 'restore-default-dictionary':
      return restoreDefaultDictionary();
    case 'lookup-dictionary': {
      const resolved = await resolveWordSlice(request.entryId);
      if (!resolved.ok) return resolved;
      return lookupDictionary(resolved.slice, resolved.entry.text);
    }
    case 'lookup-ipa': {
      // The same bounded shard read as `lookup-dictionary`, projected to the
      // transcription so an automatic per-selection fetch does not ship every
      // sense of every component match across the boundary.
      const resolved = await resolveWordSlice(request.entryId);
      if (!resolved.ok) return resolved;
      return { ok: true, ...lookupIpa(resolved.slice, resolved.entry.text) };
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
    case 'export-snapshot':
      return readBackupSnapshot();
    case 'restore-backup':
      return restoreFromText(request.text);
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
      const kind = captureGestures[String(info.menuItemId)];
      if (kind) void handleCaptureGesture(kind, tab?.id, info.selectionText);
    });

    // A shortcut carries no resolved selection, so this path still reads the
    // page by injection.
    browser.commands.onCommand.addListener((command, tab) => {
      const kind = captureGestures[command];
      if (kind) void handleCaptureGesture(kind, tab?.id);
    });

    browser.runtime.onMessage.addListener((request, sender) =>
      handleRuntimeRequest(request as LexiVietRequest, sender),
    );
  },
});

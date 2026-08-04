import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  findProvider,
  translationOrigin,
  type AiAnnotateResult,
  type AiAnnotation,
  type AiSettingsView,
  type ClearEnrichmentResult,
  type EnrichmentErrorCode,
  type EnrichmentSlot,
  type GoogleTranslation,
  type TranslateEntryResult,
} from '../../src/shared/enrichment';
import type { Entry } from '../../src/shared/model';

const failureMessages: Record<EnrichmentErrorCode, string> = {
  ENTRY_NOT_FOUND: 'This entry is no longer available.',
  SLOT_OCCUPIED: 'That result already exists. Clear it before requesting again.',
  SLOT_EMPTY: 'There is nothing to clear.',
  TEXT_TOO_LONG: 'This entry is too long to send.',
  HOST_PERMISSION_DENIED: 'Permission for that service was not granted.',
  AI_KEY_MISSING: 'Add an API key in Settings first.',
  AI_KEY_REJECTED: 'The provider rejected your API key.',
  PROVIDER_RATE_LIMITED: 'The provider is rate limiting. Try again shortly.',
  PROVIDER_REJECTED: 'The provider rejected the request. Check the model name in Settings.',
  PROVIDER_UNAVAILABLE: 'The provider is unavailable right now.',
  NETWORK_FAILED: 'Could not reach the provider.',
  RESPONSE_UNREADABLE: 'The reply could not be read.',
  REQUEST_IN_FLIGHT: 'That request is already running.',
};

const unknownFailure = 'Something went wrong.';

function messageFor(code: string): string {
  return failureMessages[code as EnrichmentErrorCode] ?? unknownFailure;
}

/**
 * The only privileged action UI code performs. `browser.permissions.request()`
 * needs a user gesture and is unavailable to a service worker, so it must run
 * here rather than in the background. It grants browser state, not persisted
 * learner data, so the background still owns every mutation.
 */
async function ensureOrigin(origin: string): Promise<boolean> {
  const origins = [`${origin}/*`];
  try {
    if (await browser.permissions.contains({ origins })) return true;
    return await browser.permissions.request({ origins });
  } catch {
    return false;
  }
}

function Field(
  { label, children }: { label: string; children: React.ReactNode },
) {
  return (
    <div className="enrichment-field">
      <dt>{label}</dt>
      <dd aria-label={label}>{children}</dd>
    </div>
  );
}

/** Imported and generated text is rendered as plain text nodes only. */
function AiDetail({ annotation }: { annotation: AiAnnotation }) {
  const provider = findProvider(annotation.provider);
  return (
    <dl className="enrichment-detail">
      {annotation.translation && (
        <Field label="AI translation">{annotation.translation}</Field>
      )}
      {annotation.insight ? (
        <>
          <Field label="Meaning">{annotation.insight.meaning}</Field>
          {annotation.insight.partOfSpeech && (
            <Field label="Part of speech">{annotation.insight.partOfSpeech}</Field>
          )}
          {/* No raw "IPA" field here: the Collection view's IpaLine (Task 7)
              is the sourced, dictionary-vs-AI-marked display of this same
              value. A second unmarked copy here would duplicate it verbatim
              on screen whenever this entry has an AI annotation. */}
          {annotation.insight.usage && (
            <Field label="Usage">{annotation.insight.usage}</Field>
          )}
          {annotation.insight.example && (
            <Field label="Example">
              {annotation.insight.example}
              {annotation.insight.exampleTranslation
                && ` — ${annotation.insight.exampleTranslation}`}
            </Field>
          )}
        </>
      ) : (
        <Field label="Unstructured reply">{annotation.rawText}</Field>
      )}
      <Field label="Produced by">
        {`${provider?.label ?? annotation.provider} · ${annotation.model}`}
      </Field>
    </dl>
  );
}

function GoogleDetail({ translation }: { translation: GoogleTranslation }) {
  return (
    <dl className="enrichment-detail">
      <Field label="Google translation">{translation.text}</Field>
      {translation.detectedSourceLanguage && (
        <Field label="Detected language">{translation.detectedSourceLanguage}</Field>
      )}
    </dl>
  );
}

export function EnrichmentPanel(
  { entry, onEntryChanged }: { entry: Entry; onEntryChanged: (entry: Entry) => void },
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [aiOrigin, setAiOrigin] = useState<string | null>(null);

  // Loaded once on mount so `annotate` can call `ensureOrigin` synchronously
  // from the click handler, the same way `translate` uses the fixed
  // `translationOrigin`. Awaiting this round-trip inside the click handler
  // instead would risk losing the transient user activation that
  // `browser.permissions.request()` requires.
  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'ai-settings' })
      .then((result) => {
        const descriptor = findProvider((result as AiSettingsView).provider);
        if (descriptor) setAiOrigin(descriptor.origin);
      })
      .catch(() => {});
  }, []);

  const run = async <T,>(action: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError('');
    try {
      return await action();
    } catch {
      setError(unknownFailure);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const translate = () => void run(async () => {
    if (!await ensureOrigin(translationOrigin)) {
      setError(failureMessages.HOST_PERMISSION_DENIED);
      return;
    }

    const result = await browser.runtime.sendMessage({
      type: 'translate-entry', entryId: entry.id,
    }) as TranslateEntryResult;

    if (!result.ok) {
      setError(messageFor(result.code));
      return;
    }
    onEntryChanged({ ...entry, googleTranslation: result.translation });
  });

  const annotate = () => void run(async () => {
    // The origin was resolved on mount from stored settings, so the request
    // for it runs synchronously here, exactly like `translate` does with
    // `translationOrigin`. If the settings load failed or has not resolved
    // yet, fall through and let the background return
    // HOST_PERMISSION_DENIED, which is surfaced the same way below.
    if (aiOrigin && !await ensureOrigin(aiOrigin)) {
      setError(failureMessages.HOST_PERMISSION_DENIED);
      return;
    }

    const result = await browser.runtime.sendMessage({
      type: 'ai-annotate-entry', entryId: entry.id,
    }) as AiAnnotateResult;

    if (!result.ok) {
      setError(messageFor(result.code));
      return;
    }
    onEntryChanged({ ...entry, aiAnnotation: result.annotation });
  });

  const clear = (slot: EnrichmentSlot) => void run(async () => {
    const result = await browser.runtime.sendMessage({
      type: 'clear-enrichment', entryId: entry.id, slot,
    }) as ClearEnrichmentResult;

    if (!result.ok) {
      setError(messageFor(result.code));
      return;
    }
    onEntryChanged(slot === 'google'
      ? { ...entry, googleTranslation: undefined }
      : { ...entry, aiAnnotation: undefined });
  });

  return (
    <section className="entry-section enrichment" aria-labelledby="enrichment-heading">
      <h3 className="entry-section__heading" id="enrichment-heading">Vietnamese</h3>
      <div className="enrichment-actions">
        {entry.googleTranslation ? (
          <button type="button" disabled={busy} onClick={() => clear('google')}>
            Clear translation
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={translate}>Translate</button>
        )}
        {entry.aiAnnotation ? (
          <button type="button" disabled={busy} onClick={() => clear('ai')}>
            Clear AI explanation
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={annotate}>
            Explain with AI
          </button>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {entry.googleTranslation && <GoogleDetail translation={entry.googleTranslation} />}
      {entry.aiAnnotation && <AiDetail annotation={entry.aiAnnotation} />}
    </section>
  );
}

import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  aiProviders,
  findProvider,
  type AiProviderId,
  type AiKeyResult,
  type AiSettingsResult,
  type AiWriteErrorCode,
  type AiSettingsView as AiSettingsSnapshot,
} from '../../src/shared/enrichment';
import { BackupPanel } from './BackupPanel';

type Feedback = { kind: 'error' | 'success'; message: string };

const providerPermissionDeniedMessage = 'Permission for that provider was not granted.';

// Chrome refuses every write once extension storage is full, so a save can fail
// for a reason the field has nothing to do with. Naming it keeps the learner
// from re-typing a key that was already correct.
// Deliberately no "delete the dictionary" instruction: the Dictionary tab
// offers import and restore, not removal, and pointing at a control that is not
// there is worse than naming the cause and stopping.
const storageFullMessage =
  'Browser storage is full, so nothing can be saved. A large imported '
  + 'dictionary is the usual cause; importing a smaller one frees the space.';

function writeFailureMessage(code: AiWriteErrorCode, invalidInput: string): string {
  return code === 'STORAGE_QUOTA_EXCEEDED' ? storageFullMessage : invalidInput;
}

export function SettingsView() {
  const [provider, setProvider] = useState<AiProviderId>(aiProviders[0].id);
  const [model, setModel] = useState('');
  const [keyConfigured, setKeyConfigured] = useState(false);
  const [key, setKey] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  // The last snapshot known to match storage, so a declined or failed
  // permission grant can put the form back in sync with it instead of
  // leaving the dropdown showing a provider that was never saved.
  const lastKnownGood = useRef<AiSettingsSnapshot | null>(null);

  const apply = (snapshot: AiSettingsSnapshot) => {
    lastKnownGood.current = snapshot;
    setProvider(snapshot.provider);
    setModel(snapshot.model);
    setKeyConfigured(snapshot.keyConfigured);
  };

  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'ai-settings' })
      .then((result) => apply(result as AiSettingsSnapshot))
      .catch(() => setFeedback({ kind: 'error', message: 'Could not load settings.' }));
  }, []);

  const saveProvider = async () => {
    setFeedback(null);

    // Reject an obviously-invalid model before prompting for a host
    // permission: a learner who clears the model field and clicks Save
    // provider should not see a Chrome permission prompt for a save that
    // was never going to happen. The background's INVALID_AI_SETTING
    // check below remains the authoritative validation.
    if (!model.trim()) {
      setFeedback({ kind: 'error', message: 'Enter a model name.' });
      return;
    }

    const descriptor = findProvider(provider) ?? aiProviders[0];
    const origins = [`${descriptor.origin}/*`];
    try {
      // Always call request() directly: Chrome resolves it immediately with
      // true when the origin is already granted, so a separate contains()
      // check first is unnecessary and this still needs the user gesture
      // from the click handler, which is why it lives in UI code.
      const granted = await browser.permissions.request({ origins });
      if (!granted) {
        if (lastKnownGood.current) apply(lastKnownGood.current);
        setFeedback({ kind: 'error', message: providerPermissionDeniedMessage });
        return;
      }
    } catch {
      if (lastKnownGood.current) apply(lastKnownGood.current);
      setFeedback({ kind: 'error', message: providerPermissionDeniedMessage });
      return;
    }

    try {
      const result = await browser.runtime.sendMessage({
        type: 'update-ai-settings', provider, model,
      }) as AiSettingsResult;

      if (!result.ok) {
        setFeedback({
          kind: 'error',
          message: writeFailureMessage(result.code, 'Enter a model name.'),
        });
        return;
      }
      apply(result.settings);
      setFeedback({ kind: 'success', message: 'Provider saved.' });
    } catch {
      setFeedback({ kind: 'error', message: 'Could not save the provider.' });
    }
  };

  const saveKey = async () => {
    setFeedback(null);
    try {
      const result = await browser.runtime.sendMessage({
        type: 'set-ai-key', key,
      }) as AiKeyResult;

      if (!result.ok) {
        setFeedback({
          kind: 'error',
          message: writeFailureMessage(result.code, 'Enter an API key.'),
        });
        return;
      }
      // Cleared from component state immediately; it is never read back.
      setKey('');
      setKeyConfigured(true);
      setFeedback({ kind: 'success', message: 'Key saved.' });
    } catch {
      setFeedback({ kind: 'error', message: 'Could not save the key.' });
    }
  };

  const removeKey = async () => {
    setFeedback(null);
    try {
      await browser.runtime.sendMessage({ type: 'clear-ai-key' });
      setKeyConfigured(false);
      setFeedback({ kind: 'success', message: 'Key removed.' });
    } catch {
      setFeedback({ kind: 'error', message: 'Could not remove the key.' });
    }
  };

  return (
    <section className="settings-view" aria-label="Settings">
      <section className="settings-surface" aria-labelledby="provider-heading">
        <h2 id="provider-heading">AI provider</h2>
        <label>
          Provider
          <select
            value={provider}
            onChange={(event) => setProvider(event.target.value as AiProviderId)}
          >
            {aiProviders.map(({ id, label }) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </select>
        </label>
        <label>
          Model
          <input value={model} onChange={(event) => setModel(event.target.value)} />
        </label>
        <p className="settings-hint">
          Model names change over time. If a request is rejected, check the
          provider&apos;s current model list and update this field.
        </p>
        <button type="button" onClick={() => void saveProvider()}>Save provider</button>
      </section>

      <section className="settings-surface" aria-label="API key">
        <h2>API key</h2>
        {/*
          Write-only by design: the stored key is never rendered, so it cannot be
          read out of the dashboard or captured in a screenshot. It is also stored
          unencrypted in extension local storage, which the hint states plainly.
        */}
        <p aria-label="Key status">
          {keyConfigured ? 'Key configured' : 'No key configured'}
        </p>
        <label>
          API key
          <input
            type="password"
            value={key}
            autoComplete="off"
            onChange={(event) => setKey(event.target.value)}
          />
        </label>
        {/* Informed consent stays visible: never a tooltip, never collapsed. */}
        <p className="settings-hint">
          Your key is stored on this device only and is never displayed again. It is
          not encrypted at rest, so anyone with access to your browser profile
          directory could read it.
        </p>
        <div className="settings-actions">
          <button type="button" onClick={() => void saveKey()}>Save key</button>
          <button type="button" disabled={!keyConfigured} onClick={() => void removeKey()}>
            Remove key
          </button>
        </div>
        {feedback && (
          <p
            className={feedback.kind === 'error' ? 'error' : 'success'}
            role={feedback.kind === 'error' ? 'alert' : 'status'}
          >
            {feedback.message}
          </p>
        )}
      </section>

      <BackupPanel />
    </section>
  );
}

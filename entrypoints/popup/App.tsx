import { useState } from 'react';
import { browser } from 'wxt/browser';
import type { CaptureKind, CaptureResult } from '../../src/shared/model';

function feedbackFor(result: CaptureResult): string {
  if (result.ok) {
    return result.duplicate
      ? `Merged with the existing entry: ${result.entry.text}.`
      : `Saved: ${result.entry.text}.`;
  }
  return result.code === 'EMPTY_SELECTION'
    ? 'Select text on the page, then try again.'
    : 'This page does not support capture.';
}

export function PopupApp() {
  const [feedback, setFeedback] = useState('Ready to save your selection.');
  const [isSaving, setIsSaving] = useState(false);

  const capture = async (kind: CaptureKind) => {
    setIsSaving(true);
    try {
      const result = await browser.runtime.sendMessage({ type: 'capture-active', kind }) as CaptureResult;
      setFeedback(feedbackFor(result));
    } catch {
      setFeedback('Could not save the selection. Try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const openDashboard = async () => {
    try {
      await browser.runtime.sendMessage({ type: 'open-dashboard' });
    } catch {
      setFeedback('Could not open the dashboard. Try again.');
    }
  };

  return (
    // The header sits outside `main` on purpose. A `header` descended from
    // `main` is not a banner in any browser, and role `generic` would discard
    // the name with it.
    <>
      <header className="popup-hero" aria-label="LexiViet capture">
        <h1 className="brand-lockup">
          <img className="brand-mark" src="/icon/32.png" alt="" width={32} height={32} />
          LexiViet
        </h1>
        <p>Save the selected text from this page.</p>
      </header>
      <main className="popup-shell">
        <div className="actions" role="group" aria-label="Capture actions">
          <button type="button" onClick={() => void capture('word')} disabled={isSaving}>Save word</button>
          <button type="button" onClick={() => void capture('sentence')} disabled={isSaving}>Save sentence</button>
          <button type="button" className="secondary" onClick={() => void openDashboard()}>Open dashboard</button>
        </div>
        <p className="popup-feedback" role="status">{feedback}</p>
      </main>
    </>
  );
}

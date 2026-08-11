import { useState, type ChangeEvent } from 'react';
import { browser } from 'wxt/browser';
import { buildBackupDocument } from '../../src/lib/backup';
import { buildVaultNotes, formatDate } from '../../src/lib/vault-export';
import { buildZip } from '../../src/lib/zip';
import {
  totalDiscarded,
  type BackupErrorCode,
  type BackupSnapshot,
  type DiscardCounts,
  type RestoreBackupResult,
} from '../../src/shared/backup';
import { downloadBytes } from './download';

type Feedback = { kind: 'success' | 'error'; message: string };

function restoreErrorMessage(code: BackupErrorCode): string {
  switch (code) {
    case 'INVALID_JSON':
      return 'That file is not valid JSON.';
    case 'UNSUPPORTED_DOCUMENT':
      return 'That file is not a LexiViet backup.';
    case 'INVALID_ENTRY':
      return 'That backup contains a damaged entry, so nothing was restored.';
    case 'DUPLICATE_ID':
      return 'That backup lists the same entry twice, so nothing was restored.';
    case 'STORAGE_QUOTA_EXCEEDED':
      return 'Browser storage is full, so nothing was restored. '
        + 'Importing a smaller dictionary frees space.';
  }
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

/** "entry" does not pluralise by adding an s, so it gets its own helper. */
function entryCount(count: number): string {
  return count === 1 ? '1 entry' : `${count} entries`;
}

/**
 * Named per field rather than totalled: "3 discarded" makes the learner guess,
 * while "2 review cards, 1 AI annotation" tells them what to request again.
 */
function discardSummary(discarded: DiscardCounts): string {
  const parts = [
    discarded.review > 0 && plural(discarded.review, 'review card'),
    discarded.clozes > 0 && plural(discarded.clozes, 'cloze'),
    discarded.googleTranslation > 0 && plural(discarded.googleTranslation, 'translation'),
    discarded.aiAnnotation > 0 && plural(discarded.aiAnnotation, 'AI annotation'),
    discarded.reviewSettings > 0 && 'your review settings',
    discarded.aiSettings > 0 && 'your AI provider settings',
    discarded.reviewLogTrimmed > 0
      && plural(discarded.reviewLogTrimmed, 'older review log record'),
    discarded.reviewLogDropped > 0
      && plural(discarded.reviewLogDropped, 'damaged review log record'),
  ].filter((part): part is string => typeof part === 'string');

  return parts.join(', ');
}

export function BackupPanel() {
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);

  const readSnapshot = async (): Promise<BackupSnapshot | null> => {
    try {
      return await browser.runtime.sendMessage({
        type: 'export-snapshot',
      }) as BackupSnapshot;
    } catch {
      setFeedback({ kind: 'error', message: 'Could not read your collection.' });
      return null;
    }
  };

  const exportVault = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      const snapshot = await readSnapshot();
      if (!snapshot) return;
      if (snapshot.entries.length === 0) {
        setFeedback({ kind: 'error', message: 'Nothing to export yet.' });
        return;
      }

      const archive = buildZip(buildVaultNotes(snapshot.entries, snapshot.exportedAt));
      if (!archive.ok) {
        setFeedback({
          kind: 'error',
          message: 'Your collection is too large for one archive.',
        });
        return;
      }

      downloadBytes(
        `lexiviet-vault-${formatDate(snapshot.exportedAt)}.zip`, archive.bytes, 'application/zip',
      );
      setFeedback({
        kind: 'success',
        message: `Exported ${entryCount(snapshot.entries.length)}.`,
      });
    } finally {
      setBusy(false);
    }
  };

  const exportBackup = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      const snapshot = await readSnapshot();
      if (!snapshot) return;
      if (snapshot.entries.length === 0) {
        setFeedback({ kind: 'error', message: 'Nothing to export yet.' });
        return;
      }

      // `package.json`'s version, via the manifest, is the extension's only
      // source of truth for its version — never a literal duplicated here.
      const backupDocument = buildBackupDocument(snapshot, browser.runtime.getManifest().version);
      const bytes = new TextEncoder().encode(JSON.stringify(backupDocument));

      downloadBytes(
        `lexiviet-backup-${formatDate(snapshot.exportedAt)}.json`, bytes, 'application/json',
      );
      setFeedback({
        kind: 'success',
        message: `Saved a backup of ${entryCount(snapshot.entries.length)}.`,
      });
    } finally {
      setBusy(false);
    }
  };

  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;

    setFeedback(null);
    setBusy(true);
    try {
      const result = await browser.runtime.sendMessage({
        type: 'restore-backup', text: await file.text(),
      }) as RestoreBackupResult;

      if (!result.ok) {
        setFeedback({ kind: 'error', message: restoreErrorMessage(result.code) });
        return;
      }

      const restored = `Restored ${entryCount(result.entries)}.`;
      setFeedback({
        kind: 'success',
        message: totalDiscarded(result.discarded) === 0
          ? restored
          : `${restored} Discarded ${discardSummary(result.discarded)}.`,
      });
      // A completed replace consumes the acknowledgement: a second destructive
      // restore must be acknowledged again rather than reusing this one.
      setAcknowledged(false);
    } catch {
      setFeedback({ kind: 'error', message: 'Could not restore that file.' });
    } finally {
      setBusy(false);
      // Cleared so choosing the same file again re-triggers the change event.
      input.value = '';
    }
  };

  return (
    <section className="settings-surface" aria-labelledby="backup-heading">
      <h2 id="backup-heading">Export and backup</h2>

      <p className="settings-hint">
        A backup restores your entries, review scheduling, and review history. It
        does not include your API key, or your imported dictionary — keep the
        dictionary file you imported.
      </p>

      <div className="settings-actions">
        <button type="button" disabled={busy} onClick={() => void exportVault()}>
          Export vault (.zip)
        </button>
        <button type="button" disabled={busy} onClick={() => void exportBackup()}>
          Download backup (.json)
        </button>
      </div>

      <p className="settings-hint">
        The vault export is Markdown notes for reading in Obsidian. It is one-way:
        editing those notes does not change your collection.
      </p>

      <h3>Restore from backup</h3>
      <p className="settings-hint">
        Restoring <strong>replaces</strong> your current entries, review
        scheduling, and review history with the file&apos;s contents. Anything not
        in the file is lost. Your API key and imported dictionary are untouched.
      </p>
      <label>
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(event) => setAcknowledged(event.target.checked)}
        />
        I understand this replaces my current collection
      </label>
      <label>
        Backup file
        <input
          type="file"
          accept="application/json,.json"
          disabled={!acknowledged || busy}
          onChange={(event) => void restore(event)}
        />
      </label>

      {feedback && (
        <p
          className={feedback.kind === 'error' ? 'error' : 'success'}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          {feedback.message}
        </p>
      )}
    </section>
  );
}

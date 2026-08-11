import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { BackupPanel } from '../entrypoints/dashboard/BackupPanel';
import type { WordEntry } from '../src/shared/model';

const word = (id: string): WordEntry => ({
  kind: 'word',
  id,
  text: id,
  normalized: id,
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  status: 'inbox',
});

const snapshot = (entries: WordEntry[]) => ({
  entries,
  reviewLog: [],
  reviewSettings: { dailyNewLimit: 20 },
  aiSettings: { provider: 'openai', model: 'gpt-5.6-luna' },
  // The background stamps this, so the panel never calls Date.now().
  exportedAt: 1_754_784_000_000,
});

let created: string[];

beforeEach(() => {
  fakeBrowser.reset();
  created = [];
  // jsdom implements neither object URLs nor navigation, so the download is
  // observed through the URL.createObjectURL call rather than a real file
  // write. `click()` on a `blob:` anchor is stubbed too: jsdom cannot
  // navigate to it and logs "Not implemented: navigation to another
  // Document" for every attempt, which is just noise since the download is
  // already proven by `created` above.
  URL.createObjectURL = vi.fn(() => {
    created.push('blob:url');
    return 'blob:url';
  });
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
  // fake-browser has no in-memory getManifest: it throws unless stubbed. The
  // panel reads the version from here rather than duplicating it as a literal.
  chrome.runtime.getManifest = vi.fn(() => ({ version: '9.9.9' }) as chrome.runtime.Manifest);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function fileInput(): HTMLInputElement {
  const input = document.querySelector('input[type="file"]');
  if (!input) throw new Error('no file input rendered');
  return input as HTMLInputElement;
}

describe('BackupPanel', () => {
  it('states that a backup excludes the key and the dictionary', () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([]));
    render(<BackupPanel />);

    expect(screen.getByText(/does not include your API key/i)).toBeTruthy();
    expect(screen.getByText(/or your imported dictionary/i)).toBeTruthy();
  });

  it('downloads a vault archive built from the snapshot', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([word('a')]));
    render(<BackupPanel />);

    await userEvent.click(screen.getByRole('button', { name: 'Export vault (.zip)' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'export-snapshot' });
    expect(created).toHaveLength(1);
    expect((await screen.findByRole('status')).textContent).toContain('1 entry');
  });

  it('downloads a backup document', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([word('a'), word('b')]));
    render(<BackupPanel />);

    await userEvent.click(screen.getByRole('button', { name: 'Download backup (.json)' }));

    expect(created).toHaveLength(1);
    expect((await screen.findByRole('status')).textContent).toContain('2 entries');
  });

  // package.json's version, reached through the manifest, is the extension's
  // only source of truth: a hardcoded literal here would drift from it on the
  // next version bump without any test noticing.
  it('stamps a downloaded backup document with the manifest version, not a literal', async () => {
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      created.push('blob:url');
      return 'blob:url';
    });
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([word('a')]));
    render(<BackupPanel />);

    await userEvent.click(screen.getByRole('button', { name: 'Download backup (.json)' }));
    await screen.findByRole('status');

    const text = await blobs[0].text();
    expect(JSON.parse(text).appVersion).toBe('9.9.9');
  });

  it('refuses to export an empty collection instead of writing an empty file', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([]));
    render(<BackupPanel />);

    await userEvent.click(screen.getByRole('button', { name: 'Export vault (.zip)' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Nothing to export yet.');
    expect(created).toHaveLength(0);
  });

  it('refuses to save a backup of an empty collection instead of writing an empty file', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([]));
    render(<BackupPanel />);

    await userEvent.click(screen.getByRole('button', { name: 'Download backup (.json)' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Nothing to export yet.');
    expect(created).toHaveLength(0);
  });

  it('ignores a second click on the export button while the first is in flight', async () => {
    // A snapshot read that never resolves keeps the button disabled long
    // enough to observe: the second click lands while `busy` is still true.
    // Every call gets its own resolver, collected rather than overwritten,
    // so a second (unwanted) call can still settle and reveal itself instead
    // of hanging forever and being masked by the first call's result.
    const resolvers: Array<(value: unknown) => void> = [];
    chrome.runtime.sendMessage = vi.fn(() => new Promise((resolve) => {
      resolvers.push(resolve);
    }));
    render(<BackupPanel />);

    const button = screen.getByRole('button', { name: 'Export vault (.zip)' });
    await userEvent.click(button);
    await userEvent.click(button);
    resolvers.forEach((resolve) => resolve(snapshot([word('a')])));
    await screen.findByRole('status');

    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(1);
  });

  // Replace-all destroys data, so the confirmation is a gate rather than a
  // notice: the file input must not be usable until it is acknowledged.
  it('keeps the restore input disabled until the warning is acknowledged', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(snapshot([word('a')]));
    render(<BackupPanel />);

    expect(fileInput().disabled).toBe(true);

    await userEvent.click(screen.getByLabelText(/I understand/i));

    expect(fileInput().disabled).toBe(false);
  });

  // A completed replace already consumed the risk the checkbox gates. Leaving
  // it checked would let a second, equally destructive restore proceed with no
  // fresh acknowledgement.
  it('un-checks the acknowledgement after a restore completes, re-gating the input', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      entries: 3,
      discarded: {
        review: 0, clozes: 0, googleTranslation: 0, aiAnnotation: 0,
        reviewSettings: 0, aiSettings: 0, reviewLogTrimmed: 0, reviewLogDropped: 0,
      },
    });
    render(<BackupPanel />);

    const checkbox = screen.getByLabelText(/I understand/i) as HTMLInputElement;
    await userEvent.click(checkbox);
    await userEvent.upload(
      fileInput(),
      new File(['{}'], 'backup.json', { type: 'application/json' }),
    );
    await screen.findByRole('status');

    expect(checkbox.checked).toBe(false);
    expect(fileInput().disabled).toBe(true);
  });

  it('sends the chosen file text and reports what was restored', async () => {
    // Restore sends exactly one runtime message (`restore-backup`), so this
    // stubs every call the same way rather than assuming a preceding
    // `export-snapshot` call that the panel never makes.
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      entries: 3,
      discarded: {
        review: 0, clozes: 0, googleTranslation: 0, aiAnnotation: 0,
        reviewSettings: 0, aiSettings: 0, reviewLogTrimmed: 0, reviewLogDropped: 0,
      },
    });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{"format":"lexiviet.backup"}'], 'backup.json', { type: 'application/json' }),
    );

    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: 'restore-backup', text: '{"format":"lexiviet.backup"}',
    });
    expect((await screen.findByRole('status')).textContent).toContain('Restored 3 entries');
  });

  it('names what was discarded rather than reporting a clean restore', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      entries: 3,
      discarded: {
        review: 2, clozes: 0, googleTranslation: 0, aiAnnotation: 1,
        reviewSettings: 0, aiSettings: 0, reviewLogTrimmed: 0, reviewLogDropped: 0,
      },
    });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{}'], 'backup.json', { type: 'application/json' }),
    );

    const status = (await screen.findByRole('status')).textContent ?? '';
    expect(status).toContain('Restored 3 entries');
    expect(status).toContain('2 review cards');
    expect(status).toContain('1 AI annotation');
  });

  it('names discarded clozes and translations', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      entries: 3,
      discarded: {
        review: 0, clozes: 4, googleTranslation: 1, aiAnnotation: 0,
        reviewSettings: 0, aiSettings: 0, reviewLogTrimmed: 0, reviewLogDropped: 0,
      },
    });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{}'], 'backup.json', { type: 'application/json' }),
    );

    const status = (await screen.findByRole('status')).textContent ?? '';
    expect(status).toContain('4 clozes');
    expect(status).toContain('1 translation');
  });

  it('names discarded settings', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      entries: 3,
      discarded: {
        review: 0, clozes: 0, googleTranslation: 0, aiAnnotation: 0,
        reviewSettings: 1, aiSettings: 1, reviewLogTrimmed: 0, reviewLogDropped: 0,
      },
    });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{}'], 'backup.json', { type: 'application/json' }),
    );

    const status = (await screen.findByRole('status')).textContent ?? '';
    expect(status).toContain('your review settings');
    expect(status).toContain('your AI provider settings');
  });

  it('pluralises a single discarded review log record', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      entries: 3,
      discarded: {
        review: 0, clozes: 0, googleTranslation: 0, aiAnnotation: 0,
        reviewSettings: 0, aiSettings: 0, reviewLogTrimmed: 1, reviewLogDropped: 0,
      },
    });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{}'], 'backup.json', { type: 'application/json' }),
    );

    const status = (await screen.findByRole('status')).textContent ?? '';
    expect(status).toContain('1 older review log record.');
    expect(status).not.toContain('1 older review log records');
  });

  it('pluralises multiple discarded review log records', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      entries: 3,
      discarded: {
        review: 0, clozes: 0, googleTranslation: 0, aiAnnotation: 0,
        reviewSettings: 0, aiSettings: 0, reviewLogTrimmed: 5, reviewLogDropped: 0,
      },
    });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{}'], 'backup.json', { type: 'application/json' }),
    );

    const status = (await screen.findByRole('status')).textContent ?? '';
    expect(status).toContain('5 older review log records');
  });

  // A malformed review-log record is a discard like any other: the learner
  // must be told, not just the trimmed-for-space kind.
  it('names damaged review log records dropped during parsing', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      entries: 3,
      discarded: {
        review: 0, clozes: 0, googleTranslation: 0, aiAnnotation: 0,
        reviewSettings: 0, aiSettings: 0, reviewLogTrimmed: 0, reviewLogDropped: 1,
      },
    });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{}'], 'backup.json', { type: 'application/json' }),
    );

    const status = (await screen.findByRole('status')).textContent ?? '';
    expect(status).toContain('1 damaged review log record.');
    expect(status).not.toContain('1 damaged review log records');
  });

  it.each([
    ['INVALID_JSON', 'not valid JSON'],
    ['UNSUPPORTED_DOCUMENT', 'not a LexiViet backup'],
    ['INVALID_ENTRY', 'a damaged entry'],
    ['DUPLICATE_ID', 'the same entry twice'],
    ['STORAGE_QUOTA_EXCEEDED', 'Browser storage is full'],
  ])('reports %s in plain words', async (code, expected) => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: false, code });
    render(<BackupPanel />);

    await userEvent.click(screen.getByLabelText(/I understand/i));
    await userEvent.upload(
      fileInput(),
      new File(['{}'], 'backup.json', { type: 'application/json' }),
    );

    expect((await screen.findByRole('alert')).textContent).toContain(expected);
  });

  it('reports a snapshot read failure without crashing', async () => {
    chrome.runtime.sendMessage = vi.fn().mockRejectedValue(new Error('closed'));
    render(<BackupPanel />);

    await userEvent.click(screen.getByRole('button', { name: 'Export vault (.zip)' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Could not read your collection.');
  });
});

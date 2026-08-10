import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Mechanical enforcement of Phase 4's two invariants:
 *
 * - `src/lib/net.ts` is the only module that calls `fetch`.
 * - `src/lib/entry-store.ts` is the only module that reads or writes
 *   `chrome.storage.local` / `browser.storage.local`.
 *
 * Both invariants currently hold but were only documented, with nothing to
 * stop a future contributor from adding a stray `fetch` or a direct storage
 * access elsewhere. There is no linter in this repo, so this test is the
 * only mechanical guard.
 */

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const scannedRoots = ['src', 'entrypoints'];
const excludedDirs = new Set(['node_modules', '.wxt', 'dist', '.output']);
const sourceFilePattern = /\.tsx?$/;

const fetchAllowlist = new Set(['src/lib/net.ts']);
const storageLocalAllowlist = new Set(['src/lib/entry-store.ts']);

/**
 * Phase 5's three builders are pure by design: bytes in, bytes out. Keeping the
 * browser API out of them is what lets them be tested with byte assertions and
 * no mocks, so it is asserted rather than trusted.
 */
const pureBuilders = ['src/lib/zip.ts', 'src/lib/vault-export.ts', 'src/lib/backup.ts'];

/**
 * The export time is stamped in `entry-store.ts` and travels on the snapshot,
 * so the export surface has no reason to read the clock. Left unasserted, a
 * `Date.now()` for a filename would quietly reintroduce the thing the
 * background-only clock rule exists to prevent.
 */
const clocklessExportFiles = [
  ...pureBuilders,
  'entrypoints/dashboard/BackupPanel.tsx',
  'entrypoints/dashboard/download.ts',
];

function collectSourceFiles(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (excludedDirs.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      collectSourceFiles(full, files);
    } else if (sourceFilePattern.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

function allSourceFiles(): string[] {
  return scannedRoots.flatMap((root) => collectSourceFiles(join(projectRoot, root)));
}

function toRelativePath(absolutePath: string): string {
  return relative(projectRoot, absolutePath).split('\\').join('/');
}

function offendersFor(pattern: RegExp, allowlist: Set<string>): string[] {
  const offenders: string[] = [];
  for (const file of allSourceFiles()) {
    const relativePath = toRelativePath(file);
    if (allowlist.has(relativePath)) continue;
    if (pattern.test(readFileSync(file, 'utf8'))) offenders.push(relativePath);
  }
  return offenders;
}

describe('architecture boundaries', () => {
  it('calls fetch(...) only from src/lib/net.ts', () => {
    const offenders = offendersFor(/\bfetch\s*\(/, fetchAllowlist);

    expect(
      offenders,
      `fetch( found outside src/lib/net.ts in: ${offenders.join(', ') || '(none)'}`,
    ).toEqual([]);
  });

  it('accesses chrome.storage.local / browser.storage.local only from src/lib/entry-store.ts', () => {
    const offenders = offendersFor(/\b(?:chrome|browser)\.storage\.local\b/, storageLocalAllowlist);

    expect(
      offenders,
      `storage.local access found outside src/lib/entry-store.ts in: ${offenders.join(', ') || '(none)'}`,
    ).toEqual([]);
  });

  it('keeps the export and backup builders free of any browser API', () => {
    const offenders = pureBuilders.filter((relativePath) => {
      const source = readFileSync(join(projectRoot, relativePath), 'utf8');
      return /from 'wxt\/browser'/.test(source) || /\b(?:chrome|browser)\./.test(source);
    });

    expect(
      offenders,
      `browser API found in pure builders: ${offenders.join(', ') || '(none)'}`,
    ).toEqual([]);
  });

  it('reads no clock anywhere in the export and backup surface', () => {
    const offenders = clocklessExportFiles.filter((relativePath) =>
      /Date\.now\(\)/.test(readFileSync(join(projectRoot, relativePath), 'utf8')),
    );

    expect(
      offenders,
      `Date.now() found outside background-side code in: ${offenders.join(', ') || '(none)'}`,
    ).toEqual([]);
  });
});

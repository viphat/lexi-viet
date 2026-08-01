import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const iconDir = resolve(root, 'public/icon');
const source = resolve(iconDir, 'lexiviet.svg');

if (process.platform !== 'darwin') {
  throw new Error('generate:icon requires macOS /usr/bin/qlmanage. Commit the generated PNG files.');
}

mkdirSync(iconDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const temporaryOutput = mkdtempSync(resolve(tmpdir(), 'lexiviet-icon-'));
  try {
    execFileSync('/usr/bin/qlmanage', [
      '-t', '-s', String(size), '-o', temporaryOutput, source,
    ], { stdio: 'inherit' });
    renameSync(
      resolve(temporaryOutput, 'lexiviet.svg.png'),
      resolve(iconDir, `${size}.png`),
    );
  } finally {
    rmSync(temporaryOutput, { force: true, recursive: true });
  }
}

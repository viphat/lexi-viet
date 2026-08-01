import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const iconDir = resolve(root, 'public/icon');
const source = resolve(iconDir, 'lexiviet.svg');
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

if (process.platform !== 'darwin') {
  throw new Error('generate:icon requires macOS Chrome and /usr/bin/sips. Commit the generated PNG files.');
}

mkdirSync(iconDir, { recursive: true });
const temporaryOutput = mkdtempSync(resolve(tmpdir(), 'lexiviet-icon-'));
const rendered = resolve(temporaryOutput, '128.png');
const page = resolve(temporaryOutput, 'icon.html');
try {
  writeFileSync(page, `<!doctype html><style>
    html,body{width:128px;height:128px;margin:0;overflow:hidden;background:transparent}
    img{display:block;width:128px;height:128px}
  </style><img src="${pathToFileURL(source).href}" alt="">`);

  execFileSync(chrome, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--allow-file-access-from-files',
    '--default-background-color=00000000', '--window-size=128,128',
    `--screenshot=${rendered}`, pathToFileURL(page).href,
  ], { stdio: 'inherit' });

  for (const size of [16, 32, 48, 128]) {
    execFileSync('/usr/bin/sips', [
      '-s', 'format', 'png', '-Z', String(size), rendered,
      '--out', resolve(iconDir, `${size}.png`),
    ], { stdio: 'inherit' });
  }
} finally {
  rmSync(temporaryOutput, { force: true, recursive: true });
}

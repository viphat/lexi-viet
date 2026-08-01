# Horizon Book Application Icon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give LexiViet one durable Horizon Book icon set for Chrome, dashboard and popup browser tabs, and the two learner-facing headers.

**Architecture:** Keep `public/icon/lexiviet.svg` as the hand-authored source of truth, and commit its four browser-ready PNG derivatives. WXT's manifest declares the same paths for package identity and the toolbar action; HTML and React reuse the 32-pixel file locally, with no data-flow or permission change.

**Tech Stack:** WXT, React 19, TypeScript, Vitest, installed macOS Google Chrome and `sips` for the one-time icon rasterization.

## Global Constraints

- Keep `entry.text`, capture, review, storage, dictionary, translation, AI, and network behavior unchanged.
- Do not change the required permissions, optional host permissions, commands, or context-menu titles.
- Add no runtime or development dependency; the generator uses installed macOS Google Chrome to screenshot a transparent local HTML wrapper around the SVG, and `/usr/bin/sips` for PNG resizing.
- Keep all visible strings in English and retain the existing `banner`, heading, tab, group, status, and alert semantics.
- The mark is decorative when next to the visible `LexiViet` wordmark: use `alt=""`, never an `aria-label`.
- Context-menu entries receive no new per-item icon because Chrome's `contextMenus` API does not support one.
- Before handoff, run `npm run typecheck`, `npm run test:run`, and `npm run build`.

---

### Task 1: Declare the Chrome package and toolbar icon contract

**Files:**
- Modify: `tests/config.test.ts:4-18`
- Modify: `wxt.config.ts:5-24`

**Interfaces:**
- Consumes: WXT manifest `icons` and `action.default_icon`, both typed as `{ [size: number]: string }`.
- Produces: package and toolbar declarations for `icon/16.png`, `icon/32.png`, `icon/48.png`, and `icon/128.png`.

- [ ] **Step 1: Write the failing configuration test**

Add this test beside the required-permission test. It catches a missing size or a toolbar icon that drifts from the extension package icon.

```ts
it('declares the Horizon Book icon set for the package and toolbar action', () => {
  const iconSet = {
    16: 'icon/16.png',
    32: 'icon/32.png',
    48: 'icon/48.png',
    128: 'icon/128.png',
  };

  expect(config.manifest?.icons).toEqual(iconSet);
  expect(config.manifest?.action?.default_icon).toEqual(iconSet);
});
```

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `npm run test:run -- tests/config.test.ts`

Expected: FAIL because `manifest.icons` and `manifest.action` are undefined.

- [ ] **Step 3: Add the exact WXT icon mappings**

Insert the following fields in `manifest`, next to `description`, without changing any existing field:

```ts
icons: {
  16: 'icon/16.png',
  32: 'icon/32.png',
  48: 'icon/48.png',
  128: 'icon/128.png',
},
action: {
  default_icon: {
    16: 'icon/16.png',
    32: 'icon/32.png',
    48: 'icon/48.png',
    128: 'icon/128.png',
  },
},
```

- [ ] **Step 4: Run the focused test to verify it passes**

Run: `npm run test:run -- tests/config.test.ts`

Expected: PASS, including all existing permission and optional-host checks.

- [ ] **Step 5: Commit the manifest contract**

```bash
git add wxt.config.ts tests/config.test.ts
git commit -m "feat: declare Horizon Book extension icons"
```

### Task 2: Create and verify the editable icon source and PNG derivatives

**Files:**
- Create: `public/icon/lexiviet.svg`
- Create: `public/icon/16.png`
- Create: `public/icon/32.png`
- Create: `public/icon/48.png`
- Create: `public/icon/128.png`
- Create: `scripts/generate-icon.mjs`
- Modify: `package.json:6-13`
- Create: `tests/icon-assets.test.ts`

**Interfaces:**
- Consumes: `public/icon/lexiviet.svg`, a 96-by-96 viewBox source.
- Produces: square PNGs at exactly 16, 32, 48, and 128 pixels at the manifest paths from Task 1.
- Consumes: `npm run generate:icon`.
- Produces: reproducible transparent PNG outputs through installed macOS Google Chrome and `/usr/bin/sips`, without an npm package.

- [ ] **Step 1: Write the failing asset test**

Create `tests/icon-assets.test.ts`. It catches a deleted or wrongly sized manifest asset by inspecting the actual PNG header, not a filename alone.

```ts
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const pngSignature = '89504e470d0a1a0a';

async function dimensions(relativePath: string) {
  const bytes = await readFile(resolve(root, relativePath));
  expect(bytes.subarray(0, 8).toString('hex')).toBe(pngSignature);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('Horizon Book icon assets', () => {
  it.each([16, 32, 48, 128])('ships a %ipx square PNG', async (size) => {
    await expect(readFile(resolve(root, 'public/icon/lexiviet.svg'), 'utf8')).resolves.toContain('<svg');
    await expect(dimensions(`public/icon/${size}.png`)).resolves.toEqual({ width: size, height: size });
  });
});
```

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `npm run test:run -- tests/icon-assets.test.ts`

Expected: FAIL with `ENOENT` for the missing `public/icon/lexiviet.svg`.

- [ ] **Step 3: Create the SVG source and repeatable generator**

Create a 96-by-96 SVG with a `#1478c5` rounded-square background, white 14-pixel-radius rising sun at `(48, 34)`, a white open-book path, and two `#45afe1` rounded page-detail strokes. Keep it text-free and self-contained.

Create `scripts/generate-icon.mjs` using this structure so a developer can regenerate every committed derivative on macOS:

```js
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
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
```

Add this npm script:

```json
"generate:icon": "node scripts/generate-icon.mjs"
```

- [ ] **Step 4: Generate the PNGs and verify the focused test passes**

Run: `npm run generate:icon`

Run: `npm run test:run -- tests/icon-assets.test.ts`

Expected: PASS for all four hand-checked dimensions.

- [ ] **Step 5: Commit the source, generator, and browser-ready assets**

```bash
git add package.json scripts/generate-icon.mjs public/icon tests/icon-assets.test.ts
git commit -m "feat: add Horizon Book icon assets"
```

### Task 3: Reuse the local mark in headers and browser tabs

**Files:**
- Modify: `entrypoints/dashboard/index.html:3-8`
- Modify: `entrypoints/popup/index.html:3-8`
- Modify: `entrypoints/dashboard/App.tsx:57-64`
- Modify: `entrypoints/popup/App.tsx:45-48`
- Modify: `entrypoints/dashboard/style.css:8-38`
- Modify: `entrypoints/popup/style.css:7-15`
- Modify: `tests/dashboard.test.tsx`
- Modify: `tests/popup.test.tsx:12-21`
- Modify: `tests/icon-assets.test.ts`

**Interfaces:**
- Consumes: `/icon/32.png`, emitted by WXT from `public/icon/32.png`.
- Produces: a decorative `img` inside each existing `h1` and a matching favicon in both extension HTML documents.

- [ ] **Step 1: Write the failing header and favicon tests**

Add this test to both dashboard and popup component suites. It catches an omitted or non-decorative mark while preserving the existing visible wordmark.

```ts
it('shows the decorative Horizon Book mark beside the LexiViet wordmark', () => {
  render(<PopupApp />);

  const heading = screen.getByRole('heading', { name: 'LexiViet' });
  const mark = heading.querySelector('img');
  expect(mark?.getAttribute('src')).toBe('/icon/32.png');
  expect(mark?.getAttribute('alt')).toBe('');
});
```

In `tests/icon-assets.test.ts`, add a test that loads the two HTML files and expects each to contain this exact favicon element:

```html
<link rel="icon" type="image/png" href="/icon/32.png" />
```

- [ ] **Step 2: Run the focused tests to verify they fail**

Run: `npm run test:run -- tests/dashboard.test.tsx tests/popup.test.tsx tests/icon-assets.test.ts`

Expected: FAIL because the two headings have no image and neither HTML document declares the favicon.

- [ ] **Step 3: Add the decorative markup and favicon declarations**

Place this inside each existing `h1`, before its `LexiViet` text:

```tsx
<img className="brand-mark" src="/icon/32.png" alt="" width={32} height={32} />
```

Add `className="brand-lockup"` to each existing `h1`. Add the favicon `<link>` above the title in both document heads. Do not move either `header`, change its name, or add an `aria-label` to the image.

Add focused CSS for the lockup:

```css
.brand-lockup { align-items: center; display: inline-flex; gap: .55rem; }
.brand-mark { display: block; flex: 0 0 auto; }
.dashboard-hero .brand-mark { width: 2rem; height: 2rem; }
.popup-hero .brand-mark { width: 1.5rem; height: 1.5rem; }
```

Keep the current typography rules for the `h1` and avoid a new interactive target.

- [ ] **Step 4: Run the focused tests to verify they pass**

Run: `npm run test:run -- tests/dashboard.test.tsx tests/popup.test.tsx tests/icon-assets.test.ts`

Expected: PASS, including the existing capture banner and dashboard behavior tests.

- [ ] **Step 5: Commit the header and favicon integration**

```bash
git add entrypoints/dashboard entrypoints/popup tests/dashboard.test.tsx tests/popup.test.tsx tests/icon-assets.test.ts
git commit -m "feat: show Horizon Book throughout LexiViet"
```

### Task 4: Verify the emitted extension package and full regression suite

**Files:**
- Verify: `.output/chrome-mv3/manifest.json`
- Verify: `.output/chrome-mv3/icon/16.png`
- Verify: `.output/chrome-mv3/icon/32.png`
- Verify: `.output/chrome-mv3/icon/48.png`
- Verify: `.output/chrome-mv3/icon/128.png`

**Interfaces:**
- Consumes: the committed manifest, assets, and UI integration from Tasks 1–3.
- Produces: evidence that Chrome's installable output references files that the production build emitted.

- [ ] **Step 1: Type-check the completed integration**

Run: `npm run typecheck`

Expected: PASS with no TypeScript diagnostics.

- [ ] **Step 2: Run the complete test suite**

Run: `npm run test:run`

Expected: PASS with the new icon-contract, asset, favicon, and header coverage plus all existing tests.

- [ ] **Step 3: Build the production extension**

Run: `npm run build`

Expected: PASS and create `.output/chrome-mv3/manifest.json`.

- [ ] **Step 4: Inspect the emitted manifest and assets**

Run:

```bash
node -e "const fs=require('node:fs'); const manifest=JSON.parse(fs.readFileSync('.output/chrome-mv3/manifest.json','utf8')); const icons=[16,32,48,128]; console.log(JSON.stringify({icons:manifest.icons,action:manifest.action.default_icon,files:icons.map((size)=>fs.existsSync('.output/chrome-mv3/icon/'+size+'.png'))},null,2));"
```

Expected: both mappings list `icon/16.png`, `icon/32.png`, `icon/48.png`, and `icon/128.png`, and every `files` value is `true`.

- [ ] **Step 5: Review the final diff and staged state**

Run: `git diff master...HEAD --check`

Run: `git status --short`

Expected: no whitespace errors and no generated `.output/` files staged.

Expected: Tasks 1–3 already contain focused commits; no generated `.output/`
files are staged and the only remaining change, if any, is an intentional
documentation correction.

## Plan self-review

- **Spec coverage:** Task 1 covers package and toolbar declarations; Task 2 covers an editable source, all four derived PNGs, and their dimensional contract; Task 3 covers both favicons and product-header lockups; Task 4 validates the emitted Chrome package and all required repository checks. Context-menu constraints and no-behavior-change requirements are global constraints.
- **Placeholder scan:** No task contains a deferred or unspecified implementation step; each modification has an exact path, test expectation, command, and intended result.
- **Type consistency:** Every manifest and UI consumer uses the same four `icon/<size>.png` paths, while header and favicon consumers use `/icon/32.png` from the public root.

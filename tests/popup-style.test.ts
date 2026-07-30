import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * A Chrome extension popup has no externally imposed viewport: Chrome sizes the
 * popup window to fit the document, so the viewport width the popup's own media
 * queries evaluate against is the width the popup's CSS asks for.
 *
 * That makes `body { min-width: <W> }` the only thing standing between the
 * popup and collapsing to its min-content width, and it makes any
 * `@media (max-width: N)` block with `N >= W` self-defeating: the popup asks to
 * be W wide, W is inside the breakpoint's range, so the breakpoint fires and
 * cancels the very minimum that put it there. Measured in Chrome, that left the
 * popup ~145px wide with its 288px of content clipped at the window edge.
 *
 * This guards the invariant mechanically, since there is no linter here and
 * jsdom does not lay out CSS.
 */

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const stylesheet = join(projectRoot, 'entrypoints/popup/style.css');

const ROOT_FONT_SIZE_PX = 16;

function toPx(value: string): number {
  const match = /^([\d.]+)(px|rem|em)$/.exec(value.trim());
  if (!match) throw new Error(`unsupported length: ${value}`);
  const amount = Number(match[1]);
  return match[2] === 'px' ? amount : amount * ROOT_FONT_SIZE_PX;
}

/** Strips every `@media` block, leaving the unconditional rules. */
function baseRules(css: string): string {
  return css.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
}

function bodyMinWidthPx(css: string): number {
  const bodyRules = [...css.matchAll(/(?:^|[},])\s*body\s*\{([^}]*)\}/g)];
  const declarations = bodyRules.flatMap((rule) => [
    ...rule[1].matchAll(/min-width\s*:\s*([^;]+)/g),
  ]);
  const last = declarations.at(-1);
  if (!last) throw new Error('no body min-width declaration found');
  return toPx(last[1]);
}

/** Each `@media (max-width: N)` block paired with its N in px. */
function maxWidthBlocks(css: string): { maxWidthPx: number; body: string }[] {
  const blocks = [...css.matchAll(
    /@media\s*\(\s*max-width\s*:\s*([^)]+)\)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g,
  )];
  return blocks.map((block) => ({ maxWidthPx: toPx(block[1]), body: block[2] }));
}

describe('popup stylesheet', () => {
  const css = readFileSync(stylesheet, 'utf8');

  it('guarantees a minimum popup width unconditionally', () => {
    expect(bodyMinWidthPx(baseRules(css))).toBeGreaterThanOrEqual(280);
  });

  it('has no max-width breakpoint that cancels that minimum', () => {
    const minWidth = bodyMinWidthPx(baseRules(css));

    const selfDefeating = maxWidthBlocks(css)
      .filter((block) => block.maxWidthPx >= minWidth)
      .filter((block) => /body\s*\{[^}]*min-width/.test(block.body))
      .map((block) => `@media (max-width: ${block.maxWidthPx}px)`);

    expect(
      selfDefeating,
      `these breakpoints fire at the popup's own ${minWidth}px width and reset body min-width, `
        + `collapsing the popup: ${selfDefeating.join(', ') || '(none)'}`,
    ).toEqual([]);
  });
});

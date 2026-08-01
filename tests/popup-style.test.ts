import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const popupStyles = readFileSync(join(projectRoot, 'entrypoints/popup/style.css'), 'utf8');

describe('popup sizing styles', () => {
  it('does not cancel the popup minimum width in a narrow viewport query', () => {
    expect(popupStyles).toContain('body { min-width: 18rem; }');
    expect(popupStyles).not.toContain('body { min-width: 0; }');
  });
});

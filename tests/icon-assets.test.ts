import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const pngSignature = '89504e470d0a1a0a';

async function dimensions(relativePath: string) {
  const bytes = await readFile(resolve(root, relativePath));
  expect(bytes.subarray(0, 8).toString('hex')).toBe(pngSignature);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('Horizon Book icon assets', () => {
  it.each([16, 32, 48, 128])('ships a %ipx square PNG', async (size) => {
    await expect(readFile(resolve(root, 'public/icon/lexiviet.svg'), 'utf8')).resolves.toContain('<svg');
    await expect(dimensions(`public/icon/${size}.png`)).resolves.toEqual({
      width: size,
      height: size,
    });
  });

  it.each([
    'entrypoints/dashboard/index.html',
    'entrypoints/popup/index.html',
  ])('uses the 32px icon as the favicon in %s', async (relativePath) => {
    const html = await readFile(resolve(root, relativePath), 'utf8');
    expect(html).toContain('<link rel="icon" type="image/png" href="/icon/32.png" />');
  });
});

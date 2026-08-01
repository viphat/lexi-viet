import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const pngSignature = '89504e470d0a1a0a';

async function dimensions(relativePath: string) {
  const bytes = await readFile(resolve(root, relativePath));
  expect(bytes.subarray(0, 8).toString('hex')).toBe(pngSignature);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

async function topLeftAlpha(relativePath: string) {
  const bytes = await readFile(resolve(root, relativePath));
  expect(bytes[25]).toBe(6);

  const chunks: Buffer[] = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') chunks.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }

  return inflateSync(Buffer.concat(chunks))[4];
}

describe('Horizon Book icon assets', () => {
  it.each([16, 32, 48, 128])('ships a %ipx square PNG', async (size) => {
    await expect(readFile(resolve(root, 'public/icon/lexiviet.svg'), 'utf8')).resolves.toContain('<svg');
    await expect(dimensions(`public/icon/${size}.png`)).resolves.toEqual({
      width: size,
      height: size,
    });
  });

  it.each([16, 32, 48, 128])('keeps the %ipx icon canvas transparent', async (size) => {
    await expect(topLeftAlpha(`public/icon/${size}.png`)).resolves.toBe(0);
  });

  it.each([
    'entrypoints/dashboard/index.html',
    'entrypoints/popup/index.html',
  ])('uses the 32px icon as the favicon in %s', async (relativePath) => {
    const html = await readFile(resolve(root, relativePath), 'utf8');
    expect(html).toContain('<link rel="icon" type="image/png" href="/icon/32.png" />');
  });
});

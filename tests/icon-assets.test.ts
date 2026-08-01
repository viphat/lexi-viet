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

function paeth(left: number, up: number, upLeft: number) {
  const prediction = left + up - upLeft;
  const leftDistance = Math.abs(prediction - left);
  const upDistance = Math.abs(prediction - up);
  const upLeftDistance = Math.abs(prediction - upLeft);
  return leftDistance <= upDistance && leftDistance <= upLeftDistance
    ? left
    : upDistance <= upLeftDistance ? up : upLeft;
}

async function alphaSummary(relativePath: string) {
  const bytes = await readFile(resolve(root, relativePath));
  expect(bytes[25]).toBe(6);

  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const chunks: Buffer[] = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') chunks.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }

  const inflated = inflateSync(Buffer.concat(chunks));
  const pixels = Buffer.alloc(width * height * 4);
  let input = 0;
  for (let row = 0; row < height; row += 1) {
    const filter = inflated[input++];
    for (let column = 0; column < width * 4; column += 1) {
      const raw = inflated[input++];
      const left = column >= 4 ? pixels[row * width * 4 + column - 4] : 0;
      const up = row > 0 ? pixels[(row - 1) * width * 4 + column] : 0;
      const upLeft = row > 0 && column >= 4
        ? pixels[(row - 1) * width * 4 + column - 4]
        : 0;
      const adjustment = filter === 1 ? left
        : filter === 2 ? up
          : filter === 3 ? Math.floor((left + up) / 2)
            : filter === 4 ? paeth(left, up, upLeft)
              : 0;
      pixels[row * width * 4 + column] = (raw + adjustment) & 0xff;
    }
  }

  let visiblePixels = 0;
  for (let offset = 3; offset < pixels.length; offset += 4) {
    if (pixels[offset] > 0) visiblePixels += 1;
  }
  return { topLeftAlpha: pixels[3], visiblePixels };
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
    await expect(alphaSummary(`public/icon/${size}.png`)).resolves.toMatchObject({ topLeftAlpha: 0 });
  });

  it.each([16, 32, 48, 128])('keeps the %ipx icon artwork visible', async (size) => {
    await expect(alphaSummary(`public/icon/${size}.png`)).resolves.toMatchObject({
      visiblePixels: expect.any(Number),
    });
    expect((await alphaSummary(`public/icon/${size}.png`)).visiblePixels).toBeGreaterThan(0);
  });

  it.each([
    'entrypoints/dashboard/index.html',
    'entrypoints/popup/index.html',
  ])('uses the 32px icon as the favicon in %s', async (relativePath) => {
    const html = await readFile(resolve(root, relativePath), 'utf8');
    expect(html).toContain('<link rel="icon" type="image/png" href="/icon/32.png" />');
  });
});

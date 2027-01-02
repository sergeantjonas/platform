// Draws the letters of `src/icon.ts` with Chrome, as the PNGs in `icons/` that the command
// puts colours in. Run it after a change to a letter, and commit what it writes. Another
// version of Chrome can draw an edge a little differently, which is no reason to run it.

// For the function that runs in the page.
/// <reference lib="dom" />

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium, type Page } from '@playwright/test';
import { chunk, drawSvg, LETTERS, paletteChunk, SIGNS } from '../src/icon.ts';

const SIZE = 180;
const GREYS = { square: '#000000', letter: '#ffffff' };

/** How light each pixel is, from 0 to 255. */
async function draw(page: Page, sign: string): Promise<number[]> {
  // A phone rounds the corners itself.
  const svg = drawSvg(sign, GREYS, 0);
  await page.setContent(`<style>body { margin: 0 } svg { display: block }</style>${svg}`);
  const picture = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ({ picture, size }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${picture}`;
      await image.decode();
      const canvas = new OffscreenCanvas(size, size).getContext('2d');
      if (canvas === null) throw new Error('Chrome gives no canvas.');
      canvas.drawImage(image, 0, 0);
      return [...canvas.getImageData(0, 0, size, size).data].filter((_, place) => place % 4 === 0);
    },
    { picture, size: SIZE },
  );
}

/** 16 greys, so two pixels in a byte, and a byte before each row that says "as it is". */
function toPng(pixels: number[]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header.writeUInt8(4, 8); // bits for a pixel
  header.writeUInt8(3, 9); // each is a place in the palette
  const row = 1 + SIZE / 2;
  const rows = Buffer.alloc(row * SIZE);
  for (const [place, light] of pixels.entries()) {
    const x = place % SIZE;
    const at = Math.floor(place / SIZE) * row + 1 + Math.floor(x / 2);
    rows[at] = (rows[at] ?? 0) | (Math.round(light / 17) << (x % 2 === 0 ? 4 : 0));
  }
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header),
    paletteChunk(GREYS),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
  const drawn: [string, Buffer][] = [];
  for (const sign of Object.keys(SIGNS)) drawn.push([sign, toPng(await draw(page, sign))]);
  // Only now, so that the old ones stay when Chrome fails.
  rmSync(LETTERS, { recursive: true, force: true });
  mkdirSync(LETTERS);
  for (const [sign, png] of drawn) writeFileSync(join(LETTERS, `${sign}.png`), png);
} finally {
  await browser.close();
}

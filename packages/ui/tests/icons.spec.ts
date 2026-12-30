// The icons of Lucide, which the build joins into one string each.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { lucide, nameOf, type Shapes } from '../scripts/icons.ts';
import * as icons from '../src/icons.ts';
import { folderOfProject } from './project.ts';

/** The most that a good icon differs is 7. A dot that is gone is more than this. */
const MOST = 16;

const strings: Record<string, string> = icons;

/**
 * As Lucide draws it. Without the fill that 28 icons have in a dot: ours have no fill, and
 * the line covers the dot.
 */
const original = (shapes: Shapes) =>
  shapes
    .map(([tag, values]) => {
      const kept = Object.entries(values).filter(([name]) => name !== 'fill');
      return `<${tag} ${kept.map(([name, value]) => `${name}="${value}"`).join(' ')}/>`;
    })
    .join('');

interface Pair {
  name: string;
  theirs: string;
  ours: string;
}

/**
 * Draws both at 96 by 96, and gives back how many pixels differ by more than half. All
 * icons are in one large image, because an image for each takes ten seconds.
 */
const compare = (page: Page, pairs: Pair[]) =>
  page.evaluate(async (pairs) => {
    const size = 96;
    const columns = 48;
    const canvas = document.createElement('canvas');
    canvas.width = columns * size;
    canvas.height = Math.ceil(pairs.length / columns) * size;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser has no canvas.');
    const place = (at: number) => [(at % columns) * size, Math.floor(at / columns) * size] as const;

    const draw = async (drawings: string[]) => {
      const icons = drawings.map((drawing, at) => {
        const [x, y] = place(at);
        return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24">${drawing}</svg>`;
      });
      const image = new Image();
      image.src = `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icons.join('')}</svg>`,
      )}`;
      await image.decode();
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0);
      return pairs.map((_, at) => context.getImageData(...place(at), size, size).data);
    };
    const theirs = await draw(pairs.map((pair) => pair.theirs));
    const ours = await draw(pairs.map((pair) => pair.ours));

    return pairs.map(({ name }, at) => {
      const [a = [], b = []] = [theirs[at], ours[at]];
      let [ink, pixels] = [0, 0];
      // The last of the four values of a pixel is how much ink it has.
      for (let i = 3; i < a.length; i += 4) {
        if ((a[i] ?? 0) > 128) ink++;
        if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > 128) pixels++;
      }
      return { name, ink, pixels };
    });
  }, pairs);

test('every icon looks as Lucide draws it', async ({ page }) => {
  const pairs = Object.entries(lucide).map(([icon, shapes]) => ({
    name: nameOf(icon),
    theirs: original(shapes),
    ours: `<path d="${strings[nameOf(icon)]}"/>`,
  }));
  expect(pairs.length).toBeGreaterThan(2000);
  expect(Object.keys(strings).sort()).toEqual(pairs.map(({ name }) => name).sort());

  const differences = await compare(page, pairs);
  // Else two empty images would be the same too.
  expect(differences.filter(({ ink }) => ink === 0)).toEqual([]);
  expect(differences.filter(({ pixels }) => pixels > MOST)).toEqual([]);
});

test('finds an icon that lost a dot', async ({ page }) => {
  const shapes = lucide.palette ?? [];
  const dot = shapes.findIndex(([tag]) => tag === 'circle');
  expect(dot).toBeGreaterThan(-1);
  const [found] = await compare(page, [
    { name: 'palette', theirs: original(shapes), ours: original(shapes.toSpliced(dot, 1)) },
  ]);
  expect(found?.pixels).toBeGreaterThan(MOST);
});

test('a server without React can load the icons', () => {
  const code = readFileSync(join(import.meta.dirname, '../dist/icons.js'), 'utf8');
  expect(code).toContain('export const sunIcon = ');
  expect(code).not.toMatch(/\bimport\b/);
});

test('an app names the licenses of all that is in its page', () => {
  const licenses = readFileSync(join(folderOfProject(), 'builds/platform/licenses.txt'), 'utf8');
  for (const text of ['react-dom', '@vyoh/ui', 'Lucide Icons and Contributors', 'Cole Bemis']) {
    expect(licenses).toContain(text);
  }
  const fonts = readdirSync(join(import.meta.dirname, '../looks/fonts')).filter((file) =>
    file.endsWith('.woff2'),
  );
  expect(licenses.match(/SIL OPEN FONT LICENSE Version 1\.1/g)).toHaveLength(fonts.length);
});

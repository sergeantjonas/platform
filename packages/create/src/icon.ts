import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { crc32 } from 'node:zlib';
import { type ParseError, parse } from 'jsonc-parser';
import { mistakesIn, PROJECT_FILE } from '../../platform/src/lib/project-file.ts';
import { MANIFEST } from './looks.ts';

const SVG = 'public/favicon.svg';
const PNG = 'public/apple-touch-icon.png';
/** Each letter in greys, 180 px wide. `scripts/draw-letters.ts` made them. */
export const LETTERS = join(dirname(MANIFEST), 'icons');

/** What a name can start with, as lines of 4 on a field of 32: 2 pixels wide in a tab. */
export const SIGNS: Record<string, string> = {
  a: 'M10 26V14a6 6 0 0 1 12 0v12M10 18h12',
  b: 'M10 8h7.5a4 4 0 0 1 0 8H10h8a4 4 0 0 1 0 8h-8z',
  c: 'M22 14a6 6 0 0 0-12 0v4a6 6 0 0 0 12 0',
  d: 'M10 8h5a7 7 0 0 1 7 7v2a7 7 0 0 1-7 7h-5z',
  e: 'M23 8H10v16h13M10 16h12',
  f: 'M23 8H10v18M10 16h12',
  g: 'M22 14a6 6 0 0 0-12 0v4a6 6 0 0 0 12 0v-1h-6',
  h: 'M10 6v20M22 6v20M10 16h12',
  i: 'M16 8v16M10 8h12M10 24h12',
  j: 'M21 6v12a5.5 6 0 0 1-11 0',
  k: 'M10 6v20M23 7 12 16l11 9',
  l: 'M10 6v18h13',
  m: 'M8 26V9l8 9 8-9v17',
  n: 'M10 26V9l12 14V6',
  o: 'M10 14a6 6 0 0 1 12 0v4a6 6 0 0 1-12 0z',
  p: 'M10 26V8h7a5 5 0 0 1 0 10h-7',
  q: 'M10 14a6 6 0 0 1 12 0v4a6 6 0 0 1-12 0zM17 19l7 7',
  r: 'M10 26V8h7.5a4.5 4.5 0 0 1 0 9H10M16 17l6.5 9',
  s: 'M22 12a4 4 0 0 0-4-4h-4a4 4 0 0 0 0 8h4a4 4 0 0 1 0 8h-4a4 4 0 0 1-4-4',
  t: 'M8 8h16M16 8v18',
  u: 'M10 6v12a6 6 0 0 0 12 0V6',
  v: 'M9 6l7 18 7-18',
  w: 'M7 6l4 18 5-13 5 13 4-18',
  x: 'M9 6l14 20M23 6 9 26',
  y: 'M9 6l7 11 7-11M16 17v9',
  z: 'M9 8h13L10 24h13',
  0: 'M10 14a6 6 0 0 1 12 0v4a6 6 0 0 1-12 0zM16 14v4',
  1: 'M10 11l6-3v18M10 24h12',
  2: 'M10 13a6 5 0 0 1 12 0c0 4-11 6-11 11h13',
  3: 'M9 8h12l-6 7h1a5 4.5 0 0 1 0 9h-2a5 5 0 0 1-5-3',
  4: 'M20 26V8L9 20h16',
  5: 'M22 8H11v7h6a4.5 4.5 0 0 1 0 9h-7',
  6: 'M20 7c-6 2-10 6-10 11a6 6 0 1 0 6-6c-3 0-6 3-6 6',
  7: 'M9 8h13l-8 18',
  8: 'M16 8a4.5 4 0 0 0 0 8a4.5 4 0 0 0 0-8M16 16a5.5 4 0 0 0 0 8a5.5 4 0 0 0 0-8',
  9: 'M12 25c6-2 10-6 10-11a6 6 0 1 0-6 6c3 0 6-3 6-6',
};

export type Colour = { square: string; letter: string };
/**
 * 30 degrees apart in OKLCH. Dark yellow and dark green look like mud, so those squares are
 * light, with a dark letter. They are values and no formula, because a project finds the
 * colour of a neighbour back in its file.
 */
export const COLOURS: Colour[] = [
  { square: '#c72c4c', letter: '#fef6f7' },
  { square: '#ffa47a', letter: '#3e1b0b' },
  { square: '#fbac12', letter: '#362201' },
  { square: '#cec216', letter: '#2b2801' },
  { square: '#8cd55e', letter: '#192d0c' },
  { square: '#13dea3', letter: '#012f1f' },
  { square: '#008282', letter: '#eafdfd' },
  { square: '#0a7d9e', letter: '#f0faff' },
  { square: '#076fd6', letter: '#f5f9fe' },
  { square: '#6b58d9', letter: '#f8f8fe' },
  { square: '#9a44bc', letter: '#fcf6fe' },
  { square: '#b8338a', letter: '#fff5fa' },
];

/** The name in the project file of a folder, or `undefined` without a good one. */
export function readName(folder: string): string | undefined {
  const content = readIfThere(join(folder, PROJECT_FILE));
  if (content === undefined) return undefined;
  const errors: ParseError[] = [];
  const name: unknown = parse(content, errors, { allowTrailingComma: true })?.name;
  return errors.length === 0 && mistakesIn('name', name).length === 0 ? String(name) : undefined;
}

/**
 * The place in `COLOURS` for a project. It follows from the name, and is another one when a
 * project in the folder `neighbours` has the same letter in a colour that is near.
 */
export function chooseColour(name: string, neighbours: string): number {
  const taken = coloursWithLetterOf(name, neighbours);
  const count = COLOURS.length;
  const start = createHash('sha256').update(name).digest().readUInt8() % count;
  // Steps of five come past all twelve, and each is far from the one before it.
  const all = COLOURS.map((_, turn) => (start + turn * 5) % count);
  const apart = (a: number, b: number) =>
    Math.min((a - b + count) % count, (b - a + count) % count);
  const room = (colour: number) => Math.min(...taken.map((other) => apart(colour, other)));
  const farthest = Math.max(...all.map(room));
  return all.find((colour) => room(colour) >= Math.min(3, farthest)) ?? start;
}

function coloursWithLetterOf(name: string, neighbours: string): number[] {
  return foldersIn(neighbours).flatMap((entry) => {
    const other = readName(join(neighbours, entry));
    // With the same name it is this project itself, or a worktree of it.
    if (other === undefined || other === name || other[0] !== name[0]) return [];
    const colour = colourIn(readIfThere(join(neighbours, entry, SVG)) ?? '');
    return colour === undefined ? [] : [colour];
  });
}

/** Which of `COLOURS` an icon has. One that is drawn by hand has none of them. */
export function colourIn(svg: string): number | undefined {
  const text = svg.toLowerCase();
  const colour = COLOURS.findIndex(({ square }) => text.includes(`fill="${square}"`));
  return colour === -1 ? undefined : colour;
}

/** None when the folder cannot be listed: a project is worth more than its colour. */
function foldersIn(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

/** Also nothing for what cannot be read, because a folder beside a project can be anything. */
function readIfThere(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** Writes both files of the icon: one for the tab, and one for the home screen of a phone. */
export function writeIcon(folder: string, name: string, colour: number): void {
  const colours = COLOURS[colour];
  if (colours === undefined) throw new Error(`There is no colour ${colour}.`);
  mkdirSync(join(folder, 'public'), { recursive: true });
  writeFileSync(join(folder, SVG), `${drawSvg(name, colours)}\n`);
  const png = readFileSync(join(LETTERS, `${name[0]}.png`));
  writeFileSync(join(folder, PNG), recolour(png, colours));
}

/** The first letter of a name on a square, with round corners unless `radius` is 0. */
export function drawSvg(name: string, { square, letter }: Colour, radius = 8): string {
  const sign = SIGNS[name[0] ?? ''];
  if (sign === undefined) throw new Error(`There is no letter for "${name}".`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><title>${name}</title><rect width="32" height="32" rx="${radius}" fill="${square}"/><path d="${sign}" fill="none" stroke="${letter}" stroke-width="4" stroke-linejoin="round"/></svg>`;
}

/** Behind the signature and the header, which are as long in every PNG. */
const PALETTE_AT = 33;

/** A PNG of `LETTERS` in other colours, which needs only another palette. */
function recolour(png: Buffer, colours: Colour): Buffer {
  const copy = Buffer.from(png);
  paletteChunk(colours).copy(copy, PALETTE_AT);
  return copy;
}

/** 16 colours from the square to the letter, because the edge of a line is in between. */
export function paletteChunk({ square, letter }: Colour): Buffer {
  const [from, to] = [square, letter].map((colour) => Buffer.from(colour.slice(1), 'hex'));
  const steps = Array.from({ length: 16 }, (_, step) => step / 15);
  const mix = (part: number) => {
    const [a, b] = [from?.[part] ?? 0, to?.[part] ?? 0];
    return (step: number) => Math.round(a + (b - a) * step);
  };
  const parts = [mix(0), mix(1), mix(2)];
  return chunk('PLTE', Buffer.from(steps.flatMap((step) => parts.map((part) => part(step)))));
}

/** A part of a PNG: how long it is, its kind, what is in it, and a checksum. */
export function chunk(kind: string, content: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(kind, 'latin1'), content]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(content.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}

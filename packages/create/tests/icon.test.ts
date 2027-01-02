import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, inflateSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { COLOURS, chooseColour, LETTERS, readName, SIGNS, writeIcon } from '../src/icon.ts';

const TEMPLATE = join(import.meta.dirname, '../template');
const BLUE = 8;
let projects: string;
beforeEach(() => {
  projects = mkdtempSync(join(tmpdir(), 'icon-'));
});
afterEach(() => rmSync(projects, { recursive: true }));

/** Puts a project in the folder, with a letter in this colour or with another file. */
function add(folder: string, icon: number | string, file = `{ "name": "${folder}" }`): void {
  mkdirSync(join(projects, folder));
  writeFileSync(join(projects, folder, 'platform.jsonc'), file);
  if (typeof icon === 'number') writeIcon(join(projects, folder), folder, icon);
  else {
    mkdirSync(join(projects, folder, 'public'));
    writeFileSync(join(projects, folder, 'public/favicon.svg'), icon);
  }
}

function filesOf(name: string, colour = chooseColour(name, projects)) {
  const folder = mkdtempSync(join(projects, 'made-'));
  writeIcon(folder, name, colour);
  const read = (file: string) => readFileSync(join(folder, 'public', file));
  return { svg: `${read('favicon.svg')}`, png: read('apple-touch-icon.png') };
}

test('a name always gives the same icon', () => {
  expect(filesOf('hello')).toEqual(filesOf('hello'));
  expect(chooseColour('hello', projects)).toBe(BLUE);
  expect(filesOf('hello').svg).toContain(`fill="${COLOURS[BLUE]?.square}"`);
  expect(filesOf('hello').svg).toContain(`d="${SIGNS.h}"`);
});

test('a name can start with a digit, and with nothing else that is no letter', () => {
  expect(filesOf('2048').svg).toContain(`d="${SIGNS['2']}"`);
  expect(() => filesOf('-x', 0)).toThrow('There is no letter for "-x".');
});

test('a folder that cannot be listed has no neighbours', () => {
  expect(chooseColour('hello', join(projects, 'gone'))).toBe(BLUE);
});

test('neighbours with the same letter get colours that are far apart', () => {
  const names = ['hello', 'harbor', 'health', 'hub', 'house', 'hours'];
  const colours: number[] = [];
  for (const name of names) {
    colours.push(chooseColour(name, projects));
    add(name, colours.at(-1) ?? 0);
  }
  expect(new Set(colours).size).toBe(names.length);
  // Only the first three can all be three apart. With steps of one the third would be 4.
  expect(colours.slice(0, 3)).toEqual([BLUE, 1, 5]);
});

test('the colour is that of the name when all twelve are in use', () => {
  for (const colour of COLOURS.keys()) add(`h${colour}`, colour);
  expect(chooseColour('hello', projects)).toBe(BLUE);
});

test('a colour in capitals counts too', () => {
  add('harbor', `<svg><rect fill="${COLOURS[BLUE]?.square.toUpperCase()}"/></svg>`);
  expect(chooseColour('hello', projects)).not.toBe(BLUE);
});

test('the script gives a project that is there its letter', () => {
  add('hello', '<svg/>');
  add('harbor', BLUE);
  const script = join(import.meta.dirname, '../scripts/icon.ts');
  const run = (...colour: string[]) =>
    spawnSync(process.execPath, [script, join(projects, 'hello'), ...colour]).status;
  const written = (file: string) => readFileSync(join(projects, 'hello/public', file));
  expect(run('--colour', '12')).toBe(1);
  expect(run('--colour', '3')).toBe(0);
  const { svg, png } = filesOf('hello', 3);
  expect(`${written('favicon.svg')}`).toBe(svg);
  expect(written('apple-touch-icon.png')).toEqual(png);
  // Without one it looks at the neighbour, which is blue as well.
  expect(run()).toBe(0);
  expect(`${written('favicon.svg')}`).toBe(filesOf('hello', 1).svg);
});

const letter = `<svg><rect fill="${COLOURS[BLUE]?.square}"/></svg>`;
test.each([
  ['with another letter', 'pulse', letter, undefined],
  ['with an icon drawn by hand', 'harbor', '<svg><rect fill="#123456"/></svg>', undefined],
  ['with a broken project file', 'harbor', letter, '{ "name": "harbor"'],
  ['without a good name', 'harbor', letter, '{ "name": "harbor!" }'],
  ['that is the same project', 'worktree', letter, '{ "name": "hello" }'],
])('a neighbour %s does not count', (_, folder, icon, file) => {
  add(folder, icon, file);
  expect(chooseColour('hello', projects)).toBe(BLUE);
});

test('the template has the icon of its own name', () => {
  const { svg, png } = filesOf(readName(TEMPLATE) ?? '');
  expect(readFileSync(join(TEMPLATE, 'public/favicon.svg'), 'utf8')).toBe(svg);
  expect(readFileSync(join(TEMPLATE, 'public/apple-touch-icon.png')).equals(png)).toBe(true);
});

/** The chunks of a PNG, each with where it starts and whether its checksum is right. */
function chunksOf(png: Buffer) {
  const chunks = [];
  for (let at = 8; at < png.length; ) {
    const end = at + 8 + png.readUInt32BE(at);
    const isRight = crc32(png.subarray(at + 4, end)) === png.readUInt32BE(end);
    const kind = png.toString('latin1', at + 4, at + 8);
    chunks.push({ at, kind, content: png.subarray(at + 8, end), isRight });
    at = end + 4;
  }
  return chunks;
}

test('there is a picture of every letter and digit', () => {
  const files = [...'abcdefghijklmnopqrstuvwxyz0123456789'].map((sign) => `${sign}.png`);
  expect(readdirSync(LETTERS).sort()).toEqual(files.sort());
});

// A browser would show it too, but the pipeline has none when it runs these tests.
test.each(Object.keys(SIGNS))('the picture of %s is a good PNG in every colour', (sign) => {
  const hex = (colour: Buffer) => `#${colour.toString('hex')}`;
  const pixels = chunksOf(readFileSync(join(LETTERS, `${sign}.png`)))[2]?.content;
  for (const [place, colour] of COLOURS.entries()) {
    const { png } = filesOf(sign, place);
    expect(png.toString('latin1', 0, 8)).toBe('\x89PNG\r\n\x1a\n');
    const chunks = chunksOf(png);
    expect(chunks.map(({ kind }) => kind)).toEqual(['IHDR', 'PLTE', 'IDAT', 'IEND']);
    expect(chunks.every(({ isRight }) => isRight)).toBe(true);
    const [header, palette, data] = chunks;
    // 180 by 180, with 4 bits for a place in the palette.
    expect(header?.content.toString('hex')).toBe('000000b4000000b40403000000');
    expect(palette?.at).toBe(33);
    expect(palette?.content).toHaveLength(48);
    expect(hex(palette?.content.subarray(0, 3) ?? Buffer.of())).toBe(colour.square);
    expect(hex(palette?.content.subarray(45) ?? Buffer.of())).toBe(colour.letter);
    expect(data?.content).toEqual(pixels);
  }
  const rows = inflateSync(pixels ?? Buffer.of());
  expect(rows).toHaveLength(180 * 91);
  // The corner is the square, and somewhere there is the letter itself.
  expect((rows[1] ?? 0) >> 4).toBe(0);
  expect(rows.includes(0xff)).toBe(true);
});

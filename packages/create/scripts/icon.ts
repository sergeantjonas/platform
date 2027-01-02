// Gives a project that is there already the icon of its first letter, in the place of the
// one it has. Without a colour it gets the one that a new project would get there:
//
//   node packages/create/scripts/icon.ts <folder> [--colour 0-11]

import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { COLOURS, chooseColour, readName, writeIcon } from '../src/icon.ts';

const USAGE = `Use it as: icon.ts <folder> [--colour 0-${COLOURS.length - 1}]`;

function readArguments(): { folder: string; asked: string | undefined } {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { colour: { type: 'string' } },
  });
  const [folder, ...others] = positionals;
  if (folder === undefined || others.length > 0) throw new Error('It takes one folder.');
  const { colour: asked } = values;
  if (asked !== undefined && !(/^\d+$/.test(asked) && Number(asked) < COLOURS.length)) {
    throw new Error(`There is no colour "${asked}".`);
  }
  return { folder: resolve(folder), asked };
}

try {
  const { folder, asked } = readArguments();
  const name = readName(folder);
  if (name === undefined) throw new Error(`${folder} has no platform.jsonc with a good name.`);
  const colour = asked === undefined ? chooseColour(name, dirname(folder)) : Number(asked);
  writeIcon(folder, name, colour);
  console.log(`✓ ${name} has its letter in colour ${colour}, ${COLOURS[colour]?.square}.`);
} catch (error) {
  console.error(`✗ ${(error as Error).message}\n${USAGE}`);
  process.exitCode = 1;
}

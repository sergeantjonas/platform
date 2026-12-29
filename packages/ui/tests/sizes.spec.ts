// What each part weighs on its own, compressed as our server does it.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { build } from 'vite';
import { ui } from '../src/vite.ts';
import { folderOfProject } from './project.ts';

const PACKAGE = join(import.meta.dirname, '..');

/**
 * In bytes: a quarter more than the part had when it got its limit. That is enough for a
 * repair, and not for a library. A higher one is a decision, so say in the pull request
 * what the page gets for it.
 */
const LIMITS: Record<string, number> = {
  bars: 665,
  button: 230,
  checkbox: 490,
  choice: 295,
  dialog: 690,
  disclosure: 200,
  field: 505,
  form: 1950,
  lines: 1405,
  'list-end': 1310,
  message: 1350,
  'mode-switch': 640,
  moment: 1290,
  'no-answer': 665,
  pages: 960,
  popover: 1070,
  'relative-time': 415,
  select: 960,
  table: 545,
  tooltip: 1135,
  'ui.css': 4900,
  'tokens.css': 600,
  // The two above and the names for Tailwind, all of them. A page gets those that it uses.
  'tailwind.css': 5800,
  'mode.js': 310,
};
/** The first two are not in a page, and a look is the project's own. */
const WITHOUT = ['vite', 'test', 'looks/*'];

/** As a project builds it, without React. */
async function buildPart(file: string): Promise<string> {
  const built = await build({
    root: PACKAGE,
    configFile: false,
    logLevel: 'silent',
    plugins: [ui()],
    build: {
      write: false,
      rolldownOptions: {
        input: file,
        external: /^react(\/|$)/,
        preserveEntrySignatures: 'strict',
      },
    },
  });
  if (!('output' in built)) throw new Error('Vite built more than one thing.');
  const parts = built.output.map((part) => (part.type === 'chunk' ? part.code : part.source));
  return parts.join('');
}

/** As the plugin puts it in a page. */
function scriptInHead(): string {
  const page = readFileSync(join(folderOfProject(), 'builds/platform/index.html'), 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1];
  if (!script) throw new Error('The page has no script in its head.');
  return script;
}

test('every part stays below its limit', async () => {
  const manifest = readFileSync(join(PACKAGE, 'package.json'), 'utf8');
  const parts = Object.keys(JSON.parse(manifest).exports).map((name) => name.slice(2));
  expect(Object.keys(LIMITS).sort()).toEqual(
    parts.filter((part) => !WITHOUT.includes(part)).sort(),
  );

  const sizes = await Promise.all(
    Object.keys(LIMITS).map(async (part) => {
      const file = part.endsWith('.css') ? part : `dist/${part}.js`;
      const code = part === 'mode.js' ? scriptInHead() : await buildPart(file);
      return { part, size: brotliCompressSync(code).length, limit: LIMITS[part] ?? 0 };
    }),
  );
  console.table(sizes);
  const tooLarge = sizes
    .filter(({ size, limit }) => size > limit)
    .map(({ part, size, limit }) => `${part} is ${size} bytes, and its limit is ${limit}.`);
  expect(tooLarge).toEqual([]);
});

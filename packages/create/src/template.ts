import { isUtf8 } from 'node:buffer';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative } from 'node:path';
import type { Answers } from './answers.ts';

/** Where a project gets the three packages from, as its package.json says it. */
export type Packages = Record<'@vyoh/platform' | '@vyoh/server' | '@vyoh/ui', string>;

const MANIFEST = createRequire(import.meta.url).resolve('@vyoh/create/package.json');
const TEMPLATE = join(dirname(MANIFEST), 'template');
// In this repo the template has its libraries installed, for the editor, and
// someone can have run one of its scripts.
export const LEFT_BEHIND =
  /^(node_modules|dist|test-results|playwright-report|contract\.json)(\/|$)/;

// The template is a project with a database. One without does not get these files,
const DATABASE_FILES = [
  'drizzle.config.ts',
  'src/contract/notes.ts',
  'src/server/db/',
  'src/server/migrate.ts',
  'src/server/notes.ts',
  'tests/notes.',
];
// and not the lines that end in this, or what is in such a block in Markdown.
const LINE = /^(.*) \/\/ database\n/gm;
const BLOCK = /^<!-- database -->\n([\s\S]*?)^<!-- \/database -->\n/gm;

/** Whether only a project with a database gets this file of the template. */
export const isForDatabase = (path: string) =>
  DATABASE_FILES.some((start) => path.startsWith(start));

/** All three in the version of this one, because they are released together. */
export function publishedPackages(): Packages {
  const { version } = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  return { '@vyoh/platform': version, '@vyoh/server': version, '@vyoh/ui': version };
}

/** Writes the files of the template into a folder, with the answers filled in. */
export function writeTemplate(folder: string, answers: Answers, packages: Packages): void {
  for (const entry of readdirSync(TEMPLATE, { recursive: true, withFileTypes: true })) {
    const from = join(entry.parentPath, entry.name);
    const path = relative(TEMPLATE, from);
    if (!entry.isFile() || LEFT_BEHIND.test(path)) continue;
    if (isForDatabase(path) && !answers.database) continue;
    // A leading underscore hides a file from the tools here: npm leaves a
    // .gitignore out of a package, and Biome and pnpm would take their files as
    // settings of this repo.
    const to = join(folder, dirname(path), entry.name.replace(/^_/, ''));
    mkdirSync(dirname(to), { recursive: true });
    const content = readFileSync(from);
    if (path === 'package.json') writeFileSync(to, manifest(`${content}`, answers, packages));
    else writeFileSync(to, isUtf8(content) ? fill(path, `${content}`, answers) : content);
  }
}

function manifest(text: string, answers: Answers, packages: Packages): string {
  const file = JSON.parse(text);
  file.name = answers.name;
  file.description = answers.description;
  file.dependencies['@vyoh/server'] = packages['@vyoh/server'];
  file.devDependencies['@vyoh/platform'] = packages['@vyoh/platform'];
  file.devDependencies['@vyoh/ui'] = packages['@vyoh/ui'];
  if (!answers.database) {
    for (const library of ['drizzle-orm', 'pg']) delete file.dependencies[library];
    for (const library of ['drizzle-kit', '@types/pg']) delete file.devDependencies[library];
    delete file.scripts['db:generate'];
    file.scripts['dev:server'] = file.scripts['dev:server'].replace('platform database run ', '');
  }
  return `${JSON.stringify(file, null, 2)}\n`;
}

function fill(path: string, text: string, answers: Answers): string {
  const description = plain(extname(path), answers.description);
  return (
    forDatabase(text, answers.database)
      // Before the name, which it starts with.
      .replaceAll('project-name.vyoh.gg', answers.address)
      .replaceAll('project-name', answers.name)
      .replaceAll('"audience": "users"', `"audience": "${answers.audience}"`)
      // As a function, because a `$` in a plain text would have a meaning.
      .replaceAll('One sentence about the project.', () => description)
  );
}

function forDatabase(text: string, database: boolean): string {
  return text.replace(LINE, database ? '$1\n' : '').replace(BLOCK, database ? '$1' : '');
}

const CHARACTERS: Record<string, Record<string, string>> = {
  '.html': { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' },
  '.tsx': { '&': '&amp;', '<': '&lt;', '>': '&gt;', '{': '&#123;', '}': '&#125;' },
  '.md': { '<': '\\<' },
};

/** Keeps a sentence a sentence, whatever it has in it. */
function plain(extension: string, sentence: string): string {
  const characters = CHARACTERS[extension] ?? {};
  return sentence.replace(/[&<>"{}]/g, (character) => characters[character] ?? character);
}

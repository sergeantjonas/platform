import { isUtf8 } from 'node:buffer';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import type { Answers } from './answers.ts';
import { chooseColour, writeIcon } from './icon.ts';
import { hasOneMode, MANIFEST, readLook } from './looks.ts';

/** Where a project gets the three packages from, as its package.json says it. */
export type Packages = Record<'@vyoh/platform' | '@vyoh/server' | '@vyoh/ui', string>;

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
// and not what is marked with `database`. A look with one mode has nothing of what is marked
// with `both modes`, such as the switch, and one with two has nothing of `one mode`. A mark
// is at the end of a line, or on a line of its own above and, with a slash, below a block.
type Marks = Record<'database' | 'both modes' | 'one mode', boolean>;

/** Whether only a project with a database gets this file of the template. */
export const isForDatabase = (path: string) =>
  DATABASE_FILES.some((start) => path.startsWith(start));

/** All three in the version of this one, because they are released together. */
export function publishedPackages(): Packages {
  const { version } = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  return { '@vyoh/platform': version, '@vyoh/server': version, '@vyoh/ui': version };
}

/**
 * Writes the files of the template into a folder, with the answers filled in. The icon
 * gets another colour than that of a project in the folder `neighbours` with the same letter.
 */
export function writeTemplate(
  folder: string,
  answers: Answers,
  packages: Packages,
  neighbours: string,
): void {
  const look = readLook(answers.look);
  // Nothing comes back for neutral, which has both modes.
  const oneMode = hasOneMode(look['src/web/look.css'] ?? '');
  const marks = { database: answers.database, 'both modes': !oneMode, 'one mode': oneMode };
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
    const content = Buffer.from(look[path] ?? readFileSync(from));
    if (path === 'package.json') writeFileSync(to, manifest(`${content}`, answers, packages));
    else writeFileSync(to, isUtf8(content) ? fill(path, `${content}`, answers, marks) : content);
  }
  // Over the icon of the template itself.
  writeIcon(folder, answers.name, chooseColour(answers.name, neighbours));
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

function fill(path: string, text: string, answers: Answers, marks: Marks): string {
  const description = plain(extname(path), answers.description);
  return (
    withoutMarks(text, marks)
      // Before the name, which it starts with.
      .replaceAll('project-name.vyoh.gg', answers.address)
      .replaceAll('project-name', answers.name)
      .replaceAll('"audience": "users"', `"audience": "${answers.audience}"`)
      // As a function, because a `$` in a plain text would have a meaning.
      .replaceAll('One sentence about the project.', () => description)
  );
}

/** Leaves out what is marked and not wanted, and the marks themselves. */
function withoutMarks(text: string, marks: Marks): string {
  return Object.entries(marks).reduce((rest, [mark, isWanted]) => {
    const on = (name: string) => `^ *(?:<!-- ${name} -->|// ${name}|\\{/\\* ${name} \\*/\\})\\n`;
    const block = new RegExp(`${on(mark)}([\\s\\S]*?)${on(`/${mark}`)}`, 'gm');
    const line = new RegExp(`^(.*) // ${mark}\\n`, 'gm');
    // The blocks first, because the mark above one can look like the end of a line.
    return rest.replace(block, isWanted ? '$1' : '').replace(line, isWanted ? '$1\n' : '');
  }, text);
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

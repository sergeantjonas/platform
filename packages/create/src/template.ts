import { isUtf8 } from 'node:buffer';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative } from 'node:path';
import type { ProjectFile } from '../../platform/src/lib/project-file.ts';
import { CheckFailed } from '../../platform/src/lib/run.ts';

export type Answers = Pick<ProjectFile, 'name' | 'address' | 'audience'> & {
  /** One sentence about the project. */
  description: string;
};

/** Where a project gets the two packages from, as its package.json says it. */
export type Packages = Record<'@vyoh/platform' | '@vyoh/server', string>;

const MANIFEST = createRequire(import.meta.url).resolve('@vyoh/create/package.json');
const TEMPLATE = join(dirname(MANIFEST), 'template');
// In this repo the template has its libraries installed, for the editor, and
// someone can have run one of its scripts.
export const LEFT_BEHIND =
  /^(node_modules|dist|test-results|playwright-report|contract\.json)(\/|$)/;

/** Both packages in the version of this one, because the three are released together. */
export function publishedPackages(): Packages {
  const { version, private: unpublished } = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (unpublished) {
    throw new CheckFailed(
      'The packages are not on npm yet. Give --packages with a checkout of the platform repo.',
    );
  }
  return { '@vyoh/platform': version, '@vyoh/server': version };
}

/** Writes the files of the template into a folder, with the answers filled in. */
export function writeTemplate(folder: string, answers: Answers, packages: Packages): void {
  for (const entry of readdirSync(TEMPLATE, { recursive: true, withFileTypes: true })) {
    const from = join(entry.parentPath, entry.name);
    const path = relative(TEMPLATE, from);
    if (!entry.isFile() || LEFT_BEHIND.test(path)) continue;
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
  return `${JSON.stringify(file, null, 2)}\n`;
}

function fill(path: string, text: string, answers: Answers): string {
  const description = plain(extname(path), answers.description);
  return (
    text
      // Before the name, which it starts with.
      .replaceAll('project-name.vyoh.gg', answers.address)
      .replaceAll('project-name', answers.name)
      .replaceAll('"audience": "users"', `"audience": "${answers.audience}"`)
      // As a function, because a `$` in a plain text would have a meaning.
      .replaceAll('One sentence about the project.', () => description)
  );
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

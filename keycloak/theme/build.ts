// Makes Keycloak's theme from the files here, the shared look in `packages/ui` and
// the looks of the projects. The build of the image runs it, so it uses no library.
//
//   node keycloak/theme/build.ts <where it goes> <folder with looks>...

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, parse } from 'node:path';

const HERE = import.meta.dirname;
const UI = join(HERE, '../../packages/ui');

/** What the script in the page has to know of a project's look. */
type Listed = { title: string; mode?: string };

export function buildTheme(to: string, folders: string[]): void {
  const login = join(to, 'login');
  const files = join(login, 'resources');

  const looks = folders.flatMap((folder) =>
    readdirSync(folder)
      .filter((file) => file.endsWith('.css'))
      .map((file) => join(folder, file)),
  );
  const listed: Record<string, Listed> = {};
  for (const look of looks) listed[`project-${parse(look).name}`] = describe(look);

  const styles = [
    ...[join(UI, 'tokens.css'), join(UI, 'ui.css')].map(read),
    // Not for a project with a look: what that leaves out follows from its own values.
    withFonts(join(UI, 'looks/platform.css'), files).replace(':root {', ':root:not([data-look]) {'),
    ...looks.map((look) => withFonts(look, files)),
    read(join(HERE, 'page.css')),
  ];
  const css = withoutComments(styles.join('\n'));
  const page = read(join(HERE, 'page.js'));
  const list = 'new Map([])';
  if (!page.includes(list)) throw new Error(`page.js has no \`${list}\` to fill in.`);
  const js = [
    page.replace(list, () => `new Map(${JSON.stringify(Object.entries(listed))})`),
    read(join(UI, 'mode.js')),
  ];

  const properties = [
    read(join(HERE, 'theme.properties')),
    `styles=${write(files, 'css/page.css', css + forOldBrowsers(css))}`,
    `favicons.icon=${write(files, 'img/icon.svg', readFileSync(join(HERE, 'icon.svg')))}`,
    `scripts=${write(files, 'js/page.js', js.join('\n').replace(/^\s*\/\/.*\n/gm, ''))}`,
  ];
  write(login, 'theme.properties', `${properties.join('\n')}\n`, false);
  mkdirSync(join(login, 'messages'), { recursive: true });
  cpSync(join(HERE, 'messages_en.properties'), join(login, 'messages/messages_en.properties'));
}

const read = (file: string) => readFileSync(file, 'utf8');
export const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\/\n?/g, '');

/**
 * Writes a file with a part of its content in the name, and returns that name. The
 * browser keeps these files for a month, and Keycloak gives them another address
 * only when its own version changes.
 */
function write(folder: string, name: string, content: string | Buffer, hashed = true): string {
  const { dir, name: stem, ext } = parse(name);
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 10);
  const path = hashed ? join(dir, `${stem}-${hash}${ext}`) : name;
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), content);
  return path;
}

/** The styles of a look, with its fonts among the files of the theme. */
function withFonts(look: string, files: string): string {
  return read(look).replace(/url\("(fonts\/[\w-]+\.woff2)"\)/g, (_, font: string) => {
    const content = readFileSync(join(dirname(look), font));
    return `url("../${write(files, `fonts/${basename(font)}`, content)}")`;
  });
}

function describe(look: string): Listed {
  const css = withoutComments(read(look));
  const title = /--project-title:\s*"([^"\\]+)";/.exec(css)?.[1];
  if (!title) throw new Error(`${look} does not say what the project is called.`);
  const mode = /--only-mode:\s*(light|dark);/.exec(css)?.[1];
  return { title, ...(mode && { mode }) };
}

/**
 * The colours once more, for a browser from before 2024 that does not know
 * `light-dark()`: the light ones, or the dark ones of a look that is only dark.
 */
export function forOldBrowsers(css: string): string {
  const rules = [...css.matchAll(/^(:root\S*) \{\n([\s\S]*?)^\}/gm)].flatMap(
    ([, selector = '', body = '']) => {
      const dark = /--only-mode:\s*dark;/.test(body);
      const colours = [...body.matchAll(/^\s*(--[\w-]+):([^;]*light-dark\([^;]*);/gm)].map(
        ([, name, value = '']) => `${name}:${pick(value, dark)};`,
      );
      if (colours.length === 0) return [];
      return `${selector} {\ncolor-scheme: ${dark ? 'dark' : 'light'};\n${colours.join('\n')}\n}`;
    },
  );
  return `@supports not (color: light-dark(red, red)) {\n${rules.join('\n')}\n}\n`;
}

/** Puts one of the two values in the place of each `light-dark()`. */
function pick(value: string, dark: boolean): string {
  const from = value.indexOf('light-dark(');
  if (from === -1) return value;
  const start = from + 'light-dark('.length;
  let depth = 0;
  let comma = -1;
  for (let at = start; at < value.length; at++) {
    if (value[at] === '(') depth++;
    else if (value[at] === ',' && depth === 0) comma = at;
    else if (value[at] === ')' && depth-- === 0) {
      const chosen = dark ? value.slice(comma + 1, at) : value.slice(start, comma);
      return value.slice(0, from) + chosen.trim() + pick(value.slice(at + 1), dark);
    }
  }
  throw new Error(`A bracket is not closed in ${value}`);
}

if (import.meta.main) {
  const [to, ...folders] = process.argv.slice(2);
  if (!to || !folders.every(existsSync)) throw new Error('Name a folder to write, and the looks.');
  buildTheme(to, folders);
}

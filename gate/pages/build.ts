// Makes the two pages of the gate, with the styles, the font and the script in the page
// itself. The gate has no way to send a file that is safe (see gate.cfg), and like this
// a page needs nothing else, also when all else is away. The build of the image runs it,
// so it uses no library.
//
//   node gate/pages/build.ts <where they go>

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { forOldBrowsers, withoutComments } from '../../keycloak/theme/build.ts';

const HERE = import.meta.dirname;
const UI = join(HERE, '../../packages/ui');
const PLACE = '<!-- shared -->';

const read = (file: string) => readFileSync(file, 'utf8');
const base64 = (file: string) => readFileSync(file).toString('base64');

/** The platform's look, with its font for text. The one for figures is not used here. */
function look(): string {
  const fonts = /@font-face \{[^}]*url\("(fonts\/[\w-]+\.woff2)"\)[^}]*\}\n/g;
  return read(join(UI, 'looks/platform.css')).replace(fonts, (rule, font: string) =>
    font.startsWith('fonts/hanken-grotesk-')
      ? rule.replace(font, () => `data:font/woff2;base64,${base64(join(UI, 'looks', font))}`)
      : '',
  );
}

/** What both pages have in their head. The rule lets the browser use only this. */
function shared(): string {
  const css = withoutComments(
    [
      read(join(UI, 'tokens.css')),
      read(join(UI, 'ui.css')),
      look(),
      read(join(HERE, 'page.css')),
    ].join('\n'),
  );
  const styles = css + forOldBrowsers(css);
  // The gate takes comments out of a script, which would then have another hash.
  const script = read(join(UI, 'mode.js')).replace(/^\s*\/\/.*\n/gm, '');
  const icon = base64(join(HERE, '../../keycloak/theme/icon.svg'));
  const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
  const rule = [
    `default-src 'none'`,
    `style-src ${hash(styles)}`,
    `script-src ${hash(script)}`,
    'font-src data:',
    'img-src data:',
    `form-action 'self'`,
    `base-uri 'none'`,
  ];
  return [
    `<meta http-equiv="Content-Security-Policy" content="${rule.join('; ')}">`,
    '<meta name="viewport" content="width=device-width">',
    '<meta name="referrer" content="same-origin">',
    `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${icon}">`,
    `<script>${script}</script>`,
    `<style>${styles}</style>`,
  ].join('\n');
}

export function buildPages(to: string): void {
  mkdirSync(to, { recursive: true });
  const head = shared();
  if (/\{\{|\}\}/.test(head.replace(/<style>[\s\S]*<\/style>/, '')) || head.includes('{{')) {
    throw new Error('The styles or the script have what the gate reads as its own.');
  }
  for (const name of ['sign_in', 'error']) {
    const page = read(join(HERE, `${name}.gohtml`));
    if (!page.includes(PLACE)) throw new Error(`${name} has no \`${PLACE}\` to fill in.`);
    writeFileSync(
      join(to, `${name}.html`),
      page.replace(PLACE, () => head),
    );
  }
}

if (import.meta.main) {
  const [to] = process.argv.slice(2);
  if (!to) throw new Error('Name a folder to write.');
  buildPages(to);
}

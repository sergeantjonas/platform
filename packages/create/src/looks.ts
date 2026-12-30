import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/**
 * The looks that a project can start with, and what each is. `platform` is not one of
 * them, because it belongs to sign-in, the gate and the console.
 */
export const LOOKS = {
  neutral: 'grey, with the font of the system',
  ebb: 'the sea at dusk: slow and wide, with a serif for headings',
  nightjar: 'letters of one width, square and close together',
  lantern: 'one lamp in a dark room, and dark only',
  polder: 'fields with straight edges, and one clear blue',
  verso: 'pink and burgundy, with thick letters',
  kitchen: 'cream and blue, round, with the largest text',
  sounding: 'a sea chart, for pages with many numbers',
  slate: 'layers of stone and pale cards, for pages that stay open all day',
};
export type Look = keyof typeof LOOKS;

export const MANIFEST = createRequire(import.meta.url).resolve('@vyoh/create/package.json');

/** What comes in the place of files of the template, which has the neutral look itself. */
export function readLook(look: Look): Record<string, string> {
  if (look === 'neutral') return {};
  // The build copies them from @vyoh/ui.
  const read = (file: string) => readFileSync(join(dirname(MANIFEST), 'looks', file), 'utf8');
  const [title = '', ...answers] = read(`${look}.md`).split('\n');
  return {
    // The fonts stay in the package, so they come with its updates and its licenses.
    'src/web/look.css': read(`${look}.css`).replaceAll('url("fonts/', 'url("@vyoh/ui/looks/fonts/'),
    'docs/look.md': `# The look of project-name

The project started with the look ${title.replace('# ', '')} of \`@vyoh/ui\`, and these are the answers of
that look. Change them to those of this project before the first screen, and then change
\`src/web/look.css\` to match. Take these lines out when that is done.
${answers.join('\n')}`,
  };
}

/** Whether a look has only light or only dark. The plugin of @vyoh/ui reads it the same way. */
export const hasOneMode = (css: string) =>
  /--only-mode:\s*(light|dark)\b/.test(css.replace(/\/\*[\s\S]*?\*\//g, ''));

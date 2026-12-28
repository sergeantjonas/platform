import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

/** The first ones that know `light-dark()`. */
const BROWSERS = ['chrome123', 'firefox128', 'safari17.5'];

const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * Puts the script for light and dark in the page, holds the page in the mode of a look
 * that has only one, and keeps Vite from rewriting `light-dark()`.
 */
export function ui({ look = 'src/web/look.css' }: { look?: string | undefined } = {}): Plugin {
  const script = readFileSync(new URL('../mode.js', import.meta.url), 'utf8');
  let file: string;
  return {
    name: 'vyoh-ui',
    // Vite would otherwise write the colours for older browsers in a way that a part of
    // the page with its own mode does not follow.
    config: () => ({ build: { cssTarget: BROWSERS } }),
    configResolved({ root }) {
      file = resolve(root, look);
    },
    // Read for each page, so `pnpm dev` follows a change in the look.
    transformIndexHtml(html) {
      const css = withoutComments(readFileSync(file, 'utf8'));
      const onlyMode = /--only-mode:\s*(light|dark)\b/.exec(css)?.[1];
      return {
        html: onlyMode ? html.replace(/<html\b/i, `$& data-mode="${onlyMode}"`) : html,
        // Above the styles, because a script below them waits until they are there.
        tags: [
          {
            tag: 'script',
            children: script.replace(/^\s*\/\/.*\n/gm, ''),
            injectTo: 'head-prepend',
          },
        ],
      };
    },
  };
}

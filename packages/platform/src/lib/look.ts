// Whether the tests of a project measure its look. Only the page tests can do that,
// because some colours are mixed in the browser, and nothing else tells when a project
// leaves the check out.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CheckFailed } from './run.ts';

/** Where the plugin of `@vyoh/ui` looks for it, unless a project names another place. */
const LOOK = 'src/web/look.css';
const UI = 'node_modules/@vyoh/ui';
const TESTS = 'tests';

/** Fails when a project has a look file or `@vyoh/ui`, and none of its tests calls the check of a look. */
export function needLookCheck(): void {
  // With the package a look can also be in another place.
  if (!existsSync(LOOK) && !existsSync(UI)) return;
  if (testFiles().some((file) => callsCheck(readFileSync(file, 'utf8')))) return;
  throw new CheckFailed(
    `this project has a look, and none of its tests in ${TESTS}/ measures whether it can be read. Add this to a page test, with \`@vyoh/ui\` in \`devDependencies\`:\n\n  import { checkLook } from '@vyoh/ui/test';\n\n  test('has a look that everyone can read', async ({ page }) => {\n    await page.goto('/');\n    expect(await checkLook(page)).toEqual([]);\n  });\n`,
  );
}

function testFiles(): string[] {
  if (!existsSync(TESTS)) return [];
  return readdirSync(TESTS, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => join(TESTS, file));
}

/** Reads only the text, so a test that is skipped still counts. */
function callsCheck(text: string): boolean {
  // Only a comment that starts its line: an address or a pattern in a text has the same signs.
  const code = text.replace(/^\s*(\/\/.*|\/\*[\s\S]*?\*\/)/gm, '');
  return code.includes('@vyoh/ui/test') && /\bcheckLook\s*\(/.test(code);
}

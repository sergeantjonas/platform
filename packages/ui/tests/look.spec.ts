import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { checkLook } from '../src/check-look.ts';
import { LOOKS, openPage, serveFiles } from './open.ts';

test.beforeEach(({ context }) => serveFiles(context));

/** Opens the neutral look with something else in it. */
async function change(page: Page, declarations: string): Promise<void> {
  await openPage(page, 'neutral');
  await page.addStyleTag({ content: `:root { ${declarations} }` });
}

for (const look of LOOKS) {
  test(`finds nothing wrong with the look ${look}`, async ({ page }) => {
    await openPage(page, look);
    await expect(page.locator(`[name="look"][value="${look}"]`)).toBeChecked();
    expect(await checkLook(page)).toEqual([]);
  });
}

test('marks the look and the mode of the page after going back', async ({ page }) => {
  const marked = (name: string) => page.locator(`[name="${name}"]:checked`);
  await openPage(page);
  await page.getByRole('radio', { name: 'Neutral' }).check();
  await page.waitForURL('**/*look=neutral');
  await page.getByRole('radio', { name: 'Dark' }).check();

  await page.goBack({ waitUntil: 'load' });

  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  await expect(marked('mode')).toHaveValue('dark');
  await expect(marked('look')).toHaveValue('platform');
});

test('has only values and fonts in each look', async ({ page }) => {
  // The sign-in page refuses any other rule.
  for (const look of LOOKS) {
    await openPage(page, look);
    const others = await page.evaluate((file) => {
      const sheet = [...document.styleSheets].find(({ href }) => href?.endsWith(file));
      if (!sheet) return [`${file} is not on the page`];
      return [...sheet.cssRules].flatMap((rule) => {
        if (rule instanceof CSSFontFaceRule) return [];
        if (!(rule instanceof CSSStyleRule) || rule.selectorText !== ':root') return [rule.cssText];
        const properties = [...rule.style].filter((name) => !name.startsWith('--'));
        return [...properties, ...[...rule.cssRules].map(({ cssText }) => cssText)];
      });
    }, `/looks/${look}.css`);
    expect(others, look).toEqual([]);
  }
});

test('hides the switch of a look with one mode, whatever someone chose before', async ({
  page,
  context,
}) => {
  await context.addCookies([{ name: 'vyoh-mode', value: 'light', url: 'https://ui.vyoh.gg' }]);
  await openPage(page, 'lantern');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  await expect(page.locator('.ui-mode-switch')).toBeHidden();
});

test('names each of the 15 values that is missing', async ({ page }) => {
  const neutral = readFileSync(join(import.meta.dirname, '../looks/neutral.css'), 'utf8');
  const names = [...neutral.matchAll(/^ {2}--([\w-]+):/gm)].map(([, name]) => name);
  expect(names).toHaveLength(15);

  await change(page, names.map((name) => `--${name}: initial;`).join(' '));

  expect(await checkLook(page)).toEqual(
    names.map((name) => `\`--${name}\` has no value, or refers to a token that has none.`),
  );
});

test('names a value that the browser does not understand', async ({ page }) => {
  await change(page, '--card: light-dark(#fff); --primary-hover: 12%;');
  expect(await checkLook(page)).toEqual(['`--card` is `light-dark(#fff)`, which is not a colour.']);

  await change(page, '--primary-hover: 12%; --hover: currentColor;');
  expect(await checkLook(page)).toEqual([
    '`--primary-hover` is `12%`, which is not a colour.',
    expect.stringMatching(
      /^`--hover` is `currentcolor`, which is another colour in each place\.$/i,
    ),
  ]);
});

test('names a pair below the floor in one mode', async ({ page }) => {
  // #777 on white is the known case that just fails, and #767676 the one that just passes.
  await change(
    page,
    '--muted-foreground: light-dark(#777, #aaa); --background: light-dark(#fff, #111);',
  );
  const text = (ground: string) =>
    `In light, \`--muted-foreground\` on \`--${ground}\` is 4.47 to 1. Text needs 4.5.`;
  expect(await checkLook(page)).toEqual(['background', 'card', 'popover'].map(text));

  await change(
    page,
    '--muted-foreground: light-dark(#767676, #aaa); --background: light-dark(#fff, #111);',
  );
  expect(await checkLook(page)).toEqual([]);
});

test('names a pair that fails only under the pointer', async ({ page }) => {
  await change(
    page,
    '--primary: #000; --primary-foreground: #fff; --primary-hover: #777; --brand: #777; --checkbox-edge: #777;',
  );
  expect(await checkLook(page)).toEqual(
    ['light', 'dark'].map(
      (mode) =>
        `In ${mode}, \`--primary-foreground\` on \`--primary-hover\` is 4.47 to 1. Text needs 4.5.`,
    ),
  );
});

test('names an edge or a mark below its own floor', async ({ page }) => {
  // On white #959595 just fails 3 to 1, and #949494 just passes.
  const edges = (colour: string) =>
    ['input', 'ring', 'brand'].map((name) => `--${name}: light-dark(${colour}, #aaa);`).join(' ');
  await change(page, `--background: light-dark(#fff, #111); ${edges('#959595')}`);
  const problems = await checkLook(page);
  expect(problems).toHaveLength(9);
  expect(problems[0]).toBe(
    'In light, `--input` on `--background` is 2.99 to 1. The edge of a field needs 3.',
  );

  await change(page, `--background: light-dark(#fff, #111); ${edges('#949494')}`);
  expect(await checkLook(page)).toEqual([]);
});

test('names the edge of a ticked checkbox, which a look can give a colour of its own', async ({
  page,
}) => {
  // A pale button with dark words can be read, and its edge cannot be seen.
  const pale = '--primary: light-dark(#ddd, #eee); --primary-foreground: #111; --brand: #767676;';
  await change(page, `--background: light-dark(#fff, #111); ${pale}`);
  expect(await checkLook(page)).toEqual(
    ['background', 'card', 'popover'].map((ground) =>
      expect.stringMatching(
        new RegExp(
          `^In light, \`--checkbox-edge\` on \`--${ground}\` is 1\\.\\d+ to 1\\. The edge of a ticked checkbox needs 3\\.$`,
        ),
      ),
    ),
  );

  await change(
    page,
    `--background: light-dark(#fff, #111); ${pale} --checkbox-edge: var(--input);`,
  );
  expect(await checkLook(page)).toEqual([]);

  await page.addStyleTag({ content: ':root { --checkbox-edge: rgb(1, 2, 3); }' });
  const box = page.locator('.ui-checkbox').first();
  await box.check();
  await expect(box).toHaveCSS('border-top-color', 'rgb(1, 2, 3)');
});

test('names two lines of a graph that look too much like each other', async ({ page }) => {
  const lines = (one: string, other: string) =>
    `--chart-1: light-dark(${one}, #a77bf3); --chart-2: light-dark(${other}, #14a3a8);`;
  // Two blues that are too near each other for everyone.
  await change(page, lines('#2563eb', '#1d74d8'));
  expect(await checkLook(page)).toEqual([
    expect.stringMatching(
      /^In light, `--chart-1` and `--chart-2` are \d\.\d apart\. Two lines in a graph need 15\.$/,
    ),
    expect.stringContaining('apart for someone with protanopia. Two lines in a graph need 8.'),
    expect.stringContaining('apart for someone with deuteranopia. Two lines in a graph need 8.'),
  ]);

  // A green and an orange that only some people can tell apart.
  await change(page, lines('#4d8000', '#b06000'));
  const problems = await checkLook(page);
  expect(problems.length).toBeGreaterThan(0);
  for (const problem of problems) expect(problem).toMatch(/apart for someone with \w+anopia\./);

  // Nearly nothing is left of either on the page.
  await change(page, lines('rgb(135 55 237 / 0.1)', 'rgb(0 134 163 / 0.1)'));
  const pale = await checkLook(page);
  expect(pale).toContainEqual(expect.stringMatching(/^In light, `--chart-1` and .* need 15\.$/));
  expect(pale).toContainEqual(expect.stringMatching(/^In light, `--chart-1` on `--card` is 1\./));
});

/** On a page that is only dark and has black under it, with something else in the look. */
async function changeDark(page: Page, declarations: string): Promise<void> {
  await change(
    page,
    `--only-mode: dark; --only-mode-because: "It is a cinema."; --background: #000; --foreground: #fff; ${declarations}`,
  );
  await page.locator('html').evaluate((root) => {
    root.dataset.mode = 'dark';
  });
}
// White over black at this share is #777.
const HALF = 'rgb(255 255 255 / calc(7 / 15))';

test('lays a see-through colour over what is under it', async ({ page }) => {
  await changeDark(
    page,
    `--card: ${HALF}; --destructive: #fff; --destructive-hover: ${HALF}; --primary: ${HALF}; --primary-foreground: #fff;`,
  );
  const problems = await checkLook(page);
  for (const pair of [
    '`--foreground` on `--card`',
    '`--destructive` on `--background` with `--destructive-hover`',
    '`--primary-foreground` on `--background` with `--primary`',
  ]) {
    expect(problems).toContain(`In dark, ${pair} is 4.47 to 1. Text needs 4.5.`);
  }
  expect(problems.join()).toContain('`--primary-foreground` on `--card` with `--primary` is');
});

test('measures the page at the worst spot of its ground, and puts it back', async ({ page }) => {
  // One thin line in #777, and the rest is black.
  const ground = 'linear-gradient(90deg, transparent 100px, #777 100px 102px, transparent 102px)';
  await changeDark(page, `--ground: ${ground}, none; --card: rgb(0 0 0 / 0); --popover: #000;`);
  await page.addStyleTag({ content: '[popover] { max-width: 20rem; opacity: 0.5; }' });
  // Not in the picture, although it lies above everything.
  await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.style.cssText = 'width: 100vw; height: 100vh; background: #fff';
    document.body.append(dialog);
    dialog.showModal();
  });
  await page.addStyleTag({ content: 'html, body { height: 100%; } body { overflow: auto; }' });
  await page.evaluate(() => window.scrollTo(0, 100));
  const state = () =>
    page.evaluate(() => [
      window.scrollY,
      document.adoptedStyleSheets.length,
      document.querySelectorAll('body > [popover]').length,
    ]);
  const before = await state();
  expect(before[0]).toBe(100);

  const problems = await checkLook(page);
  expect(await state()).toEqual(before);
  for (const ground of ['background', 'card']) {
    expect(problems).toContain(
      `In dark, \`--foreground\` on \`--${ground}\` is 4.47 to 1 at the worst spot of \`--ground\`. Text needs 4.5.`,
    );
  }
  expect(problems.join()).not.toContain('--popover');
});

test('measures two see-through lines at the worst spot of the ground', async ({ page }) => {
  // Over black one is much lighter than the other, and over the white line both are white.
  const ground = 'linear-gradient(90deg, transparent 100px, #fff 100px 102px, transparent 102px)';
  const lines = '--chart-1: rgb(255 255 255 / 0.9); --chart-2: rgb(255 255 255 / 0.4);';
  const apart = (problems: string[]) => problems.filter((problem) => problem.includes(' apart'));
  await changeDark(page, `--card: #000; --popover: #000; ${lines}`);
  expect(apart(await checkLook(page))).toEqual([]);

  await changeDark(page, `--ground: ${ground}; --card: #000; --popover: #000; ${lines}`);
  expect(apart(await checkLook(page))).toContain(
    'In dark, `--chart-1` and `--chart-2` are 0 apart. Two lines in a graph need 15.',
  );
});

test('takes a look with one mode only with a reason, on a page that is held in it', async ({
  page,
}) => {
  // Nobody sees the light one, in which nothing can be read.
  await change(page, '--foreground: light-dark(#fff, #eee); --only-mode: dark;');
  expect(await checkLook(page)).toEqual([
    'The look has only dark and does not say why. Write the reason in `--only-mode-because`.',
    'The look has only dark, and the page still follows the system. Put `data-mode="dark"` on `<html>`.',
  ]);

  await page.addStyleTag({ content: ':root { --only-mode-because: "It is a cinema."; }' });
  await page.locator('html').evaluate((root) => {
    root.dataset.mode = 'dark';
  });
  expect(await checkLook(page)).toEqual([]);
});

test('asks for a name when the look has one mode without saying so', async ({ page }) => {
  await change(page, '--background: #fff;');
  expect(await checkLook(page)).toContain(
    '`--background` is the same in light and dark, so the look has one mode. Give each mode a value with `light-dark()`, or name the mode in `--only-mode` and the reason in `--only-mode-because`.',
  );

  await change(page, '--only-mode: night;');
  expect(await checkLook(page)).toEqual(['`--only-mode` is `night`. It can be `light` or `dark`.']);
});

test('names a value for dark that a part with its own mode does not get', async ({ page }) => {
  await change(page, '--input: #808080;');
  await page.addStyleTag({
    content: `
      @media (prefers-color-scheme: dark) { :root { --input: #1c1c1c; } }
      :root[data-mode="dark"] { --ring: #1c1c1c; }
    `,
  });
  const before = await page.evaluate(() => [
    matchMedia('(prefers-color-scheme: dark)').matches,
    document.documentElement.outerHTML,
  ]);

  expect(await checkLook(page)).toEqual([
    expect.stringMatching(/^`--input`, `--ring`: the value for dark does not come from/),
  ]);
  const after = await page.evaluate(() => [
    matchMedia('(prefers-color-scheme: dark)').matches,
    document.documentElement.outerHTML,
  ]);
  expect(after).toEqual(before);
});

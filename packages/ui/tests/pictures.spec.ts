// A picture of each part, in two of the looks, against the one that was approved. Only
// GitHub's machines compare: a Mac draws letters and edges in another way.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { openPage, openProject, serveFiles } from './open.ts';

const LOOKS = ['platform', 'neutral'] as const;
const PARTS = [
  'button',
  'field',
  'select',
  'checkbox',
  'dialog',
  'disclosure',
  'mode-switch',
  'file',
  'popover',
  'tooltip',
  'message',
  'table',
  'bars',
  'list-end',
  'pages',
  'no-answer',
  'lines',
  'moment',
  'choice',
  'icon',
  'icon-button',
];
/** Parts of the test page, where the browser's own styles are still there. */
const WITHOUT_REACT = {
  'plain-form': 'Sign in to your account',
  'plain-button': 'Button',
  'plain-choices': 'Choices',
  'plain-figures': 'Table and bars',
};
/** One list can be open at a time, so each look shows it in one mode. */
const OPEN_LIST = { platform: 1, neutral: 0 };

/**
 * Lets a class hold a part in a state, as in `<button class="hover">`. A page can have the
 * real pointer and focus in one place only, and a sheet shows them in many.
 */
const withStates = (css: string) =>
  css.replace(/(?<!\\|\(hover):(hover|active|focus-visible)\b/g, ':is($&, .$1)');

/** For the look that uses the font of the system, which is another one on each machine. */
const OUR_FONT = `
  @font-face {
    font-family: Ours;
    font-weight: 100 900;
    src: url("data:font/woff2;base64,${readFileSync(
      join(import.meta.dirname, '../looks/fonts/hanken-grotesk-latin-wght-normal.woff2'),
      'base64',
    )}");
  }
  :root { --font-sans: Ours; }`;

async function openSheets(page: Page, look: (typeof LOOKS)[number]): Promise<void> {
  await openProject(page, look, { path: '/?sheets', changeStyles: withStates });
  if (look === 'neutral') await page.addStyleTag({ content: OUR_FONT });
}

/**
 * Hides the rest of the page, so that the part stands alone at the top, and compares it.
 * Chrome draws a round corner a little differently in another place. A part that grows
 * would otherwise change the pictures of those below it.
 */
async function compare(page: Page, title: string, picture: string): Promise<void> {
  const part = page.getByRole('region', { name: title, exact: true });
  await part.evaluate((part) => {
    for (let box = part; box.parentElement && box !== document.body; box = box.parentElement) {
      for (const other of box.parentElement.children) {
        if (other instanceof HTMLElement && other !== box) other.style.display = 'none';
      }
    }
  });
  await expect(part).toHaveScreenshot(`${picture}.png`);
}

async function openList(page: Page, look: (typeof LOOKS)[number]): Promise<void> {
  const closed = page.getByRole('combobox', { name: 'Closed' }).nth(OPEN_LIST[look]);
  await closed.press('Space');
  await expect(
    page.getByRole('option', { name: 'Family' }).filter({ visible: true }),
  ).toBeFocused();
}

for (const look of LOOKS) {
  for (const part of PARTS) {
    test(`${part} looks as approved, look ${look}`, async ({ page }) => {
      await openSheets(page, look);
      await compare(page, part, `${part}-${look}`);
    });
  }

  test(`an open list looks as approved, look ${look}`, async ({ page }) => {
    await openSheets(page, look);
    await openList(page, look);
    await compare(page, 'select', `select-open-${look}`);
  });
}

for (const [name, title] of Object.entries(WITHOUT_REACT)) {
  test(`${name} looks as approved without React, Tailwind and a reset`, async ({ page }) => {
    await serveFiles(page.context());
    await openPage(page);
    await compare(page, title, name);
  });
}

test('has every part and every class on a sheet with a picture', async ({ page }) => {
  await openSheets(page, 'platform');
  const sheets = await page
    .getByRole('region')
    .evaluateAll((all) => all.map((one) => one.ariaLabel));
  expect(sheets).toEqual(PARTS);

  const css = readFileSync(join(import.meta.dirname, '../ui.css'), 'utf8');
  const classes = [...new Set(css.match(/\.ui-[\w-]+/g))];
  expect(classes.length).toBeGreaterThan(10);
  for (const name of classes) {
    expect(await page.locator(name).count(), `${name} on a sheet`).toBeGreaterThan(0);
  }
});

test('keeps no picture that nothing is compared with', () => {
  const names = [
    ...LOOKS.flatMap((look) => [...PARTS, 'select-open'].map((part) => `${part}-${look}`)),
    ...Object.keys(WITHOUT_REACT),
  ];
  const files = names.flatMap((name) => [`${name}-desktop.png`, `${name}-phone.png`]);
  const kept = readdirSync(join(import.meta.dirname, 'pictures'));
  // A Mac leaves a `.DS_Store` in a folder that someone looked at.
  expect(kept.filter((file) => !file.startsWith('.') && !files.includes(file))).toEqual([]);
});

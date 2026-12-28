// The small project that `project.ts` makes: the parts in React, the plugin and the
// names for Tailwind, as a project gets them.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { openProject } from './open.ts';
import { folderOfProject } from './project.ts';

/** Finds a part of the package as the project would. */
const find = (part: string) =>
  createRequire(join(folderOfProject(), 'project/index.js')).resolve(`@vyoh/ui/${part}`);

async function checkLook(page: Page): Promise<string[]> {
  const check: typeof import('@vyoh/ui/test') = await import(find('test'));
  return check.checkLook(page);
}

const modeSwitch = (page: Page) => page.getByRole('group', { name: 'Light or dark', exact: true });
const row = (page: Page, name: string) => page.locator('details', { hasText: name });
const cookies = (page: Page) => page.context().cookies('https://id.vyoh.gg');

test('has every part that the package promises', () => {
  const manifest = readFileSync(join(import.meta.dirname, '../package.json'), 'utf8');
  const parts = Object.keys(JSON.parse(manifest).exports).filter((part) => !part.includes('*'));
  expect(parts.length).toBeGreaterThan(8);
  for (const part of [...parts, './looks/neutral.css', './looks/platform.css']) {
    expect(find(part.slice(2))).toContain(folderOfProject());
  }
});

test.describe('the button', () => {
  test('works with the keyboard', async ({ page }) => {
    await openProject(page, 'platform');

    await page.getByRole('button', { name: 'Save' }).press('Enter');
    await expect(page.getByText('Saved 1 times')).toBeVisible();
    await page.getByRole('button', { name: 'Save' }).press('Space');
    await expect(page.getByText('Saved 2 times')).toBeVisible();
  });

  test('does nothing while it is busy, and keeps the focus', async ({ page }) => {
    await openProject(page, 'platform');
    await page.getByRole('button', { name: 'Take long' }).click();

    const busy = page.getByRole('button', { name: 'Saving…' });
    await expect(busy).toHaveAttribute('aria-disabled', 'true');
    await busy.focus();
    await busy.press('Enter');
    await busy.press('Space');
    await expect(busy).toBeFocused();
    await busy.click({ force: true });
    // Enter in a field sends the form through its button.
    await page.getByLabel('Name').press('Enter');

    await page.getByRole('button', { name: 'Stop' }).click();
    const save = page.getByRole('button', { name: 'Save' });
    await expect(save).not.toHaveAttribute('aria-disabled');
    await expect(page.getByText('Saved 0 times')).toBeVisible();
    await page.getByLabel('Name').press('Enter');
    await expect(page.getByText('Saved 1 times')).toBeVisible();
  });
});

test.describe('a row that opens', () => {
  test('works with the keyboard', async ({ page, browserName }) => {
    await openProject(page, 'platform');
    const hello = row(page, 'hello');
    const inside = page.getByRole('button', { name: 'Check hello' });
    await expect(inside).toBeHidden();

    await hello.locator('summary').press('Enter');
    await expect(inside).toBeVisible();
    // Safari only goes to a button with Tab when a setting of the Mac says so.
    if (browserName !== 'webkit') {
      await page.keyboard.press('Tab');
      await expect(inside).toBeFocused();
    }

    await hello.locator('summary').press('Space');
    await expect(inside).toBeHidden();
  });

  test('stays as someone left it when React draws the page again', async ({ page }) => {
    await openProject(page, 'platform');
    await expect(row(page, 'Engram')).toHaveAttribute('open');
    await row(page, 'Engram').locator('summary').click();
    await row(page, 'hello').locator('summary').click();

    await page.getByRole('button', { name: 'Take long' }).click();
    await expect(page.getByRole('button', { name: 'Saving…' })).toBeVisible();

    await expect(row(page, 'Engram')).not.toHaveAttribute('open');
    await expect(row(page, 'hello')).toHaveAttribute('open');
  });
});

test.describe('the switch for light and dark', () => {
  test.use({ colorScheme: 'light' });

  test('works with the keyboard, and as one stop on the way', async ({ page, browserName }) => {
    await openProject(page, 'platform');
    const choice = (name: string) => modeSwitch(page).getByRole('radio', { name });
    await expect(choice('System')).toBeChecked();

    await choice('System').focus();
    await page.keyboard.press('ArrowRight');
    await expect(choice('Light')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(choice('Dark')).toBeFocused();
    await expect(choice('Dark')).toBeChecked();
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');

    if (browserName !== 'webkit') {
      await page.keyboard.press('Tab');
      await expect(row(page, 'hello').locator('summary')).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(choice('Dark')).toBeFocused();
    }
  });

  test('says the same in two places, also after a visit', async ({ page }) => {
    await openProject(page, 'platform');
    const second = page.getByRole('group', { name: 'once more' });

    await modeSwitch(page).getByRole('radio', { name: 'Dark' }).check();
    await expect(second.getByRole('radio', { name: 'Dark' })).toBeChecked();
    await page.reload();
    await expect(second.getByRole('radio', { name: 'Dark' })).toBeChecked();

    await second.getByRole('radio', { name: 'System' }).check();
    await expect(modeSwitch(page).getByRole('radio', { name: 'System' })).toBeChecked();
    await expect(page.locator('html')).not.toHaveAttribute('data-mode');
  });

  test('writes the same cookie as the script in the head, and takes it away', async ({ page }) => {
    await openProject(page, 'platform');
    await modeSwitch(page).getByRole('radio', { name: 'Dark' }).check();
    const [chosen, ...others] = await cookies(page);
    expect(others).toEqual([]);

    await page.reload();
    const visited = await cookies(page);
    const withoutTime = { expires: expect.any(Number) };
    expect(visited).toEqual([{ ...chosen, ...withoutTime }]);
    expect(chosen).toMatchObject({ name: 'vyoh-mode', value: 'dark', domain: '.vyoh.gg' });
    expect(Math.abs((visited[0]?.expires ?? 0) - (chosen?.expires ?? 0))).toBeLessThan(60);

    await modeSwitch(page).getByRole('radio', { name: 'System' }).check();
    expect(await cookies(page)).toEqual([]);
  });
});

for (const build of ['neutral', 'only-dark'] as const) {
  test(`has the right mode for each system and choice, look ${build}`, async ({ page }) => {
    await openProject(page, build);
    for (const system of ['light', 'dark'] as const) {
      for (const choice of [undefined, 'light', 'dark']) {
        await page.emulateMedia({ colorScheme: system });
        await page.context().clearCookies();
        if (choice) {
          const cookie = { name: 'vyoh-mode', value: choice, domain: '.vyoh.gg', path: '/' };
          await page.context().addCookies([cookie]);
        }
        await page.reload();
        await expect(modeSwitch(page)).toBeVisible();

        const seen = await page.evaluate(() => {
          const ground = getComputedStyle(document.body).backgroundColor;
          const canvas = document.createElement('canvas').getContext('2d');
          if (!canvas) throw new Error('This browser has no canvas.');
          canvas.fillStyle = ground;
          canvas.fillRect(0, 0, 1, 1);
          const [red = 0] = canvas.getImageData(0, 0, 1, 1).data;
          // The class `dark:underline` of Tailwind.
          const isDark = (text: string) =>
            [...document.querySelectorAll('p')]
              .filter((p) => p.textContent === text)
              .map((p) => getComputedStyle(p).textDecorationLine === 'underline');
          return {
            page: red < 128 ? 'dark' : 'light',
            tailwind: isDark('As the page'),
            light: isDark('Always light'),
            dark: isDark('Always dark'),
          };
        });

        const mode = build === 'only-dark' ? 'dark' : (choice ?? system);
        expect(seen, `system ${system}, choice ${choice}`).toEqual({
          page: mode,
          tailwind: [mode === 'dark'],
          light: [false],
          dark: [true],
        });
      }
    }
  });
}

test('has the script for the mode above everything that the browser waits for', async ({
  page,
}) => {
  await openProject(page, 'platform');
  const [first, ...rest] = await page
    .locator('head > :is(script, link[rel="stylesheet"])')
    .evaluateAll((elements) => elements.map((element) => element.textContent));
  expect(first).toContain('vyoh-mode');
  expect(rest).toEqual(['', '']);
});

for (const build of ['platform', 'neutral', 'only-dark'] as const) {
  test(`has a look that everyone can read, look ${build}`, async ({ page }) => {
    await openProject(page, build);
    expect(await checkLook(page)).toEqual([]);
  });
}

test('fails the check of a look when the page is built without the plugin', async ({ page }) => {
  await openProject(page, 'without-plugin');
  expect(await checkLook(page)).toEqual([
    expect.stringMatching(/does not come from `light-dark\(\)`.* the build has rewritten it/),
  ]);
});

const COLOURS = {
  light: {
    card: 'rgb(239, 241, 245)',
    border: 'rgb(204, 208, 218)',
    quiet: 'rgb(95, 98, 121)',
    input: 'rgb(123, 125, 144)',
  },
  dark: {
    card: 'rgb(25, 25, 28)',
    border: 'rgb(44, 44, 50)',
    quiet: 'rgb(165, 165, 176)',
    input: 'rgb(116, 116, 127)',
  },
};
for (const colorScheme of ['light', 'dark'] as const) {
  test(`gives a component of shadcn the look of the project, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openProject(page, 'platform');
    const { card, border, quiet, input } = COLOURS[colorScheme];

    const alert = page.getByRole('alert');
    await expect(alert).toHaveCSS('background-color', card);
    await expect(alert).toHaveCSS('border-top-color', border);
    await expect(alert).toHaveCSS('border-top-left-radius', '6px');
    await expect(alert).toHaveCSS('font-family', /^"?Hanken Grotesk/);
    await expect(alert.getByText('It has the look')).toHaveCSS('color', quiet);

    const field = page.getByLabel('Copied from shadcn too');
    await expect(field).toHaveCSS('border-top-color', input);
    // `dark:bg-input/30`, on `bg-transparent`.
    const ground = await field.evaluate((field) => getComputedStyle(field).backgroundColor);
    if (colorScheme === 'dark') expect(ground).toMatch(/0\.3\)$/);
    else expect(ground).toBe('rgba(0, 0, 0, 0)');
    // `transition-colors` moves as the look does, and not for who asked for less.
    await expect(field).toHaveCSS('transition-duration', '0.14s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(field).toHaveCSS('transition-duration', '0s');
  });

  test(`has no accessibility errors, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openProject(page, 'platform');
    await expect(modeSwitch(page)).toBeVisible();

    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}

test('lets a class of Tailwind win from a shared part', async ({ page }) => {
  await openProject(page, 'platform');
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCSS('padding-left', '40px');
});

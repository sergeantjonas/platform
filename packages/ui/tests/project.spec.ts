// The small project that `project.ts` makes: the parts in React, the plugin and the
// names for Tailwind, as a project gets them.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { LOOKS, openPage, openProject, serveFiles } from './open.ts';
import { folderOfProject } from './project.ts';

/** Finds a part of the package as the project would. */
const find = (part: string) =>
  createRequire(join(folderOfProject(), 'project/index.js')).resolve(`@vyoh/ui/${part}`);

async function checkLook(page: Page): Promise<string[]> {
  const check: typeof import('@vyoh/ui/test') = await import(find('test'));
  return check.checkLook(page);
}

/** Whether the open list of a `<select>` can have our look. */
const hasOurList = (page: Page) => page.evaluate(() => CSS.supports('appearance', 'base-select'));
const modeSwitch = (page: Page) => page.getByRole('group', { name: 'Light or dark', exact: true });
const row = (page: Page, name: string) => page.locator('details', { hasText: name });
const MODES = ['System', 'Light', 'Dark'];
/** The page with the same classes, without React. */
async function openPlainPage(page: Page): Promise<void> {
  await page.context().unrouteAll();
  await serveFiles(page.context());
  await openPage(page);
}
const cookies = (page: Page) => page.context().cookies('https://id.vyoh.gg');

test('has every part that the package promises', () => {
  const manifest = readFileSync(join(import.meta.dirname, '../package.json'), 'utf8');
  const parts = Object.keys(JSON.parse(manifest).exports).filter((part) => !part.includes('*'));
  expect(parts.length).toBeGreaterThan(8);
  for (const part of [...parts, ...LOOKS.map((look) => `./looks/${look}.css`)]) {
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

test.describe('an icon', () => {
  test('is not read, and stays on the line of its words', async ({ page }) => {
    await openProject(page, 'platform', { path: '/?sheets' });
    const link = page.getByRole('link', { name: 'another site', exact: true }).first();
    await expect(link.locator('.ui-icon')).toHaveAttribute('aria-hidden', 'true');
    const icon = await link.locator('.ui-icon').boundingBox();
    const words = await link.evaluate((link) => {
      const range = document.createRange();
      range.selectNodeContents(link.firstChild ?? link);
      return range.getBoundingClientRect().toJSON();
    });
    // Safari's engine rounds the two in another way.
    expect(icon?.x).toBeGreaterThanOrEqual(words.right - 0.1);
    expect(icon?.y).toBeGreaterThanOrEqual(words.top);
    expect((icon?.y ?? 0) + (icon?.height ?? 0)).toBeLessThanOrEqual(words.bottom);
  });

  test('has the arrows of the other parts as thick as itself', async ({ page }) => {
    await openProject(page, 'platform', { path: '/?sheets' });
    const thickness = (line: string) =>
      page.evaluate((line) => {
        document.documentElement.style.setProperty('--icon-line', line);
        const arrows = [
          ['.ui-disclosure > summary', '::after', 'borderRightWidth'],
          ['.ui-page-previous', '::before', 'borderLeftWidth'],
          ['.ui-page-next', '::after', 'borderLeftWidth'],
        ] as const;
        return arrows.map(([of, arrow, side]) => {
          const part = document.querySelector(of);
          return part ? Number.parseFloat(getComputedStyle(part, arrow)[side]) : 0;
        });
      }, line);

    const [atRest = 0, ...others] = await thickness('2');
    expect(atRest).toBeGreaterThanOrEqual(1);
    expect(others).toEqual([atRest, atRest]);
    // Never thinner, because an arrow alone has to be seen.
    expect(await thickness('1')).toEqual([atRest, atRest, atRest]);
    for (const thick of await thickness('4')) expect(thick).toBeGreaterThan(atRest);
  });
});

test.describe('a field', () => {
  test('is read with its name, its help and its error', async ({ page }) => {
    await openProject(page, 'platform');
    await page.getByRole('button', { name: 'New page' }).click();
    const title = page.getByRole('textbox', { name: 'Title' });
    await expect(title).toHaveAccessibleDescription('As in the list.');
    await expect(title).not.toHaveAttribute('aria-invalid');

    await page.getByRole('button', { name: 'Make it' }).click();
    await expect(title).toHaveAccessibleDescription('As in the list. Give it a title.');
    await expect(title).toHaveAttribute('aria-invalid', 'true');

    for (const [role, name, help] of [
      ['textbox', 'What it is for', ''],
      ['combobox', 'Who may see it', ''],
      ['checkbox', 'Keep a copy every night', 'For 90 days.'],
    ] as const) {
      await expect(page.getByRole(role, { name })).toHaveAccessibleDescription(help);
    }
  });

  test('gives its class to all that stands around it', async ({ page }) => {
    await openProject(page, 'platform');
    await expect(page.locator('.max-w-sm', { hasText: 'Name' })).toHaveClass('ui-field max-w-sm');
    await expect(page.getByLabel('Name', { exact: true })).toHaveClass('ui-input');
  });

  test('keeps an id and a description of the app, and hides with its name', async ({ page }) => {
    await openProject(page, 'platform');
    const field = page.locator('#own');
    await expect(field).toHaveAttribute('aria-describedby', 'elsewhere own-hint own-error');
    await expect(page.locator('#own-hint')).toHaveText('Help.');
    await expect(page.locator('#own-error')).toHaveText('Wrong.');
    await expect(page.getByText('Not shown')).toBeHidden();
    const around = page.locator('.ui-field', { has: field });
    await expect(around).toHaveAttribute('hidden');
    await expect(around).toHaveCSS('order', '1');
    await expect(field).not.toHaveAttribute('hidden');
  });
});

test.describe('a list to choose from', () => {
  test('works with the keyboard', async ({ page }) => {
    await openProject(page, 'platform');
    await page.getByRole('button', { name: 'New page' }).press('Enter');
    const list = page.getByLabel('Who may see it');
    await expect(list).toHaveValue('family');

    if (await hasOurList(page)) {
      const choice = page.getByRole('option', { name: 'Only me' });
      await list.press('Space');
      await expect(choice).toBeVisible();
      await page.keyboard.press('ArrowUp');
      await expect(choice).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(choice).toBeHidden();
      await expect(list).toHaveValue('me');

      // Escape closes the list, and not the dialog that it is in.
      await list.press('Space');
      await expect(choice).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(choice).toBeHidden();
      await expect(page.getByRole('dialog')).toBeVisible();
    }

    // The first letter of a choice, without opening it.
    await list.press('e');
    await expect(list).toHaveValue('everyone');
  });

  test('has our look when it is open, where the browser allows that', async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openProject(page, 'platform');
    await page.getByRole('button', { name: 'New page' }).click();
    const list = page.getByLabel('Who may see it');
    // Everywhere, also where a rule for the open list is dropped.
    await expect(list).toHaveCSS('background-color', COLOURS.light.card);
    await expect(list).toHaveCSS('border-top-color', COLOURS.light.input);

    test.skip(!(await hasOurList(page)), 'This browser shows the list of the system.');
    await list.click();
    const choice = page.getByRole('option', { name: 'Only me' });
    await expect(choice).toBeVisible();
    const ground = await list.evaluate(
      (list) => getComputedStyle(list, '::picker(select)').backgroundColor,
    );
    expect(ground).toBe('rgb(248, 249, 251)');
    expect((await choice.boundingBox())?.height).toBe(isMobile ? 44 : 32);
  });
});

test.describe('a box to tick', () => {
  test('works with the keyboard and by its words', async ({ page }) => {
    await openProject(page, 'platform');
    await page.getByRole('button', { name: 'New page' }).click();
    const box = page.getByRole('checkbox', { name: 'Keep a copy every night' });

    await box.press('Space');
    await expect(box).toBeChecked();
    await page.getByText('Keep a copy every night').click();
    await expect(box).not.toBeChecked();
  });
});

test.describe('a dialog', () => {
  const dialog = (page: Page) => page.getByRole('dialog', { name: 'New page' });
  const opener = (page: Page) => page.getByRole('button', { name: 'New page' });

  test('works with the keyboard, keeps the focus and gives it back', async ({
    page,
    browserName,
  }) => {
    await openProject(page, 'platform');
    await expect(page.getByLabel('Title')).toHaveCount(0);
    await opener(page).press('Enter');
    await expect(dialog(page)).toBeVisible();
    await expect(page.getByLabel('Title')).toBeFocused();

    // Round it more than once. Between the last and the first the browser itself can have
    // the focus, and then it is on the page as a whole.
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab');
      seen.add(
        await page.evaluate(() => {
          const { activeElement } = document;
          if (activeElement?.closest('dialog')) return 'inside';
          return activeElement === document.body ? 'the page' : 'outside';
        }),
      );
    }
    expect(seen).toContain('inside');
    expect(seen).not.toContain('outside');

    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByText('closed 1 times')).toBeVisible();
    await expect(opener(page)).toBeFocused();
    await expect(page.getByLabel('Title')).toHaveCount(0);

    // Closed by the app, which knows that already.
    await opener(page).press('Enter');
    await page.getByLabel('Title').fill('Rome');
    if (browserName === 'webkit') await page.getByRole('checkbox').focus();
    else for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
    await expect(page.getByRole('checkbox')).toBeFocused();
    await page.keyboard.press('Space');
    await page.getByLabel('Title').press('Enter');
    await expect(page.getByText('Made Rome, , family, on, closed 1 times')).toBeVisible();
    await expect(opener(page)).toBeFocused();
  });

  test('stays at a click beside it, and the page behind it is dead', async ({ page }) => {
    await openProject(page, 'platform');
    await opener(page).click();
    await page.getByLabel('Title').fill('Rome');

    await page.mouse.click(5, 5);
    await expect(page.getByLabel('Title')).toHaveValue('Rome');
    const behind = page.getByRole('button', { name: 'Take long', includeHidden: true });
    await behind.evaluate((button) => button.focus());
    await expect(behind).not.toBeFocused();
  });

  test('has room for a message above it, which works', async ({ page }) => {
    await openProject(page, 'platform');
    await opener(page).click();
    // As a message will be: on top of everything, in a corner outside the dialog.
    await dialog(page).evaluate((dialog) => {
      const message = document.createElement('div');
      message.popover = 'manual';
      message.style.cssText = 'position: fixed; inset: auto 0 0 auto; margin: 0';
      const undo = document.createElement('button');
      undo.textContent = 'Undo';
      undo.onclick = () => undo.replaceChildren('Undone');
      message.append(undo);
      dialog.append(message);
      message.showPopover();
    });

    const undo = page.getByRole('button', { name: 'Undo' });
    const corner = await undo.evaluate((undo) => {
      const { right, bottom } = undo.parentElement?.getBoundingClientRect() ?? {};
      const { clientWidth, clientHeight } = document.documentElement;
      return [right, bottom].map((edge, i) =>
        Math.round((edge ?? 0) - (i ? clientHeight : clientWidth)),
      );
    });
    expect(corner).toEqual([0, 0]);
    await undo.click();
    await expect(page.getByRole('button', { name: 'Undone' })).toBeVisible();
    await page.getByRole('button', { name: 'Undone' }).focus();
    await expect(page.getByRole('button', { name: 'Undone' })).toBeFocused();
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

  test('names each button, and shows the word of the chosen one', async ({ page }) => {
    await openProject(page, 'platform');
    for (const chosen of MODES) {
      await modeSwitch(page).getByRole('radio', { name: chosen, exact: true }).check();
      for (const name of MODES) {
        const button = modeSwitch(page).getByRole('radio', { name, exact: true });
        await expect(button).toHaveAccessibleName(name);
        const word = await modeSwitch(page).getByText(name, { exact: true }).boundingBox();
        if (name === chosen) expect(word?.width).toBeGreaterThan(20);
        else expect(word?.width).toBe(1);
      }
    }
  });

  test('is as wide with each choice, and the one that was clicked stays there', async ({
    page,
    isMobile,
  }) => {
    for (const look of ['platform', 'neutral'] as const) {
      await openProject(page, look);
      const widths = [];
      for (const name of [...MODES, 'System', 'Dark', 'Light']) {
        const button = modeSwitch(page).getByTitle(name, { exact: true });
        const before = await button.boundingBox();
        const [x, y] = [
          (before?.x ?? 0) + (before?.width ?? 0) / 2,
          (before?.y ?? 0) + (before?.height ?? 0) / 2,
        ];
        await page.mouse.click(x, y);
        await expect(button.getByRole('radio')).toBeChecked();
        const after = await button.boundingBox();
        expect(after?.x).toBeLessThan(x);
        expect((after?.x ?? 0) + (after?.width ?? 0)).toBeGreaterThan(x);
        widths.push((await modeSwitch(page).boundingBox())?.width);

        const sizes = await modeSwitch(page)
          .locator('label')
          .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().width));
        if (isMobile) expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
      }
      // Less than what a screen shows, because an engine adds the parts up in its own way.
      const numbers = widths.map((width) => width ?? 0);
      expect(Math.max(...numbers) - Math.min(...numbers), look).toBeLessThan(0.1);
    }
  });

  test('keeps the focus ring after an arrow key, and has none after a click', async ({ page }) => {
    const sites = [() => openProject(page, 'platform'), () => openPlainPage(page)];
    for (const open of sites) {
      await open();
      const light = modeSwitch(page).getByRole('radio', { name: 'Light' });
      // Not with a click, which gives no focus in Safari.
      await modeSwitch(page).getByRole('radio', { name: 'System' }).focus();
      await page.keyboard.press('ArrowRight');
      await expect(light).toBeFocused();
      await expect(light).toHaveCSS('outline-style', 'solid');

      const dark = modeSwitch(page).getByRole('radio', { name: 'Dark' });
      await dark.click();
      await expect(dark).toHaveCSS('outline-style', 'none');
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
    // Without movement, because a dialog that is still appearing is paler.
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await openProject(page, 'platform');
    await expect(modeSwitch(page)).toBeVisible();

    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);

    await page.getByRole('button', { name: 'New page' }).click();
    await page.getByRole('button', { name: 'Make it' }).click();
    if (await hasOurList(page)) await page.getByLabel('Who may see it').click();
    const inDialog = await new AxeBuilder({ page }).include('dialog').analyze();
    expect(inDialog.violations).toEqual([]);
    expect(inDialog.passes.map(({ id }) => id)).toContain('color-contrast');
  });
}

test('lets a class of Tailwind win from a shared part', async ({ page }) => {
  await openProject(page, 'platform');
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCSS('padding-left', '40px');
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, test } from '@playwright/test';
import { openPage, serveFiles } from './open.ts';

test.beforeEach(({ context }) => serveFiles(context));

for (const look of ['neutral', 'platform']) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`has no accessibility errors in the look ${look}, ${colorScheme}`, async ({ page }) => {
      // Without movement, because a dialog that is still appearing is paler.
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await openPage(page, look);

      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations).toEqual([]);

      await page.getByRole('button', { name: 'Delete hello…' }).click();
      const inDialog = await new AxeBuilder({ page }).include('dialog').analyze();
      expect(inDialog.violations).toEqual([]);
    });
  }

  test(`is large enough to touch on a phone in the look ${look}`, async ({ page, isMobile }) => {
    await openPage(page, look);

    const heights = await page
      .locator(
        '.ui-button:visible, input.ui-input, .ui-select, .ui-disclosure > summary, .ui-mode-switch label, .ui-sort',
      )
      .evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().height));
    const withMouse = { neutral: 36, platform: 34 }[look];
    expect([...new Set(heights)]).toEqual([isMobile ? 44 : withMouse]);
    // The words count too, so with a mouse they are enough.
    const boxes = await page
      .locator('.ui-check')
      .evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().height));
    expect([...new Set(boxes)]).toEqual([isMobile ? 44 : 21]);
    // An iPhone zooms in on a field with smaller text.
    for (const field of ['Address', 'Who may see it']) {
      await expect(page.getByLabel(field)).toHaveCSS('font-size', isMobile ? '16px' : '14px');
    }
  });

  test(`does not scroll sideways in the look ${look}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openPage(page, look);

    // A choice with more words than there is room for.
    await page.getByLabel('Who may see it').evaluate((list: HTMLSelectElement) => {
      list.options[0]?.replaceChildren('Only me and everyone who I send the address to, for now');
    });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test('is gone with `hidden`, also without a reset', async ({ page }) => {
  await openPage(page);
  await page.getByRole('button', { name: 'Delete hello…' }).click();
  const parts = page.locator(
    '.ui-button, .ui-field, .ui-check, .ui-checkbox, .ui-dialog-buttons, .ui-mode-switch',
  );
  const shown = () =>
    parts.evaluateAll((all) =>
      all.filter((part) => getComputedStyle(part).display !== 'none').map((part) => part.className),
    );
  expect((await shown()).length).toBeGreaterThan(20);

  await parts.evaluateAll((all) => {
    for (const part of all) part.toggleAttribute('hidden', true);
  });
  expect(await shown()).toEqual([]);
});

test('puts help and an error of a checkbox below each other', async ({ page }) => {
  await openPage(page);
  const error = page.locator('#agree-error');
  await error.evaluate((error) => {
    const hint = document.createElement('p');
    hint.className = 'ui-hint';
    hint.textContent = 'Help.';
    error.before(hint);
  });
  const hint = await page.getByText('Help.').boundingBox();
  const below = await error.boundingBox();
  expect(below?.y).toBeGreaterThanOrEqual((hint?.y ?? 0) + (hint?.height ?? Infinity));
});

test('gives a text area the corner of a card when a button is a pill', async ({ page }) => {
  await openPage(page, 'neutral');
  await page.addStyleTag({ content: ':root { --radius-control: 99px; }' });
  const area = page.getByLabel('One sentence about it');
  await expect(area).toHaveCSS('border-radius', '10px');
  await expect(page.getByLabel('Address')).toHaveCSS('border-radius', '99px');

  await page.addStyleTag({ content: ':root { --radius-control: 4px; }' });
  await expect(area).toHaveCSS('border-radius', '4px');
});

test('a dialog that is higher than the window scrolls, up to its buttons', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 400 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPage(page);
  await page.getByRole('button', { name: 'Delete hello…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete hello?' });
  await dialog.evaluate((dialog) => {
    dialog.querySelector('p')?.replaceChildren('What goes with it. '.repeat(80));
  });

  const { x, y, width, height } = (await dialog.boundingBox()) ?? {};
  expect([x, y, width, height].map((side) => Math.round(side ?? 0))).toEqual([16, 16, 288, 368]);
  await page.getByRole('button', { name: 'Keep it' }).click();
  await expect(dialog).toBeHidden();
});

// Safari on an iPhone has this in its own styles, and Playwright's engine of Safari does not.
// The layer is below that of the parts, as the styles of a browser are.
const onAnIPhone = '@layer theme { input[type="radio"] { width: 16px; height: 16px; } }';

test('puts the edge of the switch around the whole word, also on an iPhone', async ({ page }) => {
  await openPage(page);
  await page.addStyleTag({ content: onAnIPhone });

  const sizes = await page.locator('.ui-mode-switch label').evaluateAll((labels) =>
    labels.map((label) => {
      const [word, choice] = [label, label.querySelector('input') ?? label].map((part) => {
        const { width, height } = part.getBoundingClientRect();
        return [width, height];
      });
      return { word, choice };
    }),
  );
  expect(sizes).toHaveLength(3);
  for (const { word = [], choice = [] } of sizes) {
    // The edge lies on that of the switch, so it is 1 px larger on each side.
    expect(choice.map(Math.round)).toEqual(word.map((side) => Math.round(side + 2)));
  }
});

// A look of its own, because ours hardly move.
const moving = ':root { --duration: 200ms; --press: translateY(4px); --enter: translateY(9px); }';

test('moves when pressed, and not for who asked for less movement', async ({ page }) => {
  const button = page.getByRole('button', { name: 'Check again' }).first();
  const press = async () => {
    await openPage(page);
    await page.addStyleTag({ content: moving });
    await button.hover();
    await page.mouse.down();
  };

  await press();
  await expect(button).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 4)');

  await page.mouse.up();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await press();
  await expect(button).toHaveCSS('transform', 'none');
  const still = await page.evaluate(() => {
    const parts = [...document.querySelectorAll('.ui-button, .ui-input, .ui-checkbox, .ui-dialog')];
    const times = parts.flatMap((part) => getComputedStyle(part).transitionDuration.split(', '));
    return {
      times: [...new Set(times)],
      enter: getComputedStyle(document.documentElement).getPropertyValue('--enter'),
    };
  });
  expect(still).toEqual({ times: ['0s'], enter: 'none' });
});

test('moves what is in a row only when someone opens it', async ({ page }) => {
  const opened = page.locator('details[open]');
  const row = page.locator('details', { hasText: 'hello' });
  /** How often something in the row has started to move, and for how long it would. */
  const moves = (row: Locator) =>
    row.evaluate((row) => {
      const inside = getComputedStyle(row, '::details-content');
      const arrow = getComputedStyle(row.querySelector('summary') ?? row, '::after');
      const running = row.getAnimations({ subtree: true });
      return {
        times: [inside, arrow].flatMap((style) => style.transitionDuration.split(', ')),
        running: running.length,
      };
    });
  const slow = () =>
    page.addInitScript(() => {
      addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = ':root { --duration: 60s; --enter: translateY(9px); }';
        document.head.append(style);
      });
    });

  await slow();
  await openPage(page);
  expect(await moves(opened)).toEqual({ times: ['60s', '60s', '60s'], running: 0 });

  await row.locator('summary').click();
  expect((await moves(row)).running).toBeGreaterThan(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPage(page);
  await row.locator('summary').click();
  expect(await moves(row)).toEqual({ times: ['0s', '0s', '0s'], running: 0 });
  await expect(row.getByText('Went live today')).toBeVisible();
});

test('a dialog appears over a darker page, and at once for who asked for less', async ({
  page,
}) => {
  const open = async () => {
    await openPage(page);
    await page.addStyleTag({ content: ':root { --duration: 60s; --enter: translateY(9px); }' });
    await page.getByRole('button', { name: 'Delete hello…' }).click();
    return page.locator('.ui-dialog').evaluate((dialog) => ({
      moves: dialog.getAnimations().length,
      scrim: getComputedStyle(dialog, '::backdrop').backgroundColor,
    }));
  };
  expect(await open()).toEqual({ moves: 2, scrim: 'rgba(0, 0, 0, 0.5)' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect((await open()).moves).toBe(0);
});

test('has another colour under the pointer and while pressed, except when busy', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'A phone has no pointer.');
  // Without movement a colour changes at once, so one that comes late is not missed.
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await openPage(page);

  const button = page.getByRole('button', { name: 'Save' }).first();
  await button.hover();
  await expect(button).toHaveCSS('background-color', 'rgb(117, 38, 214)');
  await page.mouse.down();
  await expect(button).toHaveCSS('background-color', 'rgb(102, 32, 191)');
  await page.mouse.up();

  const busy = page.getByRole('button', { name: 'Saving…' });
  await busy.hover({ force: true });
  await expect(busy).toHaveCSS('background-color', 'rgb(135, 55, 237)');
});

test('shows where the keyboard is', async ({ page }) => {
  await openPage(page);

  for (const part of [
    page.getByLabel('Address'),
    page.getByLabel('Who may see it'),
    page.getByLabel('Keep a copy every night'),
    page.getByRole('button', { name: 'Cancel' }),
    page.locator('summary').first(),
    page.getByRole('radio', { name: 'System' }),
  ]) {
    await part.focus();
    await page.keyboard.press('Shift');
    await expect(part).toHaveCSS('outline-style', 'solid');
    await expect(part).toHaveCSS('outline-width', '2px');
  }
});

// Firefox does not know that name, and drops a whole rule for it, with every part beside it.
test('names the open list of a select only in a rule of its own', () => {
  const css = readFileSync(join(import.meta.dirname, '../ui.css'), 'utf8');
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{};]*::picker\([^{;]*\{/g) ?? [];
  expect(rules.map((rule) => rule.trim())).toEqual(['.ui-select::picker(select) {']);
});

test('shows one tick to who has a few colours of their own', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openPage(page);
  // Then the browser draws the box, with those colours.
  const box = page.getByLabel('Keep a copy every night');
  await expect(box).toHaveCSS('appearance', 'auto');
  expect(await box.evaluate((box) => getComputedStyle(box, '::before').content)).toBe('none');
});

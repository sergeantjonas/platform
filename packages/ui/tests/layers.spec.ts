// The layers above the page: tooltip, popover and message, in the small project.

import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { openProject } from './open.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const list = (page: Page) => page.locator('.ui-messages:popover-open');
const popover = (page: Page, name: string) => page.locator(`.ui-popover[aria-label="${name}"]`);
const tooltipOf = (button: Locator) => button.locator('xpath=following-sibling::*[1]');

/** Without movement, so that a layer is where it stays. */
async function open(page: Page, path = '/?layers'): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openProject(page, 'platform', { path });
}

/**
 * Goes to a button as with the keyboard. Safari's Tab leaves out buttons, unless a setting
 * of the Mac says otherwise, so the last step is a script.
 */
async function goTo(button: Locator): Promise<void> {
  await button.focus();
  await button.page().keyboard.press('Shift+Tab');
  await button.focus();
}

async function isInWindow(layer: Locator): Promise<void> {
  await expect(layer).toBeVisible();
  await expect
    .poll(() =>
      layer.evaluate((layer) => {
        const { top, right, bottom, left } = layer.getBoundingClientRect();
        const { clientWidth } = document.documentElement;
        return top >= 8 && left >= 8 && right <= clientWidth - 8 && bottom <= innerHeight - 8;
      }),
    )
    .toBe(true);
}

const sizes = [
  { width: 320, height: 568 },
  { width: 1000, height: 600 },
];
for (const { width, height } of sizes) {
  test(`stays inside a window of ${width} by ${height}, in each corner`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, '/?corners');
    for (const corner of [0, 1, 2, 3]) {
      const opener = button(page, `Share ${corner}`);
      await opener.click();
      const layer = popover(page, `Share ${corner}`);
      await isInWindow(layer);
      const [layerBox, buttonBox] = [await layer.boundingBox(), await opener.boundingBox()];
      expect((layerBox?.y ?? 0) > (buttonBox?.y ?? 0), 'below at the top').toBe(corner < 2);
      expect(layerBox?.width).toBeGreaterThan(200);
      await page.keyboard.press('Escape');
      await expect(layer).toBeHidden();

      const bin = button(page, `Bin ${corner}`);
      await goTo(bin);
      await isInWindow(tooltipOf(bin));
    }
  });
}

/**
 * How thick the focus ring is in the middle of each side, in CSS pixels. Only what has a
 * contrast of 3 to 1 counts, both with what is there without the focus and with what lies
 * next to the ring on its inner side.
 */
async function ringOf(layer: Locator): Promise<number[]> {
  const page = layer.page();
  const take = async () => (await page.screenshot()).toString('base64');
  await layer.evaluate((layer: HTMLElement) => {
    layer.tabIndex = -1;
    layer.focus();
  });
  await expect(layer).toBeFocused();
  const focused = await take();
  await layer.evaluate((layer: HTMLElement) => layer.blur());
  const plain = await take();
  return layer.evaluate(
    async (layer, pictures) => {
      const [focused, plain] = await Promise.all(
        pictures.map(async (picture) => {
          const bytes = Uint8Array.from(atob(picture), (letter) => letter.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes]));
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          context?.drawImage(image, 0, 0);
          return context;
        }),
      );
      const scale = (focused?.canvas.width ?? 0) / innerWidth;
      const lightAt = (picture: typeof focused, x: number, y: number) => {
        const { data } = picture?.getImageData(Math.round(x), Math.round(y), 1, 1) ?? {};
        const [red = 0, green = 0, blue = 0] = [...(data ?? [])].map((value) => {
          const share = value / 255;
          return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05;
      };
      const isSeen = (a: number, b: number) => Math.max(a, b) / Math.min(a, b) >= 3;

      const { top, right, bottom, left, width, height } = layer.getBoundingClientRect();
      const sides = [
        { x: left + width / 2, y: top, inX: 0, inY: 1 },
        { x: right, y: top + height / 2, inX: -1, inY: 0 },
        { x: left + width / 2, y: bottom, inX: 0, inY: -1 },
        { x: left, y: top + height / 2, inX: 1, inY: 0 },
      ];
      return sides.map(({ x, y, inX, inY }) => {
        // From about 6 pixels outside to 6 inside, where the padding still is.
        const steps = Array.from({ length: Math.round(12 * scale) }, (_, i) => i - 6 * scale);
        const lights = steps.map((step) => {
          const at = [x * scale + inX * step, y * scale + inY * step] as const;
          return { focused: lightAt(focused, ...at), plain: lightAt(plain, ...at) };
        });
        const beside = lights.at(-1)?.plain ?? 0;
        const seen = lights.filter(
          ({ focused, plain }) => isSeen(focused, plain) && isSeen(focused, beside),
        );
        return seen.length / scale;
      });
    },
    [focused, plain],
  );
}

for (const look of ['platform', 'neutral'] as const) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`a dialog and a popover in it show their focus, look ${look} in ${colorScheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await openProject(page, look, { path: '/?layers' });
      await button(page, 'Ask').press('Enter');
      const dialog = page.getByRole('dialog');
      // The ring is 2 thick, and its edge can fall between two pixels of the screen.
      for (const side of await ringOf(dialog)) expect(side).toBeGreaterThan(1.5);

      await button(page, 'Share in it').press('Enter');
      const layer = popover(page, 'Share in it');
      // Its script puts it beside the button a frame later, which can be between two pictures.
      await expect(layer).toHaveAttribute('style', /top:/);
      await isInWindow(layer);
      for (const side of await ringOf(layer)) expect(side).toBeGreaterThan(1.5);
    });
  }
}

test.describe('a popover', () => {
  test('works with the keyboard and gives the focus back', async ({ page, browserName }) => {
    await open(page);
    const opener = button(page, 'Share');
    const layer = popover(page, 'Share');
    await goTo(opener);
    await page.keyboard.press('Enter');
    await expect(layer).toBeVisible();
    if (browserName !== 'webkit') {
      await page.keyboard.press('Tab');
      await expect(button(page, 'Add someone')).toBeFocused();
    } else await button(page, 'Add someone').focus();

    await page.keyboard.press('Escape');
    await expect(layer).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('closes at a click beside it and on its button, and not in it', async ({ page }) => {
    await open(page);
    const layer = popover(page, 'Share');
    await button(page, 'Share').click();
    await layer.getByText('Ann may look.').click();
    await expect(layer).toBeVisible();
    await button(page, 'Share').click();
    await expect(layer).toBeHidden();

    await button(page, 'Share').click();
    await expect(layer).toBeVisible();
    await page.getByRole('heading', { name: 'Layers' }).click();
    await expect(layer).toBeHidden();
  });

  test('closes at a tap beside it where the browser does not do that', async ({ page }) => {
    await open(page);
    const layer = popover(page, 'Share');
    // As on an iPhone before iOS 18.3: open, and with nothing of the browser that closes it.
    await layer.evaluate((layer: HTMLElement) => {
      layer.popover = 'manual';
      layer.showPopover();
    });
    await isInWindow(layer);
    await layer.getByText('Ann may look.').click();
    await expect(layer).toBeVisible();
    await page.getByRole('heading', { name: 'Layers' }).click();
    await expect(layer).toBeHidden();
  });

  test('moves with its button, and grows and scrolls inside the window', async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 400 });
    await open(page);
    await button(page, 'Share').click();
    const layer = popover(page, 'Share');
    await isInWindow(layer);
    const distance = async () => {
      const [a, b] = [await layer.boundingBox(), await button(page, 'Share').boundingBox()];
      return Math.round((a?.y ?? 0) - (b?.y ?? 0) - (b?.height ?? 0));
    };
    expect(await distance()).toBe(6);
    await page.evaluate(() => scrollBy(0, 40));
    await expect.poll(distance).toBe(6);
    for (let i = 0; i < 12; i++) await button(page, 'Add someone').click();
    await isInWindow(layer);
    await page.keyboard.press('Escape');

    await page.evaluate(() => scrollTo(0, 0));
    await button(page, 'Long').click();
    const long = popover(page, 'Long');
    await isInWindow(long);
    await long.getByText('Line 60').scrollIntoViewIfNeeded();
    await expect(long.getByText('Line 60')).toBeInViewport();
    expect(await long.evaluate((long) => long.scrollTop)).toBeGreaterThan(100);
  });

  test('keeps the dialog open at Escape where the browser would close both', async ({ page }) => {
    await open(page);
    await button(page, 'Ask').click();
    const layer = popover(page, 'Share in it');
    // As in Chrome 123 and Safari 18.0: nothing of the browser closes only the popover.
    await layer.evaluate((layer: HTMLElement) => {
      layer.popover = 'manual';
      layer.showPopover();
    });
    await isInWindow(layer);
    await page.keyboard.press('Escape');
    await expect(layer).toBeHidden();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('does nothing when the app keeps it closed', async ({ page }) => {
    await open(page);
    await button(page, 'Ask').click();
    await button(page, 'Never').click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('closes in a dialog at Escape, and the dialog stays', async ({ page }) => {
    await open(page);
    await button(page, 'Ask').click();
    await button(page, 'Share in it').click();
    await isInWindow(popover(page, 'Share in it'));
    await button(page, 'Even more').click();
    await isInWindow(popover(page, 'Even more'));
    await page.keyboard.press('Escape');
    await expect(popover(page, 'Even more')).toBeHidden();
    await expect(popover(page, 'Share in it')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(popover(page, 'Share in it')).toBeHidden();
    await expect(page.getByRole('dialog')).toBeVisible();
  });
});

test.describe('a tooltip', () => {
  test('shows for the keyboard, and goes at Escape and with the focus', async ({ page }) => {
    await open(page);
    const bin = button(page, 'Bin');
    await expect(bin).toHaveAccessibleDescription(/^Goes for good/);
    await goTo(bin);
    await isInWindow(tooltipOf(bin));
    await page.keyboard.press('Escape');
    await expect(tooltipOf(bin)).toBeHidden();
    await expect(bin).toBeFocused();

    await goTo(button(page, 'Save'));
    await goTo(bin);
    await expect(tooltipOf(bin)).toBeVisible();
    await goTo(button(page, 'Save'));
    await expect(tooltipOf(bin)).toBeHidden();
  });

  test('shows under a mouse and stays when that goes to the text', async ({ page, isMobile }) => {
    test.skip(isMobile, 'A phone has no pointer.');
    await open(page);
    const bin = button(page, 'Bin');
    await bin.hover();
    await expect(tooltipOf(bin)).toBeVisible();
    await tooltipOf(bin).hover();
    await page.waitForTimeout(400);
    await expect(tooltipOf(bin)).toBeVisible();
    await page.mouse.move(500, 5);
    await expect(tooltipOf(bin)).toBeHidden();
  });

  test('stays when the mouse goes away while the keyboard is on the button', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'A phone has no pointer.');
    await open(page);
    const bin = button(page, 'Bin');
    await goTo(bin);
    await bin.hover();
    await page.mouse.move(500, 5);
    await page.waitForTimeout(400);
    await expect(tooltipOf(bin)).toBeVisible();
  });

  test('does not show after a click or a tap', async ({ page, isMobile }) => {
    await open(page);
    const both = button(page, 'Both');
    if (isMobile) await both.tap();
    else await both.click();
    await expect(page.getByText('Only you.')).toBeVisible();
    await page.waitForTimeout(700);
    await expect(page.locator('.ui-tooltip:popover-open')).toHaveCount(0);
    await expect(both).toHaveAccessibleDescription('Who may see this page');
  });

  test('can be the name of a button', async ({ page }) => {
    await open(page);
    await expect(button(page, 'Look again')).toHaveText('↻');
  });

  test('is the name of a button with only an icon', async ({ page }) => {
    await open(page);
    const close = button(page, 'Close it');
    await expect(close).toHaveAccessibleName('Close it');
    await expect(close.locator('.ui-icon')).toHaveAttribute('aria-hidden', 'true');
    await goTo(close);
    await isInWindow(tooltipOf(close));
  });

  test('hides another one, so that one shows at a time', async ({ page, isMobile }) => {
    test.skip(isMobile, 'A phone has no pointer.');
    await open(page);
    const [more, close] = [button(page, 'More of it'), button(page, 'Close it')];
    await goTo(more);
    await expect(tooltipOf(more)).toBeVisible();
    await close.hover();
    await expect(tooltipOf(close)).toBeVisible();
    await expect(page.locator('.ui-tooltip:popover-open')).toHaveCount(1);
    await expect(more).toBeFocused();
  });

  test('goes in a dialog at Escape, and the dialog stays', async ({ page }) => {
    await open(page);
    await button(page, 'Ask').click();
    const bin = button(page, 'Bin in it');
    await goTo(bin);
    await expect(tooltipOf(bin)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tooltipOf(bin)).toBeHidden();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
  });
});

test.describe('a message', () => {
  test('goes after 8 seconds, and stays with something to do', async ({ page }) => {
    await page.clock.install();
    await open(page);
    await button(page, 'Remove').click();
    await button(page, 'Save').click();
    await isInWindow(list(page));
    await page.mouse.move(5, 5);
    await page.clock.runFor(7_000);
    await expect(list(page).getByText('Saved.')).toBeVisible();
    await page.clock.runFor(2_000);
    await expect(list(page).getByText('Saved.')).toHaveCount(0);
    await page.clock.runFor(600_000);
    await list(page).getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Undone 1 times')).toBeVisible();
    await expect(list(page)).toHaveCount(0);
  });

  test('leaves someone who is typing alone', async ({ page }) => {
    await page.clock.install();
    await open(page);
    await button(page, 'Later').click();
    await button(page, 'Ask').click();
    const field = page.getByRole('textbox', { name: 'Name' });
    await field.pressSequentially('Half a na');
    await page.clock.runFor(1_500);
    await expect(list(page).getByText('New version.')).toBeVisible();
    await expect(field).toBeFocused();
    await page.keyboard.type('me');
    await expect(field).toHaveValue('Half a name');
  });

  test('says once when it is gone: closed, used, or pushed out', async ({ page }) => {
    await page.clock.install();
    await open(page);
    const later = async () => {
      await button(page, 'Later').click();
      await page.clock.runFor(1_100);
    };
    await later();
    await expect(page.getByText('Gone 0 times')).toBeVisible();
    await list(page).getByRole('button', { name: 'Close' }).click();
    await expect(page.getByText('Gone 1 times')).toBeVisible();
    await later();
    await list(page).getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Gone 2 times')).toBeVisible();
    await later();
    for (let i = 0; i < 3; i++) await button(page, 'Remove').click();
    await expect(page.getByText('Gone 3 times')).toBeVisible();
  });

  test('waits while the focus is in it, and then gives that back', async ({ page }) => {
    await page.clock.install();
    await open(page);
    await goTo(button(page, 'Save'));
    await page.keyboard.press('Enter');
    await list(page).getByRole('button', { name: 'Close' }).focus();
    await page.clock.runFor(60_000);
    await expect(list(page).getByText('Saved.')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(list(page)).toHaveCount(0);
    await expect(button(page, 'Save')).toBeFocused();
  });

  test('is read out each time, also with the same words, and an old one is not', async ({
    page,
  }) => {
    await open(page);
    const status = page.locator('main > [role="status"]');
    await expect(status).toHaveText('');
    await status.evaluate((status) => {
      const heard: string[] = [];
      let emptied = 0;
      Object.assign(window, { heard });
      new MutationObserver(() => {
        const text = status.textContent ?? '';
        if (!text) emptied = performance.now();
        const isTooSoon = text && emptied && performance.now() - emptied < 150;
        heard.push(isTooSoon ? `${text} Too soon.` : text);
      }).observe(status, { childList: true, characterData: true, subtree: true });
    });
    await button(page, 'Remove').click();
    await expect(status).toHaveText('Page removed.');
    await button(page, 'Save').click();
    await expect(status).toHaveText('Saved.');
    await button(page, 'Save').click();
    await expect(list(page).getByRole('listitem')).toHaveCount(3);
    await page.waitForTimeout(400);
    await list(page).getByRole('button', { name: 'Close' }).last().click();
    await expect(list(page).getByRole('listitem')).toHaveCount(2);
    await page.waitForTimeout(400);
    // VoiceOver needs the silence in between: without it, it does not read the second "Saved.".
    expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([
      'Page removed.',
      '',
      'Saved.',
      '',
      'Saved.',
      '',
    ]);
  });

  test('is not read out again when a dialog opens and closes', async ({ page }) => {
    await page.clock.install();
    await open(page);
    await page.evaluate(() => {
      const heard: string[] = [];
      Object.assign(window, { heard });
      new MutationObserver((changes) => {
        for (const { addedNodes } of changes) {
          for (const node of addedNodes) {
            if (!(node instanceof Element)) continue;
            const isSaid = node.parentElement?.role === 'status';
            const said = isSaid ? node : node.querySelector('[role="status"] > span');
            if (said) heard.push(said.textContent ?? '');
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await button(page, 'Remove').click();
    await expect(list(page)).toBeVisible();
    await page.clock.runFor(1_500);
    for (let i = 0; i < 2; i++) {
      await button(page, 'Ask').click();
      await expect(page.getByRole('dialog').locator('.ui-messages')).toBeVisible();
      // Long enough for the silence before a message.
      await page.clock.runFor(300);
      // Safari 18.0 does not close it from a field.
      await button(page, 'Remove in it').focus();
      await page.keyboard.press('Escape');
      await expect(page.locator('main > .ui-messages')).toBeVisible();
      await page.clock.runFor(300);
    }
    expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([
      'Page removed.',
    ]);
  });

  test('lets a click through beside a short one', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await open(page);
    await button(page, 'Remove').click();
    await button(page, 'Save').click();
    const [box, short] = [
      await list(page).boundingBox(),
      await list(page).getByRole('listitem').last().boundingBox(),
    ];
    const under = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x ?? 0, y ?? 0)?.closest('.ui-messages'),
      [(box?.x ?? 0) + 5, (short?.y ?? 0) + 10],
    );
    expect(short?.x).toBeGreaterThan((box?.x ?? 0) + 20);
    expect(under).toBeFalsy();
  });

  test('keeps those with something to do when there are too many', async ({ page }) => {
    await open(page);
    for (const name of ['Remove', 'Save', 'Remove', 'Save']) await button(page, name).click();
    await expect(list(page).getByRole('listitem')).toHaveText([
      /Page removed/,
      /Page removed/,
      /Saved/,
    ]);
  });

  test('works in an open dialog, by mouse and by keyboard', async ({ page }) => {
    await open(page);
    await button(page, 'Remove').click();
    await button(page, 'Ask').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Remove in it', exact: true }).click();
    const messages = dialog.locator('.ui-messages');
    await isInWindow(messages);
    await expect(messages.getByRole('listitem')).toHaveCount(2);
    await expect(list(page)).toHaveCount(1);
    await expect(dialog.getByRole('status')).toHaveText('Removed in it.');
    await messages.getByRole('button', { name: 'Undo' }).last().click();
    await expect(page.getByText('Undone 1 times')).toBeAttached();

    await dialog.getByLabel('Name').focus();
    await messages.getByRole('button', { name: 'Undo' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Undone 2 times')).toBeAttached();
    await expect(dialog.getByLabel('Name')).toBeFocused();
    await expect(dialog).toBeVisible();
  });

  test('stays when the dialog that told it closes', async ({ page }) => {
    await open(page);
    await button(page, 'Ask').click();
    await button(page, 'Save and close').click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(list(page).getByText('Saved, and closed.')).toBeVisible();
    await expect(page.locator('main > [role="status"]')).toHaveText('Saved, and closed.');
  });

  test('goes to the top while the keyboard of a phone is there', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await open(page);
    await button(page, 'Remove').click();
    const top = async () => (await list(page).boundingBox())?.y ?? 0;
    expect(await top()).toBeGreaterThan(500);
    // The engines have no such keyboard. It leaves the page as it is, and what is seen of it less.
    const keyboard = (height: number, offsetTop: number) =>
      page.evaluate(
        (seen) => {
          for (const [name, value] of Object.entries(seen)) {
            Object.defineProperty(visualViewport, name, { value, configurable: true });
          }
          visualViewport?.dispatchEvent(new Event('resize'));
        },
        { height, offsetTop },
      );
    await keyboard(400, 60);
    expect(await top()).toBe(60);
    await keyboard(700, 0);
    expect(await top()).toBeGreaterThan(500);
  });

  test('fits on a small phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await open(page);
    for (let i = 0; i < 3; i++) await button(page, 'Remove').click();
    await isInWindow(list(page));
    await expect(list(page).getByRole('listitem')).toHaveCount(3);
  });
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility errors with all of them open, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page);
    await button(page, 'Remove').click();
    await button(page, 'Save').click();
    await button(page, 'Share').click();
    await goTo(button(page, 'Bin'));
    await expect(page.locator(':popover-open')).toHaveCount(3);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}

test('has an edge for who has a few colours of their own', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari does not have this.');
  await page.emulateMedia({ forcedColors: 'active' });
  await open(page);
  await button(page, 'Save').click();
  await goTo(button(page, 'Bin'));
  for (const layer of ['.ui-tooltip:popover-open', '.ui-message']) {
    const [edge, ground, style] = await page.locator(layer).evaluate((layer) => {
      const { borderTopColor, backgroundColor, borderTopStyle } = getComputedStyle(layer);
      return [borderTopColor, backgroundColor, borderTopStyle];
    });
    expect(style).toBe('solid');
    expect(edge).not.toBe(ground);
    expect(edge).not.toBe('rgba(0, 0, 0, 0)');
  }
});

test('appears with the movement of the look, and at once for who asked for less', async ({
  page,
}) => {
  const moves = async () => {
    await openProject(page, 'platform', { path: '/?layers' });
    await page.addStyleTag({ content: ':root { --duration: 60s; --enter: translateY(9px); }' });
    await button(page, 'Save').click();
    await button(page, 'Share').click();
    await goTo(button(page, 'Bin'));
    await expect(page.locator(':popover-open')).toHaveCount(3);
    return page
      .locator(':popover-open, .ui-message')
      .evaluateAll((layers) => layers.map((layer) => layer.getAnimations().length));
  };
  expect((await moves()).sort()).toEqual([0, 2, 2, 2]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await moves()).toEqual([0, 0, 0, 0]);
});

test('listens to nothing while it is closed', async ({ page }) => {
  await page.addInitScript(() => {
    const live: string[] = [];
    Object.assign(window, { live });
    const drop = (type: string) => {
      if (live.includes(type)) live.splice(live.indexOf(type), 1);
    };
    for (const target of [window, window.visualViewport]) {
      if (!target) continue;
      const [add, remove] = [target.addEventListener, target.removeEventListener];
      target.addEventListener = (...given: Parameters<typeof add>) => {
        const [type, , options] = given;
        live.push(type);
        if (typeof options === 'object') {
          options.signal?.addEventListener('abort', () => drop(type));
        }
        add.apply(target, given);
      };
      target.removeEventListener = (...given: Parameters<typeof remove>) => {
        drop(given[0]);
        remove.apply(target, given);
      };
    }
  });
  await open(page);
  await expect(button(page, 'Share')).toBeVisible();
  const live = () =>
    page.evaluate(() => [...(window as unknown as { live: string[] }).live].sort());
  const before = await live();
  expect(before).not.toContain('scroll');

  const bin = button(page, 'Bin');
  for (const [show, hide] of [
    [() => button(page, 'Share').click(), () => page.keyboard.press('Escape')],
    [() => goTo(bin), () => page.keyboard.press('Escape')],
    [
      () => button(page, 'Remove').click(),
      () => list(page).getByRole('button', { name: 'Close' }).click(),
    ],
  ] as const) {
    await show();
    await expect.poll(live).toContain('scroll');
    await hide();
    await expect.poll(live).toEqual(before);
  }
});

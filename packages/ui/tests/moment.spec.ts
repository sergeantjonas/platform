// The moment that graphs share, and the choice of a period, in the small project.

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { openProject } from './open.ts';

const open = (page: Page) => openProject(page, 'platform', { path: '/?moment' });
const graph = (page: Page, name: string) => page.getByRole('img', { name });
const slider = (page: Page) => page.getByRole('slider', { name: 'Moment' });
const shown = (page: Page) => page.getByRole('status', { name: 'Shown' });
const radio = (page: Page, name: string) => page.getByRole('radio', { name });
const asked = (page: Page) => page.evaluate(() => document.documentElement.dataset.asked);

/** A place on a graph, as a part of its width. */
async function placeOn(page: Page, name: string, share: number) {
  await graph(page, name).scrollIntoViewIfNeeded();
  const box = await graph(page, name).boundingBox();
  if (!box) throw new Error(`The graph ${name} is not there.`);
  return { x: box.x + box.width * share, y: box.y + box.height / 2 };
}
async function pointAt(page: Page, name: string, share: number): Promise<void> {
  const { x, y } = await placeOn(page, name, share);
  await page.mouse.move(x, y);
}
async function clickOn(page: Page, name: string, share: number): Promise<void> {
  const { x, y } = await placeOn(page, name, share);
  await page.mouse.click(x, y);
}
const pointBeside = (page: Page) => page.mouse.move(2, 2);

/** Where the line on a graph stands, as a part of its width, or `null` without one. */
const lineOn = (page: Page, name: string) =>
  graph(page, name).evaluate((graph) => {
    const line = getComputedStyle(graph, '::after');
    if (line.content === 'none') return null;
    return Math.round((Number.parseFloat(line.left) / graph.clientWidth) * 1000) / 1000;
  });

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility errors, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page);
    await clickOn(page, 'Memory', 0.25);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}

test.describe('with a mouse', () => {
  test.skip(({ isMobile }) => isMobile, 'A phone has none.');

  test('pointing is a look in passing, and a click keeps the moment', async ({ page }) => {
    await open(page);
    await expect(shown(page)).toHaveText('now');
    expect(await lineOn(page, 'Memory')).toBeNull();

    await pointAt(page, 'Memory', 0.255);
    await expect(shown(page)).toHaveText('25');
    await expect(slider(page)).toHaveValue('25');
    // In the middle of the step, on each graph but the one with days of its own.
    expect(await lineOn(page, 'Memory')).toBeCloseTo(25.5 / 101, 2);
    expect(await lineOn(page, 'In a row')).toBeCloseTo(25.5 / 101, 2);
    expect(await lineOn(page, 'Disk')).toBeNull();
    await pointBeside(page);
    await expect(shown(page)).toHaveText('now');

    await clickOn(page, 'Memory', 0.255);
    await pointAt(page, 'Memory', 0.7);
    await expect(shown(page)).toHaveText('70');
    await pointBeside(page);
    await expect(shown(page)).toHaveText('25');

    await page.getByRole('button', { name: 'Back to now' }).click();
    await expect(shown(page)).toHaveText('now');
    await expect(page.getByRole('button', { name: 'Back to now' })).toBeDisabled();
  });

  test('a click on a graph in a row only opens the row, and one apart does nothing', async ({
    page,
  }) => {
    await open(page);
    await clickOn(page, 'In a row', 0.6);
    await pointBeside(page);
    await expect(page.getByText('What it opens to')).toBeVisible();
    await clickOn(page, 'Disk', 0.4);
    await expect(shown(page)).toHaveText('now');
  });
});

test('a click or a tap that the page used for something else keeps nothing', async ({
  page,
  isMobile,
}) => {
  await open(page);
  await page.getByRole('checkbox', { name: 'Clicks are for the page' }).check();
  const { x, y } = await placeOn(page, 'Memory', 0.3);
  if (isMobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await pointBeside(page);
  await expect(shown(page)).toHaveText('now');
});

test('goes on with a start that grows by a part of a step', async ({ page }) => {
  await open(page);
  await slider(page).press('Home');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  const on = page.getByRole('button', { name: 'Half a step on' });
  for (const step of ['5', '4', '4', '3']) {
    await on.click();
    await expect(shown(page)).toHaveText(step);
  }
});

test('draws no graph again when the moment moves', async ({ page }) => {
  await open(page);
  const before = await asked(page);
  expect(Number(before)).toBeGreaterThan(0);
  await slider(page).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
  await expect(shown(page)).toHaveText('95');
  await pointAt(page, 'Memory', 0.3);
  await expect(shown(page)).toHaveText('30');
  expect(await asked(page)).toBe(before);
});

test('goes with the keyboard, and says the moment in words', async ({ page }) => {
  await open(page);
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Now');
  await slider(page).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Hour 99');
  await page.keyboard.press('Home');
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Hour 0');
  await expect(shown(page)).toHaveText('0');
  await page.keyboard.press('End');
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Now');
  await expect(page.getByRole('button', { name: 'Back to now' })).toBeDisabled();
});

test('loses no step of the slider in the moment that it appears', async ({ page }) => {
  await page.addInitScript(() => {
    // React listens to the moment in a next piece of work. It does that piece at once when
    // the first one was quick, so here each one seems to take long.
    let time = 0;
    performance.now = () => {
      time += 10;
      return time;
    };
    // This runs between the two.
    new MutationObserver((_, observer) => {
      const slider = document.querySelector<HTMLInputElement>('input[type=range]');
      if (!slider) return;
      observer.disconnect();
      for (let i = 0; i < 3; i++) {
        slider.stepDown();
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await open(page);
  await expect(shown(page)).toHaveText('97');
  await expect(slider(page)).toHaveValue('97');
});

test('stays the same time in another view and with new values, and ends with another period', async ({
  page,
}) => {
  await open(page);
  await slider(page).focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await radio(page, 'Timeline').check();
  await expect(shown(page)).toHaveText('3');
  expect(await lineOn(page, 'Memory')).toBeCloseTo(3.5 / 101, 2);

  const on = page.getByRole('button', { name: 'Two steps on' });
  await on.click();
  await expect(shown(page)).toHaveText('1');
  expect(await lineOn(page, 'Memory')).toBeCloseTo(1.5 / 101, 2);
  // Now it is from before the graphs.
  await on.click();
  await expect(shown(page)).toHaveText('now');

  await slider(page).press('Home');
  await radio(page, 'Week').check();
  await expect(shown(page)).toHaveText('now');
  expect(await lineOn(page, 'Memory')).toBeNull();
});

test('keeps the moment under a finger that taps', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Only a phone has one.');
  await open(page);
  const tap = async (name: string, share: number) => {
    const { x, y } = await placeOn(page, name, share);
    await page.touchscreen.tap(x, y);
  };
  await tap('Memory', 0.5);
  await expect(shown(page)).toHaveText('50');
  await tap('In a row', 0.2);
  await expect(page.getByText('What it opens to')).toBeVisible();
  await expect(shown(page)).toHaveText('50');
});

test('keeps the last moment under a finger that moved, and none when it scrolled', async ({
  page,
  isMobile,
  browserName,
}) => {
  test.skip(!isMobile || browserName !== 'chromium', 'Only there a test can move a finger.');
  await open(page);
  const finger = await page.context().newCDPSession(page);
  const { x, y } = await placeOn(page, 'Memory', 0.2);
  const to = await placeOn(page, 'Memory', 0.6);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
    finger.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: x === undefined || y === undefined ? [] : [{ x, y }],
    });
  await touch('touchStart', x, y);
  for (let i = 1; i <= 8; i++) await touch('touchMove', x + ((to.x - x) * i) / 8, y);
  await touch('touchEnd');
  await expect(shown(page)).toHaveText('60');

  // Also one that came back to where it began.
  await touch('touchStart', x, y);
  for (const way of [20, 60, 20, 2]) await touch('touchMove', x + way, y);
  await touch('touchEnd');
  await expect(shown(page)).toHaveText(/^2\d$/);

  await page.getByRole('button', { name: 'Back to now' }).click();
  await page.evaluate(() => {
    document.body.style.minHeight = '300vh';
  });
  await touch('touchStart', x, y);
  for (let i = 1; i <= 8; i++) await touch('touchMove', x, y - i * 15);
  await touch('touchEnd');
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await expect(shown(page)).toHaveText('now');
});

test('has a slider that is large enough for a finger, and no wider than the page', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page);
  const box = await slider(page).boundingBox();
  if (isMobile) expect(box?.height).toBe(44);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(sideways).toBeLessThanOrEqual(0);
});

test('a choice has a name, goes with the arrows, and says what was chosen', async ({
  page,
  isMobile,
}) => {
  await open(page);
  const heights = await page
    .locator('.ui-choice label')
    .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height));
  expect(heights).toEqual(Array(4).fill(isMobile ? 44 : 34));
  const period = page.getByRole('group', { name: 'Period' });
  await expect(period.getByRole('radio')).toHaveCount(2);
  await expect(radio(page, 'Day')).toBeChecked();
  await radio(page, 'Day').focus();
  await page.keyboard.press('ArrowRight');
  await expect(radio(page, 'Week')).toBeChecked();
  await expect(radio(page, 'Week')).toBeFocused();
  await expect(radio(page, 'Week')).toHaveCSS('outline-style', 'solid');
  await expect(slider(page)).toHaveAttribute('max', '50');
  // The other one has a name of its own in the form, so it stays.
  await expect(radio(page, 'Overview')).toBeChecked();
});

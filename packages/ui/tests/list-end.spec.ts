// The end of a long list, in the small project, with the queries of a real project.

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { openProject } from './open.ts';

type Answers = {
  pages?: number;
  fails?: (asked: number) => boolean;
  wait?: (asked: number) => unknown;
};

/** Opens the list. Each page has 10 rows, and the server answers as it is told. */
async function open(page: Page, byHand: boolean, answers: Answers = {}): Promise<string[]> {
  const { pages = 4, fails = () => false, wait } = answers;
  const asked: string[] = [];
  await page.route('**/api/rows*', async (route) => {
    const nr = Number(new URL(route.request().url()).searchParams.get('after') ?? 1);
    asked.push(String(nr));
    const isFailing = fails(asked.length);
    await wait?.(asked.length);
    if (isFailing) return route.fulfill({ status: 500, json: {} });
    const items = Array.from({ length: 10 }, (_, i) => ({ id: (nr - 1) * 10 + i + 1 }));
    return route.fulfill({ json: { items, next: nr < pages ? String(nr + 1) : null } });
  });
  await openProject(page, 'platform', { path: `/?list${byHand ? '-by-hand' : ''}` });
  return asked;
}
const rows = (page: Page) => page.getByRole('listitem');
const button = (page: Page, name: string) => page.getByRole('button', { name });
const status = (page: Page) => page.getByRole('status');

test('shows more at a click, keeps the focus, and says what came', async ({ page }) => {
  await open(page, true, { pages: 3 });
  await expect(rows(page)).toHaveCount(10);
  await button(page, 'Show more').focus();
  await page.keyboard.press('Enter');
  await expect(rows(page)).toHaveCount(20);
  await expect(status(page)).toHaveText('10 more, 20 in all');
  await expect(button(page, 'Show more')).toBeFocused();

  // The button goes with the last page, and the focus stays in its place.
  await page.keyboard.press('Enter');
  await expect(rows(page)).toHaveCount(30);
  await expect(status(page)).toHaveText('10 more, 30 in all');
  await expect(page.getByText('That is all.')).toBeVisible();
  await expect(page.locator('.ui-list-end')).toBeFocused();
  await expect(button(page, 'Show more')).toHaveCount(0);
});

test('keeps the focus after a click on the last page too', async ({ page }) => {
  // Safari gives it to what is around the button, and the others to the button.
  await open(page, true, { pages: 2 });
  await button(page, 'Show more').click();
  await expect(rows(page)).toHaveCount(20);
  await expect(button(page, 'Show more')).toHaveCount(0);
  await expect(page.locator('.ui-list-end')).toBeFocused();
});

test('says only the count of the rows that came last', async ({ page }) => {
  // Slow enough to be drawn as loading.
  await open(page, true, { wait: () => new Promise((done) => setTimeout(done, 300)) });
  await expect(rows(page)).toHaveCount(10);
  const said = await status(page).evaluateHandle((status) => {
    const said: (string | null)[] = [];
    const listen = () => said.push(status.textContent);
    new MutationObserver(listen).observe(status, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    return said;
  });
  for (const count of [20, 30]) {
    await button(page, 'Show more').click();
    await expect(rows(page)).toHaveCount(count);
  }
  await expect(status(page)).toHaveText('10 more, 30 in all');
  expect(await said.jsonValue()).toEqual([
    'Loading…',
    '10 more, 20 in all',
    'Loading…',
    '10 more, 30 in all',
  ]);
});

test('waits for a click when it may not load by itself', async ({ page }) => {
  const asked = await open(page, true);
  await expect(rows(page)).toHaveCount(10);
  await page.getByText('The footer').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  expect(asked).toEqual(['1']);
  await expect(page.getByText('The footer')).toBeInViewport();
});

test('loads by itself near the end, a page at a time, until the end is away', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 700 });
  const asked = await open(page, false, { pages: 9 });
  // A page is 800 px high, and the window with what is ahead of it 1300.
  await expect(rows(page)).toHaveCount(20);
  await page.waitForTimeout(500);
  expect(asked).toEqual(['1', '2']);

  await page.evaluate(() => scrollTo({ top: 900, behavior: 'instant' }));
  await expect(rows(page)).toHaveCount(30);
  await page.waitForTimeout(500);
  expect(asked).toEqual(['1', '2', '3']);
  expect(await page.evaluate(() => scrollY)).toBe(900);
});

test('says that a page did not come, and does not ask again by itself', async ({ page }) => {
  const asked = await open(page, false, {
    pages: 2,
    fails: (times) => times === 2 || times === 3,
  });
  await expect(page.getByRole('alert')).toHaveText('The server did not answer.');
  await expect(rows(page)).toHaveCount(10);
  await page.waitForTimeout(500);
  expect(asked).toEqual(['1', '2']);

  const first = await page.getByRole('alert').elementHandle();
  await button(page, 'Try again').press('Enter');
  // Another element, so a screen reader says it again.
  await expect.poll(() => first?.evaluate((alert) => alert.isConnected)).toBe(false);
  await expect(button(page, 'Try again')).toBeFocused();
  await button(page, 'Try again').press('Enter');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(20);
});

test('does not ask for more by itself when the list is asked again in vain', async ({ page }) => {
  const asked = await open(page, false, { fails: (times) => times > 1 });
  await expect(page.getByRole('alert')).toBeVisible();
  const first = await page.getByRole('alert').elementHandle();
  // More than the minute that an answer stays fresh, and then back in the tab.
  await page.evaluate(() => {
    const now = Date.now();
    Date.now = () => now + 120_000;
    dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => asked).toEqual(['1', '2', '1']);
  await page.waitForTimeout(500);
  expect(asked).toEqual(['1', '2', '1']);
  // The same element, so nothing is read again.
  expect(await first?.evaluate((alert) => alert.isConnected)).toBe(true);
});

test('waits for the network, and goes on when it is back', async ({ page }) => {
  await open(page, true);
  await expect(rows(page)).toHaveCount(10);
  await page.evaluate(() => dispatchEvent(new Event('offline')));
  await button(page, 'Show more').click();
  await expect(button(page, 'Loading…')).toHaveAttribute('aria-disabled', 'true');
  await expect(status(page)).toHaveText('Loading…');
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect(rows(page)).toHaveCount(20);
});

test('a first page that did not come can be asked again, and keeps the focus', async ({ page }) => {
  let go = () => {};
  await open(page, true, {
    fails: (times) => times === 1,
    wait: (times) => (times === 2 ? new Promise<void>((done) => (go = done)) : undefined),
  });
  await expect(page.getByRole('alert')).toBeVisible();
  await button(page, 'Try again').press('Enter');
  await expect(button(page, 'Loading…')).toBeFocused();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(status(page)).toHaveText('Loading…');
  go();
  await expect(rows(page)).toHaveCount(10);
  await expect(button(page, 'Show more')).toBeFocused();
});

test('another list starts without what went wrong in this one or before', async ({ page }) => {
  let isSlow = false;
  await open(page, true, {
    fails: (times) => times === 2 || times === 3,
    wait: () => isSlow && new Promise((done) => setTimeout(done, 1000)),
  });
  await expect(rows(page)).toHaveCount(10);
  await button(page, 'Only other').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await button(page, 'Only all').click();
  await expect(rows(page)).toHaveCount(10);
  await expect(page.getByRole('alert')).toHaveCount(0);

  // It failed before, and is asked again now.
  isSlow = true;
  await button(page, 'Only other').click();
  await expect(status(page)).toHaveText('Loading…');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('alert')).toBeVisible();
  await button(page, 'Try again').click();
  await expect(rows(page)).toHaveCount(10);
});

test('says nothing when the list is only asked again without a network', async ({ page }) => {
  await open(page, true);
  await expect(rows(page)).toHaveCount(10);
  await page.evaluate(() => {
    const now = Date.now();
    Date.now = () => now + 120_000;
    dispatchEvent(new Event('offline'));
    dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(300);
  await expect(button(page, 'Show more')).not.toHaveAttribute('aria-disabled');
  await expect(status(page)).toHaveText('');
});

test('hears of an answer that is there at once', async ({ page }) => {
  // Before React can draw that anything was asked.
  await page.addInitScript(() => {
    const answers: (() => Response)[] = [];
    const rows = (nr: number) => () =>
      Response.json({
        items: Array(10)
          .fill({ id: nr })
          .map((_, i) => ({ id: nr * 10 + i })),
        next: 'x',
      });
    const fails = () => new Response('{}', { status: 500 });
    answers.push(fails, fails, rows(1), fails, fails, rows(2));
    window.fetch = async () => (answers.shift() ?? fails)();
  });
  await openProject(page, 'platform', { path: '/?list-by-hand' });
  for (const count of [0, 10]) {
    if (count > 0) await button(page, 'Show more').click();
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    const first = await alert.elementHandle();
    await button(page, 'Try again').click();
    await expect.poll(() => first?.evaluate((alert) => alert.isConnected)).toBe(false);
    await expect(alert).toBeVisible();
    await expect(rows(page)).toHaveCount(count);
    await button(page, 'Try again').click();
    await expect(rows(page)).toHaveCount(count + 10);
    await expect(alert).toHaveCount(0);
  }
  await expect(status(page)).toHaveText('10 more, 20 in all');
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility errors, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page, true, { fails: (times) => times === 2 });
    await button(page, 'Show more').click();
    await expect(page.getByRole('alert')).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

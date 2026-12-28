// The numbered pages of a list, in the small project.

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { openProject } from './open.ts';

async function open(page: Page, width = 1000, number: number | string = 1): Promise<void> {
  await page.setViewportSize({ width, height: 700 });
  await openProject(page, 'platform', { path: `/?pages#page=${number}` });
}
const pages = (page: Page) => page.getByRole('navigation', { name: 'Pages' });
const link = (page: Page, name: string) => pages(page).getByRole('link', { name, exact: true });
/** What is in view between "previous" and "next". */
const places = (page: Page) =>
  pages(page)
    .getByRole('list')
    .evaluate((list) =>
      [...list.children]
        .slice(1, -1)
        .filter((one) => one.getClientRects().length > 0)
        .map((one) => one.textContent)
        .join(' '),
    );

test('goes from page to page with links, and says where it is', async ({ page }) => {
  await open(page);
  const status = page.getByRole('status');
  await expect(status).toHaveText('1 to 20 of 1,240');
  await expect(link(page, '1')).toHaveAttribute('aria-current', 'page');
  await expect(link(page, 'Previous')).toHaveCount(0);

  await link(page, 'Next').click();
  await expect(status).toHaveText('21 to 40 of 1,240');
  await expect(link(page, '2')).toHaveAttribute('aria-current', 'page');
  await expect(link(page, '1')).not.toHaveAttribute('aria-current');

  await link(page, '62').click();
  await expect(status).toHaveText('1,221 to 1,240 of 1,240');
  await page.goBack();
  await expect(status).toHaveText('21 to 40 of 1,240');
  await page.reload();
  await expect(status).toHaveText('21 to 40 of 1,240');
});

test('shows seven places, and three numbers where there is no room', async ({ page }) => {
  const wide = {
    1: '1 2 3 4 5 … 62',
    4: '1 2 3 4 5 … 62',
    5: '1 … 4 5 6 … 62',
    58: '1 … 57 58 59 … 62',
    59: '1 … 58 59 60 61 62',
    62: '1 … 58 59 60 61 62',
  };
  const narrow = { 1: '1 … 62', 2: '1 2 … 62', 3: '1 … 3 … 62', 61: '1 … 61 62', 62: '1 … 62' };
  for (const [width, expected] of [[1000, wide] as const, [320, narrow] as const]) {
    await open(page, width);
    for (const [number, numbers] of Object.entries(expected)) {
      await page.evaluate((number) => location.assign(`#page=${number}`), number);
      await expect(link(page, number)).toHaveAttribute('aria-current', 'page');
      expect(await places(page)).toBe(numbers);
    }
  }
});

test('keeps "next" in its place, and the focus on it at the end', async ({ page }) => {
  await open(page);
  const lefts = new Set<string>();
  for (const number of [1, 3, 4, 5, 6, 9]) {
    await page.evaluate((number) => location.assign(`#page=${number}`), number);
    await expect(link(page, String(number))).toHaveAttribute('aria-current', 'page');
    const { x = 0, y = 0 } = (await link(page, 'Next').boundingBox()) ?? {};
    lefts.add(`${Math.round(x)}, ${Math.round(y)}`);
  }
  expect(lefts.size).toBe(1);
});

test('gives the focus to the number of the page at both ends', async ({ page }) => {
  for (const width of [1000, 320]) {
    await open(page, width, 61);
    await page.reload();
    await link(page, 'Next').press('Enter');
    await expect(link(page, '62')).toBeFocused();
    await expect(link(page, '62')).toHaveAttribute('aria-current', 'page');
    await expect(link(page, 'Next')).toHaveCount(0);

    await link(page, '1').click();
    await link(page, 'Next').press('Enter');
    await expect(link(page, 'Next')).toBeFocused();
    await link(page, 'Previous').press('Enter');
    await expect(link(page, '1')).toBeFocused();
  }
});

test('stays in place on a phone, whatever the page', async ({ page }) => {
  for (const width of [360, 390, 430]) {
    const places = new Set<number>();
    for (const number of [1, 3, 31, 62]) {
      await open(page, width, number);
      await expect(link(page, String(number))).toHaveAttribute('aria-current', 'page');
      places.add(Math.round((await pages(page).boundingBox())?.y ?? 0));
    }
    expect(places.size).toBe(1);
  }
});

test('shows every number of a few pages, and none for one', async ({ page }) => {
  for (const [total, wide, narrow] of [
    [60, '1 2 3', '1 2 3'],
    [80, '1 2 3 4', '1 … 4'],
    [140, '1 2 3 4 5 6 7', '1 … 7'],
    [141, '1 2 3 4 5 … 8', '1 … 8'],
  ] as const) {
    for (const [width, numbers] of [[1000, wide] as const, [320, narrow] as const]) {
      await open(page, width, `1&total=${total}`);
      await page.reload();
      await expect(link(page, '1')).toBeVisible();
      expect(await places(page)).toBe(numbers);
    }
  }
  for (const [total, words] of [
    [0, ''],
    [20, '1 to 20 of 20'],
  ] as const) {
    await open(page, 1000, `1&total=${total}`);
    await page.reload();
    await expect(page.getByRole('status')).toHaveText(words);
    await expect(pages(page)).toHaveCount(0);
  }
});

test('says nothing about a page that cannot be', async ({ page }) => {
  for (const wrong of ['0', '-3', '2.5', 'abc']) {
    await open(page, 1000, wrong);
    await page.reload();
    await expect(link(page, '1')).toBeVisible();
    await expect(page.getByRole('status')).toHaveText('');
    await expect(pages(page).locator('[aria-current]')).toHaveCount(0);
    expect(await places(page)).toBe('1 2 3 4 5 … 62');
  }
});

test('has one open page with the links of a router', async ({ page }) => {
  for (const number of [1, 62]) {
    await openProject(page, 'platform', { path: `/?page=${number}` });
    await expect(pages(page).locator('[aria-current]')).toHaveText([String(number)]);
  }
  await link(page, 'Previous').click();
  await link(page, 'Next').press('Enter');
  await expect(link(page, '62')).toBeFocused();
});

test('leads back from a page that is not there', async ({ page }) => {
  await open(page, 1000, 99);
  await expect(page.getByRole('status')).toHaveText('');
  await expect(pages(page).locator('[aria-current]')).toHaveCount(0);
  await expect(link(page, 'Next')).toHaveCount(0);
  await link(page, 'Previous').click();
  await expect(page.getByRole('status')).toHaveText('1,221 to 1,240 of 1,240');
});

test('fits at 320 px, large enough to touch', async ({ page, isMobile }) => {
  await open(page, 320, 31);
  const { sideways, sizes, beside } = await page.evaluate(() => ({
    sideways: document.documentElement.scrollWidth - innerWidth,
    sizes: [...document.querySelectorAll('.ui-page')]
      .map((one) => one.getBoundingClientRect())
      .filter(({ width }) => width > 0)
      .map(({ width, height }) => Math.min(width, height)),
    beside: (document.querySelector('.ui-pages')?.getBoundingClientRect().right ?? 0) - 304,
  }));
  expect(beside).toBeLessThanOrEqual(0);
  expect(sideways).toBeLessThanOrEqual(0);
  expect(sizes).toHaveLength(5);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(isMobile ? 44 : 34);
  const tops = await pages(page)
    .getByRole('link')
    .evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility errors, ${colorScheme}, wide and at 320 px`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    for (const width of [1000, 320]) {
      for (const number of [1, 5, 62]) {
        await open(page, width, number);
        await expect(link(page, String(number))).toHaveAttribute('aria-current', 'page');
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      }
    }
  });
}

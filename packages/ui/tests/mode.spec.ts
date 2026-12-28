import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { openPage, openProject, serveFiles } from './open.ts';

const LIGHT = 'rgb(230, 233, 239)';
const DARK = 'rgb(17, 17, 19)';

test.use({ colorScheme: 'light' });
test.beforeEach(({ context }) => serveFiles(context));

const choose = (page: Page, value: string, cookie = {}) =>
  page
    .context()
    .addCookies([{ name: 'vyoh-mode', value, domain: '.vyoh.gg', path: '/', ...cookie }]);

test('follows the system until someone chooses', async ({ page }) => {
  await openPage(page);
  await expect(page.locator('body')).toHaveCSS('background-color', LIGHT);

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('body')).toHaveCSS('background-color', DARK);

  await page.getByRole('radio', { name: 'Light' }).check();
  await expect(page.locator('body')).toHaveCSS('background-color', LIGHT);
  await page.reload();
  await expect(page.locator('body')).toHaveCSS('background-color', LIGHT);

  await page.getByRole('radio', { name: 'System' }).check();
  await page.reload();
  await expect(page.locator('body')).toHaveCSS('background-color', DARK);
});

const pages = {
  'the test page': openPage,
  'a page with the plugin': (page: Page) => openProject(page, 'platform'),
};
for (const [name, open] of Object.entries(pages)) {
  test(`has the chosen mode in the first frame of ${name}`, async ({ page }) => {
    await choose(page, 'dark');
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      const look = () => {
        if (document.body) seen.push(getComputedStyle(document.body).backgroundColor);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });

    await open(page);

    await expect
      .poll(() => page.evaluate(() => (window as unknown as { seen: string[] }).seen.length))
      .toBeGreaterThan(3);
    const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
    expect([...new Set(seen)]).toEqual([DARK]);
  });
}

test('keeps the choice for a year, for every site under vyoh.gg', async ({ page }) => {
  const soon = Date.now() / 1000 + 60;
  await choose(page, 'dark', { expires: soon });

  await openPage(page, 'platform', 'hello.vyoh.gg');

  const [cookie, ...others] = await page.context().cookies('https://id.vyoh.gg');
  expect(others).toEqual([]);
  expect(cookie).toMatchObject({
    value: 'dark',
    domain: '.vyoh.gg',
    path: '/',
    secure: true,
    sameSite: 'Lax',
  });
  const days = ((cookie?.expires ?? 0) - Date.now() / 1000) / 86_400;
  expect(Math.round(days)).toBe(365);
});

test('keeps the choice for one address on another domain', async ({ page }) => {
  await choose(page, 'dark', { domain: 'notvyoh.gg' });

  await openPage(page, 'platform', 'notvyoh.gg');

  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  const [cookie, ...others] = await page.context().cookies();
  expect(others).toEqual([]);
  expect(cookie).toMatchObject({ domain: 'notvyoh.gg', secure: true });
});

test('follows the system when the cookie holds something else', async ({ page }) => {
  await choose(page, 'darker');
  await openPage(page);
  await expect(page.locator('html')).not.toHaveAttribute('data-mode');
});

test('leaves the mode of a look that has only one', async ({ page }) => {
  const html = readFileSync(join(import.meta.dirname, '../page/index.html'), 'utf8');
  await page.route('**/page/index.html*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: html.replace('<html', '<html data-mode="dark"'),
    }),
  );
  await choose(page, 'light');
  await openPage(page);
  await expect(page.locator('body')).toHaveCSS('background-color', DARK);
});

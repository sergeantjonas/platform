// The server draws each part, and a browser takes it over. React says what differs between
// the two, and one word of it fails the test. In production it would keep silent, and draw
// the page again or leave a wrong attribute as it is.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { serveFiles } from './open.ts';
import { folderOfProject } from './project.ts';

const manifest = readFileSync(join(import.meta.dirname, '../package.json'), 'utf8');
/** Every part of the package but the styles, the script in the head and these. */
const PARTS = Object.keys(JSON.parse(manifest).exports)
  .map((name) => name.slice(2))
  .filter((name) => !/[.*]/.test(name) && !['icons', 'vite', 'test'].includes(name));

/** Opens a page with the part as the server draws it, and gives back what is said about it. */
async function takeOver(page: Page, part: string): Promise<string[]> {
  const said: string[] = [];
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) said.push(message.text());
  });
  page.on('pageerror', (error) => said.push(error.message));

  const builds = join(folderOfProject(), 'builds');
  const drawn = JSON.parse(readFileSync(join(builds, 'drawn.json'), 'utf8'))[part];
  if (!drawn) throw new Error(`tests/project/src/parts.tsx has no part \`${part}\`.`);
  said.push(...drawn.said);

  const html = readFileSync(join(builds, 'from-server/server.html'), 'utf8');
  if (!html.includes('<!--part-->')) throw new Error('The page has no place for the part.');
  await serveFiles(page.context(), join(builds, 'from-server'));
  await page.route(`**/${part}`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: html.replace('<!--part-->', () => drawn.html),
    }),
  );
  await page.goto(`https://hello.vyoh.gg/${part}`);
  await expect(page.locator('html')).toHaveAttribute('data-taken', 'over');
  return said;
}

test('knows the parts of the package', () => {
  expect(PARTS).toContain('button');
  expect(PARTS.length).toBeGreaterThan(5);
});

for (const part of PARTS) {
  test(`${part} is the same on a server and in a browser`, async ({ page }) => {
    // What only the browser knows, for the switch.
    const cookie = { name: 'vyoh-mode', value: 'dark', domain: '.vyoh.gg', path: '/' };
    await page.context().addCookies([cookie]);
    expect(await takeOver(page, part)).toEqual([]);
    if (part === 'mode-switch') {
      await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
    }
  });
}

test('finds a part that is wrong on purpose', async ({ page, context }) => {
  expect(await takeOver(page, 'wrong-text')).toEqual([expect.stringMatching(/hydrat/i)]);
  const other = await context.newPage();
  expect(await takeOver(other, 'wrong-attribute')).toEqual([expect.stringMatching(/hydrat/i)]);
});

// Here because this page is built for development, where React's strict mode puts each part
// on the page twice.
test('a dialog that was open on the server opens, and again after it was closed', async ({
  page,
}) => {
  await takeOver(page, 'dialog');
  const dialog = page.getByRole('dialog', { name: 'New page' });
  await expect(dialog).toBeVisible();
  await expect(page.getByLabel('Second')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Closed 1 times')).toBeVisible();

  await page.getByRole('button', { name: 'Open it again' }).press('Enter');
  await expect(page.getByLabel('Second')).toBeFocused();

  // An app can keep it open at Escape.
  await page.evaluate(() => {
    location.hash = 'stay';
  });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(page.getByText('Closed 1 times')).toBeAttached();
  await page.evaluate(() => {
    location.hash = '';
  });
  await page.keyboard.press('Escape');
  await expect(page.getByText('Closed 2 times')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open it again' })).toBeFocused();
});

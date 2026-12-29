// What stands in the place of an answer, in the small project, with the query of a real project.

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { openProject } from './open.ts';

/** Opens the page. The server refuses until `mend` is called, and answers when `go` is. */
async function open(page: Page) {
  let isMended = false;
  let waiting: (() => void)[] = [];
  let isHeld = false;
  await page.route('**/api/note', async (route) => {
    if (isHeld) await new Promise<void>((resolve) => waiting.push(resolve));
    if (isMended) return route.fulfill({ json: { title: 'First' } });
    return route.fulfill({ status: 404, json: { message: 'There is no such note.' } });
  });
  await openProject(page, 'platform', { path: '/?answer' });
  return {
    mend: () => {
      isMended = true;
    },
    hold: () => {
      isHeld = true;
    },
    go: () => {
      isHeld = false;
      for (const resolve of waiting) resolve();
      waiting = [];
    },
    isAsked: () => expect.poll(() => waiting.length).toBeGreaterThan(0),
  };
}
const alert = (page: Page) => page.getByRole('alert');
const button = (page: Page) => page.getByRole('button');
const heading = (page: Page) => page.getByRole('heading', { name: 'Note' });

test('keeps the error and the focus while it asks again', async ({ page }) => {
  const server = await open(page);
  await expect(alert(page)).toHaveText('There is no such note.');
  await alert(page).evaluate((alert) => alert.setAttribute('data-old', ''));

  server.hold();
  await button(page).press('Enter');
  await server.isAsked();
  await expect(button(page)).toHaveText('Asking…');
  await expect(page.getByRole('status')).toHaveText('Asking…');
  await expect(button(page)).toBeFocused();
  await expect(alert(page)).toHaveText('There is no such note.');

  // A new one, because a screen reader does not read the same one again.
  server.go();
  await expect(button(page)).toHaveText('Try again');
  await expect(alert(page)).toHaveText('There is no such note.');
  await expect(alert(page)).not.toHaveAttribute('data-old');
  await expect(button(page)).toBeFocused();
});

for (const how of ['Enter', 'a click'] as const) {
  test(`moves the focus to the heading when the answer comes after ${how}`, async ({ page }) => {
    const server = await open(page);
    await expect(alert(page)).toBeVisible();
    server.mend();
    await (how === 'Enter' ? button(page).press('Enter') : button(page).click());
    await expect(page.getByText('First')).toBeVisible();
    await expect(heading(page)).toBeFocused();
  });
}

test('leaves the focus where someone took it meanwhile', async ({ page }) => {
  const server = await open(page);
  await expect(alert(page)).toBeVisible();
  server.mend();
  server.hold();
  await button(page).press('Enter');
  await server.isAsked();
  const elsewhere = page.getByRole('link', { name: 'Elsewhere' });
  await elsewhere.focus();
  server.go();
  await expect(page.getByText('First')).toBeVisible();
  await expect(elsewhere).toBeFocused();
});

test('leaves the focus alone when someone clicked elsewhere meanwhile', async ({ page }) => {
  const server = await open(page);
  await expect(alert(page)).toBeVisible();
  server.mend();
  server.hold();
  await button(page).click();
  await server.isAsked();
  await expect(button(page)).toBeFocused();
  await alert(page).click();
  await expect(button(page)).not.toBeFocused();
  server.go();
  await expect(page.getByText('First')).toBeVisible();
  await expect(heading(page)).not.toBeFocused();
});

test('takes no focus when the first answer comes', async ({ page }) => {
  await page.route('**/api/note', (route) => route.fulfill({ json: { title: 'First' } }));
  await openProject(page, 'platform', { path: '/?answer' });
  await expect(page.getByText('First')).toBeVisible();
  await expect(heading(page)).not.toBeFocused();
});

test('has no accessibility errors with the error', async ({ page }) => {
  await open(page);
  await expect(alert(page)).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

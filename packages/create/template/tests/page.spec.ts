import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { checkLook } from '@vyoh/ui/test';
import { helloSchema } from '../src/contract/hello.ts';

const running = (page: Page) => page.getByRole('region', { name: 'What is running' });

/** Counts the requests for a page, so a reload that is still loading counts too. */
function countReloads(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest()) count += 1;
  });
  return () => count;
}

/**
 * Makes the page throw while React draws it, until `mended` is set. No answer of the
 * server does that, because one that breaks the contract never gets there.
 */
async function breakPage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const { formatToParts } = Intl.DateTimeFormat.prototype;
    Intl.DateTimeFormat.prototype.formatToParts = function (date) {
      if ('mended' in window) return formatToParts.call(this, date);
      throw new Error('broken on purpose');
    };
  });
}

const states = [
  {
    name: 'with the data',
    open: async (page: Page) => {
      await page.goto('/');
      await expect(running(page).getByText('Answering')).toBeVisible();
    },
  },
  {
    name: 'with the error',
    open: async (page: Page) => {
      await page.route('**/api/hello', (route) => route.fulfill({ status: 500 }));
      await page.goto('/');
      await expect(page.getByRole('alert')).toBeVisible();
    },
  },
  {
    name: 'when the page itself breaks',
    open: async (page: Page) => {
      await breakPage(page);
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'does not work' })).toBeVisible();
    },
  },
  {
    name: 'on an address that leads nowhere',
    open: async (page: Page) => {
      await page.goto('/nothing-here');
      await expect(page.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
    },
  },
];

test('shows what the API answers', async ({ page, request }) => {
  const hello = helloSchema.parse(await (await request.get('/api/hello')).json());

  await page.goto('/');

  await expect(running(page).getByText(hello.name, { exact: true })).toBeVisible();
  await expect(running(page).getByText(hello.commit.slice(0, 12))).toBeVisible();
  await expect(running(page).locator('time')).toHaveAttribute('datetime', hello.startedAt);
});

test.describe('in Tokyo', () => {
  test.use({ timezoneId: 'Asia/Tokyo' });

  test('shows the time as it is there', async ({ page }) => {
    const startedAt = '2026-09-03T17:56:00Z';
    await page.route('**/api/hello', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), startedAt } });
    });
    await page.goto('/');
    await expect(running(page).locator('time')).toHaveText('4 Sept 2026, 02:56');
  });
});

test('shows an error when the API fails, and the data after a retry', async ({ page }) => {
  let failing = true;
  await page.route('**/api/hello', (route) =>
    failing ? route.fulfill({ status: 500 }) : route.continue(),
  );

  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('The server did not answer');

  failing = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(running(page).getByText('Answering')).toBeVisible();
  await expect(page.getByRole('alert')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'What is running' })).toBeFocused();
});

test('keeps the data when checking again fails', async ({ page }) => {
  let failing = false;
  await page.route('**/api/hello', (route) =>
    failing ? route.fulfill({ status: 500 }) : route.continue(),
  );
  await page.goto('/');
  await expect(running(page).getByText('Answering')).toBeVisible();

  failing = true;
  const again = page.getByRole('button', { name: 'Check again' });
  // By keyboard: Safari does not move focus to a button that is clicked.
  await again.focus();
  await again.press('Enter');

  await expect(page.getByRole('alert')).toContainText('did not answer this time');
  await expect(running(page).locator('time')).toBeVisible();
  await expect(again).toBeFocused();
});

test('tells when the answer breaks the contract, and asks once', async ({ page }) => {
  let broken = false;
  let asked = 0;
  await page.route('**/api/hello', (route) => {
    if (!broken) return route.continue();
    asked += 1;
    return route.fulfill({ json: { unexpected: true } });
  });
  const logged = page.waitForEvent('console', (message) => message.text().includes('contract'));
  const reported = page.waitForRequest('**/api/page-errors');
  // Not on the first load: a request that fails before React renders is asked
  // again when the page appears, which would count as a second one.
  await page.goto('/');
  await expect(running(page).getByText('Answering')).toBeVisible();

  broken = true;
  await page.getByRole('button', { name: 'Check again' }).click();

  await expect(page.getByRole('alert')).toBeVisible();
  await logged;
  await reported;
  expect(asked).toBe(1);
});

test('tells when the page itself breaks, and shows it after a retry', async ({ page }) => {
  await breakPage(page);
  const reported = page.waitForRequest('**/api/page-errors');
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('Something went wrong');
  await reported;

  await page.evaluate(() => Object.assign(window, { mended: true }));
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(running(page).getByText('Answering')).toBeVisible();
});

test('asks for a page once the mouse is on its link, and not again after the click', async ({
  page,
}) => {
  let asked = 0;
  page.on('requestfinished', (request) => {
    if (request.url().endsWith('/api/hello')) asked += 1;
  });
  await page.goto('/nothing-here');
  const link = page.getByRole('link', { name: 'Back to the start' });
  await link.hover();
  await expect.poll(() => asked).toBe(1);

  await link.click();
  await expect(running(page).getByText('Answering')).toBeVisible();
  await page.waitForTimeout(200);
  expect(asked).toBe(1);
});

test('reloads once when a file from before a deploy is gone', async ({ page }) => {
  await page.goto('/');
  const missing = () => window.dispatchEvent(new Event('vite:preloadError'));

  await Promise.all([page.waitForEvent('load'), page.evaluate(missing)]);
  await expect(running(page).getByText('Answering')).toBeVisible();

  const reloads = countReloads(page);
  await page.evaluate(missing);
  await page.waitForTimeout(500);
  expect(reloads()).toBe(0);
});

test('tells when there is a new version, and leaves the reload to the visitor', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const { setTimeout } = window;
    // It waits for 75 seconds, because a deploy can go back in its first one.
    const sooner = (run: () => void, ms = 0) => setTimeout(run, ms === 75_000 ? 100 : ms);
    Object.assign(window, { setTimeout: sooner });
  });
  let isNew = false;
  await page.route(/\/(api\/hello|health)$/, async (route) => {
    const response = await route.fetch();
    const headers = response.headers();
    if (isNew) headers['server-timing'] = 'page;desc="another"';
    await route.fulfill({ response, headers });
  });
  await page.goto('/');
  await expect(running(page).getByText('Answering')).toBeVisible();
  const message = page.getByRole('listitem').filter({ hasText: 'There is a new version.' });
  await expect(message).toBeHidden();

  isNew = true;
  const reloads = countReloads(page);
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(message).toBeVisible();
  expect(reloads()).toBe(0);

  isNew = false;
  // Waits for the new page to load, because the old one shows the data too.
  const reload = message.getByRole('button', { name: 'Reload' });
  await Promise.all([page.waitForEvent('load'), reload.click()]);
  await expect(running(page).getByText('Answering')).toBeVisible();
  expect(reloads()).toBe(1);
  await expect(message).toBeHidden();
});
// both modes

test('keeps the choice for light or dark after a reload', async ({ page }) => {
  const ground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const light = await ground();

  await page.getByRole('radio', { name: 'Dark' }).check();
  const dark = await ground();
  expect(dark, 'a look with one mode needs no switch: take it out, with this test').not.toBe(light);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
  expect(await ground()).toBe(dark);
});
// /both modes

test('has a look that everyone can read', async ({ page }) => {
  await page.goto('/');
  expect(await checkLook(page)).toEqual([]);
});

for (const state of states) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`has no accessibility errors ${state.name}, ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await state.open(page);

      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations).toEqual([]);
    });
  }

  test(`does not scroll sideways ${state.name}`, async ({ page }) => {
    await state.open(page);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

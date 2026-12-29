// The table, the bars and the time, in the small project.

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { openProject } from './open.ts';

const open = (page: Page) => openProject(page, 'platform', { path: '/?figures' });
const table = (page: Page) => page.getByRole('table', { name: 'Projects' });
const frame = (page: Page) => page.locator('.ui-table-frame');
const names = (page: Page) => table(page).getByRole('rowheader').allTextContents();

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility errors, ${colorScheme}, wide and at 320 px`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page);
    for (const width of [1000, 320]) {
      await page.setViewportSize({ width, height: 700 });
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations).toEqual([]);
    }
  });
}

test.describe('a table', () => {
  test('sorts with a link, and says how it is sorted', async ({ page }) => {
    await open(page);
    const heading = (name: string) => table(page).getByRole('columnheader', { name });
    const link = (name: string) => heading(name).getByRole('link');
    await expect(heading('Name')).toHaveAttribute('aria-sort', 'ascending');
    await expect(heading('Memory')).not.toHaveAttribute('aria-sort');
    await expect(link('Name')).toHaveAttribute('href', '?figures&sort=-name');
    expect(await names(page)).toEqual(['artifacts', 'hello', 'status']);

    await link('Memory').focus();
    await page.keyboard.press('Enter');
    await expect(heading('Memory')).toHaveAttribute('aria-sort', 'descending');
    await expect(heading('Name')).not.toHaveAttribute('aria-sort');
    expect(await names(page)).toEqual(['hello', 'artifacts', 'status']);
    await expect(link('Memory')).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(heading('Memory')).toHaveAttribute('aria-sort', 'ascending');
    expect(await names(page)).toEqual(['status', 'artifacts', 'hello']);
  });

  test('is large enough to touch in its headings', async ({ page, isMobile }) => {
    await open(page);
    const heights = await page
      .locator('.ui-sort')
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height));
    expect([...new Set(heights)]).toEqual([isMobile ? 44 : 34]);
  });

  test('scrolls inside its frame at 320 px, with the first column in view', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page);
    await expect(page.getByRole('group', { name: 'Projects' })).toHaveAttribute('tabindex', '0');
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await sideways()).toBeLessThanOrEqual(0);

    await frame(page).evaluate((frame) => frame.scrollTo({ left: 10_000, behavior: 'instant' }));
    const box = async (part: ReturnType<typeof table>) => {
      const { x = 0, width = 0 } = (await part.boundingBox()) ?? {};
      return { left: x, right: x + width };
    };
    const around = await box(frame(page));
    const first = await box(table(page).getByRole('rowheader', { name: 'hello' }));
    const last = await box(table(page).getByRole('cell', { name: 'hello.vyoh.gg' }));
    expect(Math.abs(first.left - around.left)).toBeLessThanOrEqual(1);
    expect(last.right).toBeLessThanOrEqual(around.right);
    // All of the last column has room beside the first.
    expect(last.left).toBeGreaterThanOrEqual(first.right - 1);
  });

  test('holds a word for a screen reader inside its frame', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page);
    await table(page)
      .getByRole('cell', { name: 'hello.vyoh.gg' })
      .evaluate((cell) => {
        const word = document.createElement('span');
        word.className = 'ui-only-read';
        word.textContent = 'Opens another page';
        cell.append(word);
      });
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(sideways).toBeLessThanOrEqual(0);
  });

  test('shows what gets the focus beside the first column', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page);
    await frame(page).evaluate((frame) => frame.scrollTo({ left: 10_000, behavior: 'instant' }));
    const link = table(page).getByRole('link', { name: 'Memory' });
    await link.focus();
    const first = await table(page).getByRole('columnheader', { name: 'Name' }).boundingBox();
    await expect
      .poll(async () => (await link.boundingBox())?.x)
      .toBeGreaterThanOrEqual((first?.x ?? 0) + (first?.width ?? 0) - 1);
  });

  test('comes to rest with a long first word, which leaves room for the others', async ({
    page,
  }) => {
    await open(page);
    await table(page)
      .getByRole('rowheader')
      .first()
      .evaluate((cell) => cell.replaceChildren('someone.with.a.long.name@'.repeat(3)));
    const changes = await frame(page).evaluate(async (frame) => {
      let count = 0;
      let restless = 0;
      new MutationObserver((all) => (count += all.length)).observe(frame, { attributes: true });
      const frames = async (many: number) => {
        for (let i = 0; i < many; i++) await new Promise(requestAnimationFrame);
      };
      const most: number[] = [];
      for (let width = 200; width <= 900; width += 20) {
        frame.style.width = `${width}px`;
        await frames(3);
        const before = count;
        await frames(5);
        restless += count - before;
        const first = frame.querySelector('th')?.getBoundingClientRect().width ?? 0;
        if (frame.hasAttribute('tabindex') && first > width / 2) most.push(width);
      }
      return { restless, most };
    });
    expect(changes).toEqual({ restless: 0, most: [] });
  });

  for (const heading of ['Name of the customer in full', 'Verantwoordelijkheidsgebied']) {
    test(`keeps the first heading "${heading}" apart from the next one`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 });
      await open(page);
      const right = await table(page).evaluate((table, heading) => {
        const [first, second] = table.querySelectorAll('thead th');
        const link = first?.querySelector('a') ?? table;
        link.replaceChildren(heading);
        const words = document.createRange();
        words.selectNodeContents(link);
        return {
          words: words.getBoundingClientRect().right,
          next: second?.getBoundingClientRect().left ?? 0,
        };
      }, heading);
      expect(right.words).toBeLessThanOrEqual(right.next);
    });
  }

  test('has a width where its place has none', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 700 });
    await open(page);
    const width = await frame(page).evaluate((frame) => {
      const place = document.createElement('div');
      place.style.width = 'fit-content';
      frame.before(place);
      place.append(frame);
      return frame.getBoundingClientRect().width;
    });
    // With its two edges.
    expect(width).toBe(322);
    await page.setViewportSize({ width: 320, height: 700 });
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sideways).toBeLessThanOrEqual(0);
  });

  test('is no stop for the keyboard when everything fits', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 700 });
    await open(page);
    await expect(table(page)).toBeVisible();
    await expect(frame(page)).not.toHaveAttribute('tabindex');
    await page.setViewportSize({ width: 320, height: 700 });
    await expect(frame(page)).toHaveAttribute('tabindex', '0');
  });
});

test.describe('bars', () => {
  test('are a list with every name and value', async ({ page }) => {
    await open(page);
    const words = (name: string) =>
      page.getByRole('list', { name }).getByRole('listitem').allInnerTexts();
    const said = (await words('Backups of a week')).map((text) => text.replace(/\s+/g, ' ').trim());
    expect(said).toEqual(['Mon 36 MB', 'Tue 18 MB', 'Wed failed', 'Thu 0 MB']);
    expect(await words('Backups of a month')).toHaveLength(30);
    await expect(page.getByRole('img', { name: '71 of 256 MB' })).toBeVisible();
  });

  test('are as high as their value, and none is there without one', async ({ page }) => {
    await open(page);
    const heights = await page
      .getByRole('list', { name: 'Backups of a week' })
      .locator('.ui-bars-bar')
      .evaluateAll((bars) => bars.map((bar) => bar.getBoundingClientRect().height));
    expect(heights).toEqual([64, 32, 0]);
  });

  test('differ from the page with a few colours of someone’s own', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'Only there Playwright forces the colours of a ground.');
    await page.emulateMedia({ forcedColors: 'active' });
    await open(page);
    const colours = await page.evaluate(() => {
      const of = (part: string, pseudo?: string) =>
        getComputedStyle(document.querySelector(part) ?? document.body, pseudo).backgroundColor;
      return [of('body'), of('.ui-bars-bar'), of('.ui-bar', '::before'), of('.ui-sort', '::after')];
    });
    const [ground, ...parts] = colours;
    for (const colour of parts) expect(colour).not.toBe(ground);
  });
});

test.describe('a time', () => {
  const at = (time: string) => new Date(`2026-12-28T${time}Z`);
  const minutes = (page: Page) => page.getByTestId('minutes');
  const asked = (page: Page) => page.evaluate(() => Number(document.documentElement.dataset.asked));

  test('changes when its text does, and does not ask every second', async ({ page }) => {
    await page.clock.install({ time: at('12:05:30') });
    await page.clock.pauseAt(at('12:05:40'));
    await open(page);
    await expect(minutes(page)).toHaveText('5 min ago');
    await expect(minutes(page)).toHaveAttribute('datetime', '2026-12-28T12:00:00Z');
    await expect(minutes(page)).toHaveAttribute('title', '28 Dec 2026, 13:00');

    // Not from the start, because React asks a few times while it draws the page.
    await page.clock.runFor(1_000);
    const before = await asked(page);
    await page.clock.runFor(18_000);
    await expect(minutes(page)).toHaveText('5 min ago');
    expect(await asked(page)).toBe(before);
    await page.clock.runFor(1_000);
    await expect(minutes(page)).toHaveText('6 min ago');

    await page.getByRole('button', { name: 'An hour earlier' }).click();
    await expect(minutes(page)).toHaveText('66 min ago');
    await page.clock.runFor(30_000);
    await expect(minutes(page)).toHaveText('67 min ago');
  });

  test('stands still in a hidden tab, and is right when it is back', async ({ page }) => {
    await page.clock.install({ time: at('12:05:30') });
    await page.clock.pauseAt(at('12:05:40'));
    await open(page);
    const show = (hidden: boolean) =>
      page.evaluate((hidden) => {
        Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    await show(true);
    await page.clock.runFor(1_000);
    const before = await asked(page);
    await page.clock.runFor(599_000);
    expect(await asked(page)).toBe(before);
    await expect(minutes(page)).toHaveText('5 min ago');

    await show(false);
    await expect(minutes(page)).toHaveText('15 min ago');
  });

  test('is right again within a minute after the computer slept', async ({ page }) => {
    await page.clock.install({ time: at('12:05:30') });
    await page.clock.pauseAt(at('12:05:40'));
    await open(page);
    const hours = page.getByTestId('hours');
    await expect(hours).toHaveText('2 h ago');
    // The clock goes on, and no timer does.
    await page.clock.setSystemTime(at('20:00:00'));
    await page.clock.runFor(60_000);
    await expect(hours).toHaveText('10 h ago');
  });
});

test('a bar has a ground unlike its fill, also in a look with dark lines', async ({ page }) => {
  await open(page);
  const colours = () =>
    page.getByRole('img', { name: '71 of 256 MB' }).evaluate((bar) => ({
      ground: getComputedStyle(bar).backgroundColor,
      fill: getComputedStyle(bar, '::before').backgroundColor,
    }));
  const before = await colours();
  expect(before.ground).not.toBe(before.fill);
  // As dark as what fills the bar.
  await page.addStyleTag({ content: ':root { --border: var(--muted-foreground); }' });
  expect(await colours()).toEqual(before);
});

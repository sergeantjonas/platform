// The lines over time, in the small project.

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { openProject } from './open.ts';

const open = (page: Page) => openProject(page, 'platform', { path: '/?lines' });
const graph = (page: Page, name: string) => page.getByRole('img', { name });
const pathOf = (page: Page, name: string, part: string) =>
  graph(page, name)
    .locator(`.ui-lines-${part}`)
    .evaluateAll((all) => all.map((path) => path.getAttribute('d')));
/** Where the parts of a graph stand, in percent of its width. */
const placesOf = (page: Page, name: string, part: string) =>
  graph(page, name).evaluate((graph, part) => {
    const { left, width } = graph.getBoundingClientRect();
    return [...graph.querySelectorAll(`.ui-lines-${part}`)].map((one) => {
      const box = one.getBoundingClientRect();
      return Math.round(((box.left + box.width / 2 - left) / width) * 1000) / 10;
    });
  }, part);

for (const colorScheme of ['light', 'dark'] as const) {
  test(`have no accessibility errors, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}

test('are one picture with a sentence for a screen reader', async ({ page }) => {
  await open(page);
  await expect(graph(page, 'Memory of hello')).toHaveAccessibleName(
    'Memory of hello: 21 MB of 100',
  );
  // All that is in a picture belongs to it, so nothing in it may take the focus.
  await expect(page.getByRole('main').locator('.ui-lines :is(a, button, [tabindex])')).toHaveCount(
    0,
  );
});

test('put what just happened at the edge, and leave out what was before', async ({ page }) => {
  await open(page);
  const marks = await placesOf(page, 'Memory of hello', 'mark');
  expect(marks).toHaveLength(3);
  for (const [i, place] of [49.5, 99.5, 100].entries()) {
    expect(Math.abs((marks[i] ?? 0) - place)).toBeLessThan(0.3);
  }
});

test('draw a gap where nobody measured, and an outage where a site was down', async ({ page }) => {
  await open(page);
  expect(await pathOf(page, 'Answer time', 'gap')).toEqual(['M20 0H21V100H20Z']);
  const outages = graph(page, 'Answer time').locator('.ui-lines-span');
  await expect(outages).toHaveCount(4);
  const inside = await graph(page, 'Answer time').evaluate((graph) => {
    const { left, right } = graph.getBoundingClientRect();
    return [...graph.querySelectorAll('.ui-lines-span')].every((one) => {
      const box = one.getBoundingClientRect();
      return box.width >= 2.9 && box.left >= left - 0.1 && box.right <= right + 0.1;
    });
  });
  expect(inside).toBe(true);
});

test('have no gap before the first measured step, and one after a server went silent', async ({
  page,
}) => {
  await open(page);
  expect(await pathOf(page, 'Young', 'gap')).toEqual([]);
  expect(await pathOf(page, 'Silent', 'gap')).toEqual(['M91 0H100V100H91Z']);
});

test('go on from the last value there is, and not from nothing', async ({ page }) => {
  await open(page);
  expect(await pathOf(page, 'Silent', 'ahead')).toEqual(['M90.5 74L150 20']);
  expect(await pathOf(page, 'Empty', 'ahead')).toEqual([]);
  await expect(graph(page, 'Empty').locator('.ui-lines-dot')).toHaveCount(0);
});

test('show a single value, and a gap only where both lines have none', async ({ page }) => {
  await open(page);
  expect(await pathOf(page, 'In and out', 'line')).toEqual(['M1.5 50h0', 'M2.5 0h0']);
  expect(await pathOf(page, 'In and out', 'gap')).toEqual(['M0 0H1V100H0ZM3 0H4V100H3Z']);
  const names = graph(page, 'In and out').locator('.ui-lines-dot');
  expect(await names.evaluateAll((all) => all.map((one) => one.getAttribute('title')))).toEqual([
    'in',
    'out',
  ]);
});

test('have their highest above them, never higher than the graph', async ({ page }) => {
  await open(page);
  expect(await pathOf(page, 'With its highest', 'high')).toEqual([
    'M0.5 70L1.5 60L1.5 60L0.5 80ZM3.5 0L3.5 40Z',
  ]);
});

test('draw nothing again for another width', async ({ page }) => {
  await open(page);
  const changes = await graph(page, 'Memory of hello').evaluate(async (graph) => {
    let count = 0;
    new MutationObserver((all) => {
      count += all.length;
    }).observe(graph, { attributes: true, childList: true, subtree: true });
    const svg = graph.querySelector('svg');
    const before = svg?.getBoundingClientRect().width ?? 0;
    const page = graph.parentElement;
    if (page) page.style.width = '200px';
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return { count, before, after: svg?.getBoundingClientRect().width };
  });
  expect(changes.count).toBe(0);
  expect(changes.before).toBeGreaterThan(300);
  expect(changes.after).toBe(200);
});

test('are not drawn again with the page, when they get the same lists', async ({ page }) => {
  await open(page);
  const asked = () => page.evaluate(() => document.documentElement.dataset.asked);
  const before = await asked();
  expect(Number(before)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Drawn 0 times more' }).click();
  await expect(page.getByRole('button', { name: 'Drawn 1 times more' })).toBeVisible();
  expect(await asked()).toBe(before);
});

test('make a page of 320 px no wider', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(sideways).toBeLessThanOrEqual(0);
});

test('come in slowly, and at once for who asked for less movement', async ({ page }) => {
  const movement = () =>
    page
      .locator('.ui-lines-1')
      .first()
      .evaluate((line) => getComputedStyle(line).animationName);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page);
  expect(await movement()).toBe('ui-lines-come');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await movement()).toBe('none');
});

test('differ from the page with a few colours of someone’s own', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only there Playwright forces the colours.');
  await page.emulateMedia({ forcedColors: 'active' });
  await open(page);
  const colours = await page.evaluate(() => {
    const of = (part: string) => getComputedStyle(document.querySelector(part) ?? document.body);
    return {
      page: of('body').backgroundColor,
      parts: [
        of('.ui-lines-1 .ui-lines-line').stroke,
        of('.ui-lines-dot').backgroundColor,
        of('.ui-lines-span').backgroundColor,
      ],
      lines: ['1', '2'].map((line) => of(`.ui-lines-dot.ui-lines-${line}`).backgroundColor),
    };
  });
  for (const colour of colours.parts) expect(colour).not.toBe(colours.page);
  expect(new Set(colours.lines).size).toBe(2);
});

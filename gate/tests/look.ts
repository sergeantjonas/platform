import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect } from 'vitest';
import { checkLook } from '../../packages/ui/src/check-look.ts';

const GROUNDS = { light: 'rgb(230, 233, 239)', dark: 'rgb(17, 17, 19)' };

/** Collects what the browser refuses or cannot find, from now on. */
export function complaintsOf(page: Page): string[] {
  const complaints: string[] = [];
  page.on('pageerror', ({ message }) => complaints.push(message));
  page.on('console', (line) => {
    // Which status a page has is what the tests ask for themselves.
    if (line.type() === 'error' && !line.text().includes('with a status of'))
      complaints.push(line.text());
  });
  page.on('request', (request) => {
    if (!request.isNavigationRequest() && !request.url().startsWith('data:'))
      complaints.push(`It asks for ${request.url()}`);
  });
  return complaints;
}

/** Whether one of the gate's pages has the platform's look, and everybody can use it. */
export async function checkPage(page: Page, heading: string, mode: 'light' | 'dark') {
  await page.getByRole('heading', { level: 1, name: heading, exact: true }).waitFor();
  await page.waitForLoadState();
  expect(await page.title()).toBe(`${heading} · vyoh.gg`);
  const { violations } = await new AxeBuilder({ page }).setLegacyMode().analyze();
  expect(violations, heading).toEqual([]);
  expect(await checkLook(page), heading).toEqual([]);
  const seen = await page.evaluate(async () => {
    await document.fonts.ready;
    const root = document.documentElement;
    const parts = [...document.querySelectorAll('.ui-button, .ui-input')];
    return {
      ground: getComputedStyle(document.body).backgroundColor,
      fonts: [...document.fonts].filter((font) => font.status === 'loaded').map((f) => f.family),
      tooWide: root.scrollWidth > root.clientWidth,
      tooLow: parts.filter((part) => part.getBoundingClientRect().height < 44).length,
      isTouched: matchMedia('(pointer: coarse)').matches,
    };
  });
  expect(seen.ground, heading).toBe(GROUNDS[mode]);
  expect(seen.fonts.join(), heading).toContain('Hanken Grotesk');
  expect(seen.tooWide, heading).toBe(false);
  if (seen.isTouched) expect(seen.tooLow, heading).toBe(0);
}

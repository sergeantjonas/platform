import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';

const PACKAGE = join(import.meta.dirname, '..');

/** Answers every address with the files of this package, so any site can be tried without a server. */
export async function serveFiles(context: BrowserContext): Promise<void> {
  await context.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({ path: join(PACKAGE, pathname) });
  });
}

export async function openPage(page: Page, look = 'platform', site = 'ui.vyoh.gg'): Promise<void> {
  await page.goto(`https://${site}/page/index.html?look=${look}`);
}

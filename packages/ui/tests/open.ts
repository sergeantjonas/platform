import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { type Build, folderOfProject } from './project.ts';

const PACKAGE = join(import.meta.dirname, '..');

/** The name of every look in the package. */
export const LOOKS = readdirSync(join(PACKAGE, 'looks'))
  .filter((file) => file.endsWith('.css'))
  .map((file) => file.replace('.css', ''));

/** Answers every address with the files of a folder, so any site can be tried without a server. */
export async function serveFiles(
  context: BrowserContext,
  folder = PACKAGE,
  changeStyles = (css: string) => css,
): Promise<void> {
  await context.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url());
    const path = join(folder, pathname.replace(/\/$/, '/index.html'));
    if (!path.endsWith('.css')) return route.fulfill({ path });
    return route.fulfill({
      contentType: 'text/css',
      body: changeStyles(readFileSync(path, 'utf8')),
    });
  });
}

export async function openPage(page: Page, look = 'platform', site = 'ui.vyoh.gg'): Promise<void> {
  await page.goto(`https://${site}/page/index.html?look=${look}`);
}

/** Opens the page of the small project, as one of its builds has it, and waits until it is drawn. */
export async function openProject(
  page: Page,
  build: Build,
  { path = '/', changeStyles = (css: string) => css } = {},
): Promise<void> {
  await serveFiles(page.context(), join(folderOfProject(), 'builds', build), changeStyles);
  await page.goto(`https://hello.vyoh.gg${path}`);
  // React can draw it after the page has loaded, and until then a test looks at an empty one.
  await page.locator('#root > *').first().waitFor({ state: 'attached' });
}

import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { type Build, folderOfProject } from './project.ts';

const PACKAGE = join(import.meta.dirname, '..');

/** Answers every address with the files of a folder, so any site can be tried without a server. */
export async function serveFiles(context: BrowserContext, folder = PACKAGE): Promise<void> {
  await context.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({ path: join(folder, pathname.replace(/\/$/, '/index.html')) });
  });
}

export async function openPage(page: Page, look = 'platform', site = 'ui.vyoh.gg'): Promise<void> {
  await page.goto(`https://${site}/page/index.html?look=${look}`);
}

/** Opens the page of the small project, as one of its builds has it. */
export async function openProject(page: Page, build: Build, site = 'hello.vyoh.gg'): Promise<void> {
  await serveFiles(page.context(), join(folderOfProject(), 'builds', build));
  await page.goto(`https://${site}/`);
}

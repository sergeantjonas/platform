// Writes down which browsers a project's own settings of Playwright use. It is a
// reporter, because Playwright gives those the settings once it has read them.

import { writeFileSync } from 'node:fs';
import type { FullConfig, Reporter } from '@playwright/test/reporter';

export default class ListBrowsers implements Reporter {
  onBegin({ projects }: FullConfig): void {
    const names = projects.map(({ use }) => use.browserName ?? use.defaultBrowserType);
    // The one that Playwright takes when nothing says which.
    const browsers = new Set(names.map((name) => name ?? 'chromium'));
    writeFileSync(process.env.BROWSERS_FILE ?? '', JSON.stringify([...browsers]));
  }
}

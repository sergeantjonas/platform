// Runs one part of the tests, with only the browsers that it needs. The pipeline has a
// job for each part:
//
//   pnpm --filter @vyoh/ui run verify:part <name> <index> <total>

import { partOfJob } from '../../../pipeline/part.ts';
import { installBrowsers } from '../../platform/src/lib/browsers.ts';
import { CheckFailed, run } from '../../platform/src/lib/run.ts';
import config from '../playwright.config.ts';

/** The projects of playwright.config.ts in each part. */
const PARTS = {
  chrome: ['chrome', 'android', 'sizes'],
  firefox: ['firefox'],
  safari: ['safari'],
  iphone: ['iphone'],
  // In one part, because `approve` takes the pictures of one job.
  pictures: ['desktop', 'phone'],
};

try {
  const names = Object.keys(PARTS) as (keyof typeof PARTS)[];
  const part = PARTS[partOfJob(names)];
  const projects = config.projects ?? [];
  const inConfig = projects.map(({ name }) => name).sort();
  const inParts = Object.values(PARTS).flat().sort();
  if (inConfig.join() !== inParts.join()) {
    throw new CheckFailed(
      `playwright.config.ts has the projects ${inConfig.join(', ')}, and the parts have ${inParts.join(', ')}.`,
    );
  }
  const browsers = projects
    .filter(({ name = '' }) => part.includes(name))
    .map(({ use }) => use?.browserName ?? use?.defaultBrowserType ?? 'chromium');
  installBrowsers([...new Set(browsers)]);
  run('playwright', ['test', 'trial.spec.ts', ...part.map((name) => `--project=${name}`)]);
} catch (error) {
  if (!(error instanceof CheckFailed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
}

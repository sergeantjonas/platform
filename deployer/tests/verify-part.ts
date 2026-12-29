// Runs one part of the tests that do not use the deployer's own image. The pipeline has
// a job for each part:
//
//   pnpm --filter deployer run verify:part <name> <index> <total>

import { CheckFailed, run } from '../../packages/platform/src/lib/run.ts';
import { partOfJob } from '../../pipeline/part.ts';

/** About half of the time. A new file comes in the other part by itself. */
const DEPLOYS = [
  'tests/database.test.ts',
  'tests/deploy.test.ts',
  'tests/interrupted.test.ts',
  'tests/restore.test.ts',
];

const part = partOfJob(['deploys', 'others']);
// More tests of a file at the same time than vitest.config.ts allows, because fewer slow
// files run beside each other here. Docker has room for about 30 networks. The first part
// had 20 at most, and the other 14 with three tests at a time (2026-12-29).
const args =
  part === 'deploys'
    ? [...DEPLOYS, '--maxConcurrency=5']
    : [...DEPLOYS.flatMap((file) => ['--exclude', file]), '--maxConcurrency=4'];
try {
  run('vitest', ['run', ...args, '--exclude', '**/*.image.test.ts']);
} catch (error) {
  if (!(error instanceof CheckFailed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
}

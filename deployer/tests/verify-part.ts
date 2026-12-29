// Runs one part of the tests that do not use the deployer's own image. The pipeline has
// a job for each part:
//
//   pnpm --filter deployer run verify:part <name> <index> <total>

import { CheckFailed, run } from '../../packages/platform/src/lib/run.ts';
import { partOfJob } from '../../pipeline/part.ts';

/** About half of the time. A new file comes in the other part by itself. */
const DEPLOYS = ['tests/database.test.ts', 'tests/deploy.test.ts', 'tests/interrupted.test.ts'];

const part = partOfJob(['deploys', 'others']);
const files = part === 'deploys' ? DEPLOYS : DEPLOYS.flatMap((file) => ['--exclude', file]);
// Each part has three slow files. So this is as much at the same time as the five files
// with three tests each in vitest.config.ts, and Docker has room for the networks.
const atOnce = ['--maxWorkers=3', '--maxConcurrency=5'];
try {
  run('vitest', ['run', ...files, '--exclude', '**/*.image.test.ts', ...atOnce]);
} catch (error) {
  if (!(error instanceof CheckFailed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
}

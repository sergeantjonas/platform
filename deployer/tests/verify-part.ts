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
// Two of these files have their tests one after the other, so at most twelve run at the same
// time. That is less than all files together had, so Docker has room for the networks.
const args =
  part === 'deploys'
    ? [...DEPLOYS, '--maxConcurrency=5']
    : DEPLOYS.flatMap((file) => ['--exclude', file]);
try {
  run('vitest', ['run', ...args, '--exclude', '**/*.image.test.ts']);
} catch (error) {
  if (!(error instanceof CheckFailed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
}

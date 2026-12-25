// Offers the three packages to npm when the checked-out commit raised their
// version. They wait there until the owner approves them. The pipeline runs this
// after every merge, and nobody has to run it by hand:
//
//   pnpm --filter @vyoh/create run release
//
// The commit decides, and not what is on npm. The pipeline may not see which
// versions wait for approval, so it would offer those again.

import { readFileSync } from 'node:fs';
import { CheckFailed, read, run } from '../../platform/src/lib/run.ts';

const versionIn = (manifest: string): string => JSON.parse(manifest).version;

try {
  const before = read('git', ['show', 'HEAD^:./package.json'], 'show');
  if (before === undefined) {
    throw new CheckFailed(
      'The commit before this one is not here. Check out two, with `fetch-depth: 2`.',
    );
  }
  const version = versionIn(readFileSync('package.json', 'utf8'));
  if (version === versionIn(before)) {
    console.log(`The version is still ${version}, so there is nothing to offer.`);
  } else {
    // Leaves out what is private, such as the template and the deployer.
    run('pnpm', ['stage', 'publish', '--recursive']);
    console.log('\nWhat was offered waits on npm until it is approved, with `pnpm stage approve`.');
  }
} catch (error) {
  if (!(error instanceof CheckFailed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
}

// Offers the four packages to npm when the checked-out commit raised their
// version. They wait there until the owner approves them. The pipeline runs this
// after every merge, and nobody has to run it by hand:
//
//   pnpm --filter @vyoh/create run release
//
// The commit decides, and not what is on npm. The pipeline may not see which
// versions wait for approval, so it would offer those again.
//
// With DRY_RUN=true it packs all four as for npm and uploads nothing, whatever their
// version is. The pipeline runs that on every pull request.

import { readFileSync } from 'node:fs';
import { CheckFailed, read, run } from '../../platform/src/lib/run.ts';

const versionIn = (manifest: string): string => JSON.parse(manifest).version;
const { DRY_RUN } = process.env;

try {
  // Anything else would look like a check that passed, and pack nothing.
  if (DRY_RUN !== undefined && DRY_RUN !== 'true') {
    throw new CheckFailed(`DRY_RUN is "${DRY_RUN}". It can be "true", or left out.`);
  }
  const before = read('git', ['show', 'HEAD^:./package.json'], 'show');
  if (before === undefined) {
    throw new CheckFailed(
      'The commit before this one is not here. Check out two, with `fetch-depth: 2`.',
    );
  }
  const version = versionIn(readFileSync('package.json', 'utf8'));
  const isRaised = version !== versionIn(before);
  if (DRY_RUN) {
    // With `--force`, because npm has the version already when it was not raised. A pull
    // request is not on `main`, which pnpm would refuse.
    const only = ['--dry-run', '--force', '--no-git-checks'];
    run('pnpm', ['stage', 'publish', '--recursive', ...only]);
    console.log(
      `\nNothing was uploaded. The merge ${isRaised ? `offers ${version}` : `offers nothing, because the version is still ${version}`}.`,
    );
  } else if (!isRaised) {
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

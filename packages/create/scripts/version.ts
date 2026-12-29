import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CheckFailed, read } from '../../platform/src/lib/run.ts';

const FOLDER = join(import.meta.dirname, '..');
const versionIn = (manifest: string): string => JSON.parse(manifest).version;

/** The version of the packages, and whether the checked-out commit raised it. */
export function readVersion(): { version: string; isRaised: boolean } {
  const before = read('git', ['-C', FOLDER, 'show', 'HEAD^:./package.json'], 'show');
  if (before === undefined) {
    throw new CheckFailed(
      'The commit before this one is not here. Check out two, with `fetch-depth: 2`.',
    );
  }
  const version = versionIn(readFileSync(join(FOLDER, 'package.json'), 'utf8'));
  return { version, isRaised: version !== versionIn(before) };
}

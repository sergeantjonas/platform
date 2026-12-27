// Renovate runs this in a project, after it raised our packages there: it gives
// the project the Drizzle that the new `@vyoh/server` works with. `platform update`
// does the same on a laptop, but starts the project's app, and here the bot's token
// is close by. So this starts nothing of the project, and pnpm does not either.

import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { findMisfits, type Manifest } from '../packages/platform/src/lib/drizzle.ts';

const SERVER = '@vyoh/server';
const PROJECT = 'platform.jsonc';

// In a repo with several packages, each has a package.json of its own.
const manifests = globSync('**/package.json', { exclude: ['**/node_modules/**'] }).map((file) => {
  const text = readFileSync(file, 'utf8');
  return { file, text, manifest: JSON.parse(text) as Manifest };
});
const version = manifests
  .map(({ manifest }) => manifest.dependencies?.[SERVER])
  .find((found) => found !== undefined);
// The file has comments, and nothing here reads those. In a comment it does not
// come first on its line. A repo that uses our packages before it is on the platform
// does not have the file, and keeps the Drizzle that it chose.
const hasDatabase =
  existsSync(PROJECT) && /^\s*"database"\s*:/m.test(readFileSync(PROJECT, 'utf8'));

if (version !== undefined && hasDatabase) {
  const answer = await fetch(`https://registry.npmjs.org/${SERVER}/${version}`);
  if (!answer.ok) throw new Error(`npm has no ${SERVER} ${version}: it answers ${answer.status}.`);
  const server = (await answer.json()) as Manifest;

  // All of them before the first is written: Renovate also takes along what a script
  // wrote before it failed.
  const changes = manifests.flatMap(({ file, text, manifest }) => {
    const misfits = findMisfits(manifest, server);
    if (misfits.length === 0) return [];
    const right = misfits.reduce(
      (now, { library, version, wanted }) =>
        now.replaceAll(`"${library}": "${version}"`, `"${library}": "${wanted}"`),
      text,
    );
    if (right === text) throw new Error(`${file} names Drizzle in a way that this cannot change.`);
    return [{ file, right }];
  });
  for (const { file, right } of changes) writeFileSync(file, right);
  if (changes.length > 0) {
    // As Renovate calls it: no script runs, and no file of the project is loaded.
    const options = ['--lockfile-only', '--no-frozen-lockfile', '--ignore-scripts'];
    // Renovate has put the token in this environment, for git.
    const { PATH, HOME } = process.env;
    const env = { PATH, HOME };
    execFileSync('pnpm', ['install', ...options, '--ignore-pnpmfile'], { stdio: 'inherit', env });
  }
}

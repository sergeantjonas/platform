import { existsSync, readFileSync } from 'node:fs';
import { contractBefore } from '../lib/before.ts';
import { breakingChanges } from '../lib/breaking.ts';
import { CONTRACT_FILE, hasContract, readRoutes } from '../lib/routes.ts';
import { CheckFailed } from '../lib/run.ts';

export async function contract(): Promise<void> {
  if (!hasContract()) return needNoneBefore();
  const { file, routes } = await readRoutes();
  const committed = existsSync(CONTRACT_FILE) ? readFileSync(CONTRACT_FILE, 'utf8') : undefined;
  if (committed !== file) {
    const what = committed === undefined ? 'is missing' : 'does not fit the routes';
    throw new CheckFailed(`${CONTRACT_FILE} ${what}. Run \`pnpm platform contract\` to write it.`);
  }
  console.log(`${CONTRACT_FILE} fits the routes: ${routes.join(', ')}`);

  const before = contractBefore();
  if ('none' in before) {
    // A file that oasdiff cannot read would block every change after this one.
    breakingChanges(file);
    console.log(`Nothing to compare it with: ${before.none}.`);
    return;
  }
  const commit = before.commit.slice(0, 7);
  const changes = breakingChanges(file, before.file);
  if (changes.length > 0) {
    throw new CheckFailed(
      `${CONTRACT_FILE} breaks what others count on since commit ${commit}:\n  ${changes.join('\n  ')}\nTo rename or remove something, first merge the new one beside it and mark the old one as deprecated. A second merge can then remove it. Its users are in the file, under x-users.`,
    );
  }
  console.log(`It breaks nothing that was in it at commit ${commit}.`);
}

/** Others can count on one that was there, so it does not go without a word. */
function needNoneBefore(): void {
  const before = contractBefore();
  if ('file' in before) {
    throw new CheckFailed(
      `${CONTRACT_FILE} is gone, and others can count on it. It was there at commit ${before.commit.slice(0, 7)}.`,
    );
  }
  console.log(
    `This project has no contract: there is no ${CONTRACT_FILE}, and no app to make it from.`,
  );
}

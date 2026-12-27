// Judges one pull request of the bot against every rule in docs/updates.md, "What
// merges by itself". What cannot be found out counts as wrong.

import { checkLockfile } from './lockfile.ts';
import type { Raise } from './manifest.ts';
import { findMoves, openPull, type Pull, type World } from './pull.ts';
import {
  checkFiles,
  checkMain,
  checkMaker,
  checkVerify,
  checkVersions,
  PLATFORM,
  plain,
  readRaises,
} from './rules.ts';

export type Finding = {
  about: string;
  /** What is wrong. The rule holds when this is empty. */
  problems: string[];
};

export type Verdict = {
  repo: string;
  number: number;
  /** What was judged. Another commit in the same pull request was not. */
  commit: string;
  raises: Raise[];
  findings: Finding[];
  yes: boolean;
};

type Lockfile = (pull: Pull, raises: Raise[], world: World) => Promise<string[]>;

export async function judge(
  world: World,
  name: string,
  number: number,
  { against, lockfile = checkLockfile }: { against?: string; lockfile?: Lockfile } = {},
): Promise<Verdict> {
  const { pull, close } = openPull(world, name, number, against);
  const { repo, commit } = pull;
  try {
    const findings: Finding[] = [];
    const check = async (about: string, find: () => string[] | Promise<string[]>) => {
      const problems: string[] = [];
      try {
        problems.push(...(await find()));
      } catch (error) {
        problems.push(`This could not be found out: ${plain((error as Error).message)}`);
      }
      findings.push({ about, problems });
      return problems.length === 0;
    };

    let raises: Raise[] = [];
    await check('Who made it', () => checkMaker(pull, world));
    await check('verify and main', () => checkVerify(pull, world));
    await check('Files', () => checkFiles(pull));
    const onlyVersions = await check('Fields', () => {
      const found = readRaises(pull);
      raises = found.raises;
      return found.problems;
    });
    await check('Versions', () => checkVersions(pull, raises, world));
    await check('Lockfile', () =>
      // pnpm reads each package.json, and what else is in there can make it do more.
      onlyVersions
        ? lockfile(pull, raises, world)
        : ['It was not made again, because more than versions changed in package.json.'],
    );
    await check('The newest main', () => checkMain(pull, world));
    if (repo === PLATFORM) {
      await check('Which repo', () => [
        'Nothing merges by itself in platform: what is merged there is in the next release, and that reaches every project.',
      ]);
    }
    // Last, because all of the above takes a while.
    await check('Since then', () => findMoves(pull));

    const yes = findings.every(({ problems }) => problems.length === 0);
    return { repo, number, commit, raises, findings, yes };
  } finally {
    close();
  }
}

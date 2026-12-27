// Says whether a pull request of the bot may be merged, and why not:
//
//   pnpm judge hello 20
//
// It changes nothing. It ends with 0 only when every rule holds.

import { parseArgs } from 'node:util';
import { api } from '../packages/platform/src/lib/github.ts';
import { CheckFailed } from '../packages/platform/src/lib/run.ts';
import { judge, type Verdict } from './lib/judge.ts';
import { npmWith } from './lib/npm.ts';

const OWNER = 'sergeantjonas';
const TIMEOUT_MS = 30_000;
const USAGE = `pnpm judge <repo> <number>                     judges a pull request of the bot, such as hello 20
pnpm judge <repo> <number> --against <branch>  the same for a try that goes to another branch than main

--against also takes a commit, for when the branch is gone. Name only a branch of your own: its settings are used here.`;

const answers = new Map<string, Promise<unknown>>();
/** Asks each address once. */
function ask(address: string): Promise<unknown> {
  const answer = answers.get(address) ?? read(address);
  answers.set(address, answer);
  return answer;
}

async function read(address: string): Promise<unknown> {
  const answer = await fetch(address, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (answer.status === 404) return undefined;
  if (!answer.ok) throw new CheckFailed(`${address} answers ${answer.status}.`);
  return answer.json();
}

function show({ repo, number, commit, raises, findings, yes }: Verdict): void {
  console.log(`https://github.com/${repo}/pull/${number}\nCommit ${commit}\n`);
  for (const { name, from, to } of raises) console.log(`  ${name} ${from.text} → ${to.text}`);
  if (raises.length > 0) console.log('');
  for (const { about, problems } of findings) {
    console.log(`${problems.length === 0 ? '✓' : '✗'} ${about}`);
    for (const problem of problems) console.log(`  - ${problem}`);
  }
  console.log(
    yes
      ? `\nYes. This merges exactly the commit that was judged:\n  gh pr merge ${number} --repo ${repo} --squash --match-head-commit ${commit}`
      : '\nNo. A person has to look at what is marked with ✗.',
  );
}

const options = { against: { type: 'string' } } as const;
const { positionals, values } = (() => {
  try {
    return parseArgs({ allowPositionals: true, options });
  } catch {
    return { positionals: [], values: {} };
  }
})();
const [name = '', number = ''] = positionals;
if (positionals.length !== 2 || !/^[\w.-]+(\/[\w.-]+)?$/.test(name) || !/^[1-9]\d*$/.test(number)) {
  console.error(USAGE);
  process.exit(2);
}
try {
  const world = {
    ...{ api, ask, npm: npmWith(ask), now: Date.now },
    remote: (repo: string) => `https://github.com/${repo}.git`,
  };
  const repo = name.includes('/') ? name : `${OWNER}/${name}`;
  const verdict = await judge(world, repo, Number(number), values);
  show(verdict);
  process.exit(verdict.yes ? 0 : 1);
} catch (error) {
  console.error(`✗ It could not be judged, so the answer is no: ${(error as Error).message}`);
  process.exit(1);
}

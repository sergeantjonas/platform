// Says whether a pull request of the bot may be merged, and why not:
//
//   pnpm judge hello 20
//
// It changes nothing. It ends with 0 only when every rule holds. Without a number it
// judges every open one, and then only a fault of its own is no 0.

import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { api } from '../packages/platform/src/lib/github.ts';
import { CheckFailed } from '../packages/platform/src/lib/run.ts';
import { judge } from './lib/judge.ts';
import { npmWith } from './lib/npm.ts';
import { describe, findOpen, judgeAll, summarize } from './lib/open.ts';
import { plain } from './lib/rules.ts';

const OWNER = 'sergeantjonas';
const TIMEOUT_MS = 30_000;
const USAGE = `pnpm judge                                     judges every open pull request of the bot
pnpm judge <repo> <number>                     judges one, such as hello 20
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

const world = {
  ...{ api, ask, npm: npmWith(ask), now: Date.now },
  remote: (repo: string) => `https://github.com/${repo}.git`,
};

async function judgeOne(name: string, number: number, against?: string): Promise<boolean> {
  const repo = name.includes('/') ? name : `${OWNER}/${name}`;
  const verdict = await judge(world, repo, number, against === undefined ? {} : { against });
  console.log(describe(verdict));
  return verdict.yes;
}

async function judgeEvery(): Promise<boolean> {
  const all = await judgeAll(findOpen(api, OWNER), (repo, number) => judge(world, repo, number));
  const text = summarize(all);
  console.log(text);
  showOnPage(text);
  return all.every((answer) => 'verdict' in answer);
}

/** GitHub shows this file on the page of the run. */
function showOnPage(text: string): void {
  const { GITHUB_STEP_SUMMARY: page } = process.env;
  if (page) appendFileSync(page, text);
}

const options = { against: { type: 'string' } } as const;
const { positionals, values } = (() => {
  try {
    return parseArgs({ allowPositionals: true, options });
  } catch {
    return { positionals: ['?'], values: {} };
  }
})();
const [name = '', number = ''] = positionals;
const one =
  positionals.length === 2 && /^[\w.-]+(\/[\w.-]+)?$/.test(name) && /^[1-9]\d*$/.test(number);
const every = positionals.length === 0 && values.against === undefined;
if (!one && !every) {
  console.error(USAGE);
  process.exit(2);
}
try {
  const fine = one ? await judgeOne(name, Number(number), values.against) : await judgeEvery();
  process.exit(fine ? 0 : 1);
} catch (error) {
  const start = '✗ It could not be judged, so the answer is no:';
  const { message } = error as Error;
  console.error(`${start} ${message}`);
  if (every) showOnPage(`\`\`\`\`text\n${start} ${plain(message)}\n\`\`\`\`\n`);
  process.exit(1);
}

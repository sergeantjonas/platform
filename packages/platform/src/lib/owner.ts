// What a public repo on GitHub gives to anyone. Asked without a sign-in, because
// the pipeline of a project has none for the repo of another one.

import { setTimeout } from 'node:timers/promises';
import { CONTRACT_FILE } from './routes.ts';
import { CheckFailed } from './run.ts';

const TIMEOUT_MS = 15_000;
/** How long it waits before each try, unless GitHub asks for more. */
const WAITS_MS = [0, 1_000, 3_000];
const LONGEST_WAIT_MS = 30_000;

/** GitHub could not be asked, which says nothing about the owner. */
export class NoAnswer extends CheckFailed {}

/** The newest commit of the main branch of a repo, `<account>/<name>`. */
export async function newestCommit(repo: string): Promise<string> {
  // The first thing that git asks. GitHub's API allows 60 questions an hour to
  // everyone behind one address, and a file that is asked for by branch can be
  // five minutes old.
  const refs = await ask(`https://github.com/${repo}.git/info/refs?service=git-upload-pack`);
  if (refs === undefined) {
    throw new CheckFailed(
      `GitHub shows no ${repo} to someone who is not signed in. Either there is none, or it is private. Only the contract of a public repo can be taken over, because the pipeline has to read it too.`,
    );
  }
  const commit = /([0-9a-f]{40}) HEAD\0/.exec(refs)?.[1];
  if (commit === undefined) throw new CheckFailed(`${repo} has no commit yet.`);
  return commit;
}

/** The contract as it was in a commit, or `undefined` when GitHub has none there. */
export const contractAt = (repo: string, commit: string) =>
  ask(`https://raw.githubusercontent.com/${repo}/${commit}/${CONTRACT_FILE}`);

/** The text at an address, or `undefined` when there is nothing for everyone to see. */
async function ask(address: string): Promise<string | undefined> {
  let reason = '';
  let askedFor = 0;
  for (const wait of WAITS_MS) {
    await setTimeout(Math.min(Math.max(wait, askedFor), LONGEST_WAIT_MS));
    try {
      const response = await fetch(address, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.ok) return await response.text();
      // For what is private, git's address gives the first and that of a file the second.
      if (response.status === 401 || response.status === 404) return undefined;
      reason = `it answered ${response.status}`;
      // All machines of GitHub's pipelines share a few addresses, and so their limits.
      askedFor = Number(response.headers.get('retry-after') ?? 0) * 1_000 || 0;
    } catch (error) {
      const { cause, message } = error as Error;
      reason = cause instanceof Error ? cause.message : message;
    }
  }
  throw new NoAnswer(`${new URL(address).hostname} could not be asked: ${reason}`);
}

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { digestOf, git, standIn } from './github.ts';

const { at, deploy, goBack, merge, live } = standIn();

test('when another deploy comes in between, the file is read again before the retry', async () => {
  const [first, second] = [merge(), merge()];
  await deploy(first);
  /** Lets something else happen after the file was read and before the push. */
  const interrupted = (by: () => Promise<unknown>) => {
    let done = false;
    return async (commit: string) => {
      if (!done) {
        done = true;
        await by();
      }
      return digestOf(commit);
    };
  };

  await deploy(second, { findDigest: interrupted(() => deploy(first)) });
  expect(live()).toMatchObject({ commit: second, deployNumber: 3, hold: null });
  expect(git(at.github, 'rev-list', '--count', 'deploy')).toBe('3');

  const held = deploy(second, { findDigest: interrupted(() => goBack(first)) });
  await expect(held).rejects.toThrow(/on hold/);
  expect(live()).toMatchObject({ commit: first, deployNumber: 4 });
  expect(live()?.hold).not.toBeNull();
});

test('a push that arrived without an answer is not written twice', async () => {
  const commit = merge();
  hook(at.clone, '.git/hooks/pre-push', [
    'read -r _ written _',
    'git push --quiet --no-verify origin "$written:refs/heads/deploy"',
    'exit 1',
  ]);
  expect(await deploy(commit)).toMatchObject({ deployNumber: 1 });
  expect(git(at.github, 'rev-list', '--count', 'deploy')).toBe('1');
});

test('a push that GitHub refuses ends with what git said', async () => {
  const commit = merge();
  hook(at.github, 'hooks/pre-receive', ['echo no rights to write here', 'exit 1']);
  await expect(deploy(commit)).rejects.toThrow(/could not push.*no rights to write here/s);
  expect(live()).toBeUndefined();
});

function hook(repo: string, path: string, lines: string[]): void {
  writeFileSync(join(repo, path), ['#!/bin/sh', ...lines, ''].join('\n'), { mode: 0o755 });
}

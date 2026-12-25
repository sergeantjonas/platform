import { expect, test } from 'vitest';
import { digestOf, git, standIn } from './github.ts';

const { at, newClone, deploy, goBack, release, merge, live } = standIn();

test('the first deploy makes the branch, and the next one adds a commit to it', async () => {
  const first = merge();
  expect(await deploy(first)).toEqual({
    format: 1,
    commit: first,
    digest: digestOf(first),
    deployNumber: 1,
    hold: null,
  });

  const second = merge();
  await deploy(second);
  expect(live()).toMatchObject({ commit: second, deployNumber: 2 });
  expect(git(at.github, 'log', '--format=%s', 'deploy').split('\n')).toEqual([
    `chore: deploy 2, commit ${second.slice(0, 7)}`,
    `chore: deploy 1, commit ${first.slice(0, 7)}`,
  ]);
  expect(git(at.clone, 'status', '--porcelain')).toBe('');
});

test('an old run that is repeated changes nothing, and the newest run gets a new number', async () => {
  const [old, newest] = [merge(), merge()];
  await deploy(newest);
  await expect(deploy(old)).rejects.toThrow(/is not newer than/);
  expect(live()).toMatchObject({ commit: newest, deployNumber: 1 });

  await deploy(newest);
  expect(live()).toMatchObject({ commit: newest, deployNumber: 2 });
});

test('a clone with one commit, as on GitHub, still knows which commit is older', async () => {
  const [first, second, third] = [merge(), merge(), merge()];
  await deploy(second);
  const run = (commit: string) => {
    const directory = newClone(`run-${commit}`);
    git(directory, 'fetch', '--quiet', '--depth=1', 'origin', commit);
    git(directory, 'checkout', '--quiet', 'FETCH_HEAD');
    return deploy(commit, { directory });
  };

  await expect(run(first)).rejects.toThrow(/is not newer than/);
  await run(third);
  expect(live()).toMatchObject({ commit: third, deployNumber: 2 });
});

test('a commit that is not on main is refused', async () => {
  merge();
  git(at.clone, 'switch', '--quiet', '--create', 'idea');
  git(at.clone, 'commit', '--quiet', '--allow-empty', '--message', 'idea');
  const idea = git(at.clone, 'rev-parse', 'HEAD');

  await expect(deploy(idea)).rejects.toThrow(/is not on main/);
  await expect(goBack(idea)).rejects.toThrow(/is not on main/);
  expect(live()).toBeUndefined();
});

test('a commit without an image is refused', async () => {
  const commit = merge();
  const none = { findDigest: async () => undefined };
  await expect(deploy(commit, none)).rejects.toThrow(/has no image/);
  await expect(release(none)).rejects.toThrow(/has no image/);
  expect(live()).toBeUndefined();
});

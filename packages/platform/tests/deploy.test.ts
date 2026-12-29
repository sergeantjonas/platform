import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { writeDeploy } from '../src/lib/deploy-branch.ts';
import { digestOf, git, standIn } from './github.ts';

const { at, newClone, deploy, first, goBack, release, merge, live, commitByHand } = standIn();

test('the first deploy makes the branch, and the next one adds a commit to it', async () => {
  const oldest = merge();
  expect(await deploy(oldest)).toEqual({
    format: 1,
    commit: oldest,
    digest: digestOf(oldest),
    deployNumber: 1,
    hold: null,
  });

  const second = merge();
  await deploy(second);
  expect(live()).toMatchObject({ commit: second, deployNumber: 2 });
  expect(git(at.github, 'log', '--format=%s', 'deploy').split('\n')).toEqual([
    `chore: deploy 2, commit ${second.slice(0, 7)}`,
    `chore: deploy 1, commit ${oldest.slice(0, 7)}`,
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
  const [older, second, third] = [merge(), merge(), merge()];
  await deploy(second);
  const run = (commit: string) => {
    const directory = newClone(`run-${commit}`);
    git(directory, 'fetch', '--quiet', '--depth=1', 'origin', commit);
    git(directory, 'checkout', '--quiet', 'FETCH_HEAD');
    return deploy(commit, { directory });
  };

  await expect(run(older)).rejects.toThrow(/is not newer than/);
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
  for (const refused of [first(commit, none), goBack(commit, none), release(none)]) {
    await expect(refused).rejects.toThrow(/has no image/);
  }
  expect(live()).toBeUndefined();
});

const OTHER = digestOf('bad');
const overwritten = { findDigest: async () => OTHER };

test('a tag that was overwritten does not decide what goes live', async () => {
  const [good, newest] = [merge(), merge()];
  await deploy(good, overwritten);
  expect(live()).toMatchObject({ commit: good, digest: digestOf(good) });
  await deploy(newest, overwritten);
  expect(live()).toMatchObject({ commit: newest, digest: digestOf(newest) });

  // The server passes over a number that it has had, so this never went live.
  commitByHand('deploy.json', JSON.stringify({ ...live(), commit: good, digest: OTHER }));
  await goBack(good, overwritten);
  expect(live()).toMatchObject({ commit: good, digest: digestOf(good), deployNumber: 3 });
  await release(overwritten);
  expect(live()).toMatchObject({ commit: newest, digest: digestOf(newest), deployNumber: 4 });
});

test('the tag decides only by hand, for a commit that was never deployed', async () => {
  const [never, second] = [merge(), merge()];
  await first(never);
  expect(live()).toMatchObject({ commit: never, digest: digestOf(never) });

  const nothing = { form: 'checked out', commit: second } as const;
  const options = { directory: at.clone, findDigest: async () => OTHER };
  await expect(writeDeploy(nothing, options)).rejects.toThrow(
    /nothing says which image belongs to commit .*DEPLOY_DIGEST/,
  );
  expect(live()).toMatchObject({ deployNumber: 1 });

  await release();
  await writeDeploy(nothing, options);
  expect(live()).toMatchObject({ commit: second, digest: digestOf(second), deployNumber: 3 });
});

test('what is not a digest is refused, wherever it comes from', async () => {
  const commit = merge();
  const good = digestOf(commit);
  const wrong = [
    '',
    'latest',
    commit,
    good.slice(0, -1),
    good.toUpperCase(),
    `${good}\nx`,
    `${good}\n`,
  ];
  for (const text of [...wrong, `ghcr.io/me/notes@${good}`, '$(touch here)']) {
    const message = `${JSON.stringify(text)} is not the digest of an image`;
    await expect(deploy(commit, {}, text)).rejects.toThrow(message);
    await expect(release({ findDigest: async () => text })).rejects.toThrow(message);
  }
  expect(live()).toBeUndefined();
});

test('a version with several containers is refused, and going back past it works', async () => {
  const single = merge();
  await deploy(single);
  const containers = { web: { start: 'node web.js' }, api: { start: 'node api.js' } };
  writeFileSync(join(at.clone, 'platform.jsonc'), `// two\n${JSON.stringify({ containers })}`);
  git(at.clone, 'add', 'platform.jsonc');
  const several = merge();

  const reason = /cannot be deployed: its platform\.jsonc names several containers/;
  for (const refused of [deploy(several), first(several), goBack(several), release()]) {
    await expect(refused).rejects.toThrow(reason);
  }
  expect(live()).toMatchObject({ commit: single, deployNumber: 1 });
  // Also while the file with several is checked out.
  await goBack(single);
  expect(live()).toMatchObject({ commit: single, deployNumber: 2 });
});

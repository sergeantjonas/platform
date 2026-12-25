import { expect, test } from 'vitest';
import { git, standIn } from './github.ts';

const { newClone, deploy, goBack, release, merge, live } = standIn();

test('going back holds the next merge, until the hold is released', async () => {
  const [good, broken] = [merge(), merge()];
  await deploy(broken);
  await goBack(good.slice(0, 7));
  const { hold } = live() ?? {};
  expect(live()).toMatchObject({ commit: good, deployNumber: 2 });
  expect(hold?.since).toMatch(/^\d{4}-\d\d-\d\dT/);

  const fix = merge();
  await expect(deploy(fix)).rejects.toThrow(
    /on hold since .* UTC.*Deploy 2 .*`pnpm platform deploy --release`/,
  );
  expect(live()).toMatchObject({ commit: good, deployNumber: 2 });

  // Merges have waited since the first time, not since the second.
  await goBack(broken);
  expect(live()).toMatchObject({ commit: broken, deployNumber: 3, hold });

  await release();
  expect(live()).toMatchObject({ commit: fix, deployNumber: 4, hold: null });
});

test('releasing takes the newest commit on GitHub, not the newest in the clone', async () => {
  await goBack(merge());
  const elsewhere = newClone('elsewhere');
  git(elsewhere, 'pull', '--quiet', 'origin', 'main');
  const newest = merge(elsewhere);

  await release();
  expect(live()).toMatchObject({ commit: newest, hold: null });
});

import { expect, test } from 'vitest';
import { standIn } from './github.ts';

const { deploy, goBack, release, merge, live, liveText, commitByHand } = standIn();

test('a commit by hand without a usable deploy changes nothing, also not the hold', async () => {
  const [good, broken] = [merge(), merge()];
  await deploy(broken);
  await goBack(good);
  const held = live();

  const usable = { ...held, commit: broken, deployNumber: 9, hold: null };
  const { digest: _, ...withoutDigest } = usable;
  const refused = [
    withoutDigest,
    { ...usable, commit: [broken] },
    { ...usable, hold: { since: 'soon' } },
    { ...usable, deployNumber: 9.5 },
    { format: 2 },
  ].map((file) => JSON.stringify(file));
  const twoInOne = `junk\0${JSON.stringify(usable)}`;
  for (const text of [...refused, twoInOne, '{ "format": 1, ', '', '€']) {
    commitByHand('deploy.json', text);
  }
  commitByHand('notes.txt', 'the file is gone');
  await expect(deploy(broken)).rejects.toThrow(/on hold since .*Deploy 2 keeps/);

  await release();
  expect(live()).toMatchObject({ commit: broken, deployNumber: 3, hold: null });
});

test('a deploy that is put back by hand, or changed under its number, does not count', async () => {
  const [first, second, third] = [merge(), merge(), merge()];
  await deploy(first);
  const old = liveText();
  await deploy(third);
  commitByHand('deploy.json', old);
  await expect(deploy(second)).rejects.toThrow(/is not newer than/);

  commitByHand('deploy.json', JSON.stringify({ ...live(), deployNumber: 2 }));
  await expect(deploy(second)).rejects.toThrow(/is not newer than/);

  await deploy(third);
  expect(live()).toMatchObject({ commit: third, deployNumber: 3 });
});

test('a deploy by a newer version of the command stops this one, until a higher number', async () => {
  const commit = merge();
  await deploy(commit);
  const known = live();
  commitByHand('deploy.json', JSON.stringify({ format: 2, deployNumber: 2 }));
  await expect(release()).rejects.toThrow(/deploy 2 .*format 2.*newest version/);
  expect(liveText()).toBe('{"format":2,"deployNumber":2}');

  commitByHand('deploy.json', JSON.stringify({ ...known, deployNumber: 3 }));
  await release();
  expect(live()).toMatchObject({ commit, deployNumber: 4 });
});

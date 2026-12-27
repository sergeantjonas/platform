import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, inject, test } from 'vitest';
import { docker, labelsOf } from '../src/docker.ts';
import { deployerContainer, entryOf } from './deployer.ts';
import { publish, publishTo, removeAfterwards, versionOf } from './projects.ts';
import { writeDeploy, writeList } from './repos.ts';
import { type Fault, OWNER, PREFIX } from './versions.ts';
import { ask } from './visitor.ts';

describe.concurrent("the deployer's own image", () => {
  test('follows two projects that do not wait for each other', async ({
    expect,
    onTestFinished,
  }) => {
    const [one, two] = [entryOf('one', 2150), entryOf('two', 2151)];
    // Last in, first out: the deployer goes before what it started.
    for (const entry of [one, two]) removeAfterwards(entry, onTestFinished);
    await publish(one, 'none', 'turns unhealthy', 'none, and newer');
    await publish(two, 'none, with a database');
    const deployer = await deployerContainer('two-projects', inject('registry'), onTestFinished);
    const { repos } = deployer;
    writeList(repos, [one, two]);
    writeDeploy(repos, one, 1, 'none');
    writeDeploy(repos, two, 1, 'none, with a database');
    await deployer.start();
    await deployer.says(`${one.name}: watching 1`);
    await deployer.says(`${two.name}: watching 1`);
    // Neither is done: a good version is watched for a minute.
    expect((await deployer.log()).join()).not.toContain('is live');
    await deployer.says(`${one.name}: 1 is live`);
    await deployer.says(`${two.name}: 1 is live`);
    expect([await ask(one.port), await ask(two.port)]).toEqual([1, 1]);

    // One goes back while the other gets a new version.
    writeDeploy(repos, one, 2, 'turns unhealthy');
    writeDeploy(repos, two, 2, 'none, with a database');
    await deployer.says(`${one.name}: watching 2`);
    // It started a moment ago, and breaks after six seconds.
    await expect.poll(() => ask(one.port), { timeout: 5_000 }).toBe(2);
    await deployer.says(`${one.name}: 1 is back`);
    expect(await ask(one.port)).toBe(1);

    // A list with a mistake changes nothing, and the projects are still followed.
    writeList(repos, [one, { ...two, port: one.port }]);
    await deployer.says(`the port ${one.port} twice`);
    writeDeploy(repos, one, 3, 'none, and newer');
    // Off the list and back on it during a watch does not start a second one.
    await deployer.says(`${one.name}: watching 3`);
    writeList(repos, [two]);
    await deployer.says(`the list has ${two.name}`);
    writeList(repos, [one, two]);
    await deployer.says(`the list has ${one.name}, ${two.name}`, 2);
    await deployer.says(`${two.name}: 2 is live`);
    await deployer.says(`${one.name}: 3 is live`);
    expect([await ask(one.port), await ask(two.port)]).toEqual([3, 2]);
    const watched = (await deployer.log()).filter((line) => line.includes('watching 3'));
    expect(watched).toHaveLength(1);

    // The last good one stays as the way back, and not the number before.
    const isHere = async (fault: Fault) =>
      (await labelsOf(versionOf(one, 1, fault).image)) !== undefined;
    await expect.poll(() => isHere('turns unhealthy'), { timeout: 10_000 }).toBe(false);
    expect([await isHere('none'), await isHere('none, and newer')]).toEqual([true, true]);

    writeList(repos, [two]);
    await deployer.says(`${one.name}: it is not on the list any more`);
    expect([await ask(one.port), await ask(two.port)]).toEqual([3, 2]);

    const history = await deployer.history();
    expect(history.filter((line) => line.startsWith('one'))).toEqual([
      'one 1 live',
      'one 2 failed',
      'one 3 live',
    ]);
    expect(history.filter((line) => line.startsWith('two'))).toEqual(['two 1 live', 'two 2 live']);

    // From inside the image, and in a folder that stays when the deployer is replaced.
    const dumps = await docker(['exec', `${PREFIX}two-projects`, 'ls', `/backups/${two.name}`]);
    expect(dumps.split('\n')).toEqual(['before-1.dump', 'before-2.dump']);

    const asked = performance.now();
    await deployer.stop();
    expect(performance.now() - asked).toBeLessThan(5_000);
  });

  test('goes on where it was stopped, also without a network', async ({
    expect,
    onTestFinished,
  }) => {
    const project = entryOf('stopped', 2152);
    removeAfterwards(project, onTestFinished);
    // A registry of its own, so that pausing it holds up nobody else.
    const own = `${PREFIX}registry-stopped`;
    await docker(['run', '--detach', '--name', own, '--publish', '127.0.0.1::5000', 'registry:3']);
    const registry = `localhost:${(await docker(['port', own, '5000'])).split(':').at(-1)}`;
    await publishTo(registry, project, 'none', 'turns unhealthy');
    const image = versionOf(project, 1, 'none').image.replace(inject('registry'), registry);
    const deployer = await deployerContainer('stopped-deployer', registry, onTestFinished);
    const { repos } = deployer;
    writeList(repos, [project]);
    writeDeploy(repos, project, 1, 'none');

    await docker(['pause', own]);
    await deployer.start();
    await deployer.says('pulling');
    await deployer.kill();
    expect(await labelsOf(image)).toBeUndefined();
    await docker(['unpause', own]);

    await deployer.start();
    await deployer.says('watching 1');
    await deployer.stop();
    await expect.poll(() => ask(project.port), { timeout: 5_000 }).toBe(1);

    // Neither the list nor the project's repo can be read when it starts again.
    await rename(join(repos, 'list.git'), join(repos, 'list.away'));
    await rename(join(repos, OWNER), join(repos, 'away'));
    await deployer.start();
    await deployer.says('1 is live');
    await deployer.says('cannot use the list, so nothing changes');
    await deployer.says('cannot use its deploy.json');

    await rename(join(repos, 'list.away'), join(repos, 'list.git'));
    await rename(join(repos, 'away'), join(repos, OWNER));
    writeDeploy(repos, project, 2, 'turns unhealthy');
    await deployer.says('watching 2');
    await deployer.kill();
    await deployer.start();
    await deployer.says('1 is back');
    expect(await ask(project.port)).toBe(1);
    expect(await deployer.history()).toEqual(['stopped 1 live', 'stopped 2 failed']);
  });
});

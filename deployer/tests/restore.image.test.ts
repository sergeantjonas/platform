import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, inject, test } from 'vitest';
import { databaseContainerOf } from '../src/database.ts';
import { docker } from '../src/docker.ts';
import { dump } from '../src/dump.ts';
import { deployerContainer } from './deployer.ts';
import { query } from './halfway.ts';
import { platform } from './platform.ts';
import { folders, projectOf, publish, removeAfterwards } from './projects.ts';
import { writeDeploy, writeList } from './repos.ts';
import { askFor, DUMP, damagedProject, GOOD, valueIn, WAIT_IN_DUMP } from './restoring.ts';
import { PREFIX } from './versions.ts';
import { ask } from './visitor.ts';

/** An `ssh` that stays on this machine, where the deployer has another name. */
async function withSsh(container: string): Promise<NodeJS.ProcessEnv> {
  const bin = await mkdtemp(join(folders.stateDirectory, 'bin-'));
  const script = `#!/bin/sh
while [ "$1" != vyoh ]; do shift || exit 255; done
shift
exec sh -c "$(echo "$*" | sed 's/platform_deployer-deployer-1/${container}/')"
`;
  await writeFile(join(bin, 'ssh'), script, { mode: 0o755 });
  return { ...process.env, PATH: `${bin}:${process.env.PATH}` };
}

// Not at the same time: each takes two or three networks, and Docker has room for
// about 30, which the other files use too.
describe('a restore', () => {
  test('goes before a new version that arrives meanwhile', async (context) => {
    const { expect, onTestFinished } = context;
    const live = await damagedProject('restore-run', 2192, context, { prepare: WAIT_IN_DUMP });
    const { project, directory, dumps } = live;
    const entry = { ...project, address: 'restore.example.com', audience: 'users' as const };
    const deployer = await deployerContainer('restores', inject('registry'), onTestFinished);
    const { repos } = deployer;
    const container = `${PREFIX}restores`;
    await askFor(directory, DUMP);
    await query(project, 'create database hold_dump');
    writeList(repos, [entry]);
    writeDeploy(repos, entry, 1, GOOD);
    await docker(['cp', directory, `${container}:/state/${project.name}`]);
    await docker(['cp', dumps, `${container}:/backups/${project.name}`]);
    await deployer.start();
    await deployer.says(`${project.name}: restoring ${DUMP}`);
    writeDeploy(repos, entry, 2, GOOD);
    // It looks every second, and this one is not finished.
    await deployer.says('the list has');
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect((await deployer.log()).at(-1)).toMatch(/restoring|the list has/);
    expect(await ask(project.port)).toBe(1);

    await query(project, 'drop database hold_dump');
    await deployer.says('swapping to 2');
    const steps = (await deployer.log()).filter((line) => line.startsWith(project.name));
    expect(steps.map((line) => line.slice(project.name.length + 2))).toEqual([
      `restoring ${DUMP}`,
      'migrating the restored database for 1',
      'swapping the databases',
      'starting 1',
      '1 is back',
      expect.stringMatching(
        /^nightly-.* is restored, and what was there is now called app_before_/,
      ),
      'preparing the database for 2',
      'dumping the database before 2',
      'migrating the database for 2',
      'checking 2',
      'swapping to 2',
    ]);
    expect(await valueIn(project)).toBe('42');
    expect(await query(project, 'select by from migrated order by by')).toBe('1\n2');
  });

  test('is asked for with `platform backup restore`, also on a new server', async (context) => {
    const { expect, onTestFinished } = context;
    const project = projectOf('restore-asked', 2149);
    removeAfterwards(project, onTestFinished);
    await publish(project, GOOD);
    const deployer = await deployerContainer('asked', inject('registry'), onTestFinished);
    const env = await withSsh(`${PREFIX}asked`);
    const restore = (file?: string, input = '') =>
      platform(['backup', 'restore', project.name, ...(file ? [file] : [])], { env, input });
    const refused = (reason: string) => ({ status: 1, output: expect.stringContaining(reason) });
    writeList(deployer.repos, []);
    await deployer.start();
    await deployer.says('the list has no projects for vyoh');
    expect(await restore()).toEqual(refused(`${project.name} is not on the list of projects`));

    // A copy from Backblaze comes there before the project does.
    const copy = join(folders.backupsDirectory, 'asked');
    await mkdir(copy);
    const container = `${PREFIX}asked`;
    const entry = { ...project, address: 'asked.example.com', audience: 'users' as const };
    writeList(deployer.repos, [entry]);
    await deployer.says(`the list has ${project.name} for vyoh`);
    expect(await restore()).toEqual(refused(`there is no dump of ${project.name} on vyoh`));
    writeDeploy(deployer.repos, entry, 1, GOOD);
    await deployer.says(`${project.name}: 1 is live`);
    await query(project, 'set role app; create table kept as select 42 as value');
    // The newest of them, whenever this test runs.
    const newest = 'nightly-2099-01-01T02-30-00Z.dump';
    await dump(await databaseContainerOf(project), join(copy, newest));
    await writeFile(join(copy, 'nightly-2026-12-26T02-30-00Z.dump'), 'no dump');
    await query(project, 'update kept set value = 13');
    await docker(['cp', `${copy}/.`, `${container}:/backups/${project.name}`]);

    const live = await restore('before-1.dump');
    expect(live.status).toBe(1);
    expect(live.output).toContain('The deployer refused it: it is from before 1, which is live');
    const broken = await restore('nightly-2026-12-26T02-30-00Z.dump');
    expect(broken.status).toBe(1);
    expect(broken.output).toContain('The deployer could not do it: ');
    expect(await valueIn(project)).toBe('13');
    expect((await restore('gone.dump')).output).toContain('there is no gone.dump');
    expect((await restore(undefined, '\n')).output).toContain('Nothing was restored');

    // As when someone else asked just before. The deployer holds still for that.
    const inside = (command: string) => docker(['exec', container, 'sh', '-c', command]);
    const file = `/state/${project.name}/restore.json`;
    await inside(`kill -STOP -1; echo 'the other one' >${file}`);
    const second = await restore(newest);
    expect(second.status).toBe(1);
    expect(second.output).toMatch(/asked for already.*the other one.*rm -f \/state/s);
    expect(await inside(`cat ${file}`)).toBe('the other one');
    expect(await inside(`rm ${file}; ls /state/${project.name}`)).not.toContain('.new');
    await inside('kill -CONT -1');

    // The newest one is the first of the list.
    const good = await restore(undefined, '9\n1\n');
    expect(good.status, good.output).toBe(0);
    expect(good.output).toContain('There is no 9 in the list');
    expect(good.output).toContain(`✓ ${newest} is restored`);
    const replaced = /drop database (app_before_\w+)/.exec(good.output)?.[1] ?? '';
    expect(await valueIn(project)).toBe('42');
    expect(await valueIn(project, replaced)).toBe('13');
  });
});

import { mkdtemp, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, inject, test } from 'vitest';
import type { Fact } from '../../packages/platform/src/lib/pulse.ts';
import { docker, labelsOf } from '../src/docker.ts';
import { deployerContainer, entryOf } from './deployer.ts';
import { publish, publishTo, removeAfterwards, versionOf } from './projects.ts';
import { writeDeploy, writeList } from './repos.ts';
import { standInForPulse } from './stand-ins.ts';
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
    await deployer.says(`${one.name}: it is not on the list for vyoh any more`);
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
    // Neither the list nor the project's repo can be read when it starts again, and it
    // has the one copy of the list that a deployer from before the second server kept.
    await rename(join(repos, 'list.git'), join(repos, 'list.away'));
    await deployer.says('cannot use the list, so nothing changes');
    await deployer.run('rm', '/state/list.json');
    await deployer.stop();
    await expect.poll(() => ask(project.port), { timeout: 5_000 }).toBe(1);
    await rename(join(repos, OWNER), join(repos, 'away'));
    await deployer.start();
    await deployer.says('1 is live');
    await deployer.says('cannot use the list, so nothing changes', 2);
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

  test('reports to pulse, and loses nothing while that is away', async (context) => {
    const { expect, onTestFinished } = context;
    const project = entryOf('reported', 2140);
    removeAfterwards(project, onTestFinished);
    await publish(project, 'none', 'turns unhealthy', 'none, and newer');
    const pulse = await standInForPulse(context);
    const files = await mkdtemp(join(inject('stateDirectory'), 'pulse-'));
    await writeFile(join(files, 'pulse-key'), `${pulse.key}\n`);
    const more = [
      ...['--add-host', 'host.docker.internal:host-gateway', '--volume', `${files}:/keys:ro`],
      ...['--env', `PULSE=${pulse.address.replace('localhost', 'host.docker.internal')}`],
      ...['--env', 'PULSE_KEY=/keys/pulse-key'],
    ];
    const deployer = await deployerContainer('reporter', inject('registry'), onTestFinished, {
      more,
    });
    const { repos } = deployer;
    writeList(repos, [project]);
    writeDeploy(repos, project, 1, 'none');
    await deployer.start();
    await deployer.says(`${project.name}: 1 is live`);
    /** What pulse heard about something, in that order. */
    const heard = (type: Fact['type'], subject: string) =>
      pulse.facts.filter(({ fact }) => fact.type === type && fact.subject === subject);
    const deploys = () =>
      heard('gg.vyoh.deploy', project.name).map(({ fact }) => {
        const { deployNumber, outcome, text } = fact.data;
        return `${deployNumber} ${outcome}${text ? `: ${text}` : ''}`;
      });
    await expect.poll(deploys, { timeout: 10_000 }).toEqual(['1 ok']);
    const { commit } = versionOf(project, 1, 'none');
    const report = () => heard('gg.vyoh.server', 'vyoh').at(-1);
    await expect
      .poll(() => report()?.fact.data.projects, { timeout: 10_000 })
      .toEqual([
        {
          name: project.name,
          address: project.address,
          audience: 'users',
          live: { deployNumber: 1, commit },
          wanted: { deployNumber: 1, commit },
          hold: null,
        },
      ]);
    const newest = report();
    expect(newest?.source).toBe('deployer.vyoh');
    const data: Record<string, unknown> = newest?.fact.data ?? {};
    const { containers, databases, disk, memory, nextBefore } = data;
    expect(containers).toContainEqual({
      name: `${project.name}/app`,
      status: 'running',
      restarts: 0,
      memory: expect.any(Number),
      memoryLimit: 256 * 1024 ** 2,
      cpuSeconds: expect.any(Number),
    });
    expect(databases).toEqual(expect.any(Array));
    expect(disk).toEqual({ free: expect.any(Number), total: expect.any(Number) });
    expect(memory).toEqual({ available: expect.any(Number), total: expect.any(Number) });
    const time = Date.parse(newest?.fact.time ?? '');
    expect(Date.parse(String(nextBefore)) - time).toBe(5 * 60 * 1000);

    // It goes on deploying without pulse, and says so once.
    pulse.isAway = true;
    await deployer.says('reporting: pulse does not take it: 502');
    writeDeploy(repos, project, 2, 'turns unhealthy');
    await deployer.says(`${project.name}: 1 is back`);
    writeDeploy(repos, project, 3, 'none, and newer');
    await deployer.says(`${project.name}: 3 is live`);
    await deployer.kill();
    await deployer.start();
    await deployer.says('reporting: pulse does not take it: 502', 2);
    expect(deploys()).toEqual(['1 ok']);
    const reports = heard('gg.vyoh.server', 'vyoh').length;
    pulse.isAway = false;
    // The newest first, so that the one that failed is no problem any more.
    const failed = expect.stringMatching(/^2 failed: (Docker found it|it gave no good answer)/);
    await expect.poll(deploys, { timeout: 10_000 }).toEqual(['1 ok', '3 ok', failed]);
    await deployer.says('reporting: the last error is over');
    // The reports of that time are gone. The next ones say more.
    const [first] = heard('gg.vyoh.server', 'vyoh').slice(reports);
    expect(first?.fact.data.projects).toMatchObject([{ live: { deployNumber: 3 } }]);
    // The version that broke was no container that does not stay up.
    expect(heard('gg.vyoh.container', `${project.name}/app`)).toEqual([]);
  });

  test('does not start without the name of its server', async ({ onTestFinished }) => {
    for (const [name, server] of Object.entries({ nameless: '', unknown: 'argus' })) {
      const deployer = await deployerContainer(name, 'none', onTestFinished, { server });
      await deployer.start();
      await deployer.says(`SERVER is "${server}". Set it to vyoh or vyoh-argus.`);
    }
  });

  test('takes only the projects of its own server from the list', async ({
    expect,
    onTestFinished,
  }) => {
    const here = entryOf('here', 2136);
    const there = { ...entryOf('there', 2137), server: 'vyoh-argus' };
    const several = entryOf('several', 2138);
    const { port, ...rest } = several;
    const withPorts = { ...rest, ports: { api: 2139, web: port } };
    for (const entry of [here, there, several]) removeAfterwards(entry, onTestFinished);
    await publish(here, 'none');
    await publish(there, 'none');
    await publish(several, 'none, with two containers', 'none');
    const registry = inject('registry');
    const first = await deployerContainer('first-server', registry, onTestFinished);
    const { repos } = first;
    const settings = { server: 'vyoh-argus', repos };
    const second = await deployerContainer('second-server', registry, onTestFinished, settings);
    writeList(repos, [here, there, withPorts]);
    writeDeploy(repos, here, 1, 'none');
    writeDeploy(repos, there, 1, 'none');
    writeDeploy(repos, several, 1, 'none, with two containers');
    await Promise.all([first.start(), second.start()]);
    await first.says(`the list has ${here.name}, ${several.name} for vyoh`);
    await second.says(`the list has ${there.name} for vyoh-argus`);

    // What nginx reads on each server, and what both know.
    const read = async (deployer: typeof first, file: string) =>
      JSON.parse(await deployer.run('cat', `/state/${file}`)).projects;
    expect(await read(first, 'projects.json')).toEqual([here, withPorts]);
    expect(await read(second, 'projects.json')).toEqual([there]);
    expect(await read(second, 'list.json')).toEqual([here, there, withPorts]);

    // Only the project with two containers waits for a newer deployer. One of its
    // versions with a single container gets the port that the address leads to.
    await first.says(`${several.name}: cannot run 1 yet: its image has web and api`);
    writeDeploy(repos, several, 2, 'none');
    await first.says(`${several.name}: watching 2`);
    await first.says(`${here.name}: 1 is live`);
    await second.says(`${there.name}: 1 is live`);
    await expect.poll(() => ask(port), { timeout: 5_000 }).toBe(2);
    expect([await ask(here.port), await ask(there.port)]).toEqual([1, 1]);

    // As when it was stopped between the two.
    await second.run('rm', '/state/projects.json');
    await second.says(`the list has ${there.name} for vyoh-argus`, 2);
    expect(await read(second, 'projects.json')).toEqual([there]);

    // The same name on both servers is a mistake for both.
    writeList(repos, [here, { ...there, name: here.name }]);
    for (const deployer of [first, second]) await deployer.says(`the name ${here.name} twice`);

    // Also from its own copy, when it starts without a network.
    await second.stop();
    await rename(join(repos, 'list.git'), join(repos, 'list.away'));
    await second.start();
    await second.says('does not appear to be a git repository');
    const log = await second.log();
    // Only at its very first start.
    expect(log.filter((line) => line.startsWith('starting without a copy'))).toHaveLength(1);
    const others = log.filter((line) => /^\S+: /.test(line));
    expect(others.filter((line) => !line.startsWith(`${there.name}: `))).toEqual([]);
    expect(await second.run('ls', '/state')).not.toMatch(
      new RegExp(`${here.name}|${several.name}`),
    );
  });
});

import { readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { databaseUrlIn } from '../src/database.ts';
import { deploy, type Project, type Version } from '../src/deploy.ts';
import { containersOf, docker } from '../src/docker.ts';
import { faultInNeeds } from '../src/needs.ts';
import { appsOf, liveProject } from './halfway.ts';
import { folders, publish, versionOf } from './projects.ts';
import { ask } from './visitor.ts';

async function deployAndListen(project: Project, version: Version) {
  const said: string[] = [];
  const log = (message: string) => said.push(message);
  const outcome = await deploy(project, version, { ...folders, log });
  return { outcome, said };
}

/** The limits that Docker holds the app to. */
async function limitsOf(project: Project) {
  const [app] = await containersOf(project.name);
  const format = '{{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{.HostConfig.NanoCpus}}';
  const limits = await docker(['container', 'inspect', '--format', format, app?.id ?? '']);
  const [memory = 0, withSwap = 0, cpus = 0] = limits.split(' ').map(Number);
  return { memory: memory / 1024 ** 2, withSwap: withSwap / 1024 ** 2, cpus: cpus / 1e9 };
}

describe.concurrent('what an image asks for', () => {
  test('is what the version gets, its migration and its check too', async (context) => {
    const { expect } = context;
    const [old, limited] = ['none, with a database', 'none, with limits, with a database'] as const;
    const { project, directory } = await liveProject('limits', 2140, context, [old, limited]);
    expect(await limitsOf(project)).toEqual({ memory: 256, withSwap: 256, cpus: 1 });

    const { outcome } = await deployAndListen(project, versionOf(project, 2, limited));
    expect(outcome).toEqual({ result: 'live', running: 2 });
    expect(await limitsOf(project)).toEqual({ memory: 320, withSwap: 320, cpus: 1.5 });
    for (const file of ['migrate.yaml', 'check.yaml']) {
      const { app } = JSON.parse(readFileSync(join(directory, file), 'utf8')).services;
      expect(app).toMatchObject({ mem_limit: '320m', memswap_limit: '320m', cpus: 1.5 });
    }

    // The version that comes back has its own limits, and not those of the broken one.
    await publish(project, 'turns unhealthy, with a database');
    const broken = versionOf(project, 3, 'turns unhealthy, with a database');
    expect((await deployAndListen(project, broken)).outcome).toMatchObject({
      result: 'failed',
      running: 2,
    });
    expect(await limitsOf(project)).toEqual({ memory: 320, withSwap: 320, cpus: 1.5 });
  });

  test('waits for a port, or for a newer deployer when this one cannot do it yet', async (context) => {
    const { expect } = context;
    const { project, directory } = await liveProject('too-new', 2141, context);
    const before = await appsOf(project);
    const waits = [
      ['several', 'the list has no port for api'],
      [
        'none, with more memory for it, with a database',
        'its image asks for 1024 MB for its database, and this deployer gives 256',
      ],
    ] as const;
    for (const [index, [fault, reason]] of waits.entries()) {
      await publish(project, fault);
      const wanted = versionOf(project, index + 2, fault);
      const { outcome, said } = await deployAndListen(project, wanted);
      expect(outcome).toEqual({ result: 'not yet', reason, running: 1 });
      expect(said).toContainEqual(expect.stringMatching(`${index + 2} yet: ${reason}`));
      // It is no failure, so the next round looks at it again.
      expect((await deployAndListen(project, wanted)).outcome).toEqual(outcome);
    }
    expect(await appsOf(project)).toEqual(before);
    expect(await ask(project.port)).toBe(1);
    expect(await readdir(folders.backupsDirectory)).not.toContain(project.name);
    expect(await databaseUrlIn(directory)).toBeUndefined();
  });

  test('is refused when it is wrong', async (context) => {
    const { expect } = context;
    const { project } = await liveProject('wrong-needs', 2142, context);
    await publish(project, 'none, with too much memory', 'none, in a new format');
    const large = await deployAndListen(
      project,
      versionOf(project, 2, 'none, with too much memory'),
    );
    expect(large.outcome).toEqual({
      result: 'failed',
      reason: 'its label gg.vyoh.run has 4096 MB of memory for app, where the most is 2048',
      running: 1,
    });
    const newer = await deployAndListen(project, versionOf(project, 3, 'none, in a new format'));
    expect(newer.outcome).toMatchObject({
      result: 'failed',
      reason: 'its label gg.vyoh.run has format 2, and this deployer reads format 1',
    });
    expect(await ask(project.port)).toBe(1);
  });
});

test.each([
  [['web', 'database'], 'its image has a container called database'],
  [['api', 'worker'], 'its image has api and worker, and the address needs one called web or app'],
  [['web', 'app'], 'its image has web and app, and the address needs one called web or app'],
  [['web', 'api'], undefined],
])('of the containers %j it says %j', (names, fault) => {
  const container = { memory: 256, cpus: 1, database: false, secrets: [] };
  const containers = Object.fromEntries(names.map((name) => [name, container]));
  const needs = JSON.stringify({ format: 1, containers });
  expect(faultInNeeds({ commit: '', database: '', needs })).toBe(fault);
});

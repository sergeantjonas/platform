import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, type TestContext, test } from 'vitest';
import { DATABASE_IMAGE } from '../../packages/platform/src/lib/database.ts';
import {
  databaseContainersOf,
  databaseUrlIn,
  memoryOfDatabase,
  prepareDatabase,
} from '../src/database.ts';
import { deploy, type Project, resume, type Version } from '../src/deploy.ts';
import { containersOf, docker } from '../src/docker.ts';
import { readFacts } from '../src/files.ts';
import { appsOf, killAt, liveProject, query, stateOf, stateOfDatabase } from './halfway.ts';
import { folders, publish, versionOf } from './projects.ts';
import { type Fault, PREFIX } from './versions.ts';
import { ask } from './visitor.ts';

const quiet = { ...folders, log: () => {} };
const WITH_DATABASE: [Fault, Fault] = ['none, with a database', 'turns unhealthy, with a database'];

/** Runs something on the networks of a container, as if from inside it. */
const onNetworkOf = (container: string, ...command: string[]) =>
  docker(['run', '--rm', '--network', `container:${container}`, DATABASE_IMAGE, ...command]);

/** Signs in with the address that a project's container was given. */
async function signIn(composeProject: string): Promise<string> {
  const [container] = await containersOf(composeProject);
  if (!container?.databaseUrl) throw new Error(`${composeProject} has no address`);
  const who = 'select current_user, usesuper from pg_user where usename = current_user';
  return onNetworkOf(container.id, 'psql', container.databaseUrl, '-Atc', who);
}

/** Whether a container is told that it is a check. */
async function isCheck(composeProject: string): Promise<boolean> {
  const [container] = await containersOf(composeProject);
  const format = '{{json .Config.Env}}';
  const env = await docker(['container', 'inspect', '--format', format, container?.id ?? '']);
  return JSON.parse(env).includes('DEPLOY_CHECK=true');
}

/** Replaces the container by one with another setting, as an older deployer would have left it. */
async function useOldSettings({ name }: Project, directory: string): Promise<void> {
  const path = join(directory, 'database.yaml');
  const file = await readFile(path, 'utf8');
  await writeFile(path, file.replace('shared_buffers=32MB', 'shared_buffers=16MB'));
  const compose = ['compose', '--project-name', `${name}_database`, '--file', path];
  await docker([...compose, 'up', '--detach']);
}

test('a container that hangs does not hold up the deployer', async ({ expect, onTestFinished }) => {
  const name = `${PREFIX}hangs`;
  onTestFinished(async () => {
    await docker(['rm', '--force', '--volumes', name]);
  });
  const hangs = ['--entrypoint', 'sh', DATABASE_IMAGE, '-c', 'while :; do sleep 1; done'];
  const asked = performance.now();
  await expect(docker(['run', '--name', name, ...hangs], 2_000)).rejects.toThrow('took too long');
  expect(performance.now() - asked).toBeLessThan(5_000);
});

/**
 * Deploys a version that needs the database to pass its check, and that breaks
 * once it is live. So it came as far as that, and version 1 is back.
 */
async function isMade(project: Project, broken: Version, expect: TestContext['expect']) {
  const said: string[] = [];
  const log = (message: string) => said.push(message);
  const outcome = await deploy(project, broken, { ...folders, log });
  expect(outcome).toMatchObject({ result: 'failed', running: 1 });
  expect(said).toContain('watching 2');
  expect(await stateOf(project.name)).toBe('1:running');
  expect(await stateOfDatabase(project)).toBe('database:running');
  expect(await query(project, 'select 1')).toBe('1');
}

/** Adds a container that never started, which is what Compose leaves when it is killed. */
async function addUnstarted({ name }: Project): Promise<void> {
  const database = `${name}_database`;
  await docker([
    ...['create', '--name', `${database}-new-1`],
    ...['--label', `com.docker.compose.project=${database}`],
    ...['--label', 'com.docker.compose.service=database'],
    ...['--volume', `${database}:/var/lib/postgresql`],
    DATABASE_IMAGE,
  ]);
}

describe.concurrent('the database of a project', () => {
  test.for([
    { halfway: /^making:running$/, port: 2160 },
    { halfway: /^database:running$/, port: 2161 },
  ])('is finished after a kill at $halfway', async ({ halfway, port }, context) => {
    const { expect } = context;
    const faults: [Fault, Fault] = ['none', 'turns unhealthy, with a database'];
    const { project, broken } = await liveProject(`making-${port}`, port, context, faults);
    await killAt('preparing', halfway, project, broken, () => stateOfDatabase(project));
    await isMade(project, broken, expect);
  });

  test('is finished when its first container never started', async (context) => {
    const { expect } = context;
    const faults: [Fault, Fault] = ['none', 'turns unhealthy, with a database'];
    const live = await liveProject('making-2162', 2162, context, faults);
    const { project, directory, broken } = live;
    await prepareDatabase(project, directory, { make: true, memory: 256 });
    await docker([
      'compose',
      '--project-name',
      `${project.name}_database`,
      'rm',
      '--stop',
      '--force',
    ]);
    await addUnstarted(project);
    expect(await stateOfDatabase(project)).toBe('database:created');
    await isMade(project, broken, expect);
  });

  test('is reached by the app and its check, and has no way out', async (context) => {
    const { expect } = context;
    const { project } = await liveProject('reached', 2163, context, WITH_DATABASE);
    expect(await signIn(project.name)).toBe('app|f');
    await expect.poll(() => ask(project.port), { timeout: 10_000 }).toBe(1);

    const [app] = await containersOf(project.name);
    const id = await docker(['ps', '--quiet', '--filter', `name=${project.name}_database`]);
    expect(await onNetworkOf(app?.id ?? '', 'ip', 'route')).toContain('default');
    expect(await onNetworkOf(id, 'ip', 'route')).not.toContain('default');

    await publish(project, 'never healthy, with a database');
    const slow = deploy(project, versionOf(project, 2, 'never healthy, with a database'), quiet);
    await expect
      .poll(() => signIn(`${project.name}_check`).catch(String), { timeout: 20_000 })
      .toBe('app|f');
    expect([await isCheck(`${project.name}_check`), await isCheck(project.name)]).toEqual([
      true,
      false,
    ]);
    expect(await slow).toMatchObject({ result: 'failed', running: 1 });
  });

  test('is replaced to the end when that was cut off, also without a new version', async (context) => {
    const { expect } = context;
    const live = await liveProject('replaced', 2164, context, WITH_DATABASE);
    const { project, directory } = live;
    await query(project, 'create table kept as select 42 as value');
    const isFinished = async () => {
      expect(await resume(project, quiet)).toMatchObject({ trouble: undefined });
      expect(await stateOfDatabase(project)).toBe('database:running');
      expect(await query(project, 'show shared_buffers')).toBe('32MB');
      expect(await query(project, 'select value from kept')).toBe('42');
      expect(await ask(project.port)).toBe(1);
    };
    await useOldSettings(project, directory);

    // Beside an old one that runs, has stopped or is gone. Made by hand, because
    // the last two are too short to hit.
    for (const [state, ...command] of [
      ['created running'],
      ['created exited', 'stop'],
      ['created', 'rm', '--force'],
    ]) {
      const [old] = await containersOf(`${project.name}_database`, 'com.docker.compose.service');
      await addUnstarted(project);
      if (command.length > 0) await docker([...command, old?.id ?? '']);
      // By inspecting them, which waits until Docker has noted the stop. Before
      // Docker 28.3, the state in `docker ps` can still be `running` right after
      // it (moby/moby#50133).
      const statuses = (await databaseContainersOf(project)).map((one) => one.status);
      expect(statuses.sort().join(' ')).toBe(state);
      await isFinished();
    }
  });

  test('gets the memory of a version at its deploy, and keeps it in the rounds after', async (context) => {
    const { expect } = context;
    const more = 'none, with more memory for it, with a database';
    const faults: [Fault, Fault] = ['none, with a database', more];
    const live = await liveProject('memory', 2238, context, faults);
    const { project, good, broken: larger } = live;
    await query(project, 'create table kept as select 42 as value');
    const [before] = await databaseContainersOf(project);
    expect(await deploy(project, good, quiet)).toMatchObject({ result: 'already live' });
    expect((await databaseContainersOf(project))[0]?.id).toBe(before?.id);
    expect(await memoryOfDatabase(project)).toBe(256);

    expect(await deploy(project, larger, quiet)).toEqual({ result: 'live', running: 2 });
    expect(await memoryOfDatabase(project)).toBe(1024);
    expect(await query(project, 'show shared_buffers')).toBe('128MB');
    expect(await query(project, 'select value from kept')).toBe('42');
    expect(await ask(project.port)).toBe(2);
    const [after] = await databaseContainersOf(project);
    expect(await deploy(project, larger, quiet)).toMatchObject({ result: 'already live' });
    expect((await databaseContainersOf(project))[0]?.id).toBe(after?.id);
  });

  test('tells its memory also while its container is replaced', async (context) => {
    const { expect } = context;
    const { project, directory } = await liveProject('memory-asked', 2241, context, WITH_DATABASE);
    const answers = new Set<number | undefined>();
    let isDone = false;
    // Many at once, because the old container goes within a few hundredths of a second.
    const asking = Array.from({ length: 10 }, async () => {
      while (!isDone) answers.add(await memoryOfDatabase(project));
    });
    const replacing = async () => {
      try {
        for (const memory of [1024, 256, 1024, 256]) {
          await prepareDatabase(project, directory, { make: false, memory });
        }
      } finally {
        isDone = true;
      }
    };
    const all = [replacing(), ...asking];
    // First to the end, or the cleanup would run beside a replacement when an answer fails.
    await Promise.allSettled(all);
    await Promise.all(all);
    expect(answers).toEqual(new Set([256, 1024]));
  });

  test('gets its memory back when the version fails, also after a kill', async (context) => {
    const { expect } = context;
    const more = 'turns unhealthy, with more memory for it, with a database';
    // It only answers again when it is started again.
    const faults: [Fault, Fault] = ['never gets its database back, with a database', more];
    const live = await liveProject('memory-back', 2239, context, faults);
    const { project, directory, broken } = live;
    await expect.poll(() => ask(project.port), { timeout: 10_000 }).toBe(1);
    const isBack = async () => {
      expect(await memoryOfDatabase(project)).toBe(256);
      expect(await query(project, 'show shared_buffers')).toBe('32MB');
      expect(await stateOf(project.name)).toBe('1:running');
      await expect.poll(() => ask(project.port), { timeout: 10_000 }).toBe(1);
      const { otherMemory, databaseWasAway } = await readFacts(directory);
      expect({ otherMemory, databaseWasAway }).toEqual({});
    };

    // Between the replacement of the database and that of the live version.
    await killAt('checking 2', /^2:running$/, project, broken);
    expect(await memoryOfDatabase(project)).toBe(1024);
    expect(await ask(project.port)).toBe(1);

    const said: string[] = [];
    const log = (message: string) => said.push(message);
    expect(await deploy(project, broken, { ...folders, log })).toMatchObject({
      result: 'failed',
      running: 1,
    });
    expect(said).toContainEqual(expect.stringMatching(/^starting 1 again after its database/));
    await isBack();

    // Before the database is replaced, and once its next container is there.
    const memory = async () => String(await memoryOfDatabase(project));
    for (const [index, halfway] of [/^1024$/, /^256$/].entries()) {
      const next = { ...broken, deployNumber: index + 3 };
      await killAt('giving the database the memory', halfway, project, next, memory);
      expect((await readFacts(directory)).otherMemory).toBe(true);
      expect((await resume(project, quiet)).lost).toBeUndefined();
      await isBack();
    }
  });

  test('that is gone comes back, and a version that someone stopped does not', async (context) => {
    const { expect } = context;
    const faults: [Fault, Fault] = [
      'never gets its database back, with a database',
      'finds a table in use, with more memory for it, with a database',
    ];
    const live = await liveProject('gone', 2240, context, faults);
    const { project, broken: waiting } = live;
    await expect.poll(() => ask(project.port), { timeout: 10_000 }).toBe(1);
    const remove = async () => {
      const [database] = await databaseContainersOf(project);
      await docker(['rm', '--force', database?.id ?? '']);
    };

    // A version that waits for a table keeps the memory that it asked for.
    await query(project, 'create table busy ()');
    const { result } = await deploy(project, waiting, quiet);
    expect(result).toBe('not yet');
    const [between] = await databaseContainersOf(project);
    expect(await memoryOfDatabase(project)).toBe(1024);
    expect((await deploy(project, waiting, quiet)).result).toBe('not yet');
    expect((await databaseContainersOf(project))[0]?.id).toBe(between?.id);

    await remove();
    expect((await resume(project, quiet)).lost).toBeUndefined();
    expect(await memoryOfDatabase(project)).toBe(256);
    await expect.poll(() => ask(project.port), { timeout: 10_000 }).toBe(1);

    await docker(['compose', '--project-name', project.name, 'stop']);
    await remove();
    expect((await resume(project, quiet)).lost).toBeUndefined();
    expect(await stateOfDatabase(project)).toBe('database:running');
    expect(await stateOf(project.name)).toBe('1:exited');
  });

  test('is left alone when someone stopped it, until the next deploy', async (context) => {
    const { expect } = context;
    const { project, broken } = await liveProject('by-hand', 2165, context, WITH_DATABASE);
    await docker(['compose', '--project-name', `${project.name}_database`, 'stop']);
    expect((await resume(project, quiet)).lost).toBeUndefined();
    expect(await stateOfDatabase(project)).toBe('database:exited');
    expect(await deploy(project, broken, quiet)).toMatchObject({ result: 'failed', running: 1 });
    expect(await stateOfDatabase(project)).toBe('database:running');
  });

  test('is still there for a version that comes back', async (context) => {
    const { expect } = context;
    const faults: [Fault, Fault] = ['none, with a database', 'turns unhealthy'];
    const { project, broken } = await liveProject('back-to-it', 2170, context, faults);
    expect(await deploy(project, broken, quiet)).toMatchObject({ result: 'failed', running: 1 });
    expect(await signIn(project.name)).toBe('app|f');
    expect(await ask(project.port)).toBe(1);
  });

  test('gets a new password when it is lost, and so does the app', async (context) => {
    const { expect } = context;
    const live = await liveProject('password', 2166, context, WITH_DATABASE);
    const { project, directory, good } = live;
    const before = await databaseUrlIn(directory);
    const isNew = async () => {
      const [app, ...more] = await containersOf(project.name);
      expect(more).toEqual([]);
      expect(app).toMatchObject({ status: 'running', deployNumber: 1 });
      expect(app?.databaseUrl).toBe(await databaseUrlIn(directory));
      expect(await signIn(project.name)).toBe('app|f');
      expect(await ask(project.port)).toBe(1);
    };

    await rm(join(directory, 'database-password'));
    expect((await resume(project, quiet)).lost).toBeUndefined();
    await isNew();
    expect(await databaseUrlIn(directory)).not.toBe(before);

    // Stopped after it was saved, and before the database knew it.
    await writeFile(join(directory, 'database-password'), 'a'.repeat(64));
    expect((await resume(project, quiet)).lost).toBeUndefined();
    await isNew();

    // Stopped while the app was replaced.
    await rm(join(directory, 'database-password'));
    await killAt('giving the new password', /1:created/, project, good);
    expect((await resume(project, quiet)).lost).toBeUndefined();
    await isNew();
  });

  test('that does not start leaves the app its password', async (context) => {
    const { expect } = context;
    const live = await liveProject('unstartable', 2171, context, WITH_DATABASE);
    const { project, directory, broken } = live;
    const before = await appsOf(project);
    const settings = '/var/lib/postgresql/18/docker/postgresql.auto.conf';
    const compose = ['compose', '--project-name', `${project.name}_database`];
    const inside = (command: string) =>
      docker([...compose, 'exec', '--no-TTY', 'database', 'sh', '-c', command]);
    await inside(`echo nonsense >>${settings}`);
    await docker([...compose, 'restart']);
    await rm(join(directory, 'database-password'));

    // The new password is saved by then, and the database never heard of it. A
    // version that is refused in the same round must not give it to the app.
    const wrong = { ...broken, commit: 'f'.repeat(40) };
    const said: string[] = [];
    const log = (message: string) => said.push(message);
    expect(await deploy(project, wrong, { ...folders, log })).toMatchObject({
      result: 'failed',
      running: 1,
    });
    expect(said).toContainEqual(expect.stringMatching(/^its database does not let it in/));
    expect(said).toContainEqual(expect.stringMatching(/^2 failed: its image was built from/));
    expect(await databaseUrlIn(directory)).toMatch(/^postgres:/);
    expect(await appsOf(project)).toEqual(before);

    const volume = ['--volume', `${project.name}_database:/var/lib/postgresql`];
    const repair = ['--entrypoint', 'sed', DATABASE_IMAGE, '-i', '/nonsense/d', settings];
    await docker(['run', '--rm', ...volume, ...repair]);
    expect(await resume(project, quiet)).toMatchObject({ trouble: undefined });
    expect(await signIn(project.name)).toBe('app|f');
  });

  test('is not made for an image that is refused', async (context) => {
    const { expect } = context;
    const faults: [Fault, Fault] = ['none', 'none, with a database'];
    const { project, good } = await liveProject('refused-image', 2167, context, faults);
    await publish(project, 'none, with an unknown database');
    const unknown = versionOf(project, 2, 'none, with an unknown database');
    expect(await deploy(project, unknown, quiet)).toEqual({
      result: 'failed',
      reason:
        'its image asks for the database "postgres-19", and this deployer has only postgres-18',
      running: 1,
    });
    const wrong = { ...versionOf(project, 3, 'none, with a database'), commit: good.commit };
    expect(await deploy(project, wrong, quiet)).toMatchObject({ result: 'failed', running: 1 });
    const volumes = ['volume', 'ls', '--quiet', '--filter', `name=${project.name}`];
    expect(await docker(volumes)).toBe('');
    expect(await ask(project.port)).toBe(1);
  });

  test('is refused to another repo and to another major version', async (context) => {
    const { expect } = context;
    const { project, broken } = await liveProject('refused-data', 2168, context, WITH_DATABASE);
    const other = { ...project, repo: 'someone/else' };
    expect(await deploy(other, broken, quiet)).toEqual({
      result: 'failed',
      reason: `its database belongs to ${project.repo}, and not to someone/else`,
      running: 1,
    });
    expect(await signIn(project.name)).toBe('app|f');

    // Nothing here can make data of 17, so the folder of 18 gets that name.
    const database = `${project.name}_database`;
    await docker(['compose', '--project-name', database, 'stop']);
    const rename = ['--entrypoint', 'mv', DATABASE_IMAGE, '/data/18', '/data/17'];
    await docker(['run', '--rm', '--volume', `${database}:/data`, ...rename]);
    expect(await deploy(project, { ...broken, deployNumber: 3 }, quiet)).toEqual({
      result: 'failed',
      reason: 'its image asks for Postgres 18, and its database is Postgres 17',
      running: 1,
    });
    expect(await stateOf(project.name)).toBe('1:running');
  });

  test('is never replaced by an empty one', async (context) => {
    const { expect } = context;
    const live = await liveProject('emptied', 2169, context, WITH_DATABASE);
    const { project, directory, good, broken } = live;
    const before = await appsOf(project);
    const database = `${project.name}_database`;
    const id = await docker(['ps', '--quiet', '--filter', `name=${database}`]);
    await docker(['rm', '--force', id]);
    await docker(['volume', 'rm', database]);

    // Not by a round, not by a new version, and not by a round when the password
    // is lost too.
    await expect(deploy(project, good, quiet)).rejects.toThrow('its database is not there');
    await expect(deploy(project, broken, quiet)).rejects.toThrow('its database is not there');
    await rm(join(directory, 'database-password'));
    await expect(deploy(project, good, quiet)).rejects.toThrow('its database is not there');
    const volumes = ['volume', 'ls', '--quiet', '--filter', `name=${database}`];
    expect(await docker(volumes)).toBe('');
    expect(await appsOf(project)).toEqual(before);
    expect((await readFacts(directory)).failed).toEqual([]);
  });
});

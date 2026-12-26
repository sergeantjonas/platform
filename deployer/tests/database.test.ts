import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, inject, test } from 'vitest';
import { DATABASE_IMAGE } from '../../packages/platform/src/lib/database.ts';
import { databaseUrlIn } from '../src/database.ts';
import { deploy, type Project, resume } from '../src/deploy.ts';
import { containersOf, docker } from '../src/docker.ts';
import { readFacts } from '../src/files.ts';
import { killAt, liveProject, stateOf, stateOfDatabase } from './halfway.ts';
import { publish, versionOf } from './projects.ts';
import { type Fault, PREFIX } from './versions.ts';
import { ask } from './visitor.ts';

const stateDirectory = inject('stateDirectory');
const quiet = { stateDirectory, log: () => {} };
const WITH_DATABASE: [Fault, Fault] = ['none, with a database', 'turns unhealthy, with a database'];

/** Asks the project's database something as its administrator. */
const query = ({ name }: Project, sql: string) =>
  docker([
    ...['compose', '--project-name', `${name}_database`, 'exec', '--no-TTY', 'database'],
    ...['psql', '--username', 'postgres', '--tuples-only', '--no-align', '--command', sql, 'app'],
  ]);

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
    await docker(['rm', '--force', name]);
  });
  const hangs = ['--entrypoint', 'sh', DATABASE_IMAGE, '-c', 'while :; do sleep 1; done'];
  const asked = performance.now();
  await expect(docker(['run', '--name', name, ...hangs], 2_000)).rejects.toThrow('took too long');
  expect(performance.now() - asked).toBeLessThan(5_000);
});

describe.concurrent('the database of a project', () => {
  test.for([
    { halfway: /^making:running$/, port: 2160 },
    { halfway: /^database:created$/, port: 2161 },
    { halfway: /^database:running$/, port: 2162 },
  ])('is finished after a kill at $halfway', async ({ halfway, port }, context) => {
    const { expect } = context;
    const faults: [Fault, Fault] = ['none', 'turns unhealthy, with a database'];
    const { project, broken } = await liveProject(`making-${port}`, port, context, faults);
    await killAt('preparing', halfway, project, broken, () => stateOfDatabase(project));
    // It passes its check, which needs the database, and breaks once it is live.
    const said: string[] = [];
    const log = (message: string) => said.push(message);
    const outcome = await deploy(project, broken, { stateDirectory, log });
    expect(outcome).toMatchObject({ result: 'failed', running: 1 });
    expect(said).toContain('watching 2');
    expect(await stateOf(project.name)).toBe('1:running');
    expect(await stateOfDatabase(project)).toBe('database:running');
    expect(await query(project, 'select 1')).toBe('1');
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
    expect(await slow).toMatchObject({ result: 'failed', running: 1 });
  });

  test('is replaced to the end after a kill, also without a new version', async (context) => {
    const { expect } = context;
    const live = await liveProject('replaced', 2164, context, WITH_DATABASE);
    const { project, directory, broken } = live;
    await query(project, 'create table kept as select 42 as value');
    const isFinished = async () => {
      expect(await resume(project, quiet)).toMatchObject({ trouble: undefined });
      expect(await stateOfDatabase(project)).toBe('database:running');
      expect(await query(project, 'show shared_buffers')).toBe('32MB');
      expect(await query(project, 'select value from kept')).toBe('42');
      expect(await ask(project.port)).toBe(1);
    };
    await useOldSettings(project, directory);
    const halfway = /database:created/;
    await killAt('preparing', halfway, project, broken, () => stateOfDatabase(project));
    await isFinished();

    // The two moments after that are too short to hit: the old one has stopped,
    // and then it is gone.
    for (const oldOne of ['stop', 'rm --force']) {
      const [old] = await containersOf(`${project.name}_database`, 'com.docker.compose.service');
      const labels = [
        ...['--label', `com.docker.compose.project=${project.name}_database`],
        ...['--label', 'com.docker.compose.service=database'],
      ];
      const name = `${project.name}_database-new-1`;
      await docker(['create', '--name', name, ...labels, DATABASE_IMAGE]);
      await docker([...oldOne.split(' '), old?.id ?? '']);
      expect(await stateOfDatabase(project)).toMatch(/^database:created( database:exited)?$/);
      await isFinished();
    }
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
    const before = await containersOf(project.name);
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
    expect(await deploy(project, wrong, { stateDirectory, log })).toMatchObject({
      result: 'failed',
      running: 1,
    });
    expect(said).toContainEqual(expect.stringMatching(/^its database does not let it in/));
    expect(said).toContainEqual(expect.stringMatching(/^2 failed: its image was built from/));
    expect(await databaseUrlIn(directory)).toMatch(/^postgres:/);
    expect(await containersOf(project.name)).toEqual(before);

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
    const before = await containersOf(project.name);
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
    expect(await containersOf(project.name)).toEqual(before);
    expect((await readFacts(directory)).failed).toEqual([]);
  });
});

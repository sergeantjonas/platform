import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, type TestContext, test } from 'vitest';
import { deploy, type Project, resume, type Version } from '../src/deploy.ts';
import { containersOf, docker } from '../src/docker.ts';
import { readFacts, writeFacts } from '../src/files.ts';
import { appsOf, killAt, liveProject, query, stateOf, stateOfDatabase } from './halfway.ts';
import { folders, publish, versionOf } from './projects.ts';
import type { Fault } from './versions.ts';
import { ask } from './visitor.ts';

const run = promisify(execFile);
const GOOD = 'none, with a database';

/** A project with version 1 live and a table with something in it, and version 2 to deploy. */
async function withData(name: string, port: number, context: TestContext, fault: Fault) {
  const live = await liveProject(name, port, context, [GOOD, fault]);
  const { project, broken: next } = live;
  await query(project, 'create table kept as select 42 as value');
  return { ...live, next, dumps: join(folders.backupsDirectory, project.name) };
}

/** Deploys, and returns the outcome with what the deployer said, except about pulling. */
async function deployAndListen(
  project: Project,
  version: Version,
  listen: (message: string) => void = () => {},
) {
  const said: string[] = [];
  const log = (message: string) => {
    if (!message.startsWith('pulling')) said.push(message);
    listen(message);
  };
  const outcome = await deploy(project, version, { ...folders, log });
  return { outcome, said };
}

/** The tables in a dump. */
async function tablesIn(dump: string, { name }: Project): Promise<string[]> {
  const list = 'docker compose --project-name "$0" exec --no-TTY database pg_restore --list <"$1"';
  const { stdout } = await run('sh', ['-c', list, `${name}_database`, dump]);
  return [...stdout.matchAll(/ TABLE public (\w+) /g)].map(([, table]) => table ?? '').sort();
}

const migratedFor = (project: Project) =>
  query(project, 'select by from migrated order by by').catch(() => 'nothing');

/** Why version 2 failed, for when a test did not expect that. */
const evidenceIn = (directory: string) =>
  readFile(join(directory, 'failed-2.txt'), 'utf8').catch(() => 'it did not fail');

const stopDatabase = ({ name }: Project) =>
  docker(['compose', '--project-name', `${name}_database`, 'stop']);

describe.concurrent('the data of a project', () => {
  // First, because it takes the longest and the others fit beside it.
  test('is not waited for longer than three minutes', async (context) => {
    const { expect } = context;
    const fault = 'never ends its migration, with a database';
    const { project, next } = await withData('endless', 2156, context, fault);
    const { outcome } = await deployAndListen(project, next);
    expect(outcome).toEqual({
      result: 'failed',
      reason: 'its migration was not done within 3 minutes',
      running: 1,
    });
    expect(await stateOf(`${project.name}_migrate`)).toBe('');
    expect(await ask(project.port)).toBe(1);
  });

  test('is dumped and changed before the check, and stays changed when the version is refused', async (context) => {
    const { expect } = context;
    const fault = 'turns unhealthy, with a database';
    const { project, next, dumps } = await withData('changed', 2153, context, fault);
    // Left by a project with the same name that was removed, so with higher numbers.
    await mkdir(dumps);
    for (const [age, file] of [
      'before-96.dump',
      'before-95.dump',
      'before-94.dump',
      'before-93.dump',
      'before-92.dump',
      'before-91.dump',
      'before-90.dump.partial',
      'nightly-1.dump',
      'before-by-hand.dump',
    ].entries()) {
      await writeFile(join(dumps, file), '');
      await utimes(join(dumps, file), 1_000_000 - age, 1_000_000 - age);
    }

    const { outcome, said } = await deployAndListen(project, next);
    expect(said.slice(0, 6)).toEqual([
      'preparing the database for 2',
      'dumping the database before 2',
      'migrating the database for 2',
      'checking 2',
      'swapping to 2',
      'watching 2',
    ]);
    expect(outcome).toMatchObject({ result: 'failed', running: 1 });
    expect(await ask(project.port)).toBe(1);
    expect(await migratedFor(project)).toBe('2');
    expect(await stateOf(`${project.name}_migrate`)).toBe('');

    const dump = join(dumps, 'before-2.dump');
    expect(await tablesIn(dump, project)).toEqual(['kept']);
    expect((await stat(dump)).mode & 0o777).toBe(0o600);
    expect((await readdir(dumps)).sort()).toEqual([
      'before-2.dump',
      'before-93.dump',
      'before-94.dump',
      'before-95.dump',
      'before-96.dump',
      'before-by-hand.dump',
      'nightly-1.dump',
    ]);
  });

  test('is dumped again when the deployer was killed during the dump', async (context) => {
    const { expect } = context;
    const fault = 'turns unhealthy, with a database';
    const { project, next, dumps } = await withData('cut-dump', 2154, context, fault);
    // The dump waits for this table as long as the lock is there.
    const lock = query(project, 'begin; lock table kept; select pg_sleep(100)').catch(() => {});
    const waits = `select count(*) from pg_stat_activity
      where application_name = 'pg_dump' and wait_event_type = 'Lock'`;
    await killAt('dumping', /^1$/, project, next, () => query(project, waits));
    expect(await readdir(dumps)).toEqual(['before-2.dump.partial']);
    expect(await migratedFor(project)).toBe('nothing');
    await query(
      project,
      "select pg_terminate_backend(pid) from pg_stat_activity where query like 'begin; lock%'",
    );
    await lock;

    const { outcome, said } = await deployAndListen(project, next);
    expect(said).toContain('watching 2');
    expect(outcome).toMatchObject({ result: 'failed', running: 1 });
    expect(await readdir(dumps)).toEqual(['before-2.dump']);
    expect(await tablesIn(join(dumps, 'before-2.dump'), project)).toEqual(['kept']);
    expect(await migratedFor(project)).toBe('2');
  });

  test('keeps the dump from before a migration during which the deployer was killed', async (context) => {
    const { expect } = context;
    const fault = 'never ends its migration, with a database';
    const { project, next, dumps } = await withData('cut-migration', 2155, context, fault);
    await killAt('migrating', /^2$/, project, next, () => migratedFor(project));
    expect(await stateOf(`${project.name}_migrate`)).toBe('2:running');
    const dump = join(dumps, 'before-2.dump');
    const { mtimeMs } = await stat(dump);

    await resume(project, { ...folders, log: () => {} });
    expect(await stateOf(`${project.name}_migrate`)).toBe('');
    expect(await stateOf(project.name)).toBe('1:running');

    const { outcome, said } = await deployAndListen(project, next);
    expect(outcome).toEqual({ result: 'live', running: 2 });
    expect(said).not.toContain('dumping the database before 2');
    expect(said).toContain('migrating the database for 2');
    expect((await stat(dump)).mtimeMs).toBe(mtimeMs);
    expect(await tablesIn(dump, project)).toEqual(['kept']);
  });

  test('is dumped again for a newer version, beside the dump of the one that was cut off', async (context) => {
    const { expect } = context;
    const fault = 'never ends its migration, with a database';
    const { project, next, dumps } = await withData('overtaken', 2188, context, fault);
    await killAt('migrating', /^2$/, project, next, () => migratedFor(project));
    const failing = 'fails to migrate, with a database';
    await publish(project, failing);
    const { outcome } = await deployAndListen(project, versionOf(project, 3, failing));
    expect(outcome).toMatchObject({ result: 'failed', running: 1 });
    expect((await readdir(dumps)).sort()).toEqual(['before-2.dump', 'before-3.dump']);
    expect(await tablesIn(join(dumps, 'before-2.dump'), project)).toEqual(['kept']);
    expect(await tablesIn(join(dumps, 'before-3.dump'), project)).toEqual(['kept', 'migrated']);
  });

  test('is not dumped again for a busy table when an earlier round was cut off', async (context) => {
    const { expect } = context;
    const fault = 'finds a table in use, with a database';
    const live = await withData('cut-and-busy', 2189, context, fault);
    const { project, directory, good, next, dumps } = live;
    await query(project, 'create table busy ()');
    expect((await deployAndListen(project, next)).said).toContain('dumping the database before 2');
    const { mtimeMs } = await stat(join(dumps, 'before-2.dump'));
    // What a round leaves that was killed after its dump.
    const underWay = { deployNumber: 2, dumped: true, busyRounds: 1, databaseWentAway: false };
    await writeFacts(directory, { lastGood: good, failed: [], underWay });
    for (const round of [2, 3]) {
      const { outcome, said } = await deployAndListen(project, next);
      expect(outcome.reason).toBe(`a table is in use, in round ${round} of 5`);
      expect(said).not.toContain('dumping the database before 2');
    }
    expect((await stat(join(dumps, 'before-2.dump'))).mtimeMs).toBe(mtimeMs);
  });

  test('says why a migration failed, and the version gets no further', async (context) => {
    const { expect } = context;
    const fault = 'fails to migrate, with a database';
    const live = await withData('fails', 2157, context, fault);
    const { project, directory, next, dumps } = live;
    const { outcome, said } = await deployAndListen(project, next);
    const reason = 'its migration ended with exit code 3';
    expect(outcome).toEqual({ result: 'failed', reason, running: 1 });
    expect(said).not.toContain('checking 2');
    const evidence = await readFile(join(directory, 'failed-2.txt'), 'utf8');
    expect(evidence).toContain('there is no such column');
    expect(await stateOf(`${project.name}_migrate`)).toBe('');
    expect(await readdir(dumps)).toEqual(['before-2.dump']);
    expect((await deployAndListen(project, next)).outcome.result).toBe('failed before');
    expect(await ask(project.port)).toBe(1);
  });

  test('is tried again while a table is in use, five times per version', async (context) => {
    const { expect } = context;
    const fault = 'finds a table in use, with a database';
    const { project, next, dumps } = await withData('busy', 2158, context, fault);
    await query(project, 'create table busy ()');
    const busyIn = (round: number) => ({
      result: 'not yet',
      reason: `a table is in use, in round ${round} of 5`,
      running: 1,
    });
    // Every call reads from the disk how many came before it.
    for (const round of [1, 2, 3, 4]) {
      expect((await deployAndListen(project, next)).outcome).toEqual(busyIn(round));
      expect(await stateOf(`${project.name}_migrate`)).toBe('');
    }
    await query(project, 'create table later ()');
    expect((await deployAndListen(project, next)).outcome).toEqual({
      result: 'failed',
      reason: 'its migration found a table in use, 5 rounds in a row',
      running: 1,
    });
    // Each round makes a new dump.
    expect(await tablesIn(join(dumps, 'before-2.dump'), project)).toEqual([
      'busy',
      'kept',
      'later',
    ]);

    const newer = versionOf(project, 3, fault);
    expect((await deployAndListen(project, newer)).outcome).toEqual(busyIn(1));
    await query(project, 'drop table busy');
    const { outcome } = await deployAndListen(project, newer);
    expect(outcome).toEqual({ result: 'live', running: 3 });
    expect(await migratedFor(project)).toBe('3');
  });

  test('is not changed without a complete dump', async (context) => {
    const { expect } = context;
    const fault = 'turns unhealthy, with a database';
    const live = await withData('no-dump', 2159, context, fault);
    const { project, directory, next, dumps } = live;
    const before = await appsOf(project);
    const nothingChanged = async () => {
      expect(await readdir(dumps)).toEqual([]);
      expect(await migratedFor(project)).toBe('nothing');
      expect(await appsOf(project)).toEqual(before);
      expect((await readFacts(directory)).failed).toEqual([]);
    };

    // A value that Postgres cannot read any more, so the dump stops halfway.
    await query(
      project,
      "create type mood as enum ('fine'); create table broken as select 'fine'::mood as mood",
    );
    await query(project, 'delete from pg_enum');
    await expect(deployAndListen(project, next)).rejects.toThrow(
      /^cannot dump its database: pg_dump: error: .*"broken" failed/,
    );
    await nothingChanged();
    await query(project, 'drop table broken; drop type mood');

    // The folder that the server should have given it.
    const nowhere = { ...folders, backupsDirectory: join(folders.stateDirectory, 'nowhere') };
    const without = deploy(project, next, { ...nowhere, log: () => {} });
    await expect(without).rejects.toThrow('cannot dump its database: ENOENT');

    // A dump that loses its end while every command says that all went well.
    const bin = await mkdtemp(join(folders.stateDirectory, 'bin-'));
    const script = `#!/bin/sh
PATH='${process.env.PATH}'
case " $* " in
  *' pg_dump '*) docker "$@" >"$0.dump" && head -c $(($(wc -c <"$0.dump") - 20)) "$0.dump" ;;
  *) exec docker "$@" ;;
esac
`;
    await writeFile(join(bin, 'docker'), script, { mode: 0o755 });
    const input = JSON.stringify({ project, version: next, folders });
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const once = run('node', [join(import.meta.dirname, 'deploy-once.ts'), input], { env });
    await expect(once).rejects.toThrow('cannot dump its database: pg_restore: error');
    await nothingChanged();

    const { said } = await deployAndListen(project, next);
    expect(said).toContain('watching 2');
    expect(await readdir(dumps)).toEqual(['before-2.dump']);
  });
});

describe.concurrent('a database that goes away in the watch', () => {
  test('does not count against the version the first time', async (context) => {
    const { expect } = context;
    const fault = 'needs its database to run, with a database';
    const { project, directory, next } = await withData('away-once', 2185, context, fault);
    let stopped: Promise<unknown> | undefined;
    const { outcome, said } = await deployAndListen(project, next, (message) => {
      if (message === 'watching 2') stopped ??= stopDatabase(project);
    });
    await stopped;
    expect(said).toContain('it crashed, and its database does not answer');
    expect(said.filter((message) => message === 'watching 2')).toHaveLength(2);
    expect(outcome, await evidenceIn(directory)).toEqual({ result: 'live', running: 2 });
    expect(await ask(project.port)).toBe(2);
    expect(await query(project, 'select value from kept')).toBe('42');
    expect(await readFacts(directory)).toEqual({ lastGood: next, failed: [] });
  });

  test('counts against it the second time, also after a kill, and runs again for the previous one', async (context) => {
    const { expect } = context;
    const { project, next } = await withData('away-twice', 2186, context, GOOD);
    // Killed when the database is back, so while the version starts again.
    const back = () => stateOfDatabase(project);
    const killed = killAt(
      'its database does not answer',
      /^database:running$/,
      project,
      next,
      back,
    );
    await expect.poll(() => stateOf(project.name), { timeout: 30_000 }).toBe('2:running');
    await stopDatabase(project);
    await killed;
    // Only once: the time before the kill has to count.
    let stopped: Promise<unknown> | undefined;
    const { outcome, said } = await deployAndListen(project, next, (message) => {
      if (message === 'watching 2') stopped ??= stopDatabase(project);
    });
    await stopped;
    // The watch that was cut off is finished before the version is asked for again.
    expect(outcome).toEqual({ result: 'failed before', running: 1 });
    expect(said).toContainEqual(
      expect.stringMatching(/^2 failed: .* and its database went away for the second time$/),
    );
    expect(await stateOfDatabase(project)).toBe('database:running');
    expect(await ask(project.port)).toBe(1);
  });

  test('does not count against it either when the deployer was killed by then', async (context) => {
    const { expect } = context;
    const fault = 'needs its database to run, with a database';
    const { project, directory, next } = await withData('away-killed', 2187, context, fault);
    await killAt('watching 2', /^2:running$/, project, next);
    await stopDatabase(project);
    // Docker waits longer after every crash, and by now for more than five seconds.
    const restarts = async () => (await containersOf(project.name))[0]?.restarts;
    await expect.poll(restarts, { timeout: 60_000, interval: 500 }).toBeGreaterThan(6);
    const { outcome } = await deployAndListen(project, next);
    expect(outcome, await evidenceIn(directory)).toEqual({ result: 'already live', running: 2 });
  });
});

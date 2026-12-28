import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, inject, type TestContext, test } from 'vitest';
import { databaseContainerOf } from '../src/database.ts';
import { type Project, resume } from '../src/deploy.ts';
import { containersOf, docker } from '../src/docker.ts';
import { dump } from '../src/dump.ts';
import { readFacts, writeFacts } from '../src/files.ts';
import { restoreIfAsked } from '../src/restore.ts';
import { deployerContainer } from './deployer.ts';
import { appsOf, historyOf, killAt, liveProject, query, stateOf } from './halfway.ts';
import { platform } from './platform.ts';
import { folders, projectOf, publish, removeAfterwards } from './projects.ts';
import { writeDeploy, writeList } from './repos.ts';
import { type Fault, PREFIX } from './versions.ts';
import { ask } from './visitor.ts';

const GOOD = 'none, with a database';
const DUMP = 'nightly-2026-12-27T02-30-00Z.dump';

/**
 * A project with version 1 live, a dump of its data, and damage after that. What
 * `prepare` makes is in the dump too.
 */
async function damagedProject(
  name: string,
  port: number,
  context: TestContext,
  { prepare = '', version = GOOD }: { prepare?: string; version?: Fault } = {},
) {
  const live = await liveProject(name, port, context, [version, GOOD]);
  const { project, directory } = live;
  await query(project, `set role app; create table kept as select 42 as value; ${prepare}`);
  const dumps = join(folders.backupsDirectory, project.name);
  await mkdir(dumps);
  await dump(await databaseContainerOf(project), join(dumps, DUMP));
  await query(project, 'update kept set value = 13');
  return { ...live, dumps, directory };
}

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

/** Puts a request in the project's folder, and returns when it was asked. */
async function askFor(
  directory: string,
  file: string,
  askedAt = new Date().toISOString(),
): Promise<string> {
  await writeFile(join(directory, 'restore.json'), JSON.stringify({ dump: file, askedAt }));
  return askedAt;
}

/** What `app` is called after a restore that was asked for at that time. */
const nameAfter = (askedAt: string) =>
  `app_before_${askedAt.replace(/[-:Z]/g, '').replace(/[T.]/g, '_')}`;

/** What the deployer does with a project before it looks for a new version. */
async function round(project: Project, listen: (message: string) => void = () => {}) {
  const said: string[] = [];
  const log = (message: string) => {
    said.push(message);
    listen(message);
  };
  const options = { ...folders, log };
  await restoreIfAsked(project, options, await resume(project, options));
  return said;
}

const resultIn = async (directory: string) =>
  JSON.parse(await readFile(join(directory, 'restore-result.json'), 'utf8'));

const valueIn = (project: Project, database = 'app') =>
  query(project, 'select value from kept', database);

const databasesOf = async (project: Project) => {
  const names = "select datname from pg_database where datname like 'app%' order by datname";
  return (await query(project, names, 'postgres')).split('\n');
};

/** In a dump, a function that waits for as long as there is a database with that name. */
const WAIT = `create function wait(name text) returns int language plpgsql as $$ begin
  while exists (select from pg_catalog.pg_database where datname = name) loop
    perform pg_catalog.pg_sleep(0.1);
  end loop;
  return 1;
end $$;`;
/** The view is filled again when the dump is restored, so that lasts as long as a test wants. */
const WAIT_IN_DUMP = `${WAIT} create materialized view slow as select public.wait('hold_dump');`;
/** The migration of the test versions adds a line to this table. */
const WAIT_IN_MIGRATION = `create table migrated (by int unique);
  create function wait_first() returns trigger language plpgsql as
    $$ begin perform public.wait('hold_migration'); return new; end $$;
  create trigger slow before insert on migrated for each row execute function wait_first();`;

/** Somebody who uses the database, and so keeps its name from being changed. */
const useIt = (project: Project) =>
  query(project, 'select pg_sleep(600)').catch(() => 'was sent away');
const sendAway = (project: Project) =>
  query(
    project,
    `select pg_terminate_backend(pid) from pg_stat_activity where query = 'select pg_sleep(600)'`,
    'postgres',
  );

/** Not in the background: the deployer waits while a test does this. */
const now = (args: string[]) => execFileSync('docker', args, { stdio: 'ignore' });

/**
 * Something else that can take the port of a project while that is stopped, so it
 * does not start again.
 */
async function takesPortOf(project: Project, { onTestFinished }: TestContext) {
  const taker = `${project.name}-taker`;
  const [container] = await containersOf(project.name);
  onTestFinished(async () => {
    await docker(['rm', '--force', taker]);
  });
  const publish = ['--publish', `127.0.0.1:${project.port}:3000`];
  return {
    take: () => now(['run', '--detach', '--name', taker, ...publish, container?.image ?? '']),
    give: () => now(['rm', '--force', taker]),
  };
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

  test('keeps what was there, and does not lose what a deploy noted', async (context) => {
    const { expect } = context;
    const live = await damagedProject('restore', 2193, context);
    const { project, directory, good } = live;
    const underWay = { deployNumber: 2, dumped: true, busyRounds: 3, databaseWentAway: true };
    await writeFacts(directory, { lastGood: good, failed: [], underWay });
    // Who restores wants the project back, also when it was stopped by hand.
    await docker(['compose', '--project-name', project.name, 'stop']);
    const askedAt = await askFor(directory, DUMP);
    await round(project);
    const replaced = nameAfter(askedAt);
    expect(await resultIn(directory)).toEqual({
      dump: DUMP,
      askedAt,
      result: 'restored',
      replaced,
      dumpedAt: expect.any(String),
      endedAt: expect.any(String),
    });
    // By what is in the dump, in whole seconds.
    const dumpedAt = Date.parse((await resultIn(directory)).dumpedAt);
    expect(Date.parse(askedAt) - dumpedAt).toBeGreaterThan(0);
    expect(Date.parse(askedAt) - dumpedAt).toBeLessThan(60_000);
    expect(await databasesOf(project)).toEqual(['app', replaced]);
    expect([await valueIn(project), await valueIn(project, replaced)]).toEqual(['42', '13']);
    expect(await ask(project.port)).toBe(1);
    expect(await readdir(directory)).not.toContain('restore.json');
    // The next round of that deploy has to make a dump of what is there now.
    expect(await readFacts(directory)).toEqual({
      lastGood: good,
      failed: [],
      underWay: { ...underWay, dumped: false },
    });
    // It belongs to the project, which can change it.
    await query(project, 'set role app; alter table kept add column more int');
  });

  test('gives everything to the project, also what somebody else owned', async (context) => {
    const { expect } = context;
    const live = await damagedProject('restore-owner', 2198, context);
    const { project, directory, dumps } = live;
    // As in a database from before the platform: other roles, and an extension.
    await query(project, 'create role other superuser; create role reader', 'postgres');
    await query(project, 'create database elsewhere owner other', 'postgres');
    const theirs = `set role other; create extension pg_trgm; create schema extra;
      create table kept as select 42 as value; create table extra.more as select 1 as one;
      grant usage on schema extra to reader; grant select on kept to reader`;
    await query(project, theirs, 'elsewhere');
    const container = await databaseContainerOf(project);
    const make = 'pg_dump --username postgres --format custom elsewhere';
    const file = join(dumps, 'by-hand.dump');
    execFileSync('sh', ['-c', `docker exec "$0" ${make} >"$1"`, container, file]);
    await query(project, 'drop database elsewhere', 'postgres');
    await query(project, 'drop role other; drop role reader', 'postgres');

    await askFor(directory, 'by-hand.dump');
    await round(project);
    expect(await resultIn(directory)).toMatchObject({ result: 'restored' });
    const owners = `select distinct pg_get_userbyid(relowner) from pg_class
      where relnamespace in ('public'::regnamespace, 'extra'::regnamespace)`;
    expect(await query(project, owners)).toBe('app');
    await query(project, 'set role app; alter table extra.more add column two int');
  });

  test('that is cut off is finished by the next round, wherever it was', async (context) => {
    const { expect } = context;
    const prepare = `${WAIT_IN_DUMP} ${WAIT_IN_MIGRATION}`;
    const { project, directory } = await damagedProject('restore-cut', 2194, context, { prepare });
    const askedAt = await askFor(directory, DUMP);
    const kill = (step: string, halfway: RegExp, look: () => Promise<string>) =>
      killAt(step, halfway, project, undefined, look);
    const sessions = (which: string) =>
      query(
        project,
        `select count(*) from pg_stat_activity where datname = 'app_restored' ${which}`,
      );

    await query(project, 'create database hold_dump');
    await kill('restoring', /^1$/, () => sessions(''));
    expect(await stateOf(project.name)).toBe('1:running');

    await query(project, 'create database hold_migration');
    await query(project, 'drop database hold_dump');
    await kill('migrating', /^1$/, () => sessions("and query like '%insert into migrated%'"));
    expect(await stateOf(`${project.name}_migrate`)).toBe('1:running');
    expect(await stateOf(project.name)).toBe('1:running');

    await query(project, 'drop database hold_migration');
    const somebody = useIt(project);
    // What it asked goes on without it, for up to five seconds. Nobody gets into `app` then.
    const sessionsOf = "select count(*) from pg_stat_activity where application_name = 'restore'";
    const left = () => query(project, sessionsOf, 'postgres');
    await kill(
      'swapping',
      /^1:exited 1$/,
      async () => `${await stateOf(project.name)} ${await left()}`,
    );
    expect((await databasesOf(project)).sort()).toEqual(['app', 'app_restored']);

    // The site is down, so that goes first.
    let leftAtStart: Promise<string> | undefined;
    const said = await round(project, (message) => {
      if (message === 'starting 1') leftAtStart ??= left();
      if (message === 'swapping the databases') void sendAway(project);
    });
    expect(await leftAtStart).toBe('0');
    expect(await somebody).toBe('was sent away');
    const again = [`restoring ${DUMP}`, expect.any(String), 'swapping the databases'];
    const back = ['starting 1', '1 is back'];
    expect(said).toEqual([...back, ...again, ...back, expect.stringContaining('is restored')]);
    expect(await databasesOf(project)).toEqual(['app', nameAfter(askedAt)]);
    expect(await valueIn(project)).toBe('42');
    expect(await ask(project.port)).toBe(1);
  });

  // These states last for milliseconds, so they are made by hand.
  test('that was cut off after the swap is not done again', async (context) => {
    const { expect } = context;
    const { project, directory } = await damagedProject('restore-swapped', 2195, context);
    const askedAt = await askFor(directory, DUMP);
    await round(project);
    const result = await resultIn(directory);
    await query(project, 'update kept set value = 43');
    const facts = await readFacts(directory);
    const resultPath = join(directory, 'restore-result.json');

    // Before the project was started again.
    await docker(['compose', '--project-name', project.name, 'stop']);
    await rm(resultPath);
    await askFor(directory, DUMP, askedAt);
    const restoring = { askedAt, startedAt: askedAt };
    await writeFacts(directory, { ...facts, restoring, stoppedToRestore: true });
    const isRestored = expect.stringContaining('is restored');
    expect(await round(project)).toEqual(['starting 1', '1 is back', isRestored]);
    expect(await resultIn(directory)).toMatchObject({ result: 'restored', askedAt });

    // Before its result was written.
    const before = await appsOf(project);
    await rm(resultPath);
    await askFor(directory, DUMP, askedAt);
    await writeFacts(directory, { ...facts, restoring });
    expect(await round(project)).toEqual([isRestored]);

    // Before the request was removed.
    await writeFile(resultPath, JSON.stringify(result));
    await askFor(directory, DUMP, askedAt);
    await writeFacts(directory, { ...facts, restoring });
    expect(await round(project)).toEqual([]);
    expect(await resultIn(directory)).toEqual(result);
    expect(await readdir(directory)).not.toContain('restore.json');
    expect(await readFacts(directory)).toEqual(facts);
    expect(await appsOf(project)).toEqual(before);
    expect(await valueIn(project)).toBe('43');
    const replaced = nameAfter(askedAt);
    expect(await databasesOf(project)).toEqual(['app', replaced]);

    // Only the database can tell whether it was swapped, so this waits until that is there.
    const giveTo = (repo: string) =>
      docker([
        ...['compose', '--project-name', `${project.name}_database`, 'exec', '--no-TTY'],
        ...['database', 'sh', '-c', `echo ${repo} >/var/lib/postgresql/repo`],
      ]);
    await giveTo('someone/else');
    await rm(resultPath);
    await askFor(directory, DUMP, askedAt);
    const now = new Date().toISOString();
    await writeFacts(directory, { ...facts, restoring: { askedAt, startedAt: now } });
    await expect(round(project)).rejects.toThrow('cannot go on with a restore: its database');
    expect(await readdir(directory)).toContain('restore.json');
    await giveTo(project.repo);
    expect(await round(project)).toEqual([isRestored]);

    // And not for ever.
    await giveTo('someone/else');
    await rm(resultPath);
    await askFor(directory, DUMP, askedAt);
    const longAgo = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    await writeFacts(directory, { ...facts, restoring: { askedAt, startedAt: longAgo } });
    await round(project);
    const unsure = expect.stringContaining(`look whether there is a ${replaced}`);
    expect(await resultIn(directory)).toMatchObject({ result: 'failed', reason: unsure });
    await giveTo(project.repo);

    // Another request with the same time is not this one, and must not touch what is live now.
    await writeFile(resultPath, JSON.stringify({ ...result, askedAt: longAgo }));
    await askFor(directory, DUMP, askedAt);
    await round(project);
    const reason = `there is a ${replaced} already`;
    expect(await resultIn(directory)).toMatchObject({ result: 'refused', reason });

    // Taken back while it was cut off.
    await query(project, 'create database app_restored', 'postgres');
    await writeFacts(directory, { ...facts, restoring });
    expect(await round(project)).toEqual([]);
    expect(await readFacts(directory)).toEqual(facts);
    expect(await databasesOf(project)).toEqual(['app', replaced]);
    expect(await valueIn(project)).toBe('43');
    expect(await appsOf(project)).toEqual(before);
  });

  test('that fails leaves the project on the database that was there', async (context) => {
    const { expect } = context;
    const { project, directory, dumps } = await damagedProject('restore-fails', 2196, context);
    const sameAsBefore = async (askedAt: string, reason: unknown) => {
      expect(await resultIn(directory)).toMatchObject({ askedAt, result: 'failed', reason });
      expect(await readdir(directory)).not.toContain('restore.json');
      expect(await databasesOf(project)).toEqual(['app']);
      expect(await valueIn(project)).toBe('13');
      expect(await ask(project.port)).toBe(1);
      const { restoring, stoppedToRestore } = await readFacts(directory);
      expect([restoring, stoppedToRestore]).toEqual([undefined, undefined]);
    };
    const compose = ['compose', '--project-name', project.name];

    const whole = await readFile(join(dumps, DUMP));
    await writeFile(join(dumps, 'half.dump'), whole.subarray(0, whole.length - 20));
    const requestPath = join(directory, 'restore.json');
    const another = JSON.stringify({ dump: 'other.dump', askedAt: new Date(0).toISOString() });
    let askedAt = await askFor(directory, 'half.dump');
    // Stopped by hand, and it never came as far as the swap.
    await docker([...compose, 'stop']);
    const messages = await round(project, (message) => {
      if (message === 'restoring half.dump') writeFileSync(requestPath, another);
    });
    expect(messages).not.toContain('swapping the databases');
    expect(await stateOf(project.name)).toBe('1:exited');
    // What someone asked meanwhile waits for the next round.
    expect(await readFile(requestPath, 'utf8')).toBe(another);
    await rm(requestPath);
    await docker([...compose, 'start']);
    await expect.poll(() => ask(project.port), { timeout: 30_000 }).toBe(1);
    await sameAsBefore(askedAt, expect.stringContaining('pg_restore: error'));
    const before = await appsOf(project);

    askedAt = await askFor(directory, DUMP);
    const startedAt = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    const facts = await readFacts(directory);
    await writeFacts(directory, { ...facts, restoring: { askedAt, startedAt } });
    await round(project);
    await sameAsBefore(askedAt, 'it was not done within 10 minutes');
    expect(await appsOf(project)).toEqual(before);

    const somebody = useIt(project);
    askedAt = await askFor(directory, DUMP);
    await round(project);
    await sameAsBefore(askedAt, expect.stringContaining('1 other session using the database'));
    await sendAway(project);
    expect(await somebody).toBe('was sent away');

    const port = await takesPortOf(project, context);
    askedAt = await askFor(directory, DUMP);
    const said = await round(project, (message) => {
      if (message === 'starting 1') port.take();
      if (message.startsWith('could not restore')) port.give();
    });
    // Docker lost a network of the container that could not start, so this is another one.
    expect(said.slice(-4)).toEqual([
      'starting 1',
      expect.stringMatching(/^could not restore/),
      'going back to 1',
      '1 is back',
    ]);
    await sameAsBefore(askedAt, expect.stringContaining('1 did not come back: it could not start'));
    // The site was down for a moment, and pulse hears both.
    expect(await historyOf(project)).toEqual(['1 down', '1 back']);
  });

  test('says so when it can neither go on nor back', async (context) => {
    const { expect } = context;
    const { project, directory } = await damagedProject('restore-stuck', 2199, context);
    const port = await takesPortOf(project, context);
    const database = `${project.name}_database-database-1`;
    const askedAt = await askFor(directory, DUMP);
    await round(project, (message) => {
      if (message === 'starting 1') port.take();
      if (message.startsWith('could not restore')) {
        port.give();
        const sleep = [
          'psql',
          '--username',
          'postgres',
          '--command',
          'select pg_sleep(600)',
          'app',
        ];
        now(['exec', '--detach', database, ...sleep]);
        // Until it is in there. Nothing else runs in the meantime.
        const isIn = `until psql -U postgres -tAc "select query from pg_stat_activity" postgres |
          grep -q '^select pg_sleep'; do sleep 0.1; done`;
        now(['exec', database, 'timeout', '20', 'sh', '-c', isIn]);
      }
    });
    const replaced = nameAfter(askedAt);
    expect(await resultIn(directory)).toMatchObject({
      result: 'failed',
      reason: expect.stringContaining(`The swap could not be undone, so look for ${replaced}`),
    });
    expect(await databasesOf(project)).toEqual(['app', replaced]);
    expect(await ask(project.port)).toBe(1);
    expect(await readFacts(directory)).toMatchObject({ failed: [] });
  });

  test('says why the migration of the live version failed', async (context) => {
    const { expect } = context;
    const version = 'fails to migrate, with a database';
    const live = await damagedProject('restore-migrate', 2197, context, { version });
    const { project, directory } = live;
    const before = await appsOf(project);
    await askFor(directory, DUMP);
    await round(project);
    const reason = 'its migration ended with exit code 3';
    expect(await resultIn(directory)).toMatchObject({ result: 'failed', reason });
    const evidence = await readFile(join(directory, 'failed-restore.txt'), 'utf8');
    expect(evidence).toContain('there is no such column');
    expect(await stateOf(`${project.name}_migrate`)).toBe('');
    expect(await databasesOf(project)).toEqual(['app']);
    expect(await appsOf(project)).toEqual(before);
  });

  test('is refused, with the reason beside the request, when it cannot be right', async (context) => {
    const { expect } = context;
    const { project, directory, dumps, good } = await damagedProject('refused', 2198, context);
    const before = await appsOf(project);
    await writeFile(join(dumps, `${DUMP}.partial`), '');
    await writeFile(join(dumps, 'before-1.dump'), '');
    await symlink(join(dumps, DUMP), join(dumps, 'link.dump'));
    await writeFile(join(folders.backupsDirectory, 'outside.dump'), '');
    const hoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const refused = async (request: string, reason: string) => {
      await writeFile(join(directory, 'restore.json'), request);
      const said = await round(project);
      expect(said).toEqual([expect.stringContaining(reason)]);
      expect(await resultIn(directory)).toMatchObject({
        result: 'refused',
        reason: expect.stringContaining(reason),
      });
      expect(await readdir(directory)).not.toContain('restore.json');
    };
    const askedFor = (file: unknown, askedAt: unknown = new Date().toISOString()) =>
      JSON.stringify({ dump: file, askedAt });

    await refused(askedFor(`${DUMP}.partial`), 'is not the name of a complete dump');
    await refused(askedFor('../outside.dump'), 'is not the name of a complete dump');
    await refused(askedFor(join(dumps, DUMP)), 'is not the name of a complete dump');
    await refused(askedFor(undefined), 'is not the name of a complete dump');
    await refused(askedFor('link.dump'), `there is no link.dump in ${dumps}`);
    await refused(askedFor('gone.dump'), `there is no gone.dump in ${dumps}`);
    await refused(askedFor('before-1.dump'), 'go back to the version before that first');
    await refused(askedFor(DUMP, hoursAgo), 'and not just now');
    await refused(askedFor(DUMP, 'today'), 'does not say when it was asked');
    await refused('{"dump":', 'does not say when it was asked');
    await writeFacts(directory, { lastGood: null, failed: [1] });
    await docker(['compose', '--project-name', project.name, 'stop']);
    await refused(askedFor(DUMP), 'no version of the project is live');
    await writeFacts(directory, { lastGood: good, failed: [] });
    await docker(['compose', '--project-name', project.name, 'start']);
    expect(await databasesOf(project)).toEqual(['app']);
    expect(await valueIn(project)).toBe('13');
    expect((await appsOf(project)).map(({ id }) => id)).toEqual(before.map(({ id }) => id));
  });

  test('is refused for a project without a database', async (context) => {
    const { expect } = context;
    const { project, directory } = await liveProject('restore-none', 2199, context, [
      'none',
      'none, and newer',
    ]);
    const before = await appsOf(project);
    await askFor(directory, DUMP);
    expect(await round(project)).toEqual([expect.stringContaining('uses no database')]);
    expect(await resultIn(directory)).toMatchObject({ result: 'refused' });
    expect(await appsOf(project)).toEqual(before);
  });
});

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { describe, type TestContext, test, vi } from 'vitest';
import { readImage } from '../scripts/lib/image.ts';
import { tryAgain } from '../src/backup/ask.ts';
import { findDatabases, type Tables } from '../src/backup/databases.ts';
import { everyNight, lastDue } from '../src/backup/every-night.ts';
import { night, type Options } from '../src/backup/night.ts';
import { backblaze, type Place, type Server, server } from '../src/backup/places.ts';
import { reportTo } from '../src/backup/report.ts';
import { seal } from '../src/backup/seal.ts';
import { parseSettings } from '../src/backup/settings.ts';
import { testRestore } from '../src/backup/test-restore.ts';
import { toPulse } from '../src/backup/to-pulse.ts';
import { databaseContainerOf, prepareDatabase } from '../src/database.ts';
import { docker, dockerOutput } from '../src/docker.ts';
import { dump } from '../src/dump.ts';
import { query } from './halfway.ts';
import { platform, start } from './platform.ts';
import { folders, projectOf, removeAfterwards } from './projects.ts';
import {
  BUCKET,
  type Fault,
  READER,
  REMOVER,
  type ServerFault,
  standInForBackblaze,
  standInForHealthchecks,
  standInForPulse,
  standInForServer,
} from './stand-ins.ts';

const { stateDirectory, backupsDirectory } = folders;
const image = readImage().tag;

// `age` as it is in the image: a machine that runs these tests may not have it.
const bin = await mkdtemp(join(stateDirectory, 'bin-'));
const inImage = `docker run --rm --volume '${backupsDirectory}:${backupsDirectory}'`;
await writeFile(join(bin, 'age'), `#!/bin/sh\nexec ${inImage} --entrypoint age ${image} "$@"\n`);
await chmod(join(bin, 'age'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;

const secretKey = await docker(['run', '--rm', '--entrypoint', 'age-keygen', image]);
const recipient = /public key: (age1\w+)/.exec(secretKey)?.[1] ?? '';

/** The key pair of a place in the settings, with limits that a test can wait for. */
const placeAt = (address: string) =>
  backblaze(
    { kind: 'backblaze', bucket: BUCKET, keyId: 'the-id', key: 'the-key', address },
    { answerMs: 1_000, uploadMs: 1_000 },
  );

const options = (more: Partial<Options>): Options => ({
  startedAt: new Date('2026-12-27T02:30:00.123Z'),
  backupsDirectory,
  recipient,
  places: [],
  minimumFree: 0,
  retryAfterMs: 10,
  comesBackMs: 3_000,
  log: () => {},
  ...more,
});
const DUMP = 'nightly-2026-12-27T02-30-00Z.dump';

/** A project with a database that has the table `kept` with one row in it. */
async function projectWithData(name: string, { onTestFinished }: TestContext) {
  const project = projectOf(name, 2100);
  removeAfterwards(project, onTestFinished);
  const directory = join(stateDirectory, project.name);
  await mkdir(directory, { recursive: true });
  await prepareDatabase(project, directory, true);
  await query(project, 'set role app; create table kept as select 42 as value');
  const database = { project: project.name, volume: `${project.name}_database` };
  return { project, database, dumps: join(backupsDirectory, project.name) };
}

// Not at the same time: each takes a network, and Docker has room for about 30,
// which the other files use too.
describe('a night', () => {
  test('makes a dump, tests it, and sends a copy that only the owner can open', async (context) => {
    const { expect } = context;
    const { project, database, dumps } = await projectWithData('night', context);
    await query(project, 'create extension pg_trgm; create table empty ()');
    await mkdir(dumps);
    const day = 24 * 60 * 60;
    for (const [file, age] of [
      ['nightly-2026-12-12T02-30-00Z.dump', 15],
      ['nightly-2026-12-14T02-30-00Z.dump', 13],
      ['nightly-2026-12-25T02-30-00Z.dump.untested', 1],
      ['nightly-2026-12-26T02-30-00Z.dump.untested.partial', 1],
      ['nightly-2026-12-26T02-30-00Z.dump.age', 1],
      ['before-1.dump', 90],
      ['by-hand.dump', 90],
    ] as const) {
      await writeFile(join(dumps, file), '');
      const madeAt = Date.now() / 1000 - age * day;
      await utimes(join(dumps, file), madeAt, madeAt);
    }
    expect(await findDatabases()).toContainEqual(database);

    const { address, copies } = await standInForBackblaze(context);
    const result = await night([database], options({ places: [placeAt(address)] }));
    const { ok, report } = result;
    expect(report).toMatch(
      new RegExp(
        `^The backup of 2026-12-27 02:30 UTC is done\\.\n\n${project.name}: \\d\\.\\d kB\ndisk: [\\d.]+ .B free$`,
      ),
    );
    expect(ok).toBe(true);
    expect((await readdir(dumps)).sort()).toEqual([
      'before-1.dump',
      'by-hand.dump',
      'nightly-2026-12-14T02-30-00Z.dump',
      DUMP,
    ]);
    const made = await readFile(join(dumps, DUMP));
    expect(result).toMatchObject({
      faults: [],
      databases: [{ name: project.name, bytes: made.length, tested: true, places: ['Backblaze'] }],
    });
    expect((await stat(join(dumps, DUMP))).mode & 0o777).toBe(0o600);

    expect(copies.map(({ name }) => name)).toEqual([`${project.name}/${DUMP}.age`]);
    const [folder, sealed] = [join(backupsDirectory, 'opened'), copies[0]?.content ?? ''];
    await mkdir(folder);
    await writeFile(join(folder, 'copy'), sealed);
    await writeFile(join(folder, 'key'), secretKey);
    const open = ['--decrypt', '--identity', join(folder, 'key'), join(folder, 'copy')];
    const opened = await promisify(execFile)('age', open, { encoding: 'buffer' });
    expect(opened.stdout.equals(made)).toBe(true);

    const left = ['--filter', `name=${project.name}_database_test`];
    expect(await docker(['ps', '--all', '--quiet', ...left])).toBe('');
    expect(await docker(['volume', 'ls', '--quiet', ...left])).toBe('');
  });

  test('sends copies that `platform backup drill` can open and restore', async (context) => {
    const { expect } = context;
    const { project, database } = await projectWithData('drill', context);
    await query(project, 'insert into kept values (43)');
    const { address, copies } = await standInForBackblaze(context);
    const { ok } = await night([database], options({ places: [placeAt(address)] }));
    expect(ok).toBe(true);
    const newest = copies[0]?.name;
    const sealed = copies[0]?.content ?? Buffer.alloc(0);
    const older = { name: `${project.name}/nightly-2026-12-01T02-30-00Z.dump.age`, content: 'old' };
    const content = Buffer.from(older.content);
    copies.push(
      { ...older, content },
      { ...older, name: older.name.replace('01T', '02T'), content },
    );

    const home = join(backupsDirectory, 'home');
    const settings = join(home, '.config/vyoh/backups.json');
    await mkdir(join(home, 'tmp'), { recursive: true });
    await mkdir(join(home, '.config/vyoh'), { recursive: true });
    await writeFile(join(home, 'key'), secretKey);
    const file = { ...READER, bucket: BUCKET, identity: '~/key', address };
    await writeFile(settings, JSON.stringify(file), { mode: 0o600 });
    // The stand-in for age only sees this folder.
    const env = { ...process.env, HOME: home, TMPDIR: join(home, 'tmp') };
    const drill = (...args: string[]) => platform(['backup', 'drill', ...args], { env });
    const pulse = await standInForPulse(context);
    const forPulse = join(home, '.config/vyoh/pulse.json');

    // Of another project, whose name comes later.
    copies.push({ name: `other/${DUMP}.age`, content: copies[0]?.content ?? Buffer.alloc(0) });
    const good = await drill();
    expect(good.status, good.output).toBe(0);
    expect(good.output).toMatch(new RegExp(`✓ ${newest}: .* kB, tables: 1, rows: 2\n✓ other/`));

    expect(good.output).not.toContain(READER.key);
    expect(good.output).toContain('Pulse does not hear of this drill');

    await writeFile(forPulse, JSON.stringify({ key: pulse.key, address: pulse.address }));
    await chmod(forPulse, 0o644);
    expect((await drill()).output).toContain('others can read ~/.config/vyoh/pulse.json');
    await chmod(forPulse, 0o600);
    // One project says nothing about the others.
    expect((await drill('other')).status).toBe(0);
    expect(pulse.facts).toEqual([]);
    expect((await drill()).status).toBe(0);
    const copy = { name: project.name, copy: newest, tables: 1, rows: 2 };
    expect(pulse.facts.pop()).toMatchObject({
      source: 'drill',
      fact: {
        type: 'gg.vyoh.drill',
        subject: 'Backblaze',
        data: { outcome: 'ok', copies: [copy, { name: 'other' }] },
      },
    });
    pulse.isAway = true;
    const untold = await drill();
    expect(untold.status).toBe(1);
    expect(untold.output).toMatch(
      /Every copy could be opened.*\n.*\n?.*pulse does not know of this drill/,
    );
    expect(untold.output).not.toContain(pulse.key);
    pulse.isAway = false;

    copies.push({ name: `broken/${DUMP}.age`, content });
    copies.push({ name: `changed/${DUMP}.age`, content, sha1: 'of something else' });
    const broken = await drill();
    expect(broken.status).toBe(1);
    expect(broken.output).toMatch(/✗ broken\n✗ changed\n✓ .*\n✓ other\//);
    expect(broken.output).toMatch(/broken\/.*age could not open the copy/);
    expect(broken.output).toMatch(/changed\/.*is not what was uploaded/);
    expect(broken.output).not.toContain(READER.key);
    const { data } = pulse.facts.pop()?.fact ?? {};
    expect(data).toMatchObject({ outcome: 'failed', copies: [{}, {}] });
    expect(data?.text).toMatch(
      /^broken\/.*age could not open the copy with this private key; changed\/.*another checksum$/,
    );

    // What Postgres says about a row that it cannot restore stays here.
    await query(
      project,
      `create function allowed() returns bool language sql as
      $$ select current_setting('app.allowed', true) is not distinct from 'yes' $$;
      create table picky (value text check (allowed()));
      set app.allowed = 'yes'; insert into picky values ('of a person')`,
    );
    const path = join(backupsDirectory, 'picky.dump');
    await dump(await databaseContainerOf(project), path);
    await seal(recipient, path, `${path}.age`);
    copies.length = 0;
    copies.push({ name: `picky/${DUMP}.age`, content: await readFile(`${path}.age`) });
    const picky = await drill();
    expect(picky.output).toContain('of a person');
    expect(pulse.facts.pop()?.fact.data.text).toBe(
      `picky/${DUMP}.age: the copy could not be restored`,
    );

    // Nothing is known of a copy when Docker cannot start a database for it.
    const noDocker = join(home, 'no-docker');
    await mkdir(noDocker);
    const refuses = `#!/bin/sh\ncase "$*" in run*drill_test_*) echo 'no room' >&2; exit 1;; esac\nPATH='${process.env.PATH}' exec docker "$@"\n`;
    await writeFile(join(noDocker, 'docker'), refuses, { mode: 0o755 });
    const blind = await platform(['backup', 'drill'], {
      env: { ...env, PATH: `${noDocker}:${process.env.PATH}` },
    });
    expect(blind.status).toBe(1);
    expect(blind.output).toContain('the copies could not all be tested');
    expect(pulse.facts).toEqual([]);

    const good1 = { name: `other/${DUMP}.age`, content: sealed };
    const away = { name: `seen/${DUMP}.age`, content: sealed, isAway: true as const };
    copies.length = 0;
    copies.push(good1, away);
    const half = await drill();
    expect(half.status).toBe(1);
    expect(half.output).toMatch(/could not all be tested:\n {2}seen\/.*503/);
    expect(pulse.facts).toEqual([]);
    copies.push({ name: `broken/${DUMP}.age`, content });
    expect((await drill()).output).toMatch(/cannot all be used:\n {2}broken\/.*\n {2}seen\//);
    const told = pulse.facts.pop()?.fact.data;
    expect(told).toMatchObject({ outcome: 'failed', text: expect.not.stringContaining('seen') });
    copies.length = 0;
    copies.push(good1);

    // While the dump is there in plain.
    const slow = join(home, 'slow');
    await mkdir(slow);
    const waits = `#!/bin/sh\n[ "$1" = --version ] && exit\nfor to; do last=$from; from=$to; done
echo plain >"$(echo "$from" | sed s/age$/dump/)"; sleep 60\n`;
    await writeFile(join(slow, 'age'), waits, { mode: 0o755 });
    for (const signal of ['SIGINT', 'SIGHUP'] as const) {
      const path = `${slow}:${process.env.PATH}`;
      const run = start(['backup', 'drill', 'other'], { ...env, PATH: path });
      const files = async () => (await readdir(join(home, 'tmp'), { recursive: true })).join();
      await expect.poll(files, { timeout: 20_000 }).toContain('copy.dump');
      expect(await run.signal(signal)).not.toBe(0);
      expect(await files()).toBe('');
    }

    expect((await drill('nobody')).output).toContain('there is no copy of nobody');
    copies.length = 0;
    expect((await drill()).output).toContain('there are no copies in');
    expect(pulse.facts.pop()?.fact.data.text).toBe(`there are no copies in ${BUCKET}`);
    await writeFile(settings, JSON.stringify({ ...file, ...REMOVER }));
    const harmful = await drill();
    expect(harmful.output).toContain('without a right to write or delete');
    expect(harmful.output).not.toContain(REMOVER.key);
    // It could not look, which says nothing about the copies.
    expect(pulse.facts).toEqual([]);
    await chmod(settings, 0o644);
    expect((await drill()).output).toContain('others can read ~/.config/vyoh/backups.json');

    expect(await readdir(join(home, 'tmp'))).toEqual([]);
    expect(await docker(['ps', '--all', '--quiet', '--filter', 'name=drill_test_'])).toBe('');
  });

  test('says which databases failed and why, and still does the others', async (context) => {
    const { expect } = context;
    const stopped = await projectWithData('night-stopped', context);
    await mkdir(stopped.dumps);
    await writeFile(join(stopped.dumps, 'nightly-2026-12-26T02-30-00Z.dump.untested'), '');
    const foreign = await projectWithData('night-foreign', context);
    const good = await projectWithData('night-good', context);
    await docker(['compose', '--project-name', `${stopped.project.name}_database`, 'stop']);
    // Complete, but in there is something that only an administrator can make again.
    await query(foreign.project, 'create extension file_fdw');
    await mkdir(foreign.dumps);
    const old = join(foreign.dumps, 'nightly-2026-11-01T02-30-00Z.dump');
    await writeFile(old, '');
    await utimes(old, 1_000_000, 1_000_000);

    const { address, copies } = await standInForBackblaze(context);
    const databases = [stopped, foreign, good].map(({ database }) => database);
    const nonsense = { project: '../elsewhere', volume: 'some-volume' };
    const twice = ['one', 'two'].map((volume) => ({ project: 'twice', volume }));
    const {
      ok,
      report,
      faults,
      databases: looked,
    } = await night(
      [nonsense, ...databases, ...twice],
      options({ places: [placeAt(address)], minimumFree: Number.MAX_SAFE_INTEGER }),
    );
    expect(ok).toBe(false);
    const lines = report.split('\n');
    expect(lines).toHaveLength(9);
    expect(lines[0]).toBe('The backup of 2026-12-27 02:30 UTC FAILED.');
    expect(lines[2]).toBe(
      '../elsewhere: FAILED: the label of the volume some-volume is no name for a project',
    );
    expect(lines[3]).toBe(`${stopped.project.name}: FAILED: it does not run`);
    expect(lines[4]).toMatch(
      /kB, FAILED: its dump cannot be restored: .*permission denied to create extension "file_fdw"/,
    );
    expect(lines[5]).toMatch(new RegExp(`^${good.project.name}: \\d\\.\\d kB$`));
    expect(lines[6]).toBe('twice: FAILED: the volume one is not the only one with this name');
    expect(lines[7]).toBe('twice: FAILED: the volume two is not the only one with this name');
    expect(lines[8]).toMatch(/ free, FAILED: less than 9007199\.3 GB free$/);
    expect(faults).toHaveLength(6);
    expect(faults[1]).toBe(`${stopped.project.name}: it does not run`);
    expect(faults[5]).toBe('disk: less than 9007199.3 GB free');
    expect(looked.map(({ name, tested, places }) => [name, tested, places.length])).toEqual([
      ['../elsewhere', false, 0],
      [stopped.project.name, false, 0],
      [foreign.project.name, false, 0],
      [good.project.name, true, 1],
      ['twice', false, 0],
      ['twice', false, 0],
    ]);
    expect(copies.map(({ name }) => name)).toEqual([`${good.project.name}/${DUMP}.age`]);
    // Neither good nor replaced, but all there is.
    expect(await readdir(stopped.dumps)).toEqual(['nightly-2026-12-26T02-30-00Z.dump.untested']);
    // An old dump goes only when there is a new one that is good.
    expect((await readdir(foreign.dumps)).sort()).toEqual([
      'nightly-2026-11-01T02-30-00Z.dump',
      `${DUMP}.untested`,
    ]);
  });

  test('sends to the other places when one does not work, and keeps the dump', async (context) => {
    const { expect } = context;
    const { project, database, dumps } = await projectWithData('night-places', context);
    const upload: Fault[] = ['refuses', 'breaks off', 'refuses'];
    const broken = await standInForBackblaze(context, { upload });
    const good = await standInForBackblaze(context);
    // Nothing listens there.
    const address = 'ssh://receiver@127.0.0.1:1';
    const hostKey = 'ssh-ed25519 AAAA';
    const away = server({ kind: 'server', name: 'away', address, hostKey, identity: '/none' });
    const places = [away, placeAt(broken.address), placeAt(good.address)];
    const { ok, report } = await night([database], options({ places }));
    expect(ok).toBe(false);
    expect(report).toMatch(/FAILED: not sent to away: sending: ssh: connect to .* refused, FAILED/);
    expect(report).toContain(
      'FAILED: not sent to Backblaze: uploading: 503 service_unavailable: no tomes available\n',
    );
    expect(broken.copies).toEqual([]);
    expect(good.copies.map(({ name }) => name)).toEqual([`${project.name}/${DUMP}.age`]);
    expect(await readdir(dumps)).toEqual([DUMP]);
  });

  test('does not send a copy that is not sealed', async (context) => {
    const { expect } = context;
    const { database, dumps } = await projectWithData('night-sealed', context);
    const { address, copies } = await standInForBackblaze(context);
    const places = [placeAt(address)];
    const { ok, report } = await night([database], options({ places, recipient: 'age1wrong' }));
    expect(ok).toBe(false);
    expect(report).toContain('FAILED: its copy cannot be sealed: age: error: ');
    expect(copies).toEqual([]);
    expect(await readdir(dumps)).toEqual([DUMP]);
  });

  test('is fine without any database', async ({ expect }) => {
    const { ok, report } = await night([], options({}));
    expect(ok).toBe(true);
    expect(report).toContain('\ndatabases: none\n');
  });

  test('is not fine when a table that has to be there is gone or empty', async (context) => {
    const { expect } = context;
    const { project, database, dumps } = await projectWithData('night-tables', context);
    await query(project, 'create table empty ()');
    await mkdir(dumps);
    const path = join(dumps, DUMP);
    await dump(await databaseContainerOf(project), path);
    const restore = (needed: Tables) => testRestore(`${database.volume}_test`, path, needed);
    await restore({ 'public.kept': true, 'public.empty': false });
    await expect(restore({ 'public.kept': false, 'public.empty': true })).rejects.toThrow(
      'after a restore, the table public.empty is empty',
    );
    await expect(restore({ 'public.kept': true, 'public.gone': false })).rejects.toThrow(
      'after a restore, the table public.gone is not there',
    );
  });
});

describe.concurrent('sending a copy', () => {
  const CONTENT = 'a sealed copy';
  const sendTo = async (place: Place) => {
    const path = join(await mkdtemp(join(stateDirectory, 'copy-')), 'copy');
    await writeFile(path, CONTENT);
    await tryAgain(
      () => place.send(path, 'notes/copy.age'),
      10,
      () => {},
    );
  };
  const send = (address: string) => sendTo(placeAt(address));

  for (const [call, fault] of [
    ['signIn', 'refuses'],
    ['signIn', 'breaks off'],
    ['signIn', 'answers late'],
    ['target', 'refuses'],
    ['target', 'breaks off'],
    ['target', 'answers late'],
    ['upload', 'refuses'],
    ['upload', 'breaks off'],
    ['upload', 'answers late'],
    ['upload', 'kept something else'],
  ] as const) {
    test(`works the third time when ${call} ${fault} twice`, async (context) => {
      const { expect } = context;
      const { address, copies } = await standInForBackblaze(context, { [call]: [fault, fault] });
      await send(address);
      expect(copies.at(-1)).toEqual({ name: 'notes/copy.age', content: Buffer.from(CONTENT) });
    });

    test(`stops after the third time when ${call} ${fault}, and says so`, async (context) => {
      const { expect } = context;
      const faults = { [call]: [fault, fault, fault] };
      const { address, calls } = await standInForBackblaze(context, faults);
      const error = await send(address).catch((error) => error);
      const step = { signIn: 'signing in', target: 'asking where to', upload: 'uploading' }[call];
      expect(error.message).toMatch(new RegExp(`^${step}: `));
      // What an answer that was broken off began with can be a key.
      expect(error.message).not.toMatch(/authorizationToken|the-key/);
      expect(calls.filter((one) => one === 'sign in')).toHaveLength(3);
    });
  }

  for (const [what, allowed] of Object.entries({
    'can also remove': { capabilities: ['writeFiles', 'deleteFiles'] },
    'can only read': { capabilities: ['readFiles'] },
    'is for another bucket': { buckets: [{ id: 'other', name: 'other' }] },
    'is for every bucket': { buckets: null },
  })) {
    test(`stops at once with a key that ${what}`, async (context) => {
      const { expect } = context;
      const right = { capabilities: ['writeFiles'], buckets: [{ id: 'id', name: BUCKET }] };
      const { address, calls } = await standInForBackblaze(context, {}, { ...right, ...allowed });
      await expect(send(address)).rejects.toThrow('its key may only do writeFiles in copies');
      expect(calls).toEqual(['sign in']);
    });
  }

  // Only what waits for an answer that is late has to be quick.
  const limitOf = (fault: ServerFault) => (fault === 'answers late' ? 6_000 : 60_000);
  for (const [fault, message] of [
    ['is busy', 'refused: another copy is still arriving'],
    ['breaks off', /closed|reset|Broken pipe|ended with/],
    ['answers late', 'no answer within 6 seconds'],
    ['kept something else', 'it did not say that it has this copy'],
  ] as const) {
    test(`works the third time when a server ${fault} twice`, async (context) => {
      const { expect } = context;
      const { settings, copy, calls } = await standInForServer(context, [fault, fault]);
      await sendTo(server(settings, limitOf(fault)));
      expect(await copy('notes/copy.age')).toBe(CONTENT);
      const sha256 = createHash('sha256').update(CONTENT).digest('hex');
      expect(await calls()).toEqual(Array(3).fill(`store notes/copy.age ${sha256}`));
    });

    test(`stops after the third time when a server ${fault}, and says so`, async (context) => {
      const { expect } = context;
      const { settings, calls } = await standInForServer(context, [fault, fault, fault]);
      const error = await sendTo(server(settings, limitOf(fault))).catch((error) => error);
      expect(error.message).toMatch(/^sending: /);
      expect(error.message).toMatch(message);
      expect(await calls()).toHaveLength(3);
    });
  }

  test('stops at once when a server refuses', async (context) => {
    const { expect } = context;
    const { settings, calls } = await standInForServer(context, ['refuses']);
    const wanted = 'sending: refused: another copy has this name';
    await expect(sendTo(server(settings))).rejects.toThrow(wanted);
    expect(await calls()).toHaveLength(1);
  });

  test('sends nothing to a server with another key', async (context) => {
    const { expect } = context;
    const { settings, calls } = await standInForServer(context);
    const other: Server = { ...settings, hostKey: settings.hostKey.replace(/.{8}$/, 'AAAAAAAA') };
    await expect(sendTo(server(other))).rejects.toThrow('Host key verification failed');
    await expect(calls()).rejects.toThrow('No such file');
  });
});

describe.concurrent('the report', () => {
  const result = { ok: false, report: 'notes: FAILED: it does not run' };
  const send = (address: string) => reportTo(address, result, 10, () => {});

  test('says how the night went, also when healthchecks.io is busy at first', async (context) => {
    const { expect } = context;
    const busy = ['OK (rate limited)', 'something else'];
    const { address, reports } = await standInForHealthchecks(context, busy);
    await send(address);
    await reportTo(address, { ok: true, report: 'all is well' }, 10, () => {});
    expect(reports).toEqual([
      { ok: false, text: result.report },
      { ok: true, text: 'all is well' },
    ]);
  });

  test('fails when healthchecks.io does not know the check', async (context) => {
    const { address } = await standInForHealthchecks(context, Array(3).fill('OK (not found)'));
    await context.expect(send(address)).rejects.toThrow('reporting: 200 OK (not found)');
  });
});

test('the settings are refused without saying what is in them', ({ expect }) => {
  const place = { kind: 'backblaze', bucket: BUCKET, keyId: 'the-id', key: 'the-key' };
  const good = { recipient, places: [place], reportTo: 'https://hc-ping.com/the-check' };
  const second: Server = {
    kind: 'server',
    name: 'second-server',
    address: 'ssh://receiver@192.0.2.1',
    hostKey: 'ssh-ed25519 AAAA',
    identity: '/run/secrets/key',
  };
  const both = parseSettings(JSON.stringify({ ...good, places: [second, place] }));
  expect(both.places.map(({ name }) => name)).toEqual(['second-server', 'Backblaze']);
  expect(parseSettings(JSON.stringify({ ...good, reportTo: undefined })).reportTo).toBe(undefined);
  const wrong: [object, string][] = [
    [{ recipient: 'AGE-SECRET-KEY-1' }, '"recipient" is not a public key of age.'],
    [{ places: [] }, '"places" names no place for the copies.'],
    [{ places: [{ ...place, kind: 'ftp' }] }, 'place 1 is of an unknown kind.'],
    [{ places: [place, { ...place, key: '' }] }, 'place 2 has no "key", or a wrong one.'],
    [{ places: [{ ...second, address: '-oX' }] }, 'place 1 has no "address", or a wrong one.'],
    [{ places: [{ ...second, hostKey: '' }] }, 'place 1 has no "hostKey", or a wrong one.'],
    [{ reportTo: 'the-check' }, '"reportTo" is not an address.'],
  ];
  for (const [change, mistake] of wrong) {
    expect(() => parseSettings(JSON.stringify({ ...good, ...change }))).toThrow(
      new Error(`The settings of the backups are wrong: ${mistake}`),
    );
  }
  expect(() => parseSettings(`${JSON.stringify(good)}the-key`)).toThrow(/wrong: they are not JSON/);
});

test('a night is due once a day', ({ expect }) => {
  const due = (now: string) => lastDue(new Date(now), '02:30');
  expect(due('2026-12-27T02:29:59.999Z')).toBe('2026-12-26T02:30:00.000Z');
  expect(due('2026-12-27T02:30:00.000Z')).toBe('2026-12-27T02:30:00.000Z');
  expect(due('2027-01-01T00:00:00.000Z')).toBe('2026-12-31T02:30:00.000Z');
});

test('what pulse did not take goes again as it was, until it has it or refuses it', async (context) => {
  const { expect } = context;
  const pulse = await standInForPulse(context);
  const folder = await mkdtemp(join(stateDirectory, 'nights-'));
  const [key, notePath] = [join(folder, 'key'), join(folder, 'last-night.json')];
  await writeFile(key, pulse.key);
  const said: string[] = [];
  const log = (message: string) => said.push(message);
  const real = toPulse({ address: pulse.address, key, server: 'vyoh', log });
  const tried: string[] = [];
  const triedAt: number[] = [];
  /** How long pulse waits for the next one, at each try. */
  const left: number[] = [];
  const HOUR = 60 * 60 * 1000;
  // Far from the start of a night, which would come in between.
  const at = new Date(Date.now() + 12 * HOUR).toISOString().slice(11, 16);
  let takes = 0;
  const stop = new AbortController();
  const nights = everyNight({
    at,
    notePath,
    doNight: async () => {
      if (takes > 0) vi.setSystemTime(Date.now() + takes);
      takes = 0;
      return { ok: true, report: 'done', faults: [], databases: [] };
    },
    report: async () => {},
    pulse: {
      ...real,
      tell: (fact) => {
        tried.push(fact.id);
        triedAt.push(performance.now());
        left.push(Date.parse(String(fact.data.nextBefore)) - Date.now());
        return real.tell(fact);
      },
    },
    log,
    lookMs: 5,
    tellAgainMs: 50,
    signal: stop.signal,
  }).catch(() => {});

  pulse.isAway = true;
  await expect.poll(() => tried.length).toBeGreaterThan(2);
  expect(new Set(tried).size).toBe(1);
  expect((triedAt[2] ?? 0) - (triedAt[0] ?? 0)).toBeGreaterThanOrEqual(95);
  // The night began 12 hours ago.
  expect(Math.round((left[0] ?? 0) / HOUR)).toBe(15);
  expect(said.filter((line) => line.startsWith('trying again'))).toHaveLength(1);
  pulse.isAway = false;
  await expect.poll(() => pulse.facts.length).toBe(1);
  expect(pulse.facts[0]?.fact.id).toBe(tried[0]);
  const count = tried.length;
  await sleep(150);
  expect(tried).toHaveLength(count);
  expect(JSON.parse(await readFile(notePath, 'utf8')).fact).toBeUndefined();

  pulse.refuses = 'gg.vyoh.backups';
  const tomorrow = Date.now() + 24 * 60 * 60 * 1000;
  vi.useFakeTimers({ toFake: ['Date'], now: tomorrow });
  context.onTestFinished(() => void vi.useRealTimers());
  await expect.poll(() => tried.length).toBe(count + 1);
  await sleep(150);
  expect(tried).toHaveLength(count + 1);
  expect(said).toContain('pulse refused this report: 400 body.data: is wrong');

  // Pulse did not say this, so a later try can work.
  pulse.isBehindAnother = true;
  // It ends 30 hours after it had to begin, so the next one begins right after it.
  takes = 18 * HOUR;
  vi.setSystemTime(Date.now() + 24 * HOUR);
  await expect.poll(() => said.join()).toContain('pulse does not take it: 400 without a reason');
  expect(left).toContain(3 * HOUR);
  stop.abort();
  await nights;
});

test('the runner does a night that was missed, once, and gives up when it keeps being cut off', async (context) => {
  const { expect, onTestFinished } = context;
  const { project, database } = await projectWithData('runner', context);
  const [second, copies, checks] = [
    await standInForServer(context),
    await standInForBackblaze(context),
    await standInForHealthchecks(context),
  ];
  const pulse = await standInForPulse(context);
  pulse.isAway = true;
  const fromContainer = (address: string) => address.replace('localhost', 'host.docker.internal');

  const files = await mkdtemp(join(stateDirectory, 'runner-'));
  // Of all databases on this machine it may only see that of this test.
  const wrapper = `#!/bin/sh
[ -e /settings/broken ] && echo 'Docker is away' >&2 && exit 1
[ "$1 $2" = 'volume ls' ] && set -- "$@" --filter 'name=${database.volume}'
exec /usr/local/bin/docker "$@"
`;
  await writeFile(join(files, 'docker'), wrapper);
  await chmod(join(files, 'docker'), 0o755);
  const address = fromContainer(copies.address);
  const places = [
    { ...second.settings, address: second.fromContainer, identity: '/settings/key' },
    { kind: 'backblaze', bucket: BUCKET, keyId: 'the-id', key: 'the-key', address },
  ];
  const settings = { recipient, places, reportTo: fromContainer(checks.address) };
  await writeFile(join(files, 'backups.json'), JSON.stringify(settings));
  await copyFile(second.settings.identity, join(files, 'key'));
  await writeFile(join(files, 'pulse-key'), `${pulse.key}\n`);

  const container = `${project.name}-backups`;
  const inTwelveHours = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString().slice(11, 16);
  await docker([
    ...['create', '--name', container, '--add-host', 'host.docker.internal:host-gateway'],
    ...['--volume', '/var/run/docker.sock:/var/run/docker.sock'],
    ...['--volume', `${container}:/backups`, '--volume', `${files}:/settings:ro`],
    ...['--env', 'PATH=/settings:/usr/local/bin:/usr/bin:/bin'],
    ...['--env', `BACKUP_AT=${inTwelveHours}`, '--env', 'SERVER=vyoh'],
    ...['--env', `PULSE=${fromContainer(pulse.address)}`, '--env', 'PULSE_KEY=/settings/pulse-key'],
    ...[image, 'node', 'src/backup/main.ts'],
  ]);
  onTestFinished(async () => {
    await docker(['rm', '--force', container]);
    await docker(['volume', 'rm', container]);
  });
  const says = (message: string, times: number) =>
    expect
      .poll(
        async () => {
          const { stdout, stderr } = await dockerOutput(['logs', container]);
          return `${stdout}${stderr}`.split('\n').filter((line) => line.includes(message)).length;
        },
        { timeout: 60_000 },
      )
      .toBe(times);

  await docker(['start', container]);
  await says('the next night begins at ', 1);
  expect(checks.reports[0]?.text).toMatch(new RegExp(`\n${project.name}: \\d\\.\\d kB\n`));
  expect(copies.copies).toHaveLength(1);
  const sent = `store ${copies.copies[0]?.name} `;
  expect(await second.calls()).toEqual([expect.stringContaining(sent)]);
  await says('trying again every 5 minutes: pulse does not take it: 502', 1);
  expect(pulse.facts).toEqual([]);
  pulse.isAway = false;
  await docker(['restart', container]);
  await says('the next night begins at ', 2);
  await says('backing up', 1);
  // Of the night before the restart, and 27 hours after the start of that.
  const lastNight = Date.parse(lastDue(new Date(), inTwelveHours));
  const nextBefore = new Date(lastNight + 27 * 60 * 60 * 1000).toISOString();
  expect(pulse.facts).toEqual([
    {
      source: 'backups.vyoh',
      fact: expect.objectContaining({
        type: 'gg.vyoh.backups',
        subject: 'vyoh',
        data: {
          outcome: 'ok',
          nextBefore,
          databases: [
            {
              name: project.name,
              bytes: expect.any(Number),
              tested: true,
              places: ['second-server', 'Backblaze'],
            },
          ],
        },
      }),
    },
  ]);

  await docker(['exec', container, 'rm', '/backups/last-night.json']);
  // The dump waits for this table, so every try can be cut off in the middle.
  const lock = query(project, 'begin; lock table kept; select pg_sleep(100)').catch(() => {});
  for (const time of [2, 3, 4]) {
    await docker(['kill', container]);
    await docker(['start', container]);
    await says('backing up', time);
    await sleep(500);
  }
  await docker(['kill', container]);
  await docker(['start', container]);
  await says('was cut off 3 times', 1);
  await says('the next night begins at ', 3);
  await says('backing up', 4);
  expect(checks.reports).toHaveLength(2);
  expect(checks.reports[1]?.ok).toBe(false);
  expect(pulse.facts).toHaveLength(2);
  expect(pulse.facts[1]?.fact.data).toMatchObject({ outcome: 'failed', text: 'cut off 3 times' });

  // What goes wrong before the first database is reported as well.
  await writeFile(join(files, 'broken'), '');
  await docker(['exec', container, 'rm', '/backups/last-night.json']);
  await docker(['restart', container]);
  await says('the next night begins at ', 4);
  expect(checks.reports).toHaveLength(3);
  expect(checks.reports[2]).toMatchObject({ ok: false, text: expect.stringMatching(/away$/) });
  expect(pulse.facts).toHaveLength(3);
  expect(pulse.facts[2]?.fact.data).toMatchObject({ outcome: 'failed', text: 'Docker is away' });
  const end = "select pg_terminate_backend(pid) from pg_stat_activity where query like '%lock%'";
  await query(project, `${end} and pid <> pg_backend_pid()`);
  await lock;
});

import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { needDatabaseImage } from '../src/lib/postgres.ts';
import { newLinkedProject } from './database-project.ts';

vi.setConfig({ testTimeout: 60_000 });

// Not within the time that a test gives a server.
beforeAll(needDatabaseImage, 300_000);

const RUN = ['database', 'run', 'node', '--watch', 'src/server/main.ts'];
type Project = ReturnType<typeof newLinkedProject>;

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function newProject(name: string): Project {
  const project = newLinkedProject(`platform-test-${process.pid}-${name}`);
  cleanups.push(project.removeAll, () => project.run('platform', 'database', 'reset'));
  return project;
}

test('two projects run side by side, and their data is there after a restart', async () => {
  const [one, other] = [newProject('one'), newProject('other')];
  const [here, there] = await Promise.all([startServer(one), startServer(other)]);

  here.add('from the first run');
  expect(await here.notes()).toEqual(['from the first run']);
  expect(await there.notes()).toEqual([]);

  await here.stop();
  const again = await startServer(one);
  again.add('from the second run');
  expect(await again.notes()).toEqual(['from the second run', 'from the first run']);

  await again.stop();
  expect(one.run('platform', 'database', 'reset').output).toContain('is gone');
  const empty = await startServer(one);
  expect(await empty.notes()).toEqual([]);
  expect(await there.notes()).toEqual([]);
});

test('a command ends with its own exit code', () => {
  const project = newProject('exit');
  const script = 'console.log(new URL(process.env.DATABASE_URL).hostname); process.exit(7)';
  const { status, output } = project.run('platform', 'database', 'run', 'node', '-e', script);
  expect({ status, output }).toEqual({ status: 7, output: '127.0.0.1\n' });

  const missing = project.run('platform', 'database', 'run', 'no-such-command');
  expect(missing).toEqual({
    status: 1,
    output: expect.stringContaining('Could not start no-such'),
  });
});

test('a stop reaches the command', async () => {
  const project = newProject('stop');
  const script = `process.on('SIGTERM', () => { console.log('stops'); process.exit(3); });
    setInterval(() => {}, 1_000); console.log('it runs');`;
  const run = project.start('platform', ['database', 'run', 'node', '--eval', script]);
  await vi.waitFor(() => expect(run.output()).toContain('it runs'), { timeout: 30_000 });
  await run.signal('SIGTERM', { alone: true });
  // The last of what it said can come just after its end.
  await vi.waitFor(() => expect(run.output()).toContain('stops'));
  expect(await run.ended).toBe(3);
});

test('what it does not know, and a project without a database, are refused', () => {
  const project = newProject('refused');
  for (const args of [[], ['run'], ['reset', 'now'], ['start']]) {
    const { status, output } = project.run('platform', 'database', ...args);
    expect({ args, status, output }).toMatchObject({ args, status: 2 });
    expect(output).toContain('Give `run` with the command');
  }

  const file = { name: project.name, address: 'x.vyoh.gg', audience: 'me' };
  project.write('platform.jsonc', JSON.stringify(file));
  const { status, output } = project.run('platform', 'database', 'run', 'echo', 'it started');
  expect(status).toBe(1);
  expect(output).toContain('platform.jsonc asks for no database.');
  expect(project.run('vitest', 'run').output).toContain('Take testDatabase out of');
});

test('two commands can ask for the same database at once', async () => {
  const project = newProject('twice');
  const args = ['database', 'run', 'node', '--eval', 'console.log("it ran")'];
  const runs = [1, 2, 3].map(() => project.start('platform', args));
  expect(await Promise.all(runs.map((run) => run.ended))).toEqual([0, 0, 0]);
});

test('a migration that fails stops the command, and names the way out', () => {
  const project = newProject('fails');
  project.write('src/server/db/migrations/20261201090000_start/migration.sql', 'create tabel x;');
  const { status, output } = project.run('platform', 'database', 'run', 'echo', 'it started');
  expect(status).toBe(1);
  expect(output).toMatch(/syntax error.*start over with `pnpm platform database reset`/s);
  expect(output).not.toContain('it started');
});

test('every test file has a database of its own', () => {
  const project = newProject('tests');
  const file = readFileSync(join(project.folder, 'tests/notes.test.ts'), 'utf8');
  for (const name of ['more', 'and-more']) project.write(`tests/${name}.test.ts`, file);

  // From another folder, as an editor can do.
  const { status, output } = project.run('sh', '-c', 'cd / && vitest run --root "$OLDPWD"');
  expect(status, output).toBe(0);
  expect(output).toMatch(/Test Files {2}4 passed/);
  expect(testDatabases(project)).toEqual([]);
});

test('a watch runs a migration that is added', async () => {
  const project = newProject('watch');
  const columns = (names: string) => `
import { Client } from 'pg';
import { expect, test } from 'vitest';
test('has the columns', async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const { fields } = await client.query('select * from notes');
  await client.end();
  expect(fields.map((field) => field.name)).toEqual(${names});
});`;
  project.write('tests/columns.test.ts', columns('["id", "body", "created_at"]'));
  const watch = project.start('vitest', ['--watch', 'columns']);
  cleanups.push(() => watch.signal('SIGINT'));
  const passed = (times: number) => () =>
    expect(watch.output().match(/Tests {2}1 passed/g), watch.output()).toHaveLength(times);
  await vi.waitFor(passed(1), { timeout: 30_000 });

  project.write(
    'src/server/db/migrations/20261202090000_title/migration.sql',
    'alter table notes add title text;',
  );
  project.write('tests/columns.test.ts', columns('["id", "body", "created_at", "title"]'));
  await vi.waitFor(passed(2), { timeout: 30_000 });

  // A mistake ends no watch: the files say it, and the next change can be good.
  const next = 'src/server/db/migrations/20261203090000_more/migration.sql';
  project.write(next, 'alter tabel notes add more text;');
  project.write('tests/columns.test.ts', columns('["id", "body", "created_at", "title", "more"]'));
  const says = () => expect(watch.output()).toContain('syntax error at or near "tabel"');
  await vi.waitFor(says, { timeout: 30_000 });
  project.write(next, 'alter table notes add more text;');
  project.write(
    'tests/columns.test.ts',
    `${columns('["id", "body", "created_at", "title", "more"]')}\n`,
  );
  await vi.waitFor(passed(3), { timeout: 30_000 });
});

test('a test run that is killed leaves nothing behind', async () => {
  const project = newProject('killed');
  project.write('tests/slow.test.ts', SLOW);
  const run = project.start('vitest', ['run', 'slow']);
  await vi.waitFor(() => expect(run.output()).toContain('it runs'), { timeout: 30_000 });
  expect(testDatabases(project)).toHaveLength(1);

  // Not the commands that it started: those have to notice.
  await run.signal('SIGKILL', { alone: true });
  await vi.waitFor(() => expect(testDatabases(project)).toEqual([]), { timeout: 10_000 });
});

test('so does one that is killed while its database starts', async () => {
  const project = newProject('early');
  const run = project.start('vitest', ['run']);
  const isThere = () => expect(testDatabases(project)).toHaveLength(1);
  await vi.waitFor(isThere, { timeout: 30_000, interval: 10 });

  await run.signal('SIGKILL', { alone: true });
  await vi.waitFor(() => expect(testDatabases(project)).toEqual([]), { timeout: 20_000 });
});

const SLOW = `
import { test } from 'vitest';
test('takes long', async () => {
  process.stdout.write('it runs');
  await new Promise((done) => setTimeout(done, 60_000));
}, 90_000);
`;

const ADD = `
import { Client } from 'pg';
const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
await client.query('insert into notes (body) values ($1)', [process.argv[1]]);
await client.end();
`;

function testDatabases({ name }: Project): string[] {
  const filter = ['--filter', `name=${name}_test`];
  const names = execFileSync('docker', ['ps', '--all', ...filter, '--format', '{{.Names}}']);
  return `${names}`.split('\n').filter(Boolean);
}

/** Starts the server as `pnpm dev` does, on a port of its own, and waits until it answers. */
async function startServer(project: Project) {
  const port = await freePort();
  const server = project.start('platform', RUN, { PORT: String(port) });
  const stop = () => server.signal('SIGINT');
  cleanups.push(stop);
  const url = `http://127.0.0.1:${port}`;
  const answers = async () => (await fetch(`${url}/health`)).ok;
  await vi.waitFor(async () => expect(await answers(), server.output()).toBe(true), {
    timeout: 30_000,
  });
  return {
    stop,
    notes: async () => {
      const answer = await (await fetch(`${url}/api/notes`)).json();
      return (answer as { notes: { body: string }[] }).notes.map(({ body }) => body);
    },
    /** With another command, because the project's route only reads. */
    add: (body: string) => {
      const args = ['--input-type=module', '--eval', ADD, body];
      const { status, output } = project.run('platform', 'database', 'run', 'node', ...args);
      expect(status, output).toBe(0);
    },
  };
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

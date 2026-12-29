import { once } from 'node:events';
import { type AddressInfo, connect, createServer as createTcpServer } from 'node:net';
import { createServer, type Server } from '@vyoh/server';
import { openDatabase } from '@vyoh/server/database';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { startPostgres, until } from './postgres.ts';
import * as schema from './schema.ts';
import { startApp } from './start-app.ts';

const create = () => createServer({ name: 'test', logger: false, toJsonSchema: (of) => of });

describe('with a database', () => {
  let postgres: Awaited<ReturnType<typeof startPostgres>>;
  beforeAll(async () => {
    postgres = await startPostgres();
    return postgres.remove;
  }, 180_000);

  test.concurrent('db has the types of the schema, and closes with the app', async ({ expect }) => {
    const { database, app, db } = await openNew();
    let last: unknown;
    app.register(async (api: Server) => {
      api.addHook('onClose', async () => {
        last = await db.query.notes.findFirst();
      });
    });
    await app.inject('/health');
    const [note] = await db.insert(schema.notes).values({ body: 'first' }).returning();

    expect(note?.body.toUpperCase()).toBe('FIRST');
    expect(await db.query.notes.findFirst()).toEqual(note);
    // @ts-expect-error: there is no such table.
    expect(db.query.nodes).toBeUndefined();
    await app.close();
    // What a plugin still had to write down could be written.
    expect(last).toEqual(note);
    await until(async () => (await postgres.connectionsTo(database)) === 0, 10);
  });

  test.concurrent('a busy project keeps to its connections, and /health still answers', async ({
    expect,
  }) => {
    const { database, app, db } = await openNew();
    await app.ready();
    const asked = Array.from({ length: 12 }, () =>
      db.execute('select pg_sleep(1.5)').then(
        () => 'done',
        () => 'gave up',
      ),
    );
    await until(async () => (await postgres.connectionsTo(database)) >= 5);

    expect((await app.inject('/health')).statusCode).toBe(200);
    expect(await postgres.connectionsTo(database)).toBe(6);
    // Those that found no connection in time do not wait on.
    const ended = await Promise.all(asked);
    expect(ended.filter((end) => end === 'done').length).toBeGreaterThanOrEqual(5);
    expect(ended).toContain('gave up');
    await app.close();
  });

  test.concurrent('a query that takes too long is ended, unless its transaction allows it', async ({
    expect,
  }) => {
    const { app, db } = await openNew();
    const long = 'select pg_sleep(6)';

    const [plain, allowed] = await Promise.allSettled([
      db.execute(long),
      db.transaction(async (tx) => {
        await tx.execute(`set local statement_timeout = '10s'`);
        await tx.execute(long);
      }),
    ]);

    expect(plain).toMatchObject({ status: 'rejected', reason: { cause: { code: '57014' } } });
    expect(allowed.status).toBe('fulfilled');
    await app.close();
  });

  test.concurrent('a transaction that waits for something else loses its locks', async ({
    expect,
  }) => {
    const { app, db } = await openNew();
    await db.insert(schema.notes).values({ body: 'first' });
    let letGo = () => {};
    const waiting = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    let hasLock = () => {};
    const locked = new Promise<void>((resolve) => {
      hasLock = resolve;
    });
    const change = db.transaction(async (tx) => {
      await tx.update(schema.notes).set({ body: 'changed' }).where(eq(schema.notes.id, 1));
      hasLock();
      await waiting;
      await tx.select().from(schema.notes);
    });
    const failed = change.catch(() => 'failed');
    // Otherwise the one below can be first, and then nothing has to wait.
    await Promise.race([locked, change]);

    // Waits for the lock on the row, for longer than a plain query may.
    await db.transaction(async (tx) => {
      await tx.execute(`set local statement_timeout = '15s'`);
      await tx.update(schema.notes).set({ body: 'second' }).where(eq(schema.notes.id, 1));
    });
    letGo();

    expect(await failed).toBe('failed');
    expect(await db.query.notes.findMany()).toEqual([{ id: 1, body: 'second' }]);
    await app.close();
  });

  // The connections stay open, as when the network is gone or Postgres hangs.
  test.concurrent.for([
    { what: 'nothing comes through any more', newOnesToo: true },
    { what: 'only the connections that were there are silent', newOnesToo: false },
  ])('a query ends in time when $what', async ({ newOnesToo }, { expect }) => {
    const { app, db, way } = await openNew();
    const ask = () => db.$count(schema.notes);
    let goSilent = () => {};
    const silent = new Promise<void>((resolve) => {
      goSilent = resolve;
    });
    let begun = () => {};
    const inTransaction = new Promise<void>((resolve) => {
      begun = resolve;
    });
    const change = db.transaction(async (tx) => {
      await tx.execute(`set local statement_timeout = '1min'`);
      begun();
      await silent;
      await tx.insert(schema.notes).values({ body: 'lost' });
    });
    await Promise.all([ask(), inTransaction]);
    // Then the connection of `/health` is one of those that go silent.
    if (newOnesToo) await app.inject('/health');

    way.close(newOnesToo);
    goSilent();
    const since = performance.now();
    const ended = await Promise.allSettled([ask(), change]);
    const took = performance.now() - since;
    expect(took).toBeGreaterThan(3_900);
    // Beside the 2 seconds that a query can wait for a connection.
    expect(took).toBeLessThan(6_000);
    expect(ended.map(({ status }) => status)).toEqual(['rejected', 'rejected']);

    way.open();
    expect(await ask()).toBe(0);
    await app.close();
  });

  // A restore stops the project and then renames its database.
  test.concurrent.for([
    { path: '/slow', signal: 'SIGTERM', ends: 'at the limit of the query', code: 0 },
    { path: '/slower', signal: 'SIGTERM', ends: 'at the limit of the shutdown', code: 1 },
    { path: '/slower', signal: 'SIGKILL', ends: 'at once', code: null },
  ] as const)(
    'a server that is stopped with a query under way ends $ends and leaves no connection',
    async ({ path, signal, code }, { expect }) => {
      const { database, url } = await postgres.make();
      const { address, stop } = await startApp('database-app.ts', { DATABASE_URL: url });
      await fetch(`${address}/health`);
      const asked = fetch(`${address}${path}`).catch(() => {});
      await until(async () => (await sleepersIn(database)) === 1);

      const stopped = await stop(signal);
      expect(stopped.code).toBe(code);
      expect(stopped.seconds).toBeLessThan(10);
      await until(async () => (await postgres.connectionsTo(database)) === 0, 10);
      await postgres.ask(`alter database ${database} rename to ${database}_before`);
      await asked;
    },
  );

  const sleepersIn = async (database: string) =>
    Number(
      await postgres.ask(
        `select count(*) from pg_stat_activity where datname = '${database}' and query like '%pg_sleep(60)%' and state = 'active'`,
      ),
    );

  async function openNew() {
    const { database, url } = await postgres.make();
    await postgres.ask(
      'set role app; create table notes (id int generated always as identity primary key, body text not null)',
      database,
    );
    const way = await wayTo(url);
    // Read when the database is opened, so tests at the same time do not mix.
    process.env.DATABASE_URL = way.url;
    const app = create();
    const db = openDatabase(app, schema);
    delete process.env.DATABASE_URL;
    return { database, app, db, way };
  }
});

/** Passes everything on to the database, until it is closed. */
async function wayTo(url: string) {
  const { hostname, port } = new URL(url);
  const ways = new Set<object>();
  const silent = new Set<object>();
  let closed = false;
  const server = createTcpServer((app) => {
    const database = connect(Number(port), hostname);
    ways.add(app);
    if (closed) silent.add(app);
    app.on('data', (data) => silent.has(app) || database.write(data));
    database.on('data', (data) => silent.has(app) || app.write(data));
    app.on('error', () => {}).on('close', () => database.destroy());
    database.on('error', () => {}).on('close', () => silent.has(app) || app.destroy());
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  server.unref();
  const own = String((server.address() as AddressInfo).port);
  return {
    url: url.replace(`:${port}/`, `:${own}/`),
    close: (newOnesToo: boolean) => {
      for (const way of ways) silent.add(way);
      closed = newOnesToo;
    },
    open: () => {
      closed = false;
    },
  };
}

describe('without an answer', () => {
  afterEach(() => vi.unstubAllEnvs());

  test('/health is a 503 in time when nothing is found, or nothing is said', async () => {
    // Takes connections and never says anything.
    const silent = createTcpServer().listen(0, '127.0.0.1');
    await once(silent, 'listening');
    const { port } = silent.address() as AddressInfo;

    for (const host of ['database.invalid:5432', `127.0.0.1:${port}`]) {
      vi.stubEnv('DATABASE_URL', `postgres://app:secret@${host}/app`);
      vi.stubEnv('COMMIT', 'abc');
      const app = create();
      openDatabase(app, schema);
      await app.ready();
      const since = performance.now();
      const answers = await Promise.all([app.inject('/health'), app.inject('/health')]);

      expect(performance.now() - since).toBeLessThan(2_000);
      for (const answer of answers) {
        expect(answer.statusCode).toBe(503);
        expect(answer.headers['cache-control']).toBe('no-store');
        expect(answer.json()).toMatchObject({ commit: 'abc', deployNumber: null });
      }
      await app.close();
    }
    silent.close();
  });

  test('without an address the app can be made, and only asking the database fails', async () => {
    vi.stubEnv('DATABASE_URL', '');
    const app = create();
    const db = openDatabase(app, schema);
    app.register(async (api: Server) => {
      api.get('/api/name', async () => ({ name: api.deployment.name }));
    });

    expect((await app.inject('/api/name')).statusCode).toBe(200);
    expect((await app.inject('/health')).statusCode).toBe(503);
    await expect(db.query.notes.findMany()).rejects.toMatchObject({
      cause: { message: expect.stringContaining('there-is-no-DATABASE_URL') },
    });
    await app.close();
  });

  test('in an image it then does not start', () => {
    vi.stubEnv('DATABASE_URL', undefined);
    vi.stubEnv('NODE_ENV', 'production');

    expect(() => openDatabase(create(), schema)).toThrow('there is no DATABASE_URL');
  });

  test('a database is opened once, and where /health can see it', async () => {
    vi.stubEnv('DATABASE_URL', undefined);
    const twice = create();
    openDatabase(twice, schema);
    const late = create();
    late.register(async (api: Server) => {
      openDatabase(api, schema);
    });

    expect(() => openDatabase(twice, schema)).toThrow('already');
    await expect(late.ready()).rejects.toThrow('right after createServer');
  });
});

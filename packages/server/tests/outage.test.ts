import { beforeAll, expect, test } from 'vitest';
import { startPostgres, until } from './postgres.ts';
import { startApp } from './start-app.ts';

let postgres: Awaited<ReturnType<typeof startPostgres>>;
beforeAll(async () => {
  postgres = await startPostgres();
  return postgres.remove;
}, 180_000);

const GOOD = { status: 'ok', commit: 'abc', deployNumber: 3 };
const BAD = { ...GOOD, status: 'the database does not answer' };

async function startWithNotes() {
  const { database, url } = await postgres.make();
  await postgres.ask(
    `set role app; create table notes (id int generated always as identity primary key, body text not null);
     insert into notes (body) values ('first')`,
    database,
  );
  const app = await startApp('database-app.ts', { DATABASE_URL: url });
  const ask = async (path: string) => {
    const since = performance.now();
    const response = await fetch(`${app.address}${path}`);
    const body = await response.text();
    return { status: response.status, body, seconds: (performance.now() - since) / 1_000 };
  };
  return { ...app, ask };
}

test('the server goes on when its database stops, and is right again when that is back', async () => {
  const { ask, log } = await startWithNotes();
  const said = (text: string) => log.filter(({ msg }) => msg === text).length;
  const healthIs = (status: number) => async () => (await ask('/health')).status === status;
  expect(JSON.parse((await ask('/health')).body)).toEqual(GOOD);
  // One connection is with somebody, and then a second one waits in the pool.
  await ask('/take');
  expect(JSON.parse((await ask('/notes')).body)).toEqual([{ id: 1, body: 'first' }]);

  await postgres.stop();
  await until(healthIs(503));
  for (let time = 1; time <= 3; time += 1) {
    const { status, body, seconds } = await ask('/health');
    expect(status).toBe(503);
    expect(JSON.parse(body)).toEqual(BAD);
    expect(seconds).toBeLessThan(2);
  }
  expect((await ask('/notes')).status).toBe(500);
  expect(said('the database does not answer')).toBe(1);

  await postgres.start();
  await until(healthIs(200));
  expect(JSON.parse((await ask('/notes')).body)).toEqual([{ id: 1, body: 'first' }]);
  expect(said('the database answers again')).toBe(1);
  expect(said('started')).toBe(1);
});

test('a database that hangs gives a 503 in time', async () => {
  const { ask } = await startWithNotes();
  expect((await ask('/health')).status).toBe(200);

  await postgres.pause();
  try {
    // The first asks over the connection that is there, and the second needs a new one.
    for (let time = 1; time <= 2; time += 1) {
      const { status, seconds } = await ask('/health');
      expect(status).toBe(503);
      expect(seconds).toBeLessThan(2);
    }
  } finally {
    await postgres.unpause();
  }

  await until(async () => (await ask('/health')).status === 200);
});

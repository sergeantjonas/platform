import { expect, test } from 'vitest';
import { migrationLimits, needsOf, readNeeds, writeNeeds } from '../src/lib/needs.ts';

const app = { memory: 512, cpus: 1.5, database: true, secrets: ['API_KEY'] };
const label = (change: object, more: object = {}) =>
  JSON.stringify({ format: 1, containers: { app: { ...app, ...change } }, ...more });

test('the deployer reads what the build wrote', () => {
  const written = writeNeeds(needsOf({ app }));
  expect(JSON.parse(written)).toEqual({
    format: 1,
    containers: { app: { memory: 512, cpus: 1.5, database: true, secrets: ['API_KEY'] } },
    databaseMemory: 256,
  });
  expect(readNeeds(written, true).needs).toEqual({ containers: { app }, databaseMemory: 256 });

  const { needs } = readNeeds(writeNeeds(needsOf({ app: { ...app, database: false } })), false);
  expect(needs).toEqual({ containers: { app: { ...app, database: false } } });
});

test('an image without the label runs as it always did', () => {
  for (const database of [true, false]) {
    expect(readNeeds('', database).needs).toEqual({
      containers: { app: { memory: 256, cpus: 1, database, secrets: [] } },
    });
  }
});

test('several containers can be read, each with its own start', () => {
  const web = { start: 'node web.ts', memory: 512, cpus: 1, database: false, secrets: [] };
  const containers = { web, api: { ...app, start: 'node api.ts' } };
  const text = JSON.stringify({ format: 1, containers, databaseMemory: 1024 });
  expect(readNeeds(text, true).needs).toEqual({ containers, databaseMemory: 1024 });
  const written = readNeeds(writeNeeds(needsOf(containers, 1024)), true).needs;
  expect(written).toEqual({ containers, databaseMemory: 1024 });
});

test('a migration has the limits of the largest container with the database', () => {
  const web = { memory: 2048, cpus: 4, database: false, secrets: [] };
  const jobs = { ...app, memory: 1024, cpus: 2 };
  expect(migrationLimits(needsOf({ web, app, jobs }))).toEqual({ memory: 1024, cpus: 2 });
});

test.each([
  ['nonsense', 'is not JSON'],
  ['null', 'has format undefined, and this deployer reads format 1'],
  ['{ "format": 2 }', 'has format 2, and this deployer reads format 1'],
  ['{ "format": 1, "containers": {} }', 'names no container'],
  ['{ "format": 1, "containers": { "../app": {} } }', 'has the container "../app"'],
  ['{ "format": 1, "containers": { "app": 1 } }', 'has nothing for app'],
  [label({ memory: 2049 }), 'has 2049 MB of memory for app, where the most is 2048'],
  [label({ memory: '512m' }), 'has "512m" MB of memory for app'],
  [label({ cpus: 5 }), 'has 5 cores for app, where the most is 4'],
  [label({ cpus: 0 }), 'has 0 cores for app'],
  [label({ database: undefined }), 'has no word on the database for app'],
  [label({ secrets: ['../API_KEY'] }), 'has a wrong name of a secret for app'],
  [label({ secrets: ['DATABASE_URL'] }), 'has a wrong name of a secret for app'],
  [label({ secrets: 'API_KEY' }), 'has a wrong name of a secret for app'],
  [label({ start: ' ' }), 'has an empty start for app'],
  [label({}, { databaseMemory: '1g' }), 'has "1g" MB for the database'],
  [label({}, { databaseMemory: 128 }), 'has 128 MB for the database, where it can be 256 to 2048'],
  [
    label({}, { databaseMemory: 4096 }),
    'has 4096 MB for the database, where it can be 256 to 2048',
  ],
  [label({ signIn: true }), 'has the unknown field "signIn" for app'],
  [label({}, { signIn: true }), 'has the unknown field "signIn"'],
  [label({ database: false }), 'gives its database to no container'],
])('the label %s is refused', (text, fault) => {
  expect(readNeeds(text, true).fault).toContain(`its label gg.vyoh.run ${fault}`);
});

test('a database is not given to a project without one', () => {
  const memory = label({ database: false }, { databaseMemory: 256 });
  expect(readNeeds(memory, false).fault).toContain('has 256 MB for no database');
  expect(readNeeds(label({}), false).fault).toBe(
    'its label gg.vyoh.run gives a database to a project without one',
  );
});

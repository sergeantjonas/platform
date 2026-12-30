import schema from '@vyoh/platform/project.schema.json' with { type: 'json' };
import { expect, test } from 'vitest';
import { hasSeveral, parseSite } from '../src/lib/clone.ts';
import { parseProjectFile } from '../src/lib/project-file.ts';

const good = {
  $schema: './node_modules/@vyoh/platform/project.schema.json',
  name: 'hello',
  address: 'hello.vyoh.gg',
  audience: 'users',
};

test('a project file may have comments and a comma after the last field', () => {
  const file = `{
    "name": "hello", // folder, image and container
    "address": "hello.vyoh.gg",
    /* for a personal tool */ "audience": "me",
  }`;
  expect(parseProjectFile(file)).toEqual({
    name: 'hello',
    address: 'hello.vyoh.gg',
    audience: 'me',
  });
});

// It runs beside the deploy key, so it cannot use the library that reads the file.
test('a deploy reads the same name and address from it', () => {
  const files = [
    JSON.stringify(good),
    `{ // "name": "old", /* not the end
      "$schema": "https://example.com/a,}/*b*/\\"//c", /* "name": "older",
      */ "name": "hello", // folder, image and container
      "address": /**/ "hello.vyoh.gg",
      "audience": "me", // a personal tool, }
      /* the last one */
    }`.replaceAll('\n', '\r\n'),
  ];
  for (const file of files) {
    const { name, address } = parseProjectFile(file);
    expect(parseSite(file)).toEqual({ name, address });
  }
  for (const wrong of ['', '[]', 'null', '{ "name": "hello" }', '{ "name": "hello" "a": 1 }']) {
    expect(() => parseSite(wrong)).toThrow('platform.jsonc gives no name and address.');
  }
});

test('a wrong file fails with everything there is to fix', () => {
  const { address: _, ...rest } = good;
  const wrong = { ...rest, name: 'My project', adress: 'hello.vyoh.gg', audience: 'everyone' };
  expect(failureOf(wrong)).toBe(
    [
      'platform.jsonc has to be corrected:',
      '  "name" is "My project". It has to be made of a-z, 0-9 and single dashes, such as "hello".',
      '  "address" is missing. It has to be one name directly under vyoh.gg, or vyoh.gg itself, in lower case and without https:// or a path, such as "hello.vyoh.gg".',
      '  "audience" is "everyone". It has to be "users", or "me" for a personal tool.',
      '  "adress" is not a field. The fields are $schema, name, address, audience, database, databaseMemory, memory, cpus, secrets, containers, testParts, pageParts.',
    ].join('\n'),
  );
});

test.each([
  { name: 'hello-' },
  { name: '-hello' },
  { name: 'hello_check' },
  { name: '' },
  { name: 5 },
  { address: 'https://hello.vyoh.gg' },
  { address: 'hello.vyoh.gg/page' },
  { address: 'hello' },
  { address: 'www.hello.vyoh.gg' },
  { address: '.vyoh.gg' },
  { address: 'hellovyoh.gg' },
  { address: 'hello.example.com' },
  { database: true },
  { database: 'postgres-19' },
  { memory: '512m' },
  { memory: 63 },
  { memory: 2049 },
  { memory: 512.5 },
  { databaseMemory: 128 },
  { databaseMemory: 4096 },
  { cpus: 0 },
  { cpus: 5 },
  { testParts: 1 },
  { testParts: 2.5 },
  { testParts: 11 },
  { pageParts: 1 },
])('%o is refused', (change) => {
  const [field] = Object.keys(change);
  expect(failureOf({ ...good, ...change })).toContain(`\n  "${field}" is `);
});

test('a project can have the address vyoh.gg itself', () => {
  const file = { ...good, address: 'vyoh.gg' };
  expect(parseProjectFile(JSON.stringify(file))).toEqual(file);
});

test('a project can ask for more, and names its secrets', () => {
  const more = { memory: 512, cpus: 1.5, secrets: { API_KEY: 'example', KEY_2: '{"a":1}' } };
  expect(parseProjectFile(JSON.stringify({ ...good, ...more }))).toEqual({ ...good, ...more });
});

test('only a project with a database gives that its memory', () => {
  const file = { ...good, database: 'postgres-18', databaseMemory: 1024 };
  expect(parseProjectFile(JSON.stringify(file))).toEqual(file);
  expect(failureOf({ ...good, databaseMemory: 1024 })).toContain(
    '"databaseMemory" is there, and the project asks for no database.',
  );
});

// The value can be a real one, and the page of a run on GitHub shows this.
test.each([
  [{ secrets: { PORT: 'real-value' } }, 'has a mistake at "PORT"'],
  [{ secrets: { DATABASE_URL: 'real-value' } }, 'has a mistake at "DATABASE_URL"'],
  [{ secrets: { API_KEY: ['real-value'] } }, 'has a mistake at "API_KEY"'],
  [{ secrets: { API_KEY: '' } }, 'has a mistake at "API_KEY"'],
  [{ secrets: ['real-value'] }, 'has to be names in capitals, each with an example'],
  [{ secrets: { real4value: 'API_KEY' } }, 'has to be names in capitals, each with an example'],
])('%o is refused without a word on what is there', (change, reason) => {
  const failure = failureOf({ ...good, ...change });
  expect(failure).toContain(`\n  "secrets" ${reason}`);
  expect(failure).not.toMatch(/real.value/);
});

const several = {
  ...good,
  database: 'postgres-18',
  secrets: { API_KEY: 'example' },
  containers: {
    web: { start: 'node web.js', memory: 512 },
    api: { start: 'node api.js --port 3000', cpus: 3, database: true, secrets: ['API_KEY'] },
  },
};

test('a project can name its containers', () => {
  expect(parseProjectFile(JSON.stringify(several))).toEqual(several);
  expect(hasSeveral(`// two\n${JSON.stringify(several)}`)).toBe(true);
  expect(hasSeveral(JSON.stringify(good))).toBe(false);
});

const { web, api } = several.containers;
test.each([
  [{ memory: 512, cpus: 2 }, '"memory" is at the top, and has to be in each container'],
  [{ memory: 512, cpus: 2 }, '"cpus" is at the top, and has to be in each container'],
  [{ containers: { web: api } }, '"containers" is for two or more.'],
  [{ containers: { site: web, api } }, '"containers" has to have one called "web"'],
  [{ containers: { web, api, app: web } }, '"app" in "containers" needs another name'],
  [{ containers: { web, api, database: web } }, '"database" in "containers" needs another name'],
  [{ containers: { web, api, migration: web } }, '"migration" in "containers" needs another name'],
  [{ containers: { web, API: api } }, '"API" in "containers" has a mistake.'],
  [{ containers: { web, api: 'node api.js' } }, '"api" in "containers" has a mistake.'],
  [{ containers: [web, api] }, '"containers" is ['],
  [{ database: undefined }, '"api" in "containers" has a database, and the project asks for none.'],
  [
    { containers: { web, api: { ...api, database: undefined } } },
    '"database" is asked for, and no container has "database": true.',
  ],
  [{ secrets: { API_KEY: 'a', OTHER: 'b' } }, '"OTHER" is under "secrets", and no container names'],
  [{ secrets: undefined }, '"api" in "containers" names "API_KEY", which is not under "secrets"'],
  [{ containers: { web: {}, api } }, '"start" of "web" in "containers" is missing.'],
  [
    { containers: { web: { ...web, memory: 1 }, api } },
    '"memory" of "web" in "containers" is 1. It has to be a whole number of MB',
  ],
  [
    { containers: { web: { ...web, port: 1 }, api } },
    '"port" of "web" in "containers" is not a field. The fields are start, memory, cpus, database, secrets.',
  ],
])('%j is refused beside the other fields', (change, reason) => {
  expect(failureOf({ ...several, ...change })).toContain(`\n  ${reason}`);
});

test.each([
  ...['', ' ', 'node a.js; node b.js', 'node a.js && node b.js', 'node a.js > log'],
  ...['node $FILE', 'node `ls`', 'node a.js\nnode b.js'],
])('the command %j is refused', (start) => {
  const containers = { web: { ...web, start }, api };
  expect(failureOf({ ...several, containers })).toContain(
    '"start" of "web" in "containers" cannot be',
  );
});

test('mistakes in the containers show beside those of other fields', () => {
  const failure = failureOf({ ...several, audience: 'x', memory: 512, containers: { api } });
  expect(failure).toContain('\n  "audience" is "x".');
  expect(failure).toContain('\n  "memory" is at the top');
  expect(failure).toContain('\n  "containers" is for two or more.');
});

test('a value in the place of the name of a secret is not shown', () => {
  const containers = { web, api: { ...api, secrets: ['API_KEY=real-value'] } };
  const failure = failureOf({ ...several, containers });
  expect(failure).toContain('"secrets" of "api" in "containers" has to be a list of names');
  expect(failure).not.toContain('real-value');
  const start = { web: { start: 'KEY=real-value$ node web.js' }, api };
  expect(failureOf({ ...several, containers: start })).not.toContain('real-value');
  const secrets = { ...several.secrets, 'real-value': 'KEY' };
  expect(failureOf({ ...several, secrets })).not.toContain('real-value');
});

test('a file that cannot be read says on which line', () => {
  expect(() => parseProjectFile('{\n  "name": "hello"\n  "address": "hello.vyoh.gg"\n}')).toThrow(
    'platform.jsonc is not valid JSON with comments: CommaExpected on line 3.',
  );
  expect(() => parseProjectFile('')).toThrow('not valid JSON');
  expect(() => parseProjectFile('[]')).toThrow('one object, between { and }');
});

test('the editor gets the same rules', () => {
  expect(schema).toMatchObject({
    required: ['name', 'address', 'audience'],
    additionalProperties: false,
    allowTrailingCommas: true,
    properties: {
      name: { patternErrorMessage: expect.stringContaining('single dashes') },
      audience: { enum: ['users', 'me'] },
      database: { enum: ['postgres-18'] },
      memory: { type: 'integer', minimum: 64, maximum: 2048 },
      secrets: { propertyNames: { pattern: expect.stringContaining('DATABASE_URL') } },
      containers: { minProperties: 2, required: ['web'] },
    },
  });
});

function failureOf(file: object): string {
  try {
    parseProjectFile(JSON.stringify(file));
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('It was accepted.');
}

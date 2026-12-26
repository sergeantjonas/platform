import schema from '@vyoh/platform/project.schema.json' with { type: 'json' };
import { expect, test } from 'vitest';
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

test('a wrong file fails with everything there is to fix', () => {
  const { address: _, ...rest } = good;
  const wrong = { ...rest, name: 'My project', adress: 'hello.vyoh.gg', audience: 'everyone' };
  expect(failureOf(wrong)).toBe(
    [
      'platform.jsonc has to be corrected:',
      '  "name" is "My project". It has to be made of a-z, 0-9 and single dashes, such as "hello".',
      '  "address" is missing. It has to be one name directly under vyoh.gg, in lower case and without https:// or a path, such as "hello.vyoh.gg".',
      '  "audience" is "everyone". It has to be "users", or "me" for a personal tool.',
      '  "adress" is not a field. The fields are $schema, name, address, audience, database.',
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
  { address: 'hello.example.com' },
  { database: true },
  { database: 'postgres-19' },
])('%o is refused', (change) => {
  const [field] = Object.keys(change);
  expect(failureOf({ ...good, ...change })).toContain(`\n  "${field}" is `);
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

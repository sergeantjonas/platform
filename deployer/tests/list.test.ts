import { describe, expect, test } from 'vitest';
import { type Entry, parseDeploy, parseList } from '../src/list.ts';

const hello: Entry = {
  name: 'hello',
  address: 'hello.example.com',
  repo: 'Someone/hello-repo',
  port: 2100,
  audience: 'users',
};
const other: Entry = {
  name: 'other',
  address: 'o.example.com',
  repo: 'someone/o',
  port: 2101,
  audience: 'me',
};
const listOf = (...projects: unknown[]) => JSON.stringify({ projects });

describe("the server's list", () => {
  test('is read as it is', () => {
    expect(parseList(listOf(hello, other))).toEqual([hello, other]);
  });

  test.each([
    ['nothing', '', 'JSON'],
    ['no projects', '{}', 'no "projects"'],
    ['the same name twice', listOf(hello, { ...other, name: 'hello' }), 'the name hello twice'],
    ['the same port twice', listOf(hello, { ...other, port: 2100 }), 'the port 2100 twice'],
    ['the same repo twice', listOf(hello, { ...other, repo: 'someone/HELLO-repo' }), 'twice'],
    ['a port of something else', listOf({ ...hello, port: 5432 }), 'the port 5432 in entry 1'],
    ['a missing name', listOf(hello, { ...other, name: undefined }), 'the name "undefined"'],
    ['a wrong name', listOf({ ...hello, name: '../hello' }), 'the name "../hello"'],
    ['a wrong repo', listOf({ ...hello, repo: 'hello' }), 'the repo "hello"'],
    ['a missing audience', listOf({ ...hello, audience: undefined }), 'the audience "undefined"'],
    ['a wrong audience', listOf({ ...hello, audience: 'user' }), 'the audience "user" in entry 1'],
    ['an empty entry', listOf(null), 'in entry 1'],
  ])('with %s is refused', (_what, text, message) => {
    expect(() => parseList(text)).toThrow(message);
  });
});

describe("a project's deploy.json", () => {
  const digest = `sha256:${'a'.repeat(64)}`;
  const file = { format: 1, commit: 'b'.repeat(40), digest, deployNumber: 3, hold: null };
  const read = (changes: object) =>
    parseDeploy(JSON.stringify({ ...file, ...changes }), hello, 'ghcr.io');
  const version = {
    deployNumber: 3,
    commit: file.commit,
    image: `ghcr.io/someone/hello@${digest}`,
  };

  test("names only a digest, of the project's own image", () => {
    expect(read({})).toEqual(version);
    expect(read({ image: 'ghcr.io/other/other', name: 'other' })).toEqual(version);
  });

  test('is followed while it is on hold', () => {
    expect(read({ hold: { since: '2026-12-24T20:00:00.000Z' } })).toEqual(version);
  });

  test.each([
    ['another format', { format: 2 }, 'format is 2'],
    ['no hold', { hold: undefined }, 'its hold'],
    ['a hold without a time', { hold: true }, 'its hold'],
  ])('with %s is refused', (_what, changes, message) => {
    expect(() => read(changes)).toThrow(message);
  });
});

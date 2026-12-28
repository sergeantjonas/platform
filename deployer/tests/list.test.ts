import { describe, expect, test } from 'vitest';
import { type Entry, listFor, parseDeploy, parseList } from '../src/list.ts';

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
/** On the second server, with a port for each of its two containers. */
const both = {
  name: 'both',
  address: 'example.com',
  repo: 'someone/both',
  server: 'vyoh-argus',
  ports: { api: 2103, web: 2102 },
  audience: 'users',
};
const listOf = (...projects: unknown[]) => JSON.stringify({ projects });

describe('the list of projects', () => {
  test('is read as it is', () => {
    expect(parseList(listOf(hello, other))).toEqual([hello, other]);
  });

  test('has the projects of every server, and a port for each container', () => {
    const list = listOf(hello, both, { ...other, server: 'vyoh' });
    // The address leads to the container that is called `web`.
    expect(parseList(list)).toMatchObject([hello, { ...both, port: 2102 }, other]);
    // What nginx reads on each server, as it was written.
    expect(JSON.parse(listFor('vyoh-argus', list))).toEqual({ projects: [both] });
    expect(JSON.parse(listFor('vyoh', list)).projects).toMatchObject([hello, other]);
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
    ['a name on both servers', listOf(hello, { ...both, name: 'hello' }), 'the name hello twice'],
    [
      'an address on both servers',
      listOf(hello, { ...both, address: hello.address }),
      'the address hello.example.com twice',
    ],
    ['a port that another project has', listOf({ ...hello, port: 2103 }, both), '2103 twice'],
    [
      'one port for two containers',
      listOf({ ...both, ports: { web: 2102, api: 2102 } }),
      'the port 2102 twice',
    ],
    ['an unknown server', listOf({ ...hello, server: 'vyoh-argos' }), 'the server "vyoh-argos"'],
    ['an unknown field', listOf({ ...hello, servers: 'vyoh' }), 'the unknown field "servers"'],
    ['a port and ports', listOf({ ...both, port: 2100 }), 'both "port" and "ports"'],
    ['no port for the address', listOf({ ...both, ports: { api: 2103 } }), 'no port for "web"'],
    ['ports without names', listOf({ ...both, ports: 2102 }), 'no port for "web"'],
    [
      'a port of something else among them',
      listOf({ ...both, ports: { web: 2102, api: 22 } }),
      'the port 22 in entry 1',
    ],
    [
      'a port that is a text',
      listOf({ ...both, ports: { web: '2102' } }),
      'the port 2102 in entry 1',
    ],
    [
      'a wrong name of a container',
      listOf({ ...both, ports: { web: 2102, 'api {': 2103 } }),
      'the container "api {"',
    ],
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
    expect(read({})).toEqual({ version, hold: null });
    expect(read({ image: 'ghcr.io/other/other', name: 'other' })).toEqual({ version, hold: null });
  });

  test('is followed while it is on hold', () => {
    const hold = { since: '2026-12-24T20:00:00.000Z' };
    expect(read({ hold })).toEqual({ version, hold });
  });

  test.each([
    ['another format', { format: 2 }, 'format is 2'],
    ['no hold', { hold: undefined }, 'its hold'],
    ['a hold without a time', { hold: true }, 'its hold'],
  ])('with %s is refused', (_what, changes, message) => {
    expect(() => read(changes)).toThrow(message);
  });
});

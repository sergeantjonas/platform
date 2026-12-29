import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';

const CLI = join(import.meta.dirname, '../dist/cli.js');
const project = mkdtempSync(join(tmpdir(), 'cli-'));
afterAll(() => rmSync(project, { recursive: true }));

function platform(...args: string[]) {
  const { status, stderr } = spawnSync(process.execPath, [CLI, ...args], {
    cwd: project,
    encoding: 'utf8',
  });
  return { status, stderr };
}

test('a command it does not know ends with the ones there are', () => {
  for (const args of [[], ['lauch'], ['toString']]) {
    expect(platform(...args)).toEqual({
      status: 2,
      stderr: expect.stringContaining('pnpm platform deploy --release'),
    });
  }
  expect(platform('verify', 'pages')).toEqual({
    status: 2,
    stderr: expect.stringContaining('No check is called pages. There are: setup, format, types,'),
  });
});

test.each([
  [['push', 'now'], 'Give nothing, or --unchecked'],
  [['deploy', 'main'], 'Give nothing, --release, or the hash of a commit.'],
  [['deploy', '--anyway'], 'Give nothing, --release, or the hash of a commit.'],
  [['deploy', '--release', '--anyway'], 'Only after a commit there can be --anyway.'],
  [['launch', 'now'], 'Give it nothing, or --server and the name of a server'],
  [['launch', '--server'], 'Give it nothing, or --server and the name of a server'],
  [['launch', '--server', 'argus'], 'There is no server "argus". There are: vyoh, vyoh-argus.'],
  [['update', '0.4.0'], 'update takes nothing'],
  [['contract', 'take'], 'Give nothing, to write contract.json from the routes, or `take'],
  [['dev', 'now'], 'dev takes nothing'],
  [['secret'], 'Give the name of one secret, and not its value'],
  [['secret', 'API_KEY', 'made-up'], 'Give the name of one secret, and not its value'],
  [['compress'], 'Give the folder to compress'],
  [['backup'], 'Give `restore` and the name of a project'],
  [['backup', 'restore'], 'Give `restore` and the name of a project'],
  [['backup', 'restore', 'My project'], 'Give `restore` and the name of a project'],
  [['backup', 'drill', 'notes', 'now'], 'Give `restore` and the name of a project'],
])('platform %j is refused', (args, reason) => {
  expect(platform(...args)).toEqual({ status: 2, stderr: expect.stringContaining(reason) });
});

test('dev gives the scripts of the project a port and its examples, unless the terminal has them', ({
  onTestFinished,
}) => {
  const folder = mkdtempSync(join(tmpdir(), 'dev-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const secrets = { API_KEY: 'an example', OTHER_KEY: 'another' };
  const file = { name: 'hello', address: 'hello.vyoh.gg', audience: 'users', secrets };
  writeFileSync(join(folder, 'platform.jsonc'), JSON.stringify(file));
  // Stands in for the pnpm that runs them.
  const pnpm = '#!/bin/sh\necho "$PORT $*, $API_KEY, $OTHER_KEY, $EXAMPLE_SECRETS"\n';
  writeFileSync(join(folder, 'pnpm'), pnpm, { mode: 0o755 });
  const dev = (own: NodeJS.ProcessEnv) =>
    spawnSync(process.execPath, [CLI, 'dev'], {
      cwd: folder,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${folder}:${process.env.PATH}`, PORT: undefined, ...own },
    }).stdout;
  expect(dev({})).toMatch(/^[1-9]\d{3,4} run \/\^dev:\/, an example, another, true\n$/);
  expect(dev({ PORT: '3000', API_KEY: 'real', EXAMPLE_SECRETS: 'false' })).toBe(
    '3000 run /^dev:/, real, another, false\n',
  );
});

test('verify fails on a wrong project file before it checks anything', () => {
  expect(platform('verify')).toEqual({
    status: 1,
    stderr: '\n✗ platform.jsonc is missing. Run this in the root of a project.\n',
  });

  writeFileSync(join(project, 'platform.jsonc'), '{ "name": "hello", "audience": "users" }');
  expect(platform('verify')).toEqual({
    status: 1,
    stderr: expect.stringContaining(
      '"address" is missing. It has to be one name directly under vyoh.gg',
    ),
  });
});

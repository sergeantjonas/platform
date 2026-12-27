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
  [['push', 'now'], 'push takes nothing'],
  [['deploy', 'main'], 'Give nothing, --release, or the hash of a commit.'],
  [['deploy', '--anyway'], 'Give nothing, --release, or the hash of a commit.'],
  [['deploy', '--release', '--anyway'], 'Only after a commit there can be --anyway.'],
  [['launch', 'now'], 'launch takes nothing'],
  [['update', '0.4.0'], 'update takes nothing'],
  [['dev', 'now'], 'dev takes nothing'],
  [['compress'], 'Give the folder to compress'],
  [['backup'], 'Give `restore` and the name of a project'],
  [['backup', 'restore'], 'Give `restore` and the name of a project'],
  [['backup', 'restore', 'My project'], 'Give `restore` and the name of a project'],
  [['backup', 'drill', 'notes', 'now'], 'Give `restore` and the name of a project'],
])('platform %j is refused', (args, reason) => {
  expect(platform(...args)).toEqual({ status: 2, stderr: expect.stringContaining(reason) });
});

test('dev gives a free port to the scripts of the project, or the one that is chosen', () => {
  // Stands in for the pnpm that runs them.
  writeFileSync(join(project, 'pnpm'), '#!/bin/sh\necho "$PORT $*"\n', { mode: 0o755 });
  const dev = (PORT: string | undefined) =>
    spawnSync(process.execPath, [CLI, 'dev'], {
      cwd: project,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${project}:${process.env.PATH}`, PORT },
    }).stdout;
  expect(dev(undefined)).toMatch(/^[1-9]\d{3,4} run \/\^dev:\/\n$/);
  expect(dev('3000')).toBe('3000 run /^dev:/\n');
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

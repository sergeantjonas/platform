import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';

const CLI = join(import.meta.dirname, '../src/cli.ts');
const folder = mkdtempSync(join(tmpdir(), 'cli-'));
afterAll(() => rmSync(folder, { recursive: true }));

const REPO = join(import.meta.dirname, '../../..');
const answers = ['--name', 'hello', '--description', 'Says hello.', '--audience', 'me'];
const NAME = { 'user.name': 'test' };
const EMAIL = { 'user.email': 'test@example.com' };

/** Runs the command as a script does, without a terminal, with only these settings for git. */
function create(settings: Record<string, string>, ...args: string[]) {
  const list = Object.entries({ 'user.useConfigOnly': 'true', ...settings });
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], {
    cwd: folder,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_EMAIL: undefined,
      GIT_COMMITTER_EMAIL: undefined,
      GIT_COMMITTER_NAME: undefined,
      EMAIL: undefined,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_COUNT: `${list.length}`,
      ...Object.fromEntries(
        list.flatMap(([key, value], index) => [
          [`GIT_CONFIG_KEY_${index}`, key],
          [`GIT_CONFIG_VALUE_${index}`, value],
        ]),
      ),
    },
  });
  expect(readdirSync(folder)).toEqual([]);
  return { status, said: `${stdout}${stderr}` };
}

test('without a terminal, what is missing is named before anything else is checked', () => {
  const { status, said } = create(NAME, '--name', 'hello', '--packages', 'nowhere');
  expect(status).toBe(2);
  expect(said).toContain('"description" is missing.');
  expect(said).toContain('"email" is missing.');
  expect(said).toContain('--help');
});

test('what the project needs is checked before it is made', () => {
  const { status, said } = create({ ...NAME, ...EMAIL }, ...answers, '--packages', 'nowhere');
  expect(status).toBe(1);
  expect(said).toContain('nowhere is not a checkout of the platform repo');
});

test('a mail address does not make up for a name', () => {
  const { status, said } = create(EMAIL, ...answers, '--packages', REPO);
  expect(status).toBe(1);
  expect(said).toContain('git does not know your name');
});

test('--help says how it works, also beside a wrong answer', () => {
  const { status, said } = create({}, '--help', '--name', 'My list');
  expect(status).toBe(0);
  expect(said).toContain('--audience');
});

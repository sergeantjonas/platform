import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';

const CLI = join(import.meta.dirname, '../src/cli.ts');
const folder = mkdtempSync(join(tmpdir(), 'cli-'));
afterAll(() => rmSync(folder, { recursive: true }));

/** Runs the command as a script does, without a terminal. */
function create(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], {
    cwd: folder,
    encoding: 'utf8',
  });
  expect(readdirSync(folder)).toEqual([]);
  return { status, said: `${stdout}${stderr}` };
}

test('without a terminal, what is missing is named before anything else is checked', () => {
  const { status, said } = create('--name', 'hello', '--packages', 'nowhere');
  expect(status).toBe(2);
  expect(said).toContain('"description" is missing.');
  expect(said).toContain('--help');
});

test('what the project needs is checked before it is made', () => {
  const answers = ['--name', 'hello', '--description', 'Says hello.', '--audience', 'me'];
  const { status, said } = create(...answers, '--packages', 'nowhere');
  expect(status).toBe(1);
  expect(said).toContain('nowhere is not a checkout of the platform repo');
});

test('--help says how it works, also beside a wrong answer', () => {
  const { status, said } = create('--help', '--name', 'My list');
  expect(status).toBe(0);
  expect(said).toContain('--audience');
});

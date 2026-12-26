import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

const PACKAGE = join(import.meta.dirname, '..');
const TOOLS = join(PACKAGE, '../../node_modules/.bin');

let project: string;
beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'settings-'));
  mkdirSync(join(project, 'node_modules/@vyoh'), { recursive: true });
  symlinkSync(PACKAGE, join(project, 'node_modules/@vyoh/platform'));
});
afterEach(() => rmSync(project, { recursive: true }));

test('a project gets the settings of TypeScript by name', () => {
  for (const part of ['server', 'web', 'tools']) {
    const config = `tsconfig.${part}.json`;
    write(config, `{ "extends": "@vyoh/platform/tsconfig/${part}", "files": ["src/index.ts"] }`);
    const { stdout } = run('tsc', '--project', config, '--showConfig');
    expect(JSON.parse(stdout).compilerOptions).toMatchObject({
      noUncheckedIndexedAccess: true,
      moduleResolution: part === 'web' ? 'bundler' : 'nodenext',
    });
  }
});

test('a project gets the settings of Biome by name, and what a command wrote is left alone', () => {
  run('git', 'init', '--quiet');
  write('.gitignore', 'node_modules\n');
  // With a list of its own, which is added to the shared one.
  const own = '{ "includes": ["!generated"] }';
  write('biome.json', `{\n  "extends": ["@vyoh/platform/biome"],\n  "files": ${own}\n}\n`);
  write('contract.json', '{"written":"by a command"}');
  mkdirSync(join(project, 'src/server/db/migrations/1_start'), { recursive: true });
  write('src/server/db/migrations/1_start/snapshot.json', '{"written":"by drizzle-kit"}');
  write('index.ts', "export const quotes = 'single';\n");
  expect(run('biome', 'ci')).toMatchObject({ status: 0 });

  write('index.ts', 'export const quotes = "double";\n');
  expect(run('biome', 'ci')).toMatchObject({ status: 1 });
});

function write(file: string, text: string): void {
  writeFileSync(join(project, file), text);
}

function run(command: string, ...args: string[]) {
  const env = { ...process.env, PATH: `${TOOLS}:${process.env.PATH}` };
  return spawnSync(command, args, { cwd: project, encoding: 'utf8', env });
}

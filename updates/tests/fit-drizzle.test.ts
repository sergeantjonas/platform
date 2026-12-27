import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

const SCRIPT = join(import.meta.dirname, '../fit-drizzle.ts');
const { packageManager } = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8'),
);

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'fit-drizzle-'));
});
afterEach(() => rmSync(folder, { recursive: true }));

function write(file: string, content: string | object) {
  mkdirSync(dirname(join(folder, file)), { recursive: true });
  const text = typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`;
  writeFileSync(join(folder, file), text);
}
const read = (file: string) => readFileSync(join(folder, file), 'utf8');
const fit = () => execFileSync(process.execPath, [SCRIPT], { cwd: folder, encoding: 'utf8' });

// This version asks for rc.6, and npm never changes a version.
const SERVER = { '@vyoh/server': '0.4.0' };

test('every package.json and the lockfile get the Drizzle of our server', () => {
  write('platform.jsonc', '{\n  "name": "a", // its name\n  "database": "postgres-18"\n}\n');
  write(
    'pnpm-workspace.yaml',
    'packages: ["packages/*"]\nminimumReleaseAgeExclude: ["@vyoh/*"]\nautoInstallPeers: false\n',
  );
  const root = { name: 'a', packageManager, devDependencies: { 'drizzle-kit': '1.0.0-rc.5' } };
  write('package.json', root);
  const api = {
    name: 'api',
    dependencies: { ...SERVER, 'drizzle-orm': '1.0.0-rc.5', pg: '8.23.1' },
  };
  write('packages/api/package.json', api);
  fit();

  expect(JSON.parse(read('package.json'))).toEqual({
    ...root,
    devDependencies: { 'drizzle-kit': '1.0.0-rc.6' },
  });
  expect(JSON.parse(read('packages/api/package.json'))).toEqual({
    ...api,
    dependencies: { ...api.dependencies, 'drizzle-orm': '1.0.0-rc.6' },
  });
  const lockfile = read('pnpm-lock.yaml');
  expect(lockfile).toMatch(/^ {2}drizzle-orm@1\.0\.0-rc\.6:/m);
  expect(lockfile).toMatch(/^ {2}drizzle-kit@1\.0\.0-rc\.6:/m);
});

test('a project without our database keeps the Drizzle that it chose', () => {
  write('platform.jsonc', '{\n  "name": "a"\n  // "database": "postgres-18"\n}\n');
  const manifest = { name: 'a', dependencies: { ...SERVER, 'drizzle-orm': '0.45.4' } };
  write('package.json', manifest);
  fit();
  expect(JSON.parse(read('package.json'))).toEqual(manifest);
});

test('a repo that is not on the platform yet keeps the Drizzle that it chose', () => {
  const manifest = {
    name: 'a',
    dependencies: { ...SERVER, 'drizzle-orm': '0.45.4' },
    devDependencies: { '@vyoh/platform': '0.4.0', 'drizzle-kit': '0.31.10' },
  };
  write('package.json', manifest);
  fit();
  expect(JSON.parse(read('package.json'))).toEqual(manifest);
});

test('a version that it cannot change is an error', () => {
  write('platform.jsonc', '{\n  "database": "postgres-18"\n}\n');
  const dependencies = { ...SERVER, 'drizzle-orm': '1.0.0-rc.5' };
  write('package.json', JSON.stringify({ dependencies }));
  expect(fit).toThrow('package.json names Drizzle in a way that this cannot change');
});

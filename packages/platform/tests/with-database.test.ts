import { execFileSync } from 'node:child_process';
import { beforeAll, expect, test, vi } from 'vitest';
import { DATABASE, DATABASE_LABEL } from '../src/lib/database.ts';
import { newDatabaseProject } from './database-project.ts';

const NAME = `platform-test-${process.pid}`;
const MINUTES = 60_000;

let project: ReturnType<typeof newDatabaseProject>;
beforeAll(() => {
  project = newDatabaseProject(NAME);
  return project.removeAll;
}, 5 * MINUTES);

test('a project with a database passes every check in a fresh clone', {
  timeout: 10 * MINUTES,
}, () => {
  const clone = project.clone();

  const { status, output } = clone.pnpm('verify');

  expect(status, output).toBe(0);
  expect(output).toContain('The migration makes the tables that src/server/db/schema.ts describes');
  expect(output).toContain('Running src/server/migrate.ts from the image on an empty database');
  expect(output).toContain('a note is kept');
  const format = `{{index .Config.Labels "${DATABASE_LABEL}"}}`;
  const image = `${NAME}:${clone.head()}`;
  expect(docker('image', 'inspect', '--format', format, image)).toBe(DATABASE);
  expect(leftBehind()).toEqual([]);
});

test('an image without migrations fails before it starts', { timeout: 5 * MINUTES }, () => {
  project.remove('src/server/db/migrations');
  project.commit();

  const { status, output } = project.pnpm('verify', 'build', 'page');

  expect(status, output).toBe(1);
  expect(output).toContain("scandir '/app/src/server/db/migrations'");
  expect(output).toContain('src/server/migrate.ts ended with exit code 1');
  expect(leftBehind()).toEqual([]);
});

test('Ctrl+C in a migration that never ends leaves nothing behind', {
  timeout: 5 * MINUTES,
}, async () => {
  project.write('src/server/migrate.ts', 'setInterval(() => {}, 1_000);\n');
  project.commit();

  const verify = project.start('pnpm', ['verify', 'build', 'page']);
  const isMigrating = () => expect(leftBehind().join()).toContain('migration');
  await vi.waitFor(isMigrating, { timeout: 2 * MINUTES, interval: 200 });
  await verify.signal('SIGINT');

  await vi.waitFor(() => expect(leftBehind()).toEqual([]), { timeout: 20_000, interval: 200 });
});

/** What the image test started, by the name that Compose gives it. */
function leftBehind(): string[] {
  const named = ['--filter', `name=${NAME}-verify`, '--format', '{{.Names}}'];
  const containers = docker('ps', '--all', ...named);
  const volumes = docker('volume', 'ls', ...named.slice(0, 2), '--format', '{{.Name}}');
  const networks = docker('network', 'ls', ...named.slice(0, 2), '--format', '{{.Name}}');
  return [containers, volumes, networks].join('\n').split('\n').filter(Boolean);
}

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

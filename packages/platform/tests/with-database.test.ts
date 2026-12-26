import { execFileSync } from 'node:child_process';
import { beforeAll, expect, test, vi } from 'vitest';
import { freePort } from '../src/dev.ts';
import { DATABASE, DATABASE_LABEL } from '../src/lib/database.ts';
import { newDatabaseProject } from './database-project.ts';

const NAME = `platform-test-${process.pid}`;
const MINUTES = 60_000;

// `try.ts` of @vyoh/create runs every check of a project with a database. Here is
// what that does not see: `pnpm dev`, and the ways in which its image fails.
let project: ReturnType<typeof newDatabaseProject>;
beforeAll(() => {
  project = newDatabaseProject(NAME);
  return project.removeAll;
}, 5 * MINUTES);

test('every run of `pnpm dev` has a server and a page of its own', {
  timeout: 2 * MINUTES,
}, async () => {
  const chosen = String(await freePort());
  const start = (COMMIT: string, env = {}) => ({
    COMMIT,
    ...project.start('pnpm', ['dev'], { COMMIT, ...env }),
  });
  const runs = [start('one'), start('two'), start('three', { PORT: chosen })];
  try {
    for (const { COMMIT, output } of runs) {
      await vi.waitFor(
        async () => {
          const [, page] = /Local: +(http:\S+)/.exec(output()) ?? [];
          expect(page, output()).toBeDefined();
          const answer = await (await fetch(`${page}api/hello`)).json();
          expect(answer, output()).toMatchObject({ commit: COMMIT });
        },
        { timeout: 30_000, interval: 200 },
      );
    }
    expect(runs[2]?.output()).toContain(`listening at http://127.0.0.1:${chosen}`);
  } finally {
    await Promise.all(runs.map((run) => run.signal('SIGINT')));
    project.pnpm('platform', 'database', 'reset');
  }
});

test('an image without migrations fails before it starts', { timeout: 5 * MINUTES }, () => {
  project.remove('src/server/db/migrations');
  project.commit();

  const { status, output } = project.pnpm('verify', 'build', 'page');

  expect(status, output).toBe(1);
  expect(output).toContain("scandir '/app/src/server/db/migrations'");
  expect(output).toContain('src/server/migrate.ts ended with exit code 1');
  const label = `{{index .Config.Labels "${DATABASE_LABEL}"}}`;
  const image = `${NAME}:${project.head()}`;
  expect(docker('image', 'inspect', '--format', label, image)).toBe(DATABASE);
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

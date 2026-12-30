import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, test, vi } from 'vitest';
import { DATABASE, DATABASE_LABEL } from '../src/lib/database.ts';
import { NEEDS_LABEL } from '../src/lib/needs.ts';
import { newDatabaseProject } from './database-project.ts';

const NAME = `platform-test-${process.pid}`;
const MINUTES = 60_000;

// `try.ts` of @vyoh/create runs every check of a project with a database. Here is
// what that does not see: `platform update`, `pnpm dev`, and the ways in which its
// image fails.
let project: ReturnType<typeof newDatabaseProject>;
beforeAll(() => {
  project = newDatabaseProject(NAME);
  return project.removeAll;
}, 5 * MINUTES);

test('`platform update` makes a project fit again', { timeout: 3 * MINUTES }, () => {
  const change = (file: string, from: string | RegExp, to: string) => {
    const text = readFileSync(join(project.folder, file), 'utf8');
    expect(text).toMatch(from);
    project.write(file, text.replaceAll(from, to));
  };
  const check = () => project.pnpm('verify', 'setup', 'contract');
  const update = () => {
    const { status, output } = project.pnpm('platform', 'update');
    expect(status, output).toBe(0);
    expect(check()).toMatchObject({ status: 0 });
    // The lockfile too is what it was.
    expect(project.git('status', '--porcelain')).toBe('');
  };

  change('.github/workflows/pipeline.yml', 'timeout-minutes: 20', 'timeout-minutes: 30');
  const pipeline = check();
  expect(pipeline.status, pipeline.output).toBe(1);
  expect(pipeline.output).toMatch(/pipeline\.yml is not the one.*Run `pnpm platform update`/s);
  expect(pipeline.output).not.toContain('drizzle');
  update();

  change('package.json', /("drizzle-(orm|kit)": )"[^"]+"/g, '$1"1.0.0-rc.5"');
  change('contract.json', '"version": "1"', '"version": "0"');
  project.must('pnpm', 'install', '--no-frozen-lockfile');
  const drizzle = check();
  expect(drizzle.status, drizzle.output).toBe(1);
  expect(drizzle.output).toMatch(/drizzle-orm is 1\.0\.0-rc\.5.*drizzle-kit is 1\.0\.0-rc\.5/s);
  expect(drizzle.output).not.toContain('pipeline.yml is');
  expect(project.git('status', '--porcelain')).toContain('pnpm-lock.yaml');

  // As with a schema.ts that the new Drizzle cannot read.
  project.write('src/server/app.ts', "throw new Error('This does not load.');\n");
  const halfway = project.pnpm('platform', 'update');
  expect(halfway.status, halfway.output).toBe(1);
  expect(halfway.output).toMatch(/drizzle-orm: from 1\.0\.0-rc\.5 to.*only contract\.json is not/s);
  project.git('checkout', '--', 'src/server/app.ts');
  expect(project.git('status', '--porcelain')).toBe('M contract.json');
  update();
});

test('two projects can run `pnpm dev` at once', { timeout: 3 * MINUTES }, async () => {
  // The same project in another folder, because Vite allows one server for each.
  // Both use its one database.
  const other = project.clone();
  const runs = [
    { commit: 'one', ...project.start('pnpm', ['dev'], { COMMIT: 'one' }) },
    { commit: 'two', ...other.start('pnpm', ['dev'], { COMMIT: 'two' }) },
  ];
  try {
    for (const { commit, output } of runs) {
      await vi.waitFor(
        async () => {
          const [, page] = /Local: +(http:\S+)/.exec(output()) ?? [];
          expect(page, output()).toBeDefined();
          const answer = await (await fetch(`${page}api/hello`)).json();
          expect(answer, output()).toMatchObject({ commit });
        },
        { timeout: 30_000, interval: 200 },
      );
    }
  } finally {
    await Promise.all(runs.map((run) => run.signal('SIGINT')));
    project.pnpm('platform', 'database', 'reset');
  }
});

// Compose would fill in what comes after a dollar.
const EXAMPLE = 'a "made-up" key with $HOME';

test('a project with secrets is tested with its examples, and its migration without', {
  timeout: 5 * MINUTES,
}, () => {
  const file = readFileSync(join(project.folder, 'platform.jsonc'), 'utf8');
  const more = {
    ...{ memory: 320, cpus: 1.5, databaseMemory: 512 },
    secrets: { API_KEY: EXAMPLE },
  };
  project.write('platform.jsonc', file.replace('{', `{ ${JSON.stringify(more).slice(1, -1)},`));
  // The template asks for nothing of this, so the parts that look at it are added.
  const app = readFileSync(join(project.folder, 'src/server/app.ts'), 'utf8');
  const needsIt = `if (process.env.API_KEY !== ${JSON.stringify(EXAMPLE)}) throw new Error('no key');`;
  project.write('src/server/app.ts', `${app}\n${needsIt}\n`);
  const migration = readFileSync(join(project.folder, 'src/server/migrate.ts'), 'utf8');
  const hasNone = `if (process.env.NODE_ENV === 'production' && process.env.API_KEY) throw new Error('a key');`;
  project.write('src/server/migrate.ts', `${hasNone}\n${migration}`);
  project.write(
    'tests/api.test.ts',
    `import { expect, test } from 'vitest';
import { buildApp } from '../src/server/app.ts';
test('the app knows that its secrets are examples', async () => {
  const app = buildApp({ logger: false });
  await app.ready();
  expect(app.deployment.hasExampleSecrets).toBe(true);
  await app.close();
});
`,
  );
  project.remove('tests/notes.spec.ts');
  project.remove('tests/page.spec.ts');
  // No test that is left opens a page, so the browsers are only asked for.
  const settings = readFileSync(join(project.folder, 'playwright.config.ts'), 'utf8');
  project.write('playwright.config.ts', settings.replace('iPhone 15', 'Desktop Firefox'));
  project.commit();

  const { status, output } = project.verify('contract', 'api', 'build', 'page');

  expect(status, output).toBe(0);
  expect(output).toContain('playwright install --only-shell firefox chromium');
  expect(output).toMatch(/Memory in use after the tests: \d+ MB of 320 MB/);
  expect(output).not.toContain('made-up');
  const label = `{{index .Config.Labels "${NEEDS_LABEL}"}}`;
  const image = `${NAME}:${project.head()}`;
  expect(JSON.parse(docker('image', 'inspect', '--format', label, image))).toEqual({
    format: 1,
    containers: { app: { memory: 320, cpus: 1.5, database: true, secrets: ['API_KEY'] } },
    databaseMemory: 512,
  });
  project.git('reset', '--quiet', '--hard', 'HEAD~1');
});

test('an image without migrations fails before it starts', { timeout: 5 * MINUTES }, () => {
  project.remove('src/server/db/migrations');
  project.commit();

  const { status, output } = project.verify('build', 'page');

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

  project.leaveOutBrowsers();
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

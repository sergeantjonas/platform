import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, beforeEach, expect, test } from 'vitest';
import { newSeveralProject } from './several-project.ts';

const NAME = `platform-test-${process.pid}-several`;
const MINUTES = 60_000;

let project: ReturnType<typeof newSeveralProject>;
let first: string;
beforeAll(() => {
  project = newSeveralProject(NAME);
  first = project.head();
  return project.removeAll;
}, MINUTES);
beforeEach(() => {
  project.git('reset', '--quiet', '--hard', first);
  project.git('clean', '--quiet', '--force', '-d');
});
const verify = (...checks: string[]) => project.run('platform', 'verify', ...checks);
/** Of a version in which this file of the project is another one. */
const verifyWith = (file: string, text: string) => {
  project.write(file, text);
  project.commit();
  return verify('build', 'page');
};

test('each container gets only what it names', { timeout: 3 * MINUTES }, () => {
  const { status, output } = verify('build', 'page');

  expect(status, output).toBe(0);
  // It is told that the secrets are examples, also when it has none itself.
  expect(output).toContain('web sees {"variables":["EXAMPLE_SECRETS"],"database":"ENOTFOUND"}');
  const api = '{"variables":["API_KEY","DATABASE_URL","EXAMPLE_SECRETS"],"database":"reached"}';
  expect(output).toContain(`api sees ${api}`);
  expect(output).toContain(`web hears from api ${api}`);
  expect(output).toContain('inside api: an example with $HOME');
  expect(output).toMatch(/Memory in use by web after the tests: \d+ MB of 128 MB/);
  expect(output).toMatch(/Memory in use by api after the tests: \d+ MB of 256 MB/);

  const image = `${NAME}:${project.head()}`;
  const labels = JSON.parse(
    project.must('docker', 'image', 'inspect', '--format', '{{json .Config.Labels}}', image),
  );
  // The project's own Dockerfile has none of these.
  expect(labels).toMatchObject({
    'org.opencontainers.image.revision': project.head(),
    'gg.vyoh.database': 'postgres-18',
  });
  expect(JSON.parse(labels['gg.vyoh.run'])).toEqual({
    format: 1,
    containers: {
      web: { start: 'node apps/web/main.js', memory: 128, cpus: 1, database: false, secrets: [] },
      api: {
        start: 'node apps/api/main.js "two words"',
        ...{ memory: 256, cpus: 1, database: true, secrets: ['API_KEY'] },
      },
    },
    databaseMemory: 256,
  });
});

const SERVE = "import { serve } from '../../serve.js';\n";

test('it fails when one does not turn healthy', { timeout: 3 * MINUTES }, () => {
  const { status, output } = verifyWith('apps/api/main.js', 'setInterval(() => {}, 1000);\n');
  expect(status, output).toBe(1);
  expect(output).toContain('The container api did not turn healthy within 30 seconds.');
});

test('it fails when one stops while starting', { timeout: 3 * MINUTES }, () => {
  const { status, output } = verifyWith('apps/api/main.js', "throw new Error('no start');\n");
  expect(status, output).toBe(1);
  expect(output).toContain('no start');
  expect(output).toContain('The container api stopped while starting, with exit code 1.');
});

test('it fails when one does not stop', { timeout: 3 * MINUTES }, () => {
  const stays = "process.removeAllListeners('SIGTERM');\nprocess.on('SIGTERM', () => {});\n";
  const { status, output } = verifyWith('apps/api/main.js', `${SERVE}serve();\n${stays}`);
  expect(status, output).toBe(1);
  expect(output).toContain('The container api did not stop cleanly: it exited with code 137.');
});

test('it fails when one ends by itself without an error', { timeout: 3 * MINUTES }, () => {
  const ends = "serve({ '/sees': () => process.exit(0) });\n";
  project.write(
    'tests/image.spec.ts',
    `import { test } from '@playwright/test';
test('asks', async ({ request }) => {
  const { api } = JSON.parse(process.env.CONTAINERS ?? '');
  await request.get(api.url + '/sees').catch(() => {});
});
`,
  );
  const { status, output } = verifyWith('apps/api/main.js', `${SERVE}${ends}`);
  expect(status, output).toBe(1);
  expect(output).toContain('/health of the container api gives no answer');
});

test('it fails when one does not say which version it is', { timeout: 3 * MINUTES }, () => {
  const other = "serve({ '/health': () => ({ commit: 'another', deployNumber: 1 }) });\n";
  const { status, output } = verifyWith('apps/api/main.js', `${SERVE}${other}`);
  expect(status, output).toBe(1);
  expect(output).toContain('/health of the container api says {"commit":"another"');
});

test('its own Dockerfile has to keep what the shared one does', { timeout: MINUTES }, () => {
  const file = readFileSync(join(project.folder, 'Dockerfile'), 'utf8');
  const { status, output } = verifyWith('Dockerfile', file.replace('USER node\n', ''));
  expect(status, output).toBe(1);
  expect(output).toContain('the image runs as root');
  const image = `${NAME}:${project.head()}`;
  expect(project.run('docker', 'image', 'inspect', image)).toMatchObject({ status: 1 });
  project.remove('.dockerignore');
  expect(verify('build')).toEqual({
    status: 1,
    output: expect.stringContaining('no Dockerfile.dockerignore or .dockerignore'),
  });
});

test('it says which one ran out of memory', { timeout: 3 * MINUTES }, () => {
  const grows = 'const all = [];\nfor (;;) all.push(Buffer.alloc(1_000_000, 1));';
  project.write(
    'tests/image.spec.ts',
    `import { test } from '@playwright/test';
test('asks', async ({ request }) => {
  const { api } = JSON.parse(process.env.CONTAINERS ?? '');
  await request.get(api.url + '/sees').catch(() => {});
});
`,
  );
  const { status, output } = verifyWith(
    'apps/api/main.js',
    `${SERVE}serve({ '/sees': () => { ${grows} } });\n`,
  );
  expect(status, output).toBe(1);
  expect(output).toContain('The container api ran out of its 256 MB of memory.');
});

test('each package is checked with its own scripts', () => {
  const { status, output } = verify('types', 'api');
  expect(status, output).toBe(0);
  expect(output).toContain('types of web');
  expect(output).toContain('types of api');
  expect(output).toContain(`Without a script "typecheck": ${NAME}\n`);
  expect(output).toContain('tested with an example with $HOME');
  expect(output).toMatch(new RegExp(`Without a script "test": (web, ${NAME}|${NAME}, web)\n`));

  project.write('apps/api/test.js', 'process.exit(1);\n');
  expect(verify('api')).toMatchObject({ status: 1 });
  project.remove('apps/api/package.json');
  expect(verify('api')).toEqual({
    status: 1,
    output: expect.stringContaining('no package has a script called "test"'),
  });
});

test(
  'the tests can run in parts, and every file runs in one of them',
  () => {
    const vitest = (name: string) => JSON.stringify({ name, scripts: { test: 'vitest run' } });
    const file = (name: string) =>
      `import { appendFileSync } from 'node:fs';\nimport { test } from 'vitest';\ntest('x', () => appendFileSync('../../ran', '${name}'));\n`;
    project.write('apps/api/package.json', vitest('api'));
    project.write('apps/web/package.json', vitest('web'));
    // Fewer in one package than there are parts.
    for (const name of ['a', 'b', 'c', 'd']) project.write(`apps/api/${name}.test.js`, file(name));
    project.write('apps/web/e.test.js', file('e'));

    const runs = ['1/3', '2/3', '3/3'].map((share) => verify('--part', share));
    expect(runs.map(({ status, output }) => status || output)).toEqual(
      runs.map(({ output }) => output),
    );
    const ran = [...readFileSync(join(project.folder, 'ran'), 'utf8')];
    expect(ran.toSorted()).toEqual(['a', 'b', 'c', 'd', 'e']);

    project.remove('apps/web/e.test.js');
    expect(verify('--part', '2/3')).toMatchObject({ status: 0 });
    // One go would refuse a package without tests.
    expect(verify('--part', '1/3')).toEqual({
      status: 1,
      output: expect.stringContaining('found no test files'),
    });
    for (const wrong of ['4/3', '0/3', 'tests']) {
      expect(verify('--part', wrong)).toMatchObject({ status: 2 });
    }
  },
  MINUTES,
);

test(
  'each share of the page tests gets the image that was built',
  () => {
    const settings = readFileSync(join(project.folder, 'platform.jsonc'), 'utf8');
    project.write('platform.jsonc', settings.replace('{', '{ "pageParts": 2,'));
    const spec = (name: string) =>
      `import { test } from '@playwright/test';\ntest('${name}', () => console.log('ran ${name}'));\n`;
    project.write('tests/image.spec.ts', spec('a'));
    project.write('tests/other.spec.ts', spec('b'));
    project.commit();
    const built = verify('--part', 'image');
    expect(built).toMatchObject({ status: 0 });
    expect(built.output).not.toContain('Page tests');

    const image = `${NAME}:${project.head()}`;
    const id = project.must('docker', 'image', 'inspect', '--format', '{{.Id}}', image);
    const file = join(project.folder, '../image.tar.zst');
    expect(project.run('platform', 'save', file)).toMatchObject({ status: 0 });
    project.must('docker', 'image', 'rm', image);
    expect(project.run('platform', 'load', file, id)).toMatchObject({ status: 0 });
    expect(project.run('platform', 'load', file, 'sha256:other')).toEqual({
      status: 1,
      output: expect.stringContaining('and the one that was built is sha256:other'),
    });

    const ran = ['page:1/2', 'page:2/2'].map((part) => {
      // What Playwright leaves behind is a new file here, and each share has a job of its own.
      project.git('clean', '--quiet', '--force', '-d');
      return verify('--part', part);
    });
    expect(
      ran.map(({ status, output }) => (status === 0 ? output.match(/ran \w/g) : output)),
    ).toEqual([['ran a'], ['ran b']]);
  },
  4 * MINUTES,
);

test('tests that are in no parts of their own are in `checks`', () => {
  const settings = readFileSync(join(project.folder, 'platform.jsonc'), 'utf8');
  // The setup fails, and the number of checks is there already.
  const checksWith = (more: string) => {
    project.write('platform.jsonc', settings.replace('{', `{ ${more},`));
    return verify('--part', 'checks').output;
  };
  expect(checksWith('"pageParts": 2')).toContain('1/6 The setup');
  expect(checksWith('"pageParts": 2, "testParts": 2')).toContain('1/5 The setup');
});

test('a project with tests in parts gets another pipeline', () => {
  const file = readFileSync(join(project.folder, 'platform.jsonc'), 'utf8');
  project.run('platform', 'update');
  project.write('platform.jsonc', file.replace('{', '{ "testParts": 4,'));
  expect(verify('setup')).toEqual({
    status: 1,
    output: expect.stringContaining(
      'pipeline.yml is not the one of that version with "testParts": 4',
    ),
  });
  expect(project.run('platform', 'update')).toMatchObject({ status: 0 });
  expect(verify('setup')).toMatchObject({ status: 0 });
  const pipeline = readFileSync(join(project.folder, '.github/workflows/pipeline.yml'), 'utf8');
  expect(pipeline).toContain('share: [1/4, 2/4, 3/4, 4/4]');
});

test('`platform update` and the check pass without a contract', () => {
  const update = project.run('platform', 'update');
  expect(update.status, update.output).toBe(0);
  expect(update.output).toContain('contract.json: this project has no contract');
  const { status, output } = verify('setup', 'contract');
  expect(status, output).toBe(0);
  expect(output).toContain('This project has no contract');

  // One that was there does not go without a word.
  project.write('contract.json', '{}');
  project.commit();
  project.git('switch', '--quiet', '--create', 'idea');
  project.remove('contract.json');
  project.commit();
  const gone = verify('contract');
  project.git('switch', '--quiet', 'main');
  expect(gone).toEqual({
    status: 1,
    output: expect.stringContaining('contract.json is gone, and others can count on it.'),
  });
});

test('`platform launch` refuses it before it asks GitHub for anything', () => {
  const { status, output } = project.run('platform', 'launch');
  expect(status, output).toBe(1);
  expect(output).toContain('the server does not watch all of those yet');
  expect(output).not.toContain('gh was asked');
});

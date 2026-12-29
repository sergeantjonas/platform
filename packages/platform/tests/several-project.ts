import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { checkoutIn, linkPackages } from './database-project.ts';

const json = (value: object) => `${JSON.stringify(value, null, 2)}\n`;

/** What both programs do. `/sees` says what one of them can get at. */
const SERVE = `import { createServer } from 'node:http';
import { connect } from 'node:net';
import { once } from 'node:events';

async function reach(host, port) {
  const socket = connect({ host, port, timeout: 2000 });
  try {
    await once(socket, 'connect');
    return 'reached';
  } catch (error) {
    return error.code;
  } finally {
    socket.destroy();
  }
}

export function serve(more = {}) {
  const { COMMIT, DEPLOY_NUMBER } = process.env;
  const answers = {
    '/health': () => ({ commit: COMMIT, deployNumber: Number(DEPLOY_NUMBER) }),
    '/sees': async () => ({
      variables: ['API_KEY', 'DATABASE_URL', 'EXAMPLE_SECRETS'].filter((name) => process.env[name]),
      database: await reach('database', 5432),
    }),
    ...more,
  };
  const server = createServer(async (request, response) => {
    response.end(JSON.stringify(await answers[request.url]?.()));
  });
  server.listen(Number(process.env.PORT));
  process.on('SIGTERM', () => process.exit(0));
}
`;

const FILES = {
  'package.json': (name: string) =>
    json({
      name,
      private: true,
      type: 'module',
      devEngines: { runtime: { name: 'node', version: process.versions.node } },
    }),
  'platform.jsonc': (name: string) =>
    json({
      name,
      address: `${name}.vyoh.gg`,
      audience: 'me',
      database: 'postgres-18',
      secrets: { API_KEY: 'an example with $HOME' },
      containers: {
        web: { start: 'node apps/web/main.js', memory: 128 },
        api: { start: 'node apps/api/main.js "two words"', database: true, secrets: ['API_KEY'] },
      },
    }),
  // Its packages are linked, so pnpm must not install.
  'pnpm-workspace.yaml': () => 'packages:\n  - "apps/*"\nverifyDepsBeforeRun: false\n',
  '.gitignore': () => 'node_modules\n',
  Dockerfile: () => `ARG NODE_VERSION
FROM node:\${NODE_VERSION}-trixie-slim
WORKDIR /app
COPY package.json serve.js ./
COPY apps apps
COPY src src
USER node
ARG COMMIT
ENV COMMIT=$COMMIT PORT=3000
`,
  '.dockerignore': () => '*\n!package.json\n!serve.js\n!apps\n!src\n',
  'serve.js': () => SERVE,
  'src/server/migrate.ts': () => `import { connect } from 'node:net';
if (process.env.API_KEY) throw new Error('a migration gets no secrets');
const { hostname, port } = new URL(process.env.DATABASE_URL ?? '');
connect(Number(port), hostname, () => process.exit(0));
`,
  'apps/web/package.json': () =>
    json({ name: 'web', type: 'module', scripts: { typecheck: 'echo types of web' } }),
  'apps/web/main.js': () => `import { serve } from '../../serve.js';
serve({ '/api': async () => (await fetch('http://api:3000/sees')).json() });
`,
  'apps/api/package.json': () =>
    json({
      name: 'api',
      type: 'module',
      scripts: { typecheck: 'echo types of api', test: 'node test.js' },
    }),
  'apps/api/test.js': () => "console.log('tested with', process.env.API_KEY);\n",
  'apps/api/main.js': () => `import { serve } from '../../serve.js';
if (process.argv[2] !== 'two words') throw new Error('its start is not split as it should be');
if (process.env.API_KEY !== 'an example with $HOME') throw new Error('another example');
serve();
`,
  'playwright.config.ts': () => "export default { testDir: 'tests', reporter: 'list' };\n",
  'tests/image.spec.ts': () => `import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
const containers = JSON.parse(process.env.CONTAINERS ?? '');
test('says what each container sees', async ({ request }) => {
  const get = async (url: string) => JSON.stringify(await (await request.get(url)).json());
  console.log('web sees', await get(process.env.BASE_URL + '/sees'));
  console.log('web hears from api', await get(process.env.BASE_URL + '/api'));
  console.log('api sees', await get(containers.api.url + '/sees'));
  const inside = ['exec', containers.api.id, 'printenv', 'API_KEY'];
  console.log('inside api:', execFileSync('docker', inside, { encoding: 'utf8' }).trim());
});
`,
};

/**
 * A project with two containers and a package for each, without a contract and with a
 * Dockerfile of its own. Its libraries are linked, as in `newLinkedProject`.
 */
export function newSeveralProject(name: string) {
  const root = mkdtempSync(join(tmpdir(), 'several-'));
  const folder = join(root, 'project');
  mkdirSync(folder);
  const { PATH = '', ...linked } = linkPackages(folder);
  // In the place of Playwright, which then installs no browser.
  const own = join(root, 'bin');
  const itself = join(folder, 'node_modules/.bin/playwright');
  mkdirSync(own);
  writeFileSync(
    join(own, 'playwright'),
    `#!/bin/sh\ncase "$1" in install*) exit;; esac\nexec "${itself}" "$@"\n`,
    { mode: 0o755 },
  );
  // Nothing here may reach the real GitHub.
  writeFileSync(join(own, 'gh'), '#!/bin/sh\necho gh was asked >&2\nexit 1\n', { mode: 0o755 });
  const project = checkoutIn(folder, { ...linked, PATH: `${own}${delimiter}${PATH}` });
  // It has no look, and with this package a test would have to measure one.
  project.remove('node_modules/@vyoh/ui');
  for (const [file, text] of Object.entries(FILES)) project.write(file, text(name));
  project.git('init', '--quiet', '--initial-branch=main');
  project.commit();
  return {
    ...project,
    removeAll() {
      const images = project.must('docker', 'images', '--quiet', name).split('\n').filter(Boolean);
      if (images.length > 0) project.must('docker', 'rmi', '--force', ...new Set(images));
      rmSync(root, { recursive: true, force: true });
    },
  };
}

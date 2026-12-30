import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { browsersOfProject, installBrowsers } from '../lib/browsers.ts';
import { databaseUrl, MIGRATION_FILE, MIGRATION_MINUTES, SERVICE } from '../lib/database.ts';
import { APP, type ContainerNeeds, migrationLimits } from '../lib/needs.ts';
import { letIn, needDatabaseImage, ownDatabaseService, PASSWORD } from '../lib/postgres.ts';
import { builtNow, type Project, readProject } from '../lib/project.ts';
import { CheckFailed, MB, needDocker, read, run } from '../lib/run.ts';
import { EXAMPLE_SECRETS } from '../lib/secrets.ts';
import { WEB } from '../lib/servers.ts';
import { HEALTHY_WITHIN_SECONDS, PORT, service } from '../lib/service.ts';

const CGROUP = '/sys/fs/cgroup';
const DEPLOY_NUMBER = 1;
const DEAL = join(import.meta.dirname, `../lib/deal${extname(import.meta.filename)}`);

type Running = { name: string; id: string; url: string; memory: number };

export async function page(share?: string): Promise<void> {
  needDocker();
  const project = readProject();
  if (read('docker', ['image', 'inspect', '--format', '{{.Id}}', project.image]) === undefined) {
    throw new CheckFailed(
      `There is no image ${project.image}. Run \`pnpm platform verify build\` first.`,
    );
  }
  if (!builtNow.has(project.image) && !/^[0-9a-f]{40}$/.test(project.commit)) {
    console.log('Files differ from the last commit. This tests the image as it was last built.\n');
  }

  installBrowsers(browsersOfProject());

  // Started through Compose, as on the server, but on a free port of this machine
  // only. Its file has a folder of its own, because Compose reads the .env there.
  const { containers } = project.needs;
  const names = Object.keys(containers);
  const folder = mkdtempSync(join(tmpdir(), 'verify-'));
  const file = join(folder, 'compose.yaml');
  // JSON is valid YAML, and needs no library to write.
  writeFileSync(file, JSON.stringify(describe(project)));
  const projectName = `${project.name}-verify-${process.pid}`;
  const compose = ['compose', '--progress', 'quiet', '--project-name', projectName, '--file', file];
  const remove = () => {
    // Compose counts the container of a migration that was cut off as an orphan.
    read('docker', [...compose, 'down', '--timeout', '0', '--volumes', '--remove-orphans']);
    rmSync(folder, { recursive: true, force: true });
  };
  // Ctrl-C would otherwise end this script and leave the container running.
  const interrupted = () => {
    remove();
    process.exit(130);
  };
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);
  try {
    if (project.database !== undefined) await migrate(compose);
    if (read('docker', [...compose, 'up', '--detach', ...names], 'show') === undefined) {
      throw new CheckFailed(`Docker Compose could not start a container from ${project.image}.`);
    }
    const ids = names.map((name) => {
      const id = read('docker', [...compose, 'ps', '--all', '--quiet', name]);
      if (!id) throw new CheckFailed(`Docker does not find the container of ${project.image}.`);
      return { name, id };
    });
    await waitUntilHealthy(ids);
    const running = ids.map(({ name, id }): Running => {
      const address = read('docker', ['port', id, String(PORT)])?.split('\n')[0];
      if (!address) throw new CheckFailed(`The container of ${project.image} published no port.`);
      return { name, id, url: `http://${address}`, memory: containers[name]?.memory ?? 0 };
    });
    // The address of the project leads to `web`, or to its only container.
    const [only] = running;
    const web = running.find(({ name }) => name === WEB) ?? only;
    const hasSeveral = running.length > 1;
    if (hasSeveral) await needThisVersion(running, project.commit);

    try {
      run('playwright', ['test', ...onlyShare(share)], {
        BASE_URL: web?.url,
        EXPECTED_COMMIT: project.commit,
        EXPECTED_DEPLOY_NUMBER: String(DEPLOY_NUMBER),
        ...(hasSeveral && { CONTAINERS: forTheTests(running) }),
      });
    } catch (error) {
      console.log('\nThe last lines the server logged:\n');
      for (const { name, id } of running) printLog(name, id);
      throw error;
    }

    // One that ended by itself meanwhile can have done so without an error.
    if (hasSeveral) await needThisVersion(running, project.commit);
    for (const container of running) printMemory(container);
    for (const container of running) stopCleanly(container);
  } finally {
    remove();
    // A signal that arrived while a command ran is delivered only now.
    await sleep(10);
    process.off('SIGINT', interrupted);
    process.off('SIGTERM', interrupted);
  }
}

/** Our reporter picks the tests. Playwright then leaves out those of the project's settings. */
const onlyShare = (share: string | undefined) =>
  share === undefined ? [] : [`--shard=${share}`, `--reporter=list,${DEAL}`];

/**
 * As on the server. The containers of a project find each other by name in its normal
 * network. The database is in another one that has no way out, with the migration and
 * the containers that ask for it. A container gets only the secrets that it names, and
 * the migration none.
 */
function describe(project: Project) {
  const { needs, examples, database } = project;
  const version = { image: project.image, deployNumber: DEPLOY_NUMBER };
  const url = { DATABASE_URL: databaseUrl(PASSWORD) };
  const containers = Object.entries(needs.containers).map(([name, container]) => {
    const base = service(version, container);
    const app = {
      ...base,
      ...(container.start !== undefined && { command: container.start }),
      environment: {
        ...examplesFor(container, examples),
        ...base.environment,
        ...(container.database && url),
      },
      ports: [`127.0.0.1::${PORT}`],
      ...(container.database && { networks: ['default', 'database'] }),
    };
    return [name, app];
  });
  if (database === undefined) return { services: Object.fromEntries(containers) };
  const base = service(version, migrationLimits(needs));
  return {
    services: {
      [SERVICE]: { ...ownDatabaseService('data'), networks: ['database'] },
      migration: {
        ...base,
        environment: { ...base.environment, ...url },
        command: ['node', MIGRATION_FILE],
        healthcheck: { disable: true },
        networks: ['database'],
      },
      ...Object.fromEntries(containers),
    },
    networks: { database: { internal: true } },
    volumes: { data: {} },
  };
}

/** Also the word that they are examples, for a container that names none: its work may call others. */
function examplesFor({ secrets }: ContainerNeeds, examples: Record<string, string>) {
  const own = Object.entries(examples).filter(
    ([name]) => name === EXAMPLE_SECRETS || secrets.includes(name),
  );
  // Compose fills in what comes after a single dollar, and an example can have one.
  return Object.fromEntries(own.map(([name, value]) => [name, value.replaceAll('$', () => '$$')]));
}

/** For a test that looks into a container, or runs something in it with `docker exec`. */
const forTheTests = (running: Running[]) =>
  JSON.stringify(Object.fromEntries(running.map(({ name, id, url }) => [name, { id, url }])));

/**
 * Whether each container answers with this version. The deployer asks each on its own
 * port, and the tests of a project may only look at the one that the address leads to.
 */
async function needThisVersion(running: Running[], commit: string): Promise<void> {
  for (const container of running) {
    const { name, id, url } = container;
    const wrong = await askVersion(url, commit);
    if (wrong === undefined) continue;
    needEnoughMemory(container);
    printLog(name, id);
    throw new CheckFailed(
      `/health of the container ${name} ${wrong}. It has to answer 200, with the "commit" from the variable COMMIT, which the Dockerfile sets, and the "deployNumber" from DEPLOY_NUMBER.`,
    );
  }
}

async function askVersion(url: string, commit: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(5_000) });
    const text = await response.text();
    if (response.status !== 200) return `answers ${response.status}`;
    const health = JSON.parse(text);
    const isRight = health?.commit === commit && health?.deployNumber === DEPLOY_NUMBER;
    return isRight ? undefined : `says ${text.slice(0, 200)}`;
  } catch (error) {
    return `gives no answer that can be read (${(error as Error).message})`;
  }
}

/** Starts the database, and runs the migrations that are in the image. */
async function migrate(compose: string[]): Promise<void> {
  needDatabaseImage();
  if (read('docker', [...compose, 'up', '--detach', SERVICE], 'show') === undefined) {
    throw new CheckFailed('Docker Compose could not start the database.');
  }
  await letIn([...compose, 'exec', '--no-TTY', SERVICE]);
  console.log(`\nRunning ${MIGRATION_FILE} from the image on an empty database:\n`);
  const { status, error } = spawnSync(
    'docker',
    [...compose, 'run', '--rm', '--no-TTY', 'migration'],
    {
      stdio: ['ignore', 'inherit', 'inherit'],
      timeout: MIGRATION_MINUTES * 60_000,
      killSignal: 'SIGKILL',
    },
  );
  if ((error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
    throw new CheckFailed(
      `${MIGRATION_FILE} was not done within ${MIGRATION_MINUTES} minutes, and the deployer gives it no longer.`,
    );
  }
  if (status !== 0) {
    throw new CheckFailed(
      `${MIGRATION_FILE} ended with exit code ${status}, so this version would never go live. What it said is above.`,
    );
  }
}

async function waitUntilHealthy(containers: { name: string; id: string }[]): Promise<void> {
  let waiting = containers;
  const deadline = Date.now() + HEALTHY_WITHIN_SECONDS * 1000;
  while (Date.now() < deadline) {
    waiting = waiting.filter(({ name, id }) => {
      const format = '{{.State.Running}} {{.State.ExitCode}} {{.State.Health.Status}}';
      const state = read('docker', ['inspect', '--format', format, id]) ?? '';
      const [running, exitCode, health] = state.split(' ');
      if (running === 'false') {
        printLog(name, id);
        throw new CheckFailed(
          `${name === APP ? 'The server' : `The container ${name}`} stopped while starting, with exit code ${exitCode}. Its last log lines are above.`,
        );
      }
      return health !== 'healthy';
    });
    if (waiting.length === 0) return;
    await sleep(250);
  }
  for (const { name, id } of waiting) printLog(name, id);
  const names = waiting.map(({ name }) => name).join(' and ');
  throw new CheckFailed(
    `${names === APP ? 'The image' : `The container${waiting.length > 1 ? 's' : ''} ${names}`} did not turn healthy within ${HEALTHY_WITHIN_SECONDS} seconds. Its last log lines are above.`,
  );
}

function printLog(name: string, id: string): void {
  if (name !== APP) console.log(`\n${name}:`);
  run('docker', ['logs', '--tail', '40', id]);
}

/**
 * Says how close the project came to its memory limit. Files the kernel keeps
 * in memory are left out: it drops those when the room is needed.
 */
function printMemory({ name, id, memory }: Running): void {
  const stat = read('docker', ['exec', id, 'cat', `${CGROUP}/memory.stat`]) ?? '';
  const events = read('docker', ['exec', id, 'cat', `${CGROUP}/memory.events`]) ?? '';
  const used = Number(/^anon (\d+)$/m.exec(stat)?.[1]);
  const timesAtLimit = Number(/^max (\d+)$/m.exec(events)?.[1]);
  if (Number.isNaN(used)) return;
  const where = name === APP ? '' : ` by ${name}`;
  console.log(`\nMemory in use${where} after the tests: ${MB(used)} of ${memory} MB`);
  if (timesAtLimit > 0) console.log(`It reached the limit ${timesAtLimit} times.`);
}

const whichOf = (name: string) => (name === APP ? 'The container' : `The container ${name}`);

function needEnoughMemory({ name, id, memory }: Running): void {
  if (read('docker', ['inspect', '--format', '{{.State.OOMKilled}}', id]) !== 'true') return;
  throw new CheckFailed(`${whichOf(name)} ran out of its ${memory} MB of memory.`);
}

/** Stopping is part of the check: a deploy stops the old version every time. */
function stopCleanly(container: Running): void {
  const { name, id } = container;
  if (read('docker', ['stop', id], 'show') === undefined) {
    throw new CheckFailed(`Docker could not stop the container${name === APP ? '' : ` ${name}`}.`);
  }
  needEnoughMemory(container);
  const exitCode = read('docker', ['inspect', '--format', '{{.State.ExitCode}}', id]);
  if (exitCode !== '0') {
    printLog(name, id);
    throw new CheckFailed(
      `${whichOf(name)} did not stop cleanly: it exited with code ${exitCode}.`,
    );
  }
}

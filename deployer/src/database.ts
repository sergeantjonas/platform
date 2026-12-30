import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  DATABASE_IMAGE,
  databaseService,
  databaseUrl,
  MAJOR,
  MAKE_DATA,
  makerArguments,
  SERVICE,
  setUp,
  VOLUME_LABEL,
} from '../../packages/platform/src/lib/database.ts';
import { composeUp, databaseNameOf } from './compose.ts';
import type { Project } from './deploy.ts';
import { type Container, containersOf, DockerRefused, docker } from './docker.ts';
import { PRIVATE, replaceFile } from './files.ts';

const PASSWORD = 'database-password';
const READY_MS = 30_000;
// A site is down while this is asked, and a busy database still answers.
const ANSWER_MS = 5_000;

/**
 * Makes sure that the project's database runs and lets the project in. Returns
 * why this project may not have the data that is there, if so. It throws when
 * the database itself is at fault, which says nothing about a version.
 *
 * It can be stopped at any point, and the next call finishes it. It makes new
 * data only with `make`, and never for a project that had a database before: a
 * project must not silently go on with an empty one.
 *
 * With other settings than it runs with, such as its memory in MB, its container is
 * replaced. It is then away for a moment.
 */
export async function prepareDatabase(
  project: Project,
  directory: string,
  { make, memory }: { make: boolean; memory: number },
): Promise<string | undefined> {
  const deadline = performance.now() + READY_MS;
  const saved = await readPassword(directory);
  // A password is only saved once there is data.
  const refused = await findData(project, make && saved === undefined, deadline);
  if (refused) return refused;

  // Saved before the database knows it. Stopped in between, the next call sets
  // it again, and the other way round nobody would know it.
  const password = saved ?? randomBytes(32).toString('hex');
  if (!saved) await replaceFile(join(directory, PASSWORD), password, PRIVATE);
  await removeCutOff(await databaseContainersOf(project));
  await startDatabase(project, directory, memory, deadline);
  await letIn(project, password, deadline);
  return undefined;
}

/** The address with the password that the deployer keeps, or `undefined` when it has none. */
export async function databaseUrlIn(directory: string): Promise<string | undefined> {
  const password = await readPassword(directory);
  return password && databaseUrl(password);
}

/**
 * `cut off` when an earlier call was stopped while it replaced the container,
 * and `there` also when someone stopped it by hand.
 */
export async function stateOfDatabase(project: Project): Promise<'gone' | 'cut off' | 'there'> {
  const containers = await databaseContainersOf(project);
  if (containers.length === 0) return 'gone';
  return isCutOff(containers) ? 'cut off' : 'there';
}

// Compose makes the new container before it stops the old one. So until it is
// done there is one that never started.
const isCutOff = (containers: Container[]) =>
  containers.length > 1 || containers.some((one) => one.status === 'created');

/**
 * Whether it answers its administrator, who has places of their own. That a
 * version took all the others is not the fault of the database.
 */
export async function databaseAnswers(project: Project): Promise<boolean> {
  try {
    const psql = ['psql', '--username', 'postgres', '--no-psqlrc', '--command', 'select 1', 'app'];
    await docker(['exec', await databaseContainerOf(project), ...psql], ANSWER_MS);
    return true;
  } catch {
    return false;
  }
}

/** How much memory it has now, in MB, or `undefined` when it is not there. */
export async function memoryOfDatabase(project: Project): Promise<number | undefined> {
  const [container] = await databaseContainersOf(project);
  if (!container) return undefined;
  const format = ['--format', '{{.HostConfig.Memory}}'];
  return Number(await docker(['container', 'inspect', ...format, container.id])) / 1024 ** 2;
}

/** The container that the database runs in. */
export async function databaseContainerOf(project: Project): Promise<string> {
  const containers = await databaseContainersOf(project);
  const container = containers.find((one) => one.status === 'running');
  if (!container) throw new Error('its database does not run');
  return container.id;
}

export const databaseContainersOf = (project: Project) =>
  containersOf(databaseNameOf(project), `com.docker.compose.service=${SERVICE}`);

async function readPassword(directory: string): Promise<string | undefined> {
  try {
    const password = await readFile(join(directory, PASSWORD), 'utf8');
    return /^[0-9a-f]{64}$/.test(password) ? password : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Looks at the data, and makes it first when it may. Returns why it is refused, if so. */
async function findData(
  project: Project,
  make: boolean,
  deadline: number,
): Promise<string | undefined> {
  const volume = databaseNameOf(project);
  // Apart from Compose, so that no `down --volumes` can remove it.
  const label = ['--label', `${VOLUME_LABEL}=${project.name}`];
  const volumeCommand = make ? ['create', ...label, volume] : ['inspect', volume];
  await docker(['volume', ...volumeCommand], timeLeft(deadline)).catch((error) => {
    throw new Error(`its database is not there: ${error.message}`);
  });

  const maker = `${volume}_make`;
  // A call that was cut off leaves its container at work. Docker refuses this
  // while it is already removing it.
  await untilItWorks(deadline, () => docker(['rm', '--force', maker], timeLeft(deadline)));
  const found = await docker(
    [
      ...['run', '--rm', '--name', maker, ...makerArguments(volume)],
      ...['--env', `REPO=${project.repo}`, '--env', `MAKE=${make ? 'yes' : ''}`],
      ...[DATABASE_IMAGE, '-c', MAKE_DATA],
    ],
    timeLeft(deadline),
  );
  // Every line starts with what it holds, and that can be nothing.
  const [versions, repo] = found.split('\n').map((line) => line.split(' ').slice(1).join(' '));
  if (!versions) throw new Error('its database has no data any more');
  if (versions !== MAJOR) {
    return `its image asks for Postgres ${MAJOR}, and its database is Postgres ${versions}`;
  }
  // GitHub does not tell names apart by their capitals.
  if (repo?.toLowerCase() !== project.repo.toLowerCase()) {
    return `its database belongs to ${repo || 'an unknown repo'}, and not to ${project.repo}`;
  }
  return undefined;
}

/**
 * Two containers must never run on the same data, because Postgres does not see
 * the other one and both would write. The one that never started goes last: as
 * long as it is there, a round sees that this was cut off.
 */
async function removeCutOff(containers: Container[]): Promise<void> {
  if (!isCutOff(containers)) return;
  const old = containers.filter((one) => one.status !== 'created');
  for (const group of [old, containers.filter((one) => one.status === 'created')]) {
    const ids = group.map((one) => one.id);
    if (ids.length === 0) continue;
    await docker(['stop', ...ids]);
    await docker(['rm', ...ids]);
  }
}

/** Does nothing when it already runs with these settings. */
async function startDatabase(
  project: Project,
  directory: string,
  memory: number,
  deadline: number,
) {
  const name = databaseNameOf(project);
  const file = {
    name,
    services: { [SERVICE]: { ...databaseService(name, memory), restart: 'unless-stopped' } },
    // Internal: no way out to the internet.
    networks: { default: { name, internal: true } },
    volumes: { [name]: { external: true } },
  };
  await composeUp(join(directory, 'database.yaml'), file, timeLeft(deadline));
}

/**
 * Waits until the project can sign in, after making the role and the database
 * where they are missing. That Postgres says it is ready is not enough.
 */
async function letIn(project: Project, password: string, deadline: number): Promise<void> {
  try {
    await untilItWorks(deadline, async () => {
      const [container] = await databaseContainersOf(project);
      if (!container) throw new Error('its container is gone');
      await makeApp(container.id, password, deadline);
    });
  } catch (error) {
    throw new Error(`its database does not let it in: ${(error as Error).message}`);
  }
}

/** Makes the role and the database `app` where they are missing, and signs in as `app`. */
export async function makeApp(container: string, password: string, deadline: number) {
  const psql = ['psql', '--username', 'postgres', '--no-psqlrc', '--output', '/dev/null'];
  const command = ['exec', '--interactive', container, ...psql];
  await docker(command, timeLeft(deadline), setUp(password));
}

/** Tries again for as long as Docker refuses it and there is time. */
export async function untilItWorks(deadline: number, work: () => Promise<unknown>): Promise<void> {
  for (;;) {
    try {
      await work();
      return;
    } catch (error) {
      if (!(error instanceof DockerRefused) || performance.now() >= deadline) throw error;
      await sleep(100);
    }
  }
}

// Zero would mean no limit at all.
export const timeLeft = (deadline: number) => Math.max(1, Math.ceil(deadline - performance.now()));

import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, inject, type TestContext } from 'vitest';
import { start } from '../src/compose.ts';
import { databaseUrlIn, prepareDatabase } from '../src/database.ts';
import type { Project, Version } from '../src/deploy.ts';
import { containersOf, DEPLOY_NUMBER_LABEL, docker, labelsOf } from '../src/docker.ts';
import { writeFacts } from '../src/files.ts';
import { containersIn, databaseMemoryIn } from '../src/needs.ts';
import { keepSecrets, type Secrets } from '../src/secrets.ts';
import { folders, projectOf, publish, removeAfterwards, versionOf } from './projects.ts';
import type { Fault } from './versions.ts';

const { stateDirectory } = folders;

/**
 * A project with version 1 running, without waiting for the minute it is
 * watched, and a version 2 that breaks once it is live.
 */
export async function liveProject(
  name: string,
  port: number,
  { onTestFinished }: Pick<TestContext, 'onTestFinished'>,
  faults: [good: Fault, broken: Fault] = ['none', 'turns unhealthy'],
  secrets: Secrets = {},
  ports?: Project['ports'],
) {
  const project = { ...projectOf(name, port), ...(ports && { ports }) };
  removeAfterwards(project, onTestFinished);
  await publish(project, ...faults);
  const good = versionOf(project, 1, faults[0]);
  const directory = join(stateDirectory, project.name);
  await mkdir(directory, { recursive: true });
  if (faults[0].endsWith('with a database')) {
    const labels = await labelsFor(faults[0]);
    const settings = { make: true, memory: databaseMemoryIn(labels) };
    await prepareDatabase(project, directory, settings);
  }
  const databaseUrl = await databaseUrlIn(directory);
  await keepSecrets(directory, 1, secrets);
  const containers = await containersFor(project, faults[0]);
  const fault = await start(project, good, directory, { containers, databaseUrl, secrets });
  // Such as a port that another test has. Without this, a later deploy fails, and no
  // message names the port.
  if (fault) throw new Error(`${project.name}: ${fault.reason}`);
  await writeFacts(directory, { lastGood: good, failed: [] });
  return { project, directory, good, broken: versionOf(project, 2, faults[1]) };
}

/** What the deployer works out for a version, for a test that starts one itself. */
export async function containersFor(project: Project, fault: Fault) {
  return containersIn(project, await labelsFor(fault));
}

async function labelsFor(fault: Fault) {
  const labels = await labelsOf(inject('versions')[fault].local);
  if (!labels) throw new Error(`There is no image of "${fault}".`);
  return labels;
}

/**
 * Such as `1:exited 2:created`. In one command, because some states last only a
 * few hundred milliseconds.
 */
export async function stateOf(composeProject: string): Promise<string> {
  const format = `{{.Label "${DEPLOY_NUMBER_LABEL}"}}:{{.State}}`;
  const filter = `label=com.docker.compose.project=${composeProject}`;
  const containers = await docker(['ps', '--all', '--filter', filter, '--format', format]);
  return containers.split('\n').sort().join(' ');
}

/**
 * The containers of a project, to see that a call left them alone. Without their
 * health, which changes by itself while a database is away.
 */
export async function appsOf({ name }: Project) {
  return (await containersOf(name)).map(({ health, ...app }) => app);
}

/** Asks the project's database something as its administrator. */
export const query = ({ name }: Project, sql: string, database = 'app') =>
  docker([
    ...['compose', '--project-name', `${name}_database`, 'exec', '--no-TTY', 'database'],
    ...[
      'psql',
      '--username',
      'postgres',
      '--tuples-only',
      '--no-align',
      '--command',
      sql,
      database,
    ],
  ]);

/** Such as `database:running`, and `making` for the container that makes the data. */
export async function stateOfDatabase({ name }: Project): Promise<string> {
  const filter = `name=${name}_database`;
  const containers = await docker([
    ...['ps', '--all', '--filter', filter, '--format', '{{.Names}}:{{.State}}'],
  ]);
  return containers
    .split('\n')
    .map((line) => line.replace(/^.*_database_make:/, 'making:').replace(/^.*-1:/, 'database:'))
    .sort()
    .join(' ');
}

/**
 * Starts a deploy, or without a version what a round does before one. Waits
 * until it says it is at `step` and Docker is in the state that `halfway`
 * describes, and kills it with all it started. Fails when that state is not what
 * the kill left behind.
 */
export async function killAt(
  step: string,
  halfway: RegExp,
  project: Project,
  version: Version | undefined,
  lookElsewhere?: () => Promise<string>,
  secrets: Secrets = {},
  // What the project's own containers do can be over before Docker's answer is here. So
  // the deployer is held still while Docker is asked. Elsewhere, such as in a database, the
  // states last, and holding it would use up the deployer's own time limits.
  isHeld = lookElsewhere === undefined,
) {
  const script = join(import.meta.dirname, 'deploy-once.ts');
  const input = JSON.stringify({ project, version, folders, secrets });
  const child = spawn(process.execPath, [script, input], { detached: true });
  const closed = new Promise((resolve) => child.on('close', resolve));
  let output = '';
  child.stderr.on('data', (data) => {
    output += data;
  });
  child.stdout.on('data', (data) => {
    output += data;
  });
  // The minus reaches the whole group: a container that stops takes the
  // commands it was running along.
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-(child.pid as number), name);
    } catch (error) {
      // It has ended by itself. macOS says EPERM until Node has noticed that.
      const { code = '' } = error as NodeJS.ErrnoException;
      if (!['ESRCH', 'EPERM'].includes(code)) throw error;
    }
  };
  const composeProject = step.startsWith('checking') ? `${project.name}_check` : project.name;
  const look = lookElsewhere ?? (() => stateOf(composeProject));
  try {
    for (;;) {
      if (child.exitCode !== null) throw new Error(`It ended before "${step}":\n${output}`);
      if (output.includes(step)) {
        if (isHeld) signal('SIGSTOP');
        if (halfway.test(await look())) break;
        if (isHeld) signal('SIGCONT');
      }
      await sleep(10);
    }
  } finally {
    signal('SIGKILL');
  }
  await closed;
  expect(await look(), `state after a kill at "${step}"`).toMatch(halfway);
}

export async function historyOf({ name }: Project): Promise<string[]> {
  const lines = (await readFile(join(stateDirectory, 'history.jsonl'), 'utf8')).trimEnd();
  const deploys = lines.split('\n').map((line) => JSON.parse(line));
  return deploys
    .filter(({ project }) => project === name)
    .map(({ deployNumber, result }) => `${deployNumber} ${result}`);
}

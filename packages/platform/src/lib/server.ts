import { spawnSync } from 'node:child_process';
import { VOLUME_LABEL } from './database.ts';
import { CheckFailed, read } from './run.ts';
import { type Placed, SERVERS, serverOf } from './servers.ts';

const DEPLOYER = 'platform_deployer-deployer-1';
// Without a terminal nobody can answer a question.
const OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10'];
const ANSWER_MS = 60_000;

/** What is in use on a server, which the list does not show. */
export type InUse = {
  /** Every Compose project, also of what is not on the list. */
  names: string[];
  /** What the deployer remembers. It keeps this of a project that left the list. */
  folders: string[];
  /** The projects that have data in a database. It stays when the project goes. */
  databases: string[];
  ports: number[];
};

/** A command that someone can run to do or see something on a server. */
export const onServer = (server: string, command: string) => `ssh ${server} '${command}'`;
export const inDeployer = (server: string, command: string) =>
  onServer(server, `docker exec ${DEPLOYER} ${command}`);
export const deployerLog = (server: string) =>
  onServer(server, `docker logs --tail 20 ${DEPLOYER}`);

/**
 * Runs a script in the deployer's container on a server. `args` pass through the shell of the
 * server, so they may only have letters, digits, dots, dashes and underscores.
 * Fails on another exit code than 0 or the ones that are expected.
 */
export function runInDeployer(
  server: string,
  script: string,
  args: string[],
  expected: number[] | 'any' = [],
): { status: number | null; out: string } {
  if (args.some((arg) => !/^[\w.-]+$/.test(arg))) throw new Error(`Not safe for a shell: ${args}`);
  const command = ['docker', 'exec', '--interactive', DEPLOYER, 'sh', '-s', '--', ...args];
  const { status, stdout, stderr } = spawnSync('ssh', [...OPTIONS, server, ...command], {
    input: script,
    encoding: 'utf8',
    timeout: ANSWER_MS,
  });
  if (expected !== 'any' && status !== 0 && !expected.includes(status ?? -1)) {
    throw new CheckFailed(
      `${server} did not answer: ${stderr.trim() || `exit code ${status}`}\n\`ssh ${server}\` has to work without a question, and the deployer has to run.`,
    );
  }
  return { status, out: stdout.trim() };
}

/**
 * The server that a project is on. Every deployer keeps a copy of the whole list, so
 * this also works while GitHub is away, or one of the servers.
 */
export function findServer(project: string): string {
  for (const server of SERVERS) {
    const entries = readCopy(runInDeployer(server, WHOLE_LIST, [], 'any').out);
    if (entries === undefined) continue;
    const entry = entries.find(({ name }) => name === project);
    if (entry) return serverOf(entry);
    throw new CheckFailed(`${project} is not on the list of projects.`);
  }
  throw new CheckFailed(
    `neither ${SERVERS.join(' nor ')} says which of them has ${project}. \`ssh ${SERVERS[0]}\` has to work without a question, and the deployer has to run.`,
  );
}

/** The same where nobody may be able to tell. GitHub's pipeline has no way to a server. */
export function findServerIfPossible(project: string): string | undefined {
  if (process.env.CI) return undefined;
  try {
    return findServer(project);
  } catch (error) {
    if (error instanceof CheckFailed) return undefined;
    throw error;
  }
}

/**
 * What a server has in its copy, or `undefined` when that is no list. A name that is
 * not one of ours never gets into an ssh command, where it could be an option.
 */
function readCopy(text: string): { name: string; server?: string }[] | undefined {
  try {
    const { projects } = JSON.parse(text);
    const isGood = projects.every((entry: Placed) => SERVERS.includes(serverOf(entry)));
    return isGood ? projects : undefined;
  } catch {
    return undefined;
  }
}

const WHOLE_LIST = `cat "\${STATE_DIRECTORY:-/state}/list.json"`;

export function askServer(server: string): InUse {
  const questions = [
    'docker compose ls --all --quiet',
    `docker exec ${DEPLOYER} ls /state`,
    `docker volume ls --filter label=${VOLUME_LABEL} --format '{{.Label "${VOLUME_LABEL}"}}'`,
    'ss -lntH',
  ];
  const answer = read('ssh', [...OPTIONS, server, questions.join(' && echo / && ')], 'show');
  if (answer === undefined) {
    throw new CheckFailed(
      `${server} did not say which names, databases and ports are in use. The reason is above. \`ssh ${server}\` has to work without a question, and the deployer has to run.`,
    );
  }
  return readInUse(answer);
}

/** The four answers, with a line that is only a slash between them. */
export function readInUse(answer: string): InUse {
  const [names = [], folders = [], databases = [], sockets = []] = answer
    .split(/^\/$/m)
    .map((part) => part.split('\n').filter((line) => line !== ''));
  // The fourth column is the address it listens on, such as 127.0.0.1:2100.
  const ports = sockets.map((line) => Number(/:(\d+)$/.exec(line.split(/\s+/)[3] ?? '')?.[1]));
  return { names, folders, databases, ports };
}

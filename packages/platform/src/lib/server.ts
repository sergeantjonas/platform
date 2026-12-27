import { spawnSync } from 'node:child_process';
import { VOLUME_LABEL } from './database.ts';
import { CheckFailed, read } from './run.ts';

/** The server, as ssh on the laptop knows it. */
export const SERVER = 'vyoh';
const DEPLOYER = 'platform_deployer-deployer-1';
// Without a terminal nobody can answer a question.
const OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10'];
const ANSWER_MS = 60_000;

/** What is in use on the server, which its list does not show. */
export type InUse = {
  /** Every Compose project, also of what is not on the list. */
  names: string[];
  /** What the deployer remembers. It keeps this of a project that left the list. */
  folders: string[];
  /** The projects that have data in a database. It stays when the project goes. */
  databases: string[];
  ports: number[];
};

/** A command that someone can run to do or see something on the server. */
export const onServer = (command: string) => `ssh ${SERVER} '${command}'`;
export const inDeployer = (command: string) => onServer(`docker exec ${DEPLOYER} ${command}`);
export const deployerLog = onServer(`docker logs --tail 20 ${DEPLOYER}`);

/**
 * Runs a script in the deployer's container. `args` pass through the shell of the
 * server, so they may only have letters, digits, dots, dashes and underscores.
 * Fails on another exit code than 0 or the ones that are expected.
 */
export function runInDeployer(
  script: string,
  args: string[],
  expected: number[] | 'any' = [],
): { status: number | null; out: string } {
  if (args.some((arg) => !/^[\w.-]+$/.test(arg))) throw new Error(`Not safe for a shell: ${args}`);
  const command = ['docker', 'exec', '--interactive', DEPLOYER, 'sh', '-s', '--', ...args];
  const { status, stdout, stderr } = spawnSync('ssh', [...OPTIONS, SERVER, ...command], {
    input: script,
    encoding: 'utf8',
    timeout: ANSWER_MS,
  });
  if (expected !== 'any' && status !== 0 && !expected.includes(status ?? -1)) {
    throw new CheckFailed(
      `the server did not answer: ${stderr.trim() || `exit code ${status}`}\n\`ssh ${SERVER}\` has to work without a question, and the deployer has to run.`,
    );
  }
  return { status, out: stdout.trim() };
}

export function askServer(): InUse {
  const questions = [
    'docker compose ls --all --quiet',
    `docker exec ${DEPLOYER} ls /state`,
    `docker volume ls --filter label=${VOLUME_LABEL} --format '{{.Label "${VOLUME_LABEL}"}}'`,
    'ss -lntH',
  ];
  const answer = read('ssh', [...OPTIONS, SERVER, questions.join(' && echo / && ')], 'show');
  if (answer === undefined) {
    throw new CheckFailed(
      `the server did not say which names, databases and ports are in use. The reason is above. \`ssh ${SERVER}\` has to work without a question, and the deployer has to run.`,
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

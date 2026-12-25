import { CheckFailed, read } from './run.ts';

/** The server, as ssh on the laptop knows it. */
const SERVER = 'vyoh';
const DEPLOYER = 'platform_deployer-deployer-1';

/** What is in use on the server, which its list does not show. */
export type InUse = {
  /** Every Compose project, also of what is not on the list. */
  names: string[];
  /** What the deployer remembers. It keeps this of a project that left the list. */
  folders: string[];
  ports: number[];
};

/** A command that someone can run to do or see something on the server. */
export const onServer = (command: string) => `ssh ${SERVER} '${command}'`;
export const inDeployer = (command: string) => onServer(`docker exec ${DEPLOYER} ${command}`);
export const deployerLog = onServer(`docker logs --tail 20 ${DEPLOYER}`);

export function askServer(): InUse {
  const questions = [
    'docker compose ls --all --quiet',
    `docker exec ${DEPLOYER} ls /state`,
    'ss -lntH',
  ];
  const options = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10'];
  const answer = read('ssh', [...options, SERVER, questions.join(' && echo / && ')], 'show');
  if (answer === undefined) {
    throw new CheckFailed(
      `the server did not say which names and ports are in use. The reason is above. \`ssh ${SERVER}\` has to work without a question, and the deployer has to run.`,
    );
  }
  return readInUse(answer);
}

/** The three answers, with a line that is only a slash between them. */
export function readInUse(answer: string): InUse {
  const [names = [], folders = [], sockets = []] = answer
    .split(/^\/$/m)
    .map((part) => part.split('\n').filter((line) => line !== ''));
  // The fourth column is the address it listens on, such as 127.0.0.1:2100.
  const ports = sockets.map((line) => Number(/:(\d+)$/.exec(line.split(/\s+/)[3] ?? '')?.[1]));
  return { names, folders, ports };
}

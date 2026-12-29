import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

export const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Nothing with this word may arrive. */
export const MARK = 'hushhush';

export const SYSTEM_LOG = [
  { program: 'kernel', line: 'a line of the system log' },
  { program: 'sshd-session', line: `Invalid user ${MARK} from 203.0.113.9 port 22` },
  { program: 'sudo', line: `deploy : TTY=pts/0 ; COMMAND=/bin/echo ${MARK}` },
  { program: 'ansible-ansible.legacy.copy', line: `Invoked with content=${MARK}` },
  { program: 'python3', line: `ansible-copy Invoked with content=${MARK}` },
];

export type Line = Record<string, string>;

type Answer = { data: { result: { value: [number, string] }[] }; error?: string };

/** What the parts of one run have to say. */
export function storesOf(project: string) {
  const address = (service: string, port: number) =>
    `http://${docker('port', `${project}-${service}-1`, `${port}`).split('\n')[0]}`;

  const logs = async (query: string): Promise<Line[]> => {
    const response = await fetch(`${address('logs', 9428)}/select/logsql/query`, {
      method: 'POST',
      body: new URLSearchParams({ query }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(text);
    return text
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  };

  const numbers = async (query: string): Promise<number[]> => {
    const url = `${address('numbers', 9090)}/api/v1/query?${new URLSearchParams({ query })}`;
    const { data, error } = (await (await fetch(url)).json()) as Answer;
    if (error) throw new Error(error);
    return data.result.map(({ value }) => Number(value[1]));
  };

  return { address, logs, numbers };
}

/** Asks again until the answer is good, and gives the last one either way. */
export async function until<T>(ask: () => Promise<T>, good: (answer: T) => boolean): Promise<T> {
  for (let left = 90; ; left -= 1) {
    const answer = await ask();
    if (good(answer) || left === 0) return answer;
    await wait(1000);
  }
}

type Labels = { project?: string; service?: string; number?: string; oneOff?: boolean };

/** Starts a container with the labels that Compose gives one. */
export function start(name: string, labels: Labels, script: string) {
  const { project, service, number = '1', oneOff = false } = labels;
  const given = {
    ...(project && { project }),
    ...(service && {
      service,
      'container-number': number,
      oneoff: oneOff ? 'True' : 'False',
    }),
  };
  const flags = Object.entries(given).flatMap(([label, value]) => [
    '--label',
    `com.docker.compose.${label}=${value}`,
  ]);
  // With two ports the collector gets it twice from Docker.
  flags.push('--publish', '127.0.0.1::80', '--publish', '127.0.0.1::81');
  docker('run', '--detach', '--name', name, ...flags, 'debian:13-slim', 'sh', '-c', script);
}

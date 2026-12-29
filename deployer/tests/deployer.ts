import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { inject, type TestContext } from 'vitest';
import { readImage } from '../../images/lib/image.ts';
import { USUAL_SERVER } from '../../packages/platform/src/lib/servers.ts';
import { docker, dockerOutput } from '../src/docker.ts';
import type { Entry } from '../src/list.ts';
import { projectOf } from './projects.ts';
import { OWNER, PREFIX } from './versions.ts';

export function entryOf(name: string, port: number): Entry {
  const project = projectOf(name, port);
  return { ...project, address: `${project.name}.example.com`, audience: 'users' };
}

async function newRepos(): Promise<string> {
  const repos = await mkdtemp(join(inject('stateDirectory'), 'repos-'));
  await mkdir(join(repos, OWNER));
  // The repos belong to whoever runs the tests, and git asks root to say that
  // it trusts them. Repos on GitHub do not have this.
  await writeFile(join(repos, 'gitconfig'), '[safe]\n\tdirectory = *\n');
  return repos;
}

type Changes = {
  /** What the list calls the server that it runs on. */
  server?: string;
  /** Of another deployer, which then follows the same list. */
  repos?: string;
  /** For `docker create`. */
  more?: string[];
};

/** The deployer's own image as it runs on the server, but looking every second. */
export async function deployerContainer(
  name: string,
  registry: string,
  onTestFinished: TestContext['onTestFinished'],
  { server = USUAL_SERVER, repos: given, more = [] }: Changes = {},
) {
  const repos = given ?? (await newRepos());
  const container = `${PREFIX}${name}`;
  await docker([
    'create',
    ...['--name', container, '--network', 'host'],
    ...['--volume', '/var/run/docker.sock:/var/run/docker.sock'],
    ...['--volume', `${container}:/state`],
    ...['--volume', `${container}-backups:/backups`],
    ...['--volume', `${repos}:/repos:ro`],
    ...['--env', `SERVER=${server}`, '--env', 'GIT_CONFIG_GLOBAL=/repos/gitconfig'],
    ...['--env', 'LIST_REPO=file:///repos/list.git', '--env', 'REPOS=file:///repos'],
    ...['--env', `REGISTRY=${registry}`, '--env', 'INTERVAL_SECONDS=1'],
    ...more,
    readImage('deployer').tag,
  ]);
  onTestFinished(async () => {
    await docker(['rm', '--force', container]);
  });

  async function log(): Promise<string[]> {
    const { stdout, stderr } = await dockerOutput(['logs', container]);
    return `${stdout}${stderr}`.split('\n').filter(Boolean);
  }

  return {
    repos,
    log,
    start: () => docker(['start', container]),
    /** Asks it to stop, as an update of the deployer does. */
    stop: () => docker(['stop', container]),
    /** Takes it away at once, as a power cut does. */
    kill: () => docker(['kill', container]),
    /** Runs a command in its container. */
    run: (...command: string[]) => docker(['exec', container, ...command]),
    async history(): Promise<string[]> {
      const lines = (await docker(['exec', container, 'cat', '/state/history.jsonl'])).split('\n');
      return lines.map((line) => {
        const { project, deployNumber, result } = JSON.parse(line);
        return `${project.slice(PREFIX.length)} ${deployNumber} ${result}`;
      });
    },
    /** Waits until this is in the log, `times` times in all. */
    async says(message: string, times = 1): Promise<void> {
      const deadline = performance.now() + 100_000;
      for (;;) {
        const lines = await log();
        if (lines.filter((line) => line.includes(message)).length >= times) return;
        if (performance.now() > deadline) {
          throw new Error(`It never said "${message}":\n${lines.join('\n')}`);
        }
        await sleep(100);
      }
    },
  };
}

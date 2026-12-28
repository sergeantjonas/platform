import { SERVICE } from '../../../packages/platform/src/lib/database.ts';
import { DEPLOY_NUMBER_LABEL, type Container as Known } from '../docker.ts';
import { askDocker } from './docker-api.ts';

const HOUR_MS = 60 * 60 * 1000;
/** So many restarts in an hour are a problem. */
const MOST_RESTARTS = 3;

/** Every container on the server, also of what is not a project of the platform. */
export type Container = {
  /** Such as `vyoh-gg/api`, and `hello/database` for the database of a project. */
  name: string;
  id: string;
  /** Of one that the deployer brought live. */
  deployNumber?: number;
  createdAt: number;
  status: Known['status'];
  /** Whether Docker has to start it again when it stops. */
  hasToRun: boolean;
  restarts: number;
  exitCode: number;
  ranOutOfMemory: boolean;
  /** Why it could not start, or empty. */
  error: string;
  /** In bytes, and only of one that runs. */
  memory?: number;
  /** Left out when it has none. */
  memoryLimit?: number;
  /** Since it started. Only of one that runs. */
  cpuSeconds?: number;
};

type Listed = { Id: string; Names: string[]; Labels: Record<string, string> };
type Inspected = {
  Created: string;
  RestartCount: number;
  State: { Status: Known['status']; ExitCode: number; OOMKilled: boolean; Error: string };
  HostConfig: { Memory: number; RestartPolicy: { Name: string } };
};
type Stats = {
  memory_stats: { usage?: number; stats?: { inactive_file?: number } };
  cpu_stats: { cpu_usage: { total_usage: number } };
};

/** All of them, or it throws: what a report leaves out does not exist any more for pulse. */
export async function lookAtContainers(): Promise<Container[]> {
  const listed = await askDocker<Listed[]>('/containers/json?all=true');
  if (!listed) throw new Error('Docker does not say which containers there are');
  const all = await Promise.all(listed.map(lookAt));
  const newest = new Map<string, Container>();
  // While Compose replaces one, there are two with the same name.
  for (const one of all.filter((each) => each !== undefined)) {
    const other = newest.get(one.name);
    if (!other || other.createdAt < one.createdAt) newest.set(one.name, one);
  }
  return [...newest.values()].sort((one, other) => (one.name < other.name ? -1 : 1));
}

/** Returns nothing for one that went away since it was listed. */
async function lookAt(listed: Listed): Promise<Container | undefined> {
  const path = `/containers/${listed.Id}`;
  const found = await askDocker<Inspected>(`${path}/json`);
  if (!found) return undefined;
  const { Created, RestartCount, State, HostConfig } = found;
  const limit = HostConfig.Memory;
  const deployNumber = listed.Labels[DEPLOY_NUMBER_LABEL];
  return {
    name: nameOf(listed),
    id: listed.Id,
    ...(deployNumber && { deployNumber: Number(deployNumber) }),
    createdAt: Date.parse(Created),
    status: State.Status,
    hasToRun: hasToRun(HostConfig.RestartPolicy.Name, State.ExitCode),
    restarts: RestartCount,
    exitCode: State.ExitCode,
    ranOutOfMemory: State.OOMKilled,
    error: State.Error,
    ...(limit > 0 && { memoryLimit: limit }),
    ...(State.Status === 'running' && (await numbersOf(path))),
  };
}

async function numbersOf(path: string): Promise<Pick<Container, 'memory' | 'cpuSeconds'>> {
  // Without `one-shot` Docker takes a second to compare two of them.
  const stats = await askDocker<Stats>(`${path}/stats?stream=false&one-shot=true`);
  const { usage, stats: more } = stats?.memory_stats ?? {};
  // It stopped just now.
  if (!stats || usage === undefined) return {};
  return {
    // As `docker stats` counts: without the files that the kernel can let go.
    memory: Math.max(0, usage - (more?.inactive_file ?? 0)),
    cpuSeconds: stats.cpu_stats.cpu_usage.total_usage / 1e9,
  };
}

/** By its project and its own name there. The deployer calls the project of a database after it. */
function nameOf({ Id, Names, Labels }: Listed): string {
  const own = Names[0]?.replace(/^\//, '') ?? Id;
  const project = Labels['com.docker.compose.project'];
  if (!project) return `docker/${own}`;
  const service = Labels['com.docker.compose.service'];
  // One that someone started beside the others, for one command.
  if (!service || Labels['com.docker.compose.oneoff'] === 'True') return `${project}/${own}`;
  if (service === SERVICE) return `${project.replace(/_database$/, '')}/${service}`;
  const number = Labels['com.docker.compose.container-number'] ?? '1';
  return `${project}/${service}${number === '1' ? '' : `-${number}`}`;
}

/** Without such a rule it stops when it is done, as a migration does. */
function hasToRun(rule: string, exitCode: number): boolean {
  return rule === 'always' || rule === 'unless-stopped' || (rule === 'on-failure' && exitCode > 0);
}

/** What the deployer remembers about a container, by its name. */
export type Followed = {
  id: string;
  /** What Docker counted the last time. */
  restarts: number;
  /** When a restart was seen, for each one of the last hour. */
  restartedAt: number[];
  /** What pulse hears: only from the first time on that something was wrong. */
  told?: { outcome: 'ok' | 'failed'; time: string; text?: string };
};

/**
 * Works out whether a container turned bad, or good again. `stoodStill` is whether it
 * did not run the last time either, though it had to.
 */
export function follow(
  container: Container,
  before: Followed | undefined,
  stoodStill: boolean,
  now: Date,
): Followed {
  const { id, restarts } = container;
  const hourAgo = now.getTime() - HOUR_MS;
  const isSame = before?.id === id;
  // Of one that is new here, nobody knows when that was, unless all of it is in this hour.
  const counted = isSame ? before.restarts : container.createdAt > hourAgo ? 0 : restarts;
  // Docker counts from zero again when it or someone else started it.
  const more = restarts >= counted ? restarts - counted : restarts;
  const restartedAt = [
    ...(isSame ? before.restartedAt : []),
    ...Array<number>(more).fill(now.getTime()),
  ].filter((time) => time > hourAgo);
  const text = whatIsWrong(container, restartedAt.length, stoodStill);
  const wasWrong = before?.told?.outcome === 'failed';
  const time = now.toISOString();
  let told = before?.told;
  if (text !== undefined && !wasWrong) told = { outcome: 'failed', time, text };
  if (text === undefined && wasWrong && !standsStill(container)) told = { outcome: 'ok', time };
  return { id, restarts, restartedAt, ...(told && { told }) };
}

/** For one that is not judged now. What it did until now does not count later either. */
export const leaveOut = ({ id, restarts }: Container, before: Followed | undefined): Followed => ({
  id,
  restarts,
  restartedAt: [],
  ...(before?.told && { told: before.told }),
});

export const standsStill = ({ hasToRun, status }: Container) => hasToRun && status !== 'running';

function whatIsWrong(
  container: Container,
  restarts: number,
  stoodStill: boolean,
): string | undefined {
  const { status, error, exitCode, ranOutOfMemory } = container;
  // Docker forgets how it ended as soon as it runs again.
  const hasEnded = status === 'exited' || status === 'restarting';
  const code = `with exit code ${exitCode}${ranOutOfMemory ? ', out of memory' : ''}`;
  const ended = error ? `could not start: ${error}` : hasEnded && `stopped ${code}`;
  if (restarts >= MOST_RESTARTS) {
    return `it restarted ${restarts} times in an hour${ended ? `, and ${ended}` : ''}`;
  }
  if (!stoodStill || !standsStill(container)) return undefined;
  return ended ? `it ${ended}` : `it has to run, and Docker calls it ${status}`;
}

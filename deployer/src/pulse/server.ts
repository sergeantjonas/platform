import { readFile, statfs } from 'node:fs/promises';
import { freemem, totalmem } from 'node:os';
import { join } from 'node:path';
import { SERVICE, VOLUME_LABEL } from '../../../packages/platform/src/lib/database.ts';
import type { Fact } from '../../../packages/platform/src/lib/pulse.ts';
import type { Version } from '../deploy.ts';
import { type Facts, keepCopy, readFacts } from '../files.ts';
import type { Entry, Wanted } from '../list.ts';
import {
  type Container,
  type Followed,
  follow,
  leaveOut,
  lookAtContainers,
  standsStill,
} from './containers.ts';
import { askDocker } from './docker-api.ts';

/** Without a new report for this long, pulse calls the server silent. */
const NEXT_WITHIN_MS = 5 * 60 * 1000;
const GB = 1024 ** 3;
/** The second server refuses copies of backups below 20. */
const LEAST_DISK = 25 * GB;
const CONTAINERS = 'containers.json';
/**
 * After a restart of the server a container can stop a few times until its database is
 * there. The deployer starts with the rest, so that is the time from its own start.
 */
export const SETTLE_MS = 3 * 60 * 1000;

/** A project on the list, and what it wants as far as that is known since the start. */
export type Listed = { entry: Entry; wanted: Wanted | undefined };

/**
 * Makes the report of every minute, and follows the containers from one to the next.
 * Throws when it cannot see everything: a report without a part says that it is gone.
 */
export function reporter(server: string, stateDirectory: string, settleMs = SETTLE_MS) {
  const settledAt = performance.now() + settleMs;
  let stoodStill = new Set<string>();

  return async (listed: Listed[]): Promise<{ report: Fact; containers: Fact[] }> => {
    const [containers, databases, disk, projects] = await Promise.all([
      lookAtContainers(),
      findDatabases(),
      statfs(stateDirectory),
      Promise.all(
        listed.map(async ({ entry, wanted }) => ({
          entry,
          wanted,
          facts: await readFacts(join(stateDirectory, entry.name)),
        })),
      ),
    ]);

    const now = new Date();
    const path = join(stateDirectory, CONTAINERS);
    const before = await readFollowed(path);
    const isSettling = performance.now() < settledAt;
    const factsOf = new Map(projects.map(({ entry, facts }) => [entry.name, facts]));
    const followed: Record<string, Followed> = {};
    const standStill = new Set<string>();
    for (const container of containers) {
      const { name } = container;
      if (isSettling || itsDeployTells(container, factsOf)) {
        followed[name] = leaveOut(container, before[name]);
        continue;
      }
      if (standsStill(container)) standStill.add(name);
      followed[name] = follow(container, before[name], stoodStill.has(name), now);
    }
    stoodStill = standStill;
    await keepCopy(path, `${JSON.stringify(followed, null, 2)}\n`);

    const free = disk.bavail * disk.bsize;
    const time = now.toISOString();
    const report: Fact = {
      id: `${server}/${time}`,
      type: 'gg.vyoh.server',
      subject: server,
      time,
      data: {
        ...judgeDisk(free),
        nextBefore: new Date(now.getTime() + NEXT_WITHIN_MS).toISOString(),
        disk: { free, total: disk.blocks * disk.bsize },
        // Of the server, also from inside a container.
        memory: { available: freemem(), total: totalmem() },
        projects: projects.map(({ entry: { name, address, audience }, wanted, facts }) => ({
          name,
          address,
          audience,
          live: facts.lastGood && numbersOf(facts.lastGood),
          wanted: wanted ? numbersOf(wanted.version) : null,
          hold: wanted?.hold ?? null,
        })),
        containers: containers.map(describe),
        databases,
      },
    };
    return { report, containers: Object.entries(followed).flatMap(toldAbout) };
  };
}

export const judgeDisk = (free: number): Fact['data'] =>
  free >= LEAST_DISK
    ? { outcome: 'ok' }
    : { outcome: 'failed', text: `only ${(free / GB).toFixed(1)} GB of its disk is free` };

/**
 * Whether a container is in the hands of the deployer: it is a new version in its first
 * minute or one that broke, the site could not be brought back, or it was stopped for a
 * restore or a swap.
 */
function itsDeployTells({ name, deployNumber }: Container, factsOf: Map<string, Facts>): boolean {
  const [project = '', own] = name.split('/');
  const facts = factsOf.get(project);
  if (!facts || own === SERVICE) return false;
  const isLive = facts.lastGood !== null && facts.lastGood.deployNumber === deployNumber;
  return !isLive || Boolean(facts.down || facts.stoppedToRestore || facts.stoppedToSwap);
}

const numbersOf = ({ deployNumber, commit }: Version) => ({ deployNumber, commit });

const describe = (container: Container) => {
  const { name, status, restarts, memory, memoryLimit, cpuSeconds } = container;
  return { name, status, restarts, memory, memoryLimit, cpuSeconds };
};

const toldAbout = ([name, { told }]: [string, Followed]): Fact[] => {
  if (!told) return [];
  const { time, ...data } = told;
  return [{ id: `${name}/${time}`, type: 'gg.vyoh.container', subject: name, time, data }];
};

/** By the label that the nightly backups look for too, so both give the same names. */
async function findDatabases(): Promise<string[]> {
  const filters = encodeURIComponent(JSON.stringify({ label: [VOLUME_LABEL] }));
  type Found = { Volumes: { Labels: Record<string, string> }[] | null };
  const found = await askDocker<Found>(`/volumes?filters=${filters}`);
  if (!found) throw new Error('Docker does not say which volumes there are');
  return (found.Volumes ?? []).flatMap(({ Labels }) => Labels[VOLUME_LABEL] || []).sort();
}

async function readFollowed(path: string): Promise<Record<string, Followed>> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) ?? {};
  } catch (error) {
    const isDamaged = error instanceof SyntaxError;
    if (isDamaged || (error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
}

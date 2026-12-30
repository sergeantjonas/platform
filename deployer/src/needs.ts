import { DATABASE_MEMORY, SERVICE } from '../../packages/platform/src/lib/database.ts';
import {
  APP,
  type ContainerNeeds,
  type Limits,
  migrationLimits,
  type Needs,
  readNeeds,
} from '../../packages/platform/src/lib/needs.ts';
import { WEB } from '../../packages/platform/src/lib/servers.ts';
import type { Project } from './deploy.ts';
import type { Container, Labels } from './docker.ts';

const read = (labels: Labels) => readNeeds(labels.needs, labels.database !== '');

/** Whether the address of a project leads to this container. One of a version is it. */
export const isMain = (name: string) => name === APP || name === WEB;

/** What to call a container in a message about its version. */
export const whichOf = (name: string) => (name === APP ? 'it' : name);

/** What is wrong with a version, and in which of its containers. */
export type Fault = { reason: string; containers: string[] };

/** Returns what is wrong with what an image asks for, if anything. */
export function faultInNeeds(labels: Labels): string | undefined {
  const { needs, fault } = read(labels);
  if (!needs) return fault;
  const names = Object.keys(needs.containers);
  // The others would find it in the place of their database, which has that name too.
  if (names.includes(SERVICE)) return `its image has a container called ${SERVICE}`;
  if (names.filter(isMain).length === 1) return undefined;
  return `its image has ${names.join(' and ')}, and the address needs one called ${WEB} or ${APP}`;
}

/**
 * Returns what an image asks for that this deployer cannot do yet, if anything.
 * That is no fault of the version, so it waits for a newer deployer.
 */
export function newInNeeds(labels: Labels): string | undefined {
  const { databaseMemory = DATABASE_MEMORY } = read(labels).needs ?? {};
  if (databaseMemory === DATABASE_MEMORY) return undefined;
  return `its image asks for ${databaseMemory} MB for its database, and this deployer gives ${DATABASE_MEMORY}`;
}

/** What a version asks for. Throws when its image cannot say it. */
function needsIn(labels: Labels): Needs {
  const { needs, fault } = read(labels);
  if (!needs) throw new Error(fault);
  return needs;
}

/** The names of all the secrets that a version asks for, each of them once. */
export const secretsIn = (labels: Labels): string[] => [
  ...new Set(Object.values(needsIn(labels).containers).flatMap(({ secrets }) => secrets)),
];

/** The limits for the migration of a version. */
export const migrationLimitsIn = (labels: Labels): Limits => migrationLimits(needsIn(labels));

/** Of a container that runs, and not of its whole version. */
export const usesDatabase = (container: Container): boolean =>
  read(container).needs?.containers[container.service]?.database ?? false;

const portOf = ({ port, ports }: Project, name: string): number | undefined =>
  isMain(name) ? port : ports?.[name];

/** Returns which containers of a version the list has no port for, if any. */
export function withoutPort(project: Project, labels: Labels): string | undefined {
  const names = Object.keys(needsIn(labels).containers);
  const without = names.filter((name) => portOf(project, name) === undefined);
  return without.length > 0 ? `the list has no port for ${without.join(' and ')}` : undefined;
}

/** The containers of a version, each with its port on the server. Throws when one has none. */
export function containersIn(
  project: Project,
  labels: Labels,
): Record<string, ContainerNeeds & { port: number }> {
  const missing = withoutPort(project, labels);
  if (missing !== undefined) throw new Error(missing);
  const containers = Object.entries(needsIn(labels).containers).map(([name, needs]) => [
    name,
    { ...needs, port: portOf(project, name) as number },
  ]);
  return Object.fromEntries(containers);
}

/**
 * Whether these, all of one version, are every container that it has. One that was
 * never started does not count, and there are two of one whose start was cut off.
 */
export function areComplete(containers: Container[]): boolean {
  const [any] = containers;
  if (!any) return false;
  const names = Object.keys(read(any).needs?.containers ?? { [APP]: undefined });
  return (
    containers.length === names.length &&
    names.every((name) =>
      containers.some(({ service, status }) => service === name && status !== 'created'),
    )
  );
}

/**
 * Those that have to go before containers with these names can start. Compose replaces
 * only one of the same name, so any other would stay, with a port that the next may need.
 */
export const inTheWayOf = (names: string[], containers: Container[]): Container[] =>
  containers.filter(({ service }) => !names.includes(service));

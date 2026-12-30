// What an image needs to run: how much memory, which secrets, and more. The build
// writes it in one label of the image. So it belongs to the version, and going back
// to an older one brings back what that one needed. The deployer follows it on the
// server, and `platform verify` tests with the same limits.
//
// The deployer has no packages in its image. So this file imports none.

import { DATABASE_MEMORY, LEAST_DATABASE_MEMORY, MOST_DATABASE_MEMORY } from './database.ts';
import { SECRET_NAME } from './secrets.ts';

export const NEEDS_LABEL = 'gg.vyoh.run';
const FORMAT = 1;

/** The one container of a project that does not name its containers. */
export const APP = 'app';
export const CONTAINER_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Memory is in MB. */
export type Limits = { memory: number; cpus: number };
/** For a container that asks for nothing else, and for an image without the label. */
export const USUAL: Limits = { memory: 256, cpus: 1 };
/** All projects share one server. */
export const MOST: Limits = { memory: 2048, cpus: 4 };

export type ContainerNeeds = Limits & {
  /** Its command. Left out: the one of the image. */
  start?: string;
  /** Whether it reaches the project's database. */
  database: boolean;
  /** The names of the secrets that it gets. */
  secrets: string[];
};

export type Needs = {
  containers: Record<string, ContainerNeeds>;
  /** In MB, and only for a project with a database. */
  databaseMemory?: number;
};

/** What a project with these containers needs, and this much memory for its database. */
export function needsOf(
  containers: Needs['containers'],
  databaseMemory: number = DATABASE_MEMORY,
): Needs {
  const hasDatabase = Object.values(containers).some(({ database }) => database);
  return { containers, ...(hasDatabase && { databaseMemory }) };
}

/** The text of the label. */
export const writeNeeds = (needs: Needs): string => JSON.stringify({ format: FORMAT, ...needs });

/** Those of the container with the database. Of several, the one with the most memory. */
export function migrationLimits({ containers }: Needs): Limits {
  const [most = USUAL] = Object.values(containers)
    .filter(({ database }) => database)
    .toSorted((one, other) => other.memory - one.memory);
  return { memory: most.memory, cpus: most.cpus };
}

/** Reads the label, or says what is wrong with it. */
export function readNeeds(
  label: string,
  hasDatabase: boolean,
): { needs: Needs; fault?: undefined } | { fault: string; needs?: undefined } {
  if (label === '') {
    const app = { ...USUAL, database: hasDatabase, secrets: [] };
    return { needs: { containers: { [APP]: app } } };
  }
  const wrong = (why: string) => ({ fault: `its label ${NEEDS_LABEL} ${why}` });
  let content: unknown;
  try {
    content = JSON.parse(label);
  } catch {
    return wrong('is not JSON');
  }
  if (!isObject(content) || content.format !== FORMAT) {
    const format = JSON.stringify(isObject(content) ? content.format : undefined);
    return wrong(`has format ${format}, and this deployer reads format ${FORMAT}`);
  }

  const { format: _, containers, databaseMemory, ...unknown } = content;
  const named = isObject(containers) ? Object.entries(containers) : [];
  if (named.length === 0) return wrong('names no container');
  const mistakes = named.flatMap(([name, container]) => mistakesIn(name, container));
  mistakes.push(...fieldsIn(unknown));
  if (databaseMemory !== undefined && !(hasDatabase && isAmount(databaseMemory))) {
    mistakes.push(
      `${JSON.stringify(databaseMemory)} MB for ${hasDatabase ? 'the' : 'no'} database`,
    );
  } else if (databaseMemory !== undefined && !isDatabaseMemory(databaseMemory)) {
    mistakes.push(
      `${databaseMemory} MB for the database, where it can be ${LEAST_DATABASE_MEMORY} to ${MOST_DATABASE_MEMORY}`,
    );
  }
  if (mistakes.length > 0) return wrong(`has ${mistakes.join(' and ')}`);

  const needs = { containers, databaseMemory } as Needs;
  // What the containers say and the label for the database have to agree: without
  // that, one would start without its data, or a migration without its limits.
  const uses = Object.values(needs.containers).some((container) => container.database);
  if (uses === hasDatabase) return { needs };
  return wrong(
    uses ? 'gives a database to a project without one' : 'gives its database to no container',
  );
}

function mistakesIn(name: string, container: unknown): string[] {
  if (!CONTAINER_NAME.test(name)) return [`the container ${JSON.stringify(name)}`];
  if (!isObject(container)) return [`nothing for ${name}`];
  const { memory, cpus, database, secrets, start, ...unknown } = container;
  const isStart = start === undefined || (typeof start === 'string' && start.trim() !== '');
  const areNames =
    Array.isArray(secrets) &&
    secrets.every((secret) => typeof secret === 'string' && SECRET_NAME.test(secret));
  return [
    (isAmount(memory) && memory <= MOST.memory) ||
      `${JSON.stringify(memory)} MB of memory for ${name}, where the most is ${MOST.memory}`,
    (typeof cpus === 'number' && cpus > 0 && cpus <= MOST.cpus) ||
      `${JSON.stringify(cpus)} cores for ${name}, where the most is ${MOST.cpus}`,
    typeof database === 'boolean' || `no word on the database for ${name}`,
    areNames || `a wrong name of a secret for ${name}`,
    isStart || `an empty start for ${name}`,
    ...fieldsIn(unknown, ` for ${name}`),
  ].filter((mistake) => mistake !== true);
}

/** One that this deployer does not know can matter, so it does not pass over it. */
const fieldsIn = (unknown: object, where = '') =>
  Object.keys(unknown).map((field) => `the unknown field ${JSON.stringify(field)}${where}`);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;
const isDatabaseMemory = (value: unknown) =>
  isAmount(value) && value >= LEAST_DATABASE_MEMORY && value <= MOST_DATABASE_MEMORY;

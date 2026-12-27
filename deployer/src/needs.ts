import { DATABASE_MEMORY } from '../../packages/platform/src/lib/database.ts';
import { APP, type ContainerNeeds, readNeeds } from '../../packages/platform/src/lib/needs.ts';
import type { Labels } from './docker.ts';

const read = (labels: Labels) => readNeeds(labels.needs, labels.database !== '');

/** Returns what is wrong with what an image asks for, if anything. */
export const faultInNeeds = (labels: Labels): string | undefined => read(labels).fault;

/**
 * Returns what an image asks for that this deployer cannot do yet, if anything.
 * That is no fault of the version, so it waits for a newer deployer.
 */
export function newInNeeds(labels: Labels): string | undefined {
  const { needs } = read(labels);
  if (!needs) return undefined;
  const { containers, databaseMemory = DATABASE_MEMORY } = needs;
  const names = Object.keys(containers);
  if (names.join() !== APP) {
    return `its image has ${names.join(' and ')}, and this deployer starts one container, called ${APP}`;
  }
  if (containers[APP]?.start !== undefined) {
    return `its image has a command for ${APP}, and this deployer only starts the image's own`;
  }
  if (databaseMemory !== DATABASE_MEMORY) {
    return `its image asks for ${databaseMemory} MB for its database, and this deployer gives ${DATABASE_MEMORY}`;
  }
  return undefined;
}

/** What the container of a version asks for. Throws when its image cannot say it. */
export function appIn(labels: Labels): ContainerNeeds {
  const { needs, fault } = read(labels);
  const app = needs?.containers[APP];
  if (!app) throw new Error(fault ?? `its image has no container called ${APP}`);
  return app;
}

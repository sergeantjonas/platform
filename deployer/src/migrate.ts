import { MIGRATION_MINUTES, TABLE_IN_USE } from '../../packages/platform/src/lib/database.ts';
import { type GivenToMigration, migrateNameOf, startMigration } from './compose.ts';
import type { Project, Version } from './deploy.ts';
import { containersOf, docker, TookTooLong } from './docker.ts';

/**
 * Runs the migration of a version, in a container of its own. That stays when it
 * is over, because it holds the reason of a failure. A migration that already
 * ran has nothing left to do, so this can be repeated.
 */
export async function migrate(
  project: Project,
  version: Version,
  directory: string,
  given: GivenToMigration,
): Promise<'done' | 'table in use' | { fault: string }> {
  const fault = await startMigration(project, version, directory, given);
  if (fault) return { fault: `its migration failed: ${fault.reason}` };
  const exitCode = await endOf(project);
  if (exitCode === undefined) {
    return { fault: `its migration was not done within ${MIGRATION_MINUTES} minutes` };
  }
  if (exitCode === 0) return 'done';
  if (exitCode === TABLE_IN_USE) return 'table in use';
  return { fault: `its migration ended with exit code ${exitCode}` };
}

/** The exit code of the migration, or `undefined` when it does not end in time. */
async function endOf(project: Project): Promise<number | undefined> {
  const find = async () => {
    const [container] = await containersOf(migrateNameOf(project));
    if (!container) throw new Error('the container of its migration is gone');
    return container;
  };
  const { id } = await find();
  try {
    const exitCode = await docker(['wait', id], MIGRATION_MINUTES * 60 * 1000);
    // Without this, no answer would count as 0.
    if (!/^\d+$/.test(exitCode)) throw new Error(`docker wait said "${exitCode}"`);
    return Number(exitCode);
  } catch (error) {
    // Docker itself can also be what does not answer.
    if (error instanceof TookTooLong && (await find()).status === 'running') return undefined;
    throw error;
  }
}

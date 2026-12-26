import { parse } from 'jsonc-parser';
import { MIGRATION_FILE } from './database.ts';
import { short } from './deploy-branch.ts';
import { misfits } from './fits.ts';
import { localUrl, runMigrations, startThrowaway } from './postgres.ts';
import { readProject } from './project.ts';
import { PROJECT_FILE } from './project-file.ts';
import { CheckFailed, needDocker, read } from './run.ts';
import { newSources, SCHEMA_FILE, tablesIn } from './source.ts';

/**
 * Refuses to go back to a commit whose tables are not all there any more. The
 * database keeps every migration that ran, and `/health` would call that version
 * good. `deployed` is every commit that was ever deployed, the newest first.
 */
export async function needToFit(commit: string, deployed: string[]): Promise<void> {
  const file = read('git', ['show', `${commit}:./${PROJECT_FILE}`]);
  const usesDatabase = file !== undefined && parse(file)?.database !== undefined;
  if (!usesDatabase || !has(commit, SCHEMA_FILE)) return;
  // A project can have dropped its database since, and that still has them all.
  const newest = deployed.find((one) => has(one, MIGRATION_FILE));
  // Then the version that goes live brings every migration itself.
  if (newest === undefined || isAncestor(newest, commit)) return;

  console.log(`Asking whether commit ${short(commit)} can work with the database as it is now.`);
  const anyway = `\`pnpm platform deploy ${short(commit)} --anyway\` goes back without asking.`;
  const sources = newSources();
  try {
    needDocker();
    const database = await startThrowaway(readProject().name);
    try {
      const folder = sources.of(newest);
      runMigrations(localUrl(database.port), folder);
      const tables = tablesIn(sources.of(commit), `of commit ${short(commit)}`);
      const wrong = misfits(tables, database.container, 'app');
      if (wrong.length > 0) {
        throw new CheckFailed(
          `commit ${short(commit)} cannot work with the database as commit ${short(newest)} left it:\n  ${wrong.join('\n  ')}\nGo back to a newer commit.`,
        );
      }
    } finally {
      await database.stop();
    }
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    throw new CheckFailed(`${error.message}\n${anyway}`);
  } finally {
    sources.remove();
  }
}

const has = (commit: string, file: string) =>
  read('git', ['cat-file', '-e', `${commit}:./${file}`]) !== undefined;

const isAncestor = (older: string, newer: string) =>
  read('git', ['merge-base', '--is-ancestor', older, newer]) !== undefined;

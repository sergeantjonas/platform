import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { commitBefore } from '../lib/before.ts';
import { short } from '../lib/deploy-branch.ts';
import { misfits, OPTIONAL, type Table, UNKNOWN } from '../lib/fits.ts';
import { ask, localUrl, runMigrations, startThrowaway, type Throwaway } from '../lib/postgres.ts';
import { readProject } from '../lib/project.ts';
import { CheckFailed, needDocker, read } from '../lib/run.ts';
import {
  addMigration,
  MIGRATIONS,
  migrationsIn,
  newSources,
  readMigration,
  SCHEMA_FILE,
  tablesIn,
  takeMigrations,
} from '../lib/source.ts';
import { unclearTimes } from '../lib/times.ts';

/** A version that has to go on with the database after the change. */
type Other = {
  commit: string;
  which: string;
  /** Where its code is. */
  folder: string;
};

/**
 * Refuses a new column for a moment without its zone, or for a day that is a moment.
 * Runs the migrations on an empty database, and asks whether schema.ts says the
 * same as they do. Then it asks after every new one whether the version from
 * before the change can still work: that one runs while the migration does, and
 * comes back when the new one is refused.
 */
export async function migrations(): Promise<void> {
  needDocker();
  const { name, address } = readProject();
  const sources = newSources();
  let database: Throwaway | undefined;
  try {
    if (!existsSync(SCHEMA_FILE)) return withoutDrizzle();
    const commit = commitBefore();
    const before = commit && {
      commit,
      which: 'from before this change',
      folder: sources.of(commit),
    };
    if (before) refuseChanged(before);
    database = await startThrowaway(name);
    fitsItself(database, sources.now(), before || undefined);

    if (before) fitsOther(database, before, before, sources.now());
    const live = await liveVersion(address);
    if (live !== undefined && live !== commit) {
      const other = { commit: live, which: 'which is live', folder: sources.of(live) };
      fitsOther(database, other, before || other, sources.now());
    } else if (!before) {
      console.log('Nothing to compare with: there is no earlier commit.');
    }
  } finally {
    await database?.stop();
    sources.remove();
  }
}

/** A project can bring its own tool, and then only its image test runs the migrations. */
function withoutDrizzle(): void {
  const { dependencies = {} } = JSON.parse(readFileSync('package.json', 'utf8'));
  if ('drizzle-orm' in dependencies) {
    throw new CheckFailed(
      `there is no ${SCHEMA_FILE}. It has to export every table, because this check reads them there.`,
    );
  }
  console.log(
    'This project does not use Drizzle, so this cannot tell whether the previous version can work with its migrations.',
  );
}

/** One that is on main may have run already, and Drizzle does not run it again. */
function refuseChanged({ commit, folder: before }: Other): void {
  const wrong = migrationsIn(before).flatMap((name) => {
    if (!existsSync(join(MIGRATIONS, name, 'migration.sql'))) return [`${name} is gone`];
    return readMigration('.', name) === readMigration(before, name) ? [] : [`${name} is changed`];
  });
  if (wrong.length === 0) return;
  throw new CheckFailed(
    `a migration that is on main may have run on the server already, so it has to stay as it is:\n  ${wrong.join('\n  ')}\nPut it back with \`git checkout ${short(commit)} -- ${MIGRATIONS}/<name>\`, and write a new one that changes it with \`pnpm db:generate\`.`,
  );
}

/** Whether somebody forgot to write a migration. */
function fitsItself(database: Throwaway, folder: string, before?: Other): void {
  const count = migrationsIn(folder).length;
  if (count === 0) {
    throw new CheckFailed(`there is no migration in ${MIGRATIONS}. Run \`pnpm db:generate\`.`);
  }
  const tables = tablesIn(folder, 'of this change');
  refuseUnclear(tables, before);
  runMigrations(makeEmpty(database, 'own'), folder);
  const found = misfits(tables, database.container, 'own', { isOwn: true });
  // The first half of making a column required: the code has to stop leaving it
  // empty before a migration can forbid it.
  const halves = found.filter((one) => one.endsWith(OPTIONAL));
  const wrong = found.filter((one) => !halves.includes(one));
  if (wrong.length > 0) {
    // For a column that goes, that would write the migration that drops it.
    const wayOut = wrong.some((one) => one.includes(UNKNOWN))
      ? 'A column that is removed has to be optional first. `pnpm drizzle-kit generate --custom` makes an empty migration for that, with ALTER TABLE … ALTER COLUMN … DROP NOT NULL. For any other change, run `pnpm db:generate`.'
      : 'Run `pnpm db:generate`, and commit what it writes.';
    throw new CheckFailed(
      `the migrations do not make the tables that ${SCHEMA_FILE} describes:\n  ${wrong.join('\n  ')}\n${wayOut}`,
    );
  }
  console.log(
    `${count === 1 ? 'The migration makes' : `The ${count} migrations make`} the tables that ${SCHEMA_FILE} describes.`,
  );
  if (halves.length > 0) {
    console.log(
      `Only this is still to come, because ${SCHEMA_FILE} requires it:\n  ${halves.join('\n  ')}\nOnce this version is live, \`pnpm db:generate\` writes the migration for that.`,
    );
  }
}

/**
 * Whether another version can work after each new migration. What it could not
 * work with before that counts for nothing: a migration that is on `main` has to
 * stay, also when the site went back to a version that is too old for it.
 * `folder` has the code of the change, and gets the migrations one by one.
 */
function fitsOther(
  database: Throwaway,
  { commit, which, folder: its }: Other,
  main: Other,
  folder: string,
): void {
  const version = `commit ${short(commit)}, ${which},`;
  if (!existsSync(join(its, SCHEMA_FILE)) || migrationsIn(its).length === 0) {
    console.log(`Nothing to compare with: ${version} has no migrations.`);
    return;
  }
  // The live version can have some that main did not have yet when this run was made.
  takeMigrations(its, folder);
  for (const name of migrationsIn(main.folder)) addMigration(main.folder, folder, name);
  const known = migrationsIn(folder);
  const added = migrationsIn('.').filter((name) => !known.includes(name));
  if (added.length === 0) {
    console.log(`There is no new migration for commit ${short(commit)}, ${which}.`);
    return;
  }
  const tables = tablesIn(
    its,
    `of commit ${short(commit)}`,
    'When a new version of a package is the reason, merge that first, without a migration.',
  );
  const copy = `since_${short(commit)}`;
  const url = makeEmpty(database, copy);
  runMigrations(url, folder);
  const already = misfits(tables, database.container, copy);
  for (const name of added) {
    addMigration('.', folder, name);
    runMigrations(url, folder);
    const wrong = misfits(tables, database.container, copy).filter((one) => !already.includes(one));
    if (wrong.length > 0) {
      throw new CheckFailed(
        `${version} cannot work after the migration ${name}:\n  ${wrong.join('\n  ')}\nIt runs while the migration does, and comes back when the new version is refused. Something new has to be optional or have a default. To remove, rename or require something, first merge that in ${SCHEMA_FILE} alone. Once that is live, a second change can bring the migration.`,
      );
    }
  }
  console.log(`C${version.slice(1)} can work after each new migration: ${added.join(', ')}`);
}

/**
 * Only for a new column. One that is on main has to stay for a while, because the version
 * from before uses it, and a change of something else has to get through meanwhile.
 */
function refuseUnclear(tables: Table[], before?: Other): void {
  const found = unclearTimes(tables);
  if (found.length === 0) return;
  const known = before ? unclearBefore(before, found) : [];
  const wrong = found.filter((one) => !known.includes(one));
  if (wrong.length > 0) {
    throw new CheckFailed(
      `${SCHEMA_FILE} has new columns that lose which moment or day was meant:\n  ${wrong.join('\n  ')}\nAfter another type, run \`pnpm db:generate\` again.`,
    );
  }
  console.log(
    `These columns lose which moment or day was meant. They are on main already, so they may stay:\n  ${found.join('\n  ')}\nA day needs no migration. For a moment, add a column beside it, copy the old values into it in that migration, fill both, and remove the old one once that is live.`,
  );
}

function unclearBefore({ commit, folder }: Other, found: string[]): string[] {
  if (!existsSync(join(folder, SCHEMA_FILE))) return [];
  try {
    return unclearTimes(tablesIn(folder, `of commit ${short(commit)}`));
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    // A new Drizzle can be the reason, and that has to be merged first.
    console.log(
      `Nothing says which columns are new, because ${SCHEMA_FILE} from before this change cannot be read.`,
    );
    return found;
  }
}

function makeEmpty({ container, port }: Throwaway, name: string): string {
  ask(container, `create database ${name} owner app`);
  return localUrl(port, name);
}

/**
 * The commit that the site runs, which is older than the one before when the
 * deploy in between was refused. Only for a pull request: after the merge the
 * migration is on main, and a red check would leave no way out.
 */
async function liveVersion(address: string): Promise<string | undefined> {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') return undefined;
  const commit = await askCommit(address);
  if (commit === undefined) {
    console.log(
      `https://${address} does not say which commit it runs, so this only compares with the commit before the change.`,
    );
    return undefined;
  }
  const isThere = () => read('git', ['cat-file', '-e', `${commit}^{commit}`]) !== undefined;
  if (!isThere())
    read('git', ['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', commit], 'show');
  if (!isThere()) {
    throw new CheckFailed(
      `https://${address} runs commit ${commit}, and git could not get that from GitHub. Without it nobody can tell whether the version that is live can work with the migrations.`,
    );
  }
  return commit;
}

/** Also from a site that says it is not well: it knows its commit. */
async function askCommit(address: string): Promise<string | undefined> {
  try {
    const response = await fetch(`https://${address}/health`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    const { commit } = (await response.json()) as { commit?: unknown };
    return typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit) ? commit : undefined;
  } catch {
    return undefined;
  }
}

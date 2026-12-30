import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'vitest';
import { databaseContainerOf } from '../src/database.ts';
import type { Project } from '../src/deploy.ts';
import { dump } from '../src/dump.ts';
import { liveProject, query } from './halfway.ts';
import { folders } from './projects.ts';
import type { Fault } from './versions.ts';

export const GOOD = 'none, with a database';
export const DUMP = 'nightly-2026-12-27T02-30-00Z.dump';

/**
 * A project with version 1 live, a dump of its data, and damage after that. What
 * `prepare` makes is in the dump too.
 */
export async function damagedProject(
  name: string,
  port: number,
  context: TestContext,
  {
    prepare = '',
    version = GOOD,
    ports,
  }: { prepare?: string; version?: Fault; ports?: Project['ports'] } = {},
) {
  const live = await liveProject(name, port, context, [version, GOOD], {}, ports);
  const { project, directory } = live;
  await query(project, `set role app; create table kept as select 42 as value; ${prepare}`);
  const dumps = join(folders.backupsDirectory, project.name);
  await mkdir(dumps);
  await dump(await databaseContainerOf(project), join(dumps, DUMP));
  await query(project, 'update kept set value = 13');
  return { ...live, dumps, directory };
}

/** Puts a request in the project's folder, and returns when it was asked. */
export async function askFor(
  directory: string,
  file: string,
  askedAt = new Date().toISOString(),
): Promise<string> {
  await writeFile(join(directory, 'restore.json'), JSON.stringify({ dump: file, askedAt }));
  return askedAt;
}

export const valueIn = (project: Project, database = 'app') =>
  query(project, 'select value from kept', database);

/** In a dump, a function that waits for as long as there is a database with that name. */
const WAIT = `create function wait(name text) returns int language plpgsql as $$ begin
  while exists (select from pg_catalog.pg_database where datname = name) loop
    perform pg_catalog.pg_sleep(0.1);
  end loop;
  return 1;
end $$;`;
/** The view is filled again when the dump is restored, so that lasts as long as a test wants. */
export const WAIT_IN_DUMP = `${WAIT} create materialized view slow as select public.wait('hold_dump');`;

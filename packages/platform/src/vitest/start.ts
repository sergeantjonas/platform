import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { localUrl, runMigrations, startThrowaway } from '../lib/postgres.ts';
import { PROJECT_FILE, parseProjectFile } from '../lib/project-file.ts';
import { CheckFailed, needDocker } from '../lib/run.ts';

declare module 'vitest' {
  interface ProvidedContext {
    vyohDatabase: { container: string; port: number; failure: string | undefined };
  }
}

/** Starts the Postgres of one test run. The migrated database in it is only copied. */
export default async function start(project: TestProject) {
  // An editor can start this from another folder.
  const { root } = project.config;
  const { name, database } = parseProjectFile(readFileSync(join(root, PROJECT_FILE), 'utf8'));
  if (database === undefined) {
    throw new CheckFailed(
      `${PROJECT_FILE} asks for no database. Take testDatabase out of vitest.config.ts.`,
    );
  }
  needDocker();
  const { container, port, stop } = await startThrowaway(name);
  const tell = (failure?: string) => project.provide('vyohDatabase', { container, port, failure });
  const migrate = () => runMigrations(localUrl(port), root);
  try {
    migrate();
  } catch (error) {
    await stop();
    throw error;
  }
  tell();
  // An editor and a watch keep it, while a migration can be added. An error here
  // would end them, so the test files say it.
  project.onTestsRerun(() => {
    try {
      migrate();
      tell();
    } catch (error) {
      if (!(error instanceof CheckFailed)) throw error;
      tell(error.message);
    }
  });
  return stop;
}

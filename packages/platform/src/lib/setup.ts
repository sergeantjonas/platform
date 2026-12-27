// What this package decides in a project's own files: the pipeline, and the
// version of Drizzle. `platform update` writes them, and `verify` compares.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Project } from './project.ts';
import { CheckFailed } from './run.ts';

export const PIPELINE = '.github/workflows/pipeline.yml';
export const MANIFEST = 'package.json';

// From dist/lib.
const PACKAGE = join(import.meta.dirname, '../..');

/** The version of this package. */
export const readVersion = (): string => readJson(join(PACKAGE, 'package.json')).version;

/**
 * Fails when `@vyoh/server` has another version than this package. Nobody but the
 * person who raised one of them knows which of the two is right.
 */
export function needSameVersion(): void {
  const own = readVersion();
  const server = readServer();
  if (server === undefined || server.version === own) return;
  throw new CheckFailed(
    `@vyoh/platform is ${own} and @vyoh/server is ${server.version}, and they belong together. Give both the same version in ${MANIFEST}, and run \`pnpm platform update\`.`,
  );
}

/** The pipeline that belongs to this version. The build copies it from the template. */
export const readPipeline = () => readFileSync(join(PACKAGE, 'pipeline.yml'), 'utf8');

export const hasPipeline = () =>
  existsSync(PIPELINE) && readFileSync(PIPELINE, 'utf8') === readPipeline();

export type Misfit = {
  library: string;
  /** Where package.json names it. */
  group: 'dependencies' | 'devDependencies';
  version: string;
  wanted: string;
};

/**
 * Where package.json names another Drizzle than the one that the installed
 * `@vyoh/server` works with. A project that brings another tool names none.
 */
export function findOtherDrizzle({ database }: Project): Misfit[] {
  const server = readServer();
  if (database === undefined || server === undefined) return [];
  // Both are released together, with the same number.
  const wanted: string = server.peerDependencies['drizzle-orm'];
  const manifest = readJson(MANIFEST);
  return (['dependencies', 'devDependencies'] as const).flatMap((group) =>
    ['drizzle-orm', 'drizzle-kit'].flatMap((library) => {
      const version: string | undefined = manifest[group]?.[library];
      if (version === undefined || version === wanted) return [];
      return [{ library, group, version, wanted }];
    }),
  );
}

/** The package.json of the installed `@vyoh/server`. A project can have a server of its own. */
function readServer() {
  const file = 'node_modules/@vyoh/server/package.json';
  return existsSync(file) ? readJson(file) : undefined;
}

const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

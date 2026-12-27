// What this package decides in a project's own files: the pipeline, and the
// version of Drizzle. `platform update` writes them, and `verify` compares.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Project } from './project.ts';

export const PIPELINE = '.github/workflows/pipeline.yml';
export const MANIFEST = 'package.json';

// From dist/lib.
const PACKAGE = join(import.meta.dirname, '../..');

/** The version of this package. */
export const readVersion = (): string => readJson(join(PACKAGE, 'package.json')).version;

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
  if (database === undefined) return [];
  const server = readJson('node_modules/@vyoh/server/package.json');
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

const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

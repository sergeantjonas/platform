// What this package decides in a project's own files: the pipeline, and the
// version of Drizzle. `platform update` writes them, and `verify` compares.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findMisfits, type Misfit } from './drizzle.ts';
import { inParts, type Parts } from './parts.ts';
import type { Project } from './project.ts';
import { CheckFailed } from './run.ts';

export const PIPELINE = '.github/workflows/pipeline.yml';
export const MANIFEST = 'package.json';
const SERVER = '@vyoh/server';
const UI = '@vyoh/ui';

// From dist/lib.
const PACKAGE = join(import.meta.dirname, '../..');

/** The version of this package. */
export const readVersion = (): string => readJson(join(PACKAGE, 'package.json')).version;

/**
 * Fails when `@vyoh/server` or `@vyoh/ui` has another version than this package.
 * Nobody but the person who raised one of them knows which of the two is right.
 */
export function needSameVersion(): void {
  const own = readVersion();
  for (const name of [SERVER, UI]) {
    const other = readInstalled(name);
    if (other === undefined || other.version === own) continue;
    throw new CheckFailed(
      `@vyoh/platform is ${own} and ${name} is ${other.version}, and they belong together. Give both the same version in ${MANIFEST}, and run \`pnpm platform update\`.`,
    );
  }
}

/** The pipeline that belongs to this version. The build copies the usual one from the template. */
export function readPipeline(parts: Parts): string {
  const usual = readFileSync(join(PACKAGE, 'pipeline.yml'), 'utf8');
  const isUsual = parts.testParts === undefined && parts.pageParts === undefined;
  return isUsual ? usual : inParts(usual, parts);
}

export const hasPipeline = (project: Parts) =>
  existsSync(PIPELINE) && readFileSync(PIPELINE, 'utf8') === readPipeline(project);

/**
 * Where package.json names another Drizzle than the one that the installed
 * `@vyoh/server` works with.
 */
export function findOtherDrizzle({ database }: Project): Misfit[] {
  const server = readInstalled(SERVER);
  if (database === undefined || server === undefined) return [];
  return findMisfits(readJson(MANIFEST), server);
}

/** The package.json of an installed package. A project can have a server or parts of its own. */
function readInstalled(name: string) {
  const file = `node_modules/${name}/package.json`;
  return existsSync(file) ? readJson(file) : undefined;
}

const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

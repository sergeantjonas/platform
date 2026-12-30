import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NO_PROJECT_FILE, PROJECT_FILE, readCommit, readRepo } from './clone.ts';
import type { DATABASE } from './database.ts';
import { APP, type Needs, needsOf, USUAL } from './needs.ts';
import { type ProjectFile, parseProjectFile } from './project-file.ts';
import { CheckFailed } from './run.ts';
import { EXAMPLE_SECRETS } from './secrets.ts';

export type Project = {
  name: string;
  /** Where it is online, such as `hello.vyoh.gg`. */
  address: string;
  audience: 'users' | 'me';
  database: typeof DATABASE | undefined;
  /** What each of its containers gets to run with. */
  needs: Needs;
  /** The names of all its secrets. */
  secrets: string[];
  /** What stands in for its secrets on a laptop and in the pipeline, as variables. */
  examples: Record<string, string>;
  /** In how many parts its pipeline runs the tests, if not in one. */
  testParts: number | undefined;
  /** In how many parts it runs the page tests, if not in one. */
  pageParts: number | undefined;
  /** One sentence about it, from package.json. */
  description: string;
  nodeVersion: string;
  /** The checked-out commit, with `-dirty` when files differ from it. */
  commit: string;
  /** The GitHub address of the repo, or empty when it has none yet. */
  repo: string;
  /** The local image for this commit. */
  image: string;
};

/** The images built by this run, so a later check knows its image is fresh. */
export const builtNow = new Set<string>();

/** Reads the project in the folder that the command runs in. */
export function readProject(): Project {
  const file = readProjectFile();
  const { name, address, audience, database } = file;
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  // The server reports the name from package.json, the image takes it from here.
  if (manifest.name !== name) {
    throw new CheckFailed(
      `${PROJECT_FILE} says the project is "${name}", package.json says "${manifest.name}". Make "name" the same in both.`,
    );
  }
  const nodeVersion = manifest.devEngines?.runtime?.version;
  if (typeof nodeVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(nodeVersion)) {
    throw new CheckFailed(
      'package.json needs an exact Node version in devEngines.runtime.version, such as "26.15.1".',
    );
  }
  const commit = readCommit();
  return {
    name,
    address,
    audience,
    database,
    needs: needsOf(containersIn(file), file.databaseMemory),
    secrets: Object.keys(file.secrets ?? {}),
    examples: examplesIn(file),
    testParts: file.testParts,
    pageParts: file.pageParts,
    description: String(manifest.description ?? ''),
    nodeVersion,
    commit,
    repo: readRepo(),
    image: `${name}:${commit}`,
  };
}

/** Without a name for each there is one, which gets every secret and the database. */
function containersIn(file: ProjectFile): Needs['containers'] {
  const { database, secrets = {}, memory = USUAL.memory, cpus = USUAL.cpus } = file;
  if (file.containers === undefined) {
    const has = { database: database !== undefined, secrets: Object.keys(secrets) };
    return { [APP]: { memory, cpus, ...has } };
  }
  const named = Object.entries(file.containers).map(([name, container]) => [
    name,
    { ...USUAL, database: false, secrets: [], ...container },
  ]);
  return Object.fromEntries(named);
}

function readProjectFile(folder = '.'): ProjectFile {
  const path = join(folder, PROJECT_FILE);
  if (!existsSync(path)) throw new CheckFailed(NO_PROJECT_FILE);
  return parseProjectFile(readFileSync(path, 'utf8'));
}

/** What stands in for the secrets of the project in a folder. */
export const readExamples = (folder?: string) => examplesIn(readProjectFile(folder));

/** The example of every secret, and the word that they are examples. Empty without any. */
function examplesIn({ secrets = {} }: ProjectFile): Record<string, string> {
  if (Object.keys(secrets).length === 0) return {};
  return { ...secrets, [EXAMPLE_SECRETS]: 'true' };
}

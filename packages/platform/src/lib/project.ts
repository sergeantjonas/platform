import { existsSync, readFileSync } from 'node:fs';
import type { DATABASE } from './database.ts';
import { PROJECT_FILE, parseProjectFile } from './project-file.ts';
import { CheckFailed, read } from './run.ts';

export type Project = {
  name: string;
  /** Where it is online, such as `hello.vyoh.gg`. */
  address: string;
  audience: 'users' | 'me';
  database: typeof DATABASE | undefined;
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
  if (!existsSync(PROJECT_FILE)) {
    throw new CheckFailed(`${PROJECT_FILE} is missing. Run this in the root of a project.`);
  }
  const { name, address, audience, database } = parseProjectFile(
    readFileSync(PROJECT_FILE, 'utf8'),
  );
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
    description: String(manifest.description ?? ''),
    nodeVersion,
    commit,
    repo: readRepo(),
    image: `${name}:${commit}`,
  };
}

function readCommit(): string {
  const head = read('git', ['rev-parse', 'HEAD']);
  if (head === undefined) return 'uncommitted';
  return read('git', ['status', '--porcelain']) === '' ? head : `${head}-dirty`;
}

function readRepo(): string {
  const origin = read('git', ['remote', 'get-url', 'origin']) ?? '';
  const match = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(origin);
  return match ? `https://github.com/${match[1]}/${match[2]}` : '';
}

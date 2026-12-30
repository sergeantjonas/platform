import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { DATABASE_IMAGE, DATABASE_LABEL } from '../../packages/platform/src/lib/database.ts';
import { NEEDS_LABEL } from '../../packages/platform/src/lib/needs.ts';

const FAULTS = [
  'none',
  'none, and newer',
  'never healthy',
  'turns unhealthy',
  'hangs',
  'crashes',
  'is unreachable',
  'is slow to stop',
  'none, with a database',
  'never healthy, with a database',
  'turns unhealthy, with a database',
  'none, with an unknown database',
  'needs its database to run, with a database',
  'fails to migrate, with a database',
  'finds a table in use, with a database',
  'never ends its migration, with a database',
  'none, with too much memory',
  'none, in a new format',
  'several',
  'several, and the api is slow to stop',
  'several, and the api is never healthy',
  'several, and the api cannot start',
  'several, and the api turns unhealthy',
  'several, and the api crashes',
  'several, and the api hangs',
  'several, and the api is never healthy, with a database',
  'several, and the api ignores its database, with a database',
  'several, and the api with a secret, with a database',
  'several, and all with a database',
  'none, with limits, with a database',
  'none, with more memory for it, with a database',
  'turns unhealthy, with more memory for it, with a database',
  'never gets its database back, with a database',
  'finds a table in use, with more memory for it, with a database',
  'none, with a secret',
  'turns unhealthy, with a secret',
  'none, with a secret, with a database',
] as const;
export type Fault = (typeof FAULTS)[number];
/** The image on this machine, and what a registry calls it once it is there. */
export type Built = Record<Fault, { local: string; commit: string; digest: string }>;

declare module 'vitest' {
  interface ProvidedContext {
    versions: Built;
    /** Such as `localhost:32768`. */
    registry: string;
    stateDirectory: string;
    backupsDirectory: string;
  }
}

// Every project a test makes starts with this, so all of it can be removed.
export const PREFIX = 'deployer-test-';
/** Owns the repos of the test projects, and so their images. */
export const OWNER = 'deployer-test';

const run = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const lines = (text: string) => text.split('\n').filter(Boolean);

const LOCAL = `${PREFIX}version`;
/** A server that takes copies over SSH. */
export const RECEIVER = `${PREFIX}receiver`;

/** Builds the versions, and starts a registry on this machine to pull them from. */
export default function setup(project: TestProject) {
  const name = `${PREFIX}registry`;
  const stateDirectory = mkdtempSync(join(tmpdir(), PREFIX));
  const backupsDirectory = mkdtempSync(join(tmpdir(), PREFIX));
  removeEverything();
  run('run', '--detach', '--name', name, '--publish', '127.0.0.1::5000', 'registry:3');
  // The deployer pulls it before it starts the clock on a database.
  run('pull', '--quiet', DATABASE_IMAGE);
  const registry = `localhost:${run('port', name, '5000').split(':').at(-1)}`;
  const node = ['--build-arg', `NODE_VERSION=${process.versions.node}`];
  run('build', '--quiet', '--tag', RECEIVER, ...node, join(import.meta.dirname, 'receiver'));

  const built = FAULTS.map((fault, index) => {
    const local = `${LOCAL}:${index}`;
    const commit = (index + 1).toString(16).padStart(2, '0').repeat(20);
    const settings = {
      NODE_VERSION: process.versions.node,
      FAULT: fault.split(',')[0],
      COMMIT: commit,
    };
    const args = Object.entries(settings).flatMap(([key, value]) => [
      '--build-arg',
      `${key}=${value}`,
    ]);
    const database = databaseOf(fault);
    if (database !== undefined) args.push('--label', `${DATABASE_LABEL}=${database}`);
    const needs = NEEDS[fault];
    if (needs !== undefined) args.push('--label', `${NEEDS_LABEL}=${JSON.stringify(needs)}`);
    run('build', '--quiet', '--tag', local, ...args, join(import.meta.dirname, 'version'));
    const uploaded = `${registry}/${LOCAL}:${index}`;
    run('tag', local, uploaded);
    run('push', '--quiet', uploaded);
    const image = run('image', 'inspect', '--format', '{{join .RepoDigests "\\n"}}', uploaded);
    const digest = lines(image)
      .find((line) => line.startsWith(`${registry}/`))
      ?.split('@')[1];
    run('rmi', uploaded);
    return [fault, { local, commit, digest }];
  });
  project.provide('versions', Object.fromEntries(built));
  project.provide('registry', registry);
  project.provide('stateDirectory', stateDirectory);
  project.provide('backupsDirectory', backupsDirectory);

  return () => {
    removeEverything();
    rmSync(stateDirectory, { recursive: true });
    rmSync(backupsDirectory, { recursive: true });
  };
}

const app = { memory: 256, cpus: 1, database: false, secrets: [] };
const limits = { memory: 320, cpus: 1.5 };
const OWN = 'node server.mjs none';
/** Only healthy when it reaches an `api` of its own version. */
const web = { ...app, start: 'node server.mjs "asks the api"' };
const several = (fault: string) => ({
  format: 1,
  containers: { web, api: { ...app, start: `node server.mjs "${fault}"` } },
});
/** What the image says that it needs. The others are from before there was such a label. */
const NEEDS: Partial<Record<Fault, object>> = {
  'none, with too much memory': { format: 1, containers: { app: { ...app, memory: 4096 } } },
  'none, in a new format': { format: 2, containers: { app } },
  several: several('none'),
  'several, and the api is slow to stop': several('is slow to stop'),
  'several, and the api is never healthy': several('never healthy'),
  'several, and the api turns unhealthy': several('turns unhealthy'),
  'several, and the api crashes': several('crashes'),
  'several, and the api hangs': several('hangs'),
  'several, and the api is never healthy, with a database': {
    format: 1,
    containers: { web, api: { ...app, start: 'node server.mjs "never healthy"', database: true } },
    databaseMemory: 256,
  },
  'several, and the api ignores its database, with a database': {
    format: 1,
    containers: {
      web: { ...app, start: OWN },
      api: { ...app, start: 'node server.mjs "ignores its database"', database: true },
    },
    databaseMemory: 256,
  },
  'several, and the api cannot start': {
    format: 1,
    containers: { web, api: { ...app, start: 'no-such-program' } },
  },
  'several, and the api with a secret, with a database': {
    format: 1,
    containers: {
      web,
      api: { ...app, ...limits, start: OWN, database: true, secrets: ['API_KEY'] },
    },
    databaseMemory: 256,
  },
  'several, and all with a database': {
    format: 1,
    containers: { web: { ...web, database: true }, api: { ...app, start: OWN, database: true } },
    databaseMemory: 256,
  },
  'none, with limits, with a database': {
    format: 1,
    containers: { app: { ...app, ...limits, database: true } },
    databaseMemory: 256,
  },
  'none, with a secret': { format: 1, containers: { app: { ...app, secrets: ['API_KEY'] } } },
  'turns unhealthy, with a secret': {
    format: 1,
    containers: { app: { ...app, secrets: ['API_KEY'] } },
  },
  'none, with a secret, with a database': {
    format: 1,
    containers: { app: { ...app, database: true, secrets: ['API_KEY'] } },
    databaseMemory: 256,
  },
  'none, with more memory for it, with a database': {
    format: 1,
    containers: { app: { ...app, database: true } },
    databaseMemory: 1024,
  },
  'finds a table in use, with more memory for it, with a database': {
    format: 1,
    containers: { app: { ...app, database: true } },
    databaseMemory: 1024,
  },
  'turns unhealthy, with more memory for it, with a database': {
    format: 1,
    containers: { app: { ...app, database: true } },
    databaseMemory: 1024,
  },
};

function databaseOf(fault: Fault): string | undefined {
  if (fault.endsWith('with an unknown database')) return 'postgres-19';
  if (fault.endsWith('with a database')) return 'postgres-18';
  // An empty label means the same as none.
  return fault === 'none, and newer' ? '' : undefined;
}

function removeEverything() {
  const named = ['--filter', `name=${PREFIX}`];
  const containers = lines(run('ps', '--all', '--quiet', ...named));
  if (containers.length > 0) run('rm', '--force', '--volumes', ...containers);
  const networks = lines(run('network', 'ls', '--quiet', ...named));
  if (networks.length > 0) run('network', 'rm', ...networks);
  const volumes = lines(run('volume', 'ls', '--quiet', ...named));
  if (volumes.length > 0) run('volume', 'rm', ...volumes);
  const names = [LOCAL, RECEIVER, `localhost:*/${LOCAL}`, `localhost:*/${OWNER}/*`];
  const references = names.flatMap((name) => ['--filter', `reference=${name}`]);
  const images = lines(run('images', '--quiet', ...references));
  if (images.length > 0) run('rmi', '--force', ...new Set(images));
}

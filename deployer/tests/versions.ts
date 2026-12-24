import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

const FAULTS = [
  'none',
  'none, and newer',
  'never healthy',
  'turns unhealthy',
  'hangs',
  'crashes',
  'is unreachable',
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
  }
}

// Every project a test makes starts with this, so all of it can be removed.
export const PREFIX = 'deployer-test-';
/** Owns the repos of the test projects, and so their images. */
export const OWNER = 'deployer-test';

const run = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const lines = (text: string) => text.split('\n').filter(Boolean);

const LOCAL = `${PREFIX}version`;

/** Builds the versions, and starts a registry on this machine to pull them from. */
export default function setup(project: TestProject) {
  const name = `${PREFIX}registry`;
  const stateDirectory = mkdtempSync(join(tmpdir(), PREFIX));
  removeEverything();
  run('run', '--detach', '--name', name, '--publish', '127.0.0.1::5000', 'registry:3');
  const registry = `localhost:${run('port', name, '5000').split(':').at(-1)}`;

  const built = FAULTS.map((fault, index) => {
    const local = `${LOCAL}:${index}`;
    const commit = String(index + 1).repeat(40);
    const settings = { NODE_VERSION: process.versions.node, FAULT: fault, COMMIT: commit };
    const args = Object.entries(settings).flatMap(([key, value]) => [
      '--build-arg',
      `${key}=${value}`,
    ]);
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

  return () => {
    removeEverything();
    rmSync(stateDirectory, { recursive: true });
  };
}

function removeEverything() {
  const named = ['--filter', `name=${PREFIX}`];
  const containers = lines(run('ps', '--all', '--quiet', ...named));
  if (containers.length > 0) run('rm', '--force', '--volumes', ...containers);
  const networks = lines(run('network', 'ls', '--quiet', ...named));
  if (networks.length > 0) run('network', 'rm', ...networks);
  const volumes = lines(run('volume', 'ls', '--quiet', ...named));
  if (volumes.length > 0) run('volume', 'rm', ...volumes);
  const names = [LOCAL, `localhost:*/${LOCAL}`, `localhost:*/${OWNER}/*`];
  const references = names.flatMap((name) => ['--filter', `reference=${name}`]);
  const images = lines(run('images', '--quiet', ...references));
  if (images.length > 0) run('rmi', '--force', ...new Set(images));
}

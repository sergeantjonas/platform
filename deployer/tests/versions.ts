import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import type { Version } from '../src/deploy.ts';

const FAULTS = [
  'none',
  'never healthy',
  'turns unhealthy',
  'hangs',
  'crashes',
  'is unreachable',
] as const;
type Built = Record<(typeof FAULTS)[number], Omit<Version, 'deployNumber'>>;

declare module 'vitest' {
  interface ProvidedContext {
    versions: Built;
    stateDirectory: string;
  }
}

// Every project a test makes starts with this, so all of it can be removed.
export const PREFIX = 'deployer-test-';

const run = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const lines = (text: string) => text.split('\n').filter(Boolean);

/** Builds the versions and serves them from a registry on this machine. */
export default function setup(project: TestProject) {
  const registry = `${PREFIX}registry`;
  const stateDirectory = mkdtempSync(join(tmpdir(), PREFIX));
  removeEverything();
  run('run', '--detach', '--name', registry, '--publish', '127.0.0.1::5000', 'registry:3');
  const port = run('port', registry, '5000').split(':').at(-1);

  const built = FAULTS.map((fault, index) => {
    const name = `localhost:${port}/${PREFIX}version`;
    const tag = `${name}:${index}`;
    const commit = String(index + 1).repeat(40);
    const settings = { NODE_VERSION: process.versions.node, FAULT: fault, COMMIT: commit };
    const args = Object.entries(settings).flatMap(([key, value]) => [
      '--build-arg',
      `${key}=${value}`,
    ]);
    run('build', '--quiet', '--tag', tag, ...args, join(import.meta.dirname, 'version'));
    run('push', '--quiet', tag);
    const image = run('image', 'inspect', '--format', '{{index .RepoDigests 0}}', tag);
    // Gone from here, so a deploy has to pull it.
    run('rmi', '--force', tag);
    return [fault, { commit, image }];
  });
  project.provide('versions', Object.fromEntries(built));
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
  const images = lines(
    run('images', '--quiet', '--filter', `reference=localhost:*/${PREFIX}version`),
  );
  if (images.length > 0) run('rmi', '--force', ...new Set(images));
}

import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

const REPO = join(import.meta.dirname, '../..');
const IMAGE = `updates-test-${process.pid}`;
const docker = (...args: string[]) =>
  execFileSync('docker', args, { cwd: REPO, encoding: 'utf8', stdio: 'pipe' });

beforeAll(() => {
  docker('build', '--quiet', '--tag', IMAGE, '--file', 'updates/Dockerfile', '.');
});
afterAll(() => {
  docker('rmi', '--force', IMAGE);
});

// With `--strict` it also refuses a setting that this version only knows under an
// older name. So a new Renovate that needs other settings is red.
test.each(['', 'me/notes@26.15.1 me/other@24.24.0'])(
  'the Renovate that is pinned accepts the settings',
  (behind) => {
    const settings = '/platform/updates/config.ts';
    const node = ['--env', `NODE_BEHIND=${behind}`];
    const program = ['--entrypoint', 'renovate-config-validator', IMAGE];
    const validate = [...node, ...program, '--strict', settings];
    expect(docker('run', '--rm', ...validate)).toContain('Config validated successfully');
  },
);

// Renovate installs pnpm itself, so here the script finds nothing to change.
test('the script for Drizzle finds its files in the image', () => {
  const folder = mkdtempSync(join(tmpdir(), 'updates-'));
  // Renovate's user in the container is another one than ours.
  chmodSync(folder, 0o755);
  try {
    writeFileSync(join(folder, 'platform.jsonc'), '{\n  "database": "postgres-18"\n}\n');
    const dependencies = { '@vyoh/server': '0.4.0', 'drizzle-orm': '1.0.0-rc.6' };
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ dependencies }));
    const place = ['--volume', `${folder}:/project:ro`, '--workdir', '/project'];
    docker('run', '--rm', ...place, IMAGE, 'node', '/platform/updates/fit-drizzle.ts');
  } finally {
    rmSync(folder, { recursive: true });
  }
});

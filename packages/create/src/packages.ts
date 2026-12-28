import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CheckFailed, run } from '../../platform/src/lib/run.ts';
import type { Packages } from './template.ts';

/**
 * Packs the packages of a checkout of the platform repo, puts the files in the
 * project, and returns how its package.json names them.
 */
export function copyPackages(repo: string, folder: string): Packages {
  return {
    '@vyoh/platform': copyPackage(repo, 'platform', folder),
    '@vyoh/server': copyPackage(repo, 'server', folder),
    '@vyoh/ui': copyPackage(repo, 'ui', folder),
  };
}

function copyPackage(repo: string, name: string, folder: string): string {
  const packed = mkdtempSync(join(tmpdir(), 'packed-'));
  try {
    run('pnpm', ['--dir', join(repo, 'packages', name), 'pack', '--pack-destination', packed]);
    const [file] = readdirSync(packed);
    if (file === undefined) throw new CheckFailed(`pnpm packed no file for @vyoh/${name}.`);
    const content = readFileSync(join(packed, file));
    // pnpm does not notice a file that changed and kept its name. The Dockerfile
    // lets in what is called vyoh-*.tgz.
    const hash = createHash('sha256').update(content).digest('hex').slice(0, 10);
    const copy = `vyoh-${name}-${hash}.tgz`;
    copyFileSync(join(packed, file), join(folder, copy));
    return `file:./${copy}`;
  } finally {
    rmSync(packed, { recursive: true });
  }
}

export function needPackages(repo: string): void {
  for (const name of ['platform', 'server', 'ui']) {
    const manifest = join(repo, 'packages', name, 'package.json');
    if (!existsSync(manifest)) {
      throw new CheckFailed(
        `${repo} is not a checkout of the platform repo: it has no ${manifest}.`,
      );
    }
  }
}

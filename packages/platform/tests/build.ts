import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/** The tests use the built package, so a run of a single file has to build it too. */
export default function setup() {
  const options = { cwd: join(import.meta.dirname, '..'), stdio: 'inherit' } as const;
  execFileSync('pnpm', ['run', 'build'], options);
  // For the projects that the tests make. The build above has the server's already.
  execFileSync('pnpm', ['--filter', '@vyoh/ui', 'run', 'build'], options);
}

import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/** The tests use the built package, so a run of a single file has to build it too. */
export default function setup() {
  execFileSync('pnpm', ['run', 'build'], {
    cwd: join(import.meta.dirname, '..'),
    stdio: 'inherit',
  });
}

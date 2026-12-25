import { run } from '../lib/run.ts';

export function api(): void {
  run('vitest', ['run']);
}

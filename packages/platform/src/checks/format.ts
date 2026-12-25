import { run } from '../lib/run.ts';

export function format(): void {
  run('biome', ['ci']);
}

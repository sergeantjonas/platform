import { run } from '../lib/run.ts';

export function types(): void {
  for (const part of ['server', 'web', 'tools']) {
    run('tsc', ['--project', `tsconfig.${part}.json`, '--pretty']);
  }
}

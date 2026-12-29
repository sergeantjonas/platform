import { hasPackages, runInPackages } from '../lib/packages.ts';
import { run } from '../lib/run.ts';

export function types(): void {
  if (hasPackages()) {
    runInPackages('typecheck');
    return;
  }
  for (const part of ['server', 'web', 'tools']) {
    run('tsc', ['--project', `tsconfig.${part}.json`, '--pretty']);
  }
}

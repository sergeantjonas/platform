import { hasPackages, runInPackages } from '../lib/packages.ts';
import { readProject } from '../lib/project.ts';
import { run } from '../lib/run.ts';

export function api(): void {
  const { examples } = readProject();
  if (hasPackages()) runInPackages('test', examples);
  else run('vitest', ['run'], examples);
}

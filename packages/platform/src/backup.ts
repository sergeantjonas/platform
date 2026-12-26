import { mistakesIn } from './lib/project-file.ts';
import { WrongUse } from './lib/run.ts';

/** Puts a dump on the server back, or tests the copy that is at Backblaze. */
export async function backup([what, ...rest]: string[]): Promise<void> {
  const [project, dump, ...more] = rest;
  const isName = project !== undefined && mistakesIn('name', project).length === 0;
  if (what === 'restore' && isName && more.length === 0) {
    return (await import('./lib/restore.ts')).restore(project, dump);
  }
  if (what === 'drill' && (rest.length === 0 || (isName && rest.length === 1))) {
    return (await import('./lib/drill.ts')).drill(project);
  }
  throw new WrongUse(
    'Give `restore` and the name of a project, or `drill` with or without one. After `restore <project>` there can be the name of a dump.',
  );
}

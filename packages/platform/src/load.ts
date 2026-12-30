import { readProject } from './lib/project.ts';
import { CheckFailed, needDocker, run, WrongUse } from './lib/run.ts';
import { idOf } from './save.ts';

/**
 * Reads the image that `save` wrote, and stops when it is not the one with this id. The
 * id comes from the job that built the image, and not from the file.
 */
export function load(args: string[]): void {
  const [file, built] = args;
  if (file === undefined || built === undefined || args.length > 2) {
    throw new WrongUse('Give the file, and the id of the image that has to be in it.');
  }
  needDocker();
  run('docker', ['load', '--input', file]);
  const { image } = readProject();
  const id = idOf(image);
  if (id !== built) {
    throw new CheckFailed(
      `${image} is ${id ?? 'not there'}, and the one that was built is ${built}.`,
    );
  }
  console.log(`Loaded ${image}\nId: ${id}, the one that was built`);
}

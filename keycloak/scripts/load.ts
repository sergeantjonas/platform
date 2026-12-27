// Reads the image that `save` wrote, and stops when it is not the one with this
// id. The id comes from the job that tested the image, and not from the file.
//
//   pnpm run load <file> <id>

import { idOf } from '../../deployer/scripts/lib/image.ts';
import { run, Stopped, script } from '../../deployer/scripts/lib/run.ts';
import { readImage } from './lib/image.ts';

script(() => {
  const [file, tested] = process.argv.slice(2);
  if (!file || !tested) throw new Stopped('Give the file and the id: `pnpm run load <file> <id>`.');
  run('docker', ['load', '--input', file]);
  const { tag } = readImage();
  const id = idOf(tag);
  if (id !== tested) throw new Stopped(`Image ${tag} is ${id}, and the tested one is ${tested}.`);
  console.log(`\nLoaded ${tag}\nId: ${id}, the one that was tested`);
});

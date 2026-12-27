// Writes the image that was tested for the checked-out commit to a file, so that
// another job of the pipeline can upload it, and gives the pipeline its id.
//
//   pnpm run save <file>

import { appendFileSync } from 'node:fs';
import { idOf } from '../../deployer/scripts/lib/image.ts';
import { run, Stopped, script } from '../../deployer/scripts/lib/run.ts';
import { readImage } from './lib/image.ts';

script(() => {
  const [file] = process.argv.slice(2);
  if (!file) throw new Stopped('Name the file to write: `pnpm run save <file>`.');
  const { tag } = readImage();
  const id = idOf(tag);
  run('docker', ['save', '--output', file, tag]);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `id=${id}\n`);
  console.log(`\nSaved ${tag}\nId: ${id}`);
});

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createZstdCompress } from 'node:zlib';
import { readProject } from './lib/project.ts';
import { CheckFailed, needDocker, read, WrongUse } from './lib/run.ts';

/**
 * Writes the image that `verify` built for the checked-out commit to a file, so that
 * other jobs of the pipeline can test that same one, and hands on its id.
 */
export async function save(args: string[]): Promise<void> {
  const [file] = args;
  if (file === undefined || args.length > 1) throw new WrongUse('Give the file to write.');
  needDocker();
  const { image } = readProject();
  const id = idOf(image);
  if (id === undefined) {
    throw new CheckFailed(`there is no image ${image}. Run \`pnpm platform verify build\` first.`);
  }
  const docker = spawn('docker', ['save', image], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = once(docker, 'close');
  await pipeline(docker.stdout, createZstdCompress(), createWriteStream(file));
  const [code] = await ended;
  if (code !== 0) throw new CheckFailed('docker save failed.');
  const outputs = process.env.GITHUB_OUTPUT;
  if (outputs) appendFileSync(outputs, `id=${id}\n`);
  console.log(`Saved ${image}\nId: ${id}`);
}

/** What Docker makes from everything that is in the image. */
export const idOf = (image: string) =>
  read('docker', ['image', 'inspect', '--format', '{{.Id}}', image]);

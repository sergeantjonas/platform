import { appendFileSync } from 'node:fs';
import { readProject } from './lib/project.ts';
import { CheckFailed, needDocker, read, run, WrongUse } from './lib/run.ts';
import { uploadName } from './lib/upload.ts';

/**
 * Uploads the image that `verify` built for the checked-out commit and prints
 * its digest, which is what a deploy names. On GitHub it also hands that to the
 * jobs that follow. Whoever calls this signs in to the registry first.
 */
export function push(args: string[]): void {
  if (args.length > 0) throw new WrongUse('push takes nothing: it uploads the checked-out commit.');
  try {
    upload();
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    throw new CheckFailed(`Push stopped: ${error.message}`);
  }
}

function upload(): void {
  const project = readProject();
  needDocker();
  const name = uploadName(project);
  const tagged = `${name}:${project.commit}`;
  run('docker', ['tag', project.image, tagged]);
  run('docker', ['push', tagged]);

  const format = '{{join .RepoDigests "\\n"}}';
  const digests = read('docker', ['image', 'inspect', '--format', format, tagged]);
  const digest = digests?.split('\n').find((line) => line.startsWith(`${name}@sha256:`));
  if (digest === undefined) {
    throw new CheckFailed(`${tagged} was uploaded, but Docker does not report its digest.`);
  }
  console.log(`\nUploaded ${tagged}`);
  console.log(`Digest: ${digest}`);
  const outputs = process.env.GITHUB_OUTPUT;
  if (outputs) appendFileSync(outputs, `digest=${digest.slice(name.length + 1)}\n`);
}

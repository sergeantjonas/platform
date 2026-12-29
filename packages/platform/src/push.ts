import { appendFileSync } from 'node:fs';
import { UNCHECKED } from './lib/parts.ts';
import { readProject } from './lib/project.ts';
import { CheckFailed, needDocker, read, run, WrongUse } from './lib/run.ts';
import { uploadName } from './lib/upload.ts';

/**
 * Uploads the image that `verify` built for the checked-out commit and prints
 * its digest, which is what a deploy names. On GitHub it also hands that to the
 * jobs that follow. Whoever calls this signs in to the registry first.
 *
 * With `--unchecked` it does not get the tag of its commit yet, because other jobs still
 * check that. Docker uploads nothing without a tag, so it gets one that every upload
 * moves to the newest image, and that no deploy looks for.
 */
export function push(args: string[]): void {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--unchecked')) {
    throw new WrongUse('Give nothing, or --unchecked: it uploads the checked-out commit.');
  }
  try {
    upload(args.length > 0);
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    throw new CheckFailed(`Push stopped: ${error.message}`);
  }
}

function upload(isUnchecked: boolean): void {
  const project = readProject();
  needDocker();
  const name = uploadName(project);
  const tagged = `${name}:${isUnchecked ? UNCHECKED : project.commit}`;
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

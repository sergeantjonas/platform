// Uploads the image that was built and tested for the checked-out commit, by
// `pnpm verify` or by another job of the pipeline, and prints its digest, which
// the server's Compose file names. Signing in to the registry is done by whoever
// calls this.
//
//   pnpm run push

import { read, run, Stopped, script } from '../../deployer/scripts/lib/run.ts';
import { readImage, uploadName } from './lib/image.ts';

script(() => {
  const image = readImage();
  const name = uploadName(image);
  const tagged = `${name}:${image.commit}`;
  run('docker', ['tag', image.tag, tagged]);
  run('docker', ['push', tagged]);
  const format = '{{join .RepoDigests "\\n"}}';
  const digests = read('docker', ['image', 'inspect', '--format', format, tagged]);
  const digest = digests?.split('\n').find((line) => line.startsWith(`${name}@sha256:`));
  if (digest === undefined) {
    throw new Stopped(`${tagged} was uploaded, but Docker does not report its digest.`);
  }
  console.log(`\nUploaded ${tagged}\nDigest: ${digest}`);
});

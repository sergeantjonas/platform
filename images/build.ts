// Builds the image of the part whose folder it runs in, for the checked-out commit.
//
//   pnpm --filter <part> run build

import { removeOldImages } from '../packages/platform/src/lib/old-images.ts';
import { readImage, uploadName } from './lib/image.ts';
import { read, run, script } from './lib/run.ts';

script(() => {
  const image = readImage();
  const before = read('docker', ['image', 'inspect', '--format', '{{.Id}}', image.tag]);
  run('docker', [
    'build',
    ...['--file', 'Dockerfile'],
    ...['--build-arg', `NODE_VERSION=${image.nodeVersion}`],
    ...['--build-arg', `COMMIT=${image.commit}`],
    ...['--build-arg', `REPO=${image.repo}`],
    ...['--tag', image.tag],
    '..',
  ]);
  const format = '{{.Id}} {{.Size}} {{.Os}}/{{.Architecture}}';
  const built = read('docker', ['image', 'inspect', '--format', format, image.tag]) ?? '';
  const [id, size, platform] = built.split(' ');
  // The same tag is built again while files change, which would pile up images.
  if (before !== undefined && before !== id) read('docker', ['image', 'rm', before]);
  console.log(`\nImage ${image.tag}, ${Math.round(Number(size) / 1e6)} MB, for ${platform}`);
  // A pull request never uploads. Asking here shows a fault before the merge.
  if (process.env.CI) console.log(`Can be uploaded to ${uploadName(image)}`);
  removeOldImages(image.name, image.tag);
});

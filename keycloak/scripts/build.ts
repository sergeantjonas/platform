// Builds Keycloak's image for the checked-out commit.
//
//   pnpm run build

import { read, run, script } from '../../deployer/scripts/lib/run.ts';
import { readImage, uploadName } from './lib/image.ts';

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
});

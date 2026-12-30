import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DATABASE_LABEL } from '../lib/database.ts';
import { NEEDS_LABEL, writeNeeds } from '../lib/needs.ts';
import { removeOldImages } from '../lib/old-images.ts';
import { builtNow, readProject } from '../lib/project.ts';
import { CheckFailed, kB, MB, needDocker, read, run } from '../lib/run.ts';
import { uploadName } from '../lib/upload.ts';

/** Of the project itself, when it cannot be built with the shared one. */
const OWN = 'Dockerfile';
/** What Docker may read, of which it uses the first that is there. */
const LISTS = ['Dockerfile.dockerignore', '.dockerignore'];
// From dist/checks. Docker finds the list of files it may read beside it, as
// Dockerfile.dockerignore.
const SHARED = join(import.meta.dirname, '../../Dockerfile');

export function build(): void {
  needDocker();
  const project = readProject();
  const hasOwn = existsSync(OWN);
  if (hasOwn) {
    // Everyone can download the image.
    if (!LISTS.some((file) => existsSync(file))) {
      throw new CheckFailed(
        `this project has a ${OWN} and no ${LISTS.join(' or ')}. Without that list, a stray .env can end up in an image that everyone can read.`,
      );
    }
    console.log(`Building with the ${OWN} of this project, and not with the shared one.\n`);
  }
  // Here and not in the Dockerfile, so that one of a project cannot forget them.
  const labels = {
    'org.opencontainers.image.revision': project.commit,
    'org.opencontainers.image.source': project.repo,
    [DATABASE_LABEL]: project.database ?? '',
    [NEEDS_LABEL]: writeNeeds(project.needs),
  };
  const before = read('docker', ['image', 'inspect', '--format', '{{.Id}}', project.image]);

  run('docker', [
    'build',
    ...['--file', hasOwn ? OWN : SHARED],
    ...['--build-arg', `NODE_VERSION=${project.nodeVersion}`],
    ...['--build-arg', `COMMIT=${project.commit}`],
    ...Object.entries(labels).flatMap(([name, value]) => ['--label', `${name}=${value}`]),
    ...['--tag', project.image],
    '.',
  ]);

  const [id, size, platform] = (
    read('docker', [
      'image',
      'inspect',
      '--format',
      '{{.Id}} {{.Size}} {{.Os}}/{{.Architecture}}',
      project.image,
    ]) ?? ''
  ).split(' ');
  if (!id) throw new CheckFailed(`The build left no image called ${project.image}.`);
  // The same tag is built again while files change, which would pile up images.
  if (before !== undefined && before !== id) read('docker', ['image', 'rm', before]);
  const user = read('docker', ['image', 'inspect', '--format', '{{.Config.User}}', id]);
  if (user === undefined || /^(root|0+)?(:|$)/.test(user)) {
    // Nothing that comes later may take it for an image that passed.
    read('docker', ['image', 'rm', project.image]);
    throw new CheckFailed('the image runs as root. End its Dockerfile with `USER node`.');
  }
  builtNow.add(project.image);

  console.log(`\nImage ${project.image}, ${MB(Number(size))}, for ${platform}`);
  if (project.repo === '') {
    console.log(
      'It names no repo: this clone has no GitHub remote. It cannot be uploaded like this.',
    );
  }
  // Only the shared one puts the page in a place that is known here.
  if (!hasOwn) printPageSize(project.image);
  // A pull request never uploads. Asking here shows a fault before the merge.
  if (process.env.CI) console.log(`Can be uploaded to ${uploadName(project)}`);
  removeOldImages(project.name, project.image);
}

/** Prints what a first visit downloads, measured on the files inside the image. */
function printPageSize(image: string): void {
  const container = read('docker', ['create', image], 'show');
  if (container === undefined) throw new CheckFailed(`Could not read the page out of ${image}.`);
  const folder = mkdtempSync(join(tmpdir(), 'page-'));
  try {
    run('docker', ['cp', '--quiet', `${container}:/app/dist/web`, folder]);
    const web = join(folder, 'web');
    const html = readFileSync(join(web, 'index.html'), 'utf8');
    const files = ['index.html'];
    for (const [, address] of html.matchAll(/(?:src|href)="\/([^"]+)"/g)) {
      if (address && existsSync(join(web, address)) && !files.includes(address)) {
        files.push(address);
      }
    }
    const sizes = files.map((file) => {
      const path = join(web, file);
      const raw = statSync(path).size;
      return { file, raw, sent: existsSync(`${path}.br`) ? statSync(`${path}.br`).size : raw };
    });
    const total = sizes.reduce((sum, size) => sum + size.sent, 0);
    const raw = sizes.reduce((sum, size) => sum + size.raw, 0);
    console.log(`Page, first visit: ${kB(total)} compressed, ${kB(raw)} unpacked`);
    for (const size of sizes) console.log(`  ${kB(size.sent).padStart(9)}  ${size.file}`);
  } finally {
    read('docker', ['rm', container]);
    rmSync(folder, { recursive: true, force: true });
  }
}

import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { read, Stopped } from './run.ts';

const REGISTRY = 'ghcr.io';
// The server is x86. An image for another chip would upload fine and then
// fail to start there.
const PLATFORM = 'linux/amd64';

export type Image = {
  /** Without the registry, such as `platform-deployer`. */
  name: string;
  /** The local image for this commit. */
  tag: string;
  /** The checked-out commit, with `-dirty` when files differ from it. */
  commit: string;
  nodeVersion: string;
  /** The GitHub address of the repo, or empty when it has none yet. */
  repo: string;
};

/** The image of a part of this repo, such as `deployer`. Its scripts run in its own folder. */
export function readImage(part = basename(process.cwd())): Image {
  const root = join(import.meta.dirname, '../..');
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const nodeVersion = manifest.devEngines.runtime.version;
  const head = read('git', ['rev-parse', 'HEAD']);
  const commit = read('git', ['status', '--porcelain']) === '' ? `${head}` : `${head}-dirty`;
  const origin = read('git', ['remote', 'get-url', 'origin']) ?? '';
  const match = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(origin);
  const repo = match ? `https://github.com/${match[1]}/${match[2]}` : '';
  const name = `platform-${part}`;
  return { name, tag: `${name}:${commit}`, commit, nodeVersion, repo };
}

/** Which image has this tag. It stays the same when the image goes to another machine. */
export function idOf(tag: string): string {
  const id = read('docker', ['image', 'inspect', '--format', '{{.Id}}', tag]);
  if (!id) throw new Stopped(`There is no image ${tag}. Run \`pnpm verify\` first.`);
  return id;
}

/**
 * The name to upload the image under. Stops when the image is not fit to be
 * uploaded, and changes nothing.
 */
export function uploadName({ name, tag, commit }: Image): string {
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new Stopped(
      `The image would be tagged ${commit}, and only one built from a commit as it is can be uploaded. Commit or undo the changes, and run \`pnpm verify\` again.`,
    );
  }
  const labels = ['revision', 'source'].map(
    (label) => `{{index .Config.Labels "org.opencontainers.image.${label}"}}`,
  );
  const format = `{{.Os}}/{{.Architecture}} ${labels.join(' ')}`;
  const inspected = read('docker', ['image', 'inspect', '--format', format, tag]);
  if (inspected === undefined) {
    throw new Stopped(`There is no image ${tag}. Run \`pnpm verify\` first.`);
  }
  const [platform, revision, source = ''] = inspected.split(' ');
  if (revision !== commit) {
    throw new Stopped(
      `Image ${tag} says it was built from ${revision || 'no commit'}. Run \`pnpm verify\` again.`,
    );
  }
  // GitHub links an image to the repo its label names at the first upload.
  // Without that link the pipeline of the repo may not upload the next one.
  const owner = /^https:\/\/github\.com\/([^/]+)\/[^/]+$/.exec(source)?.[1];
  if (owner === undefined) {
    throw new Stopped(
      `Image ${tag} names no repo. Give this clone a GitHub remote called origin, and run \`pnpm verify\` again.`,
    );
  }
  if (platform !== PLATFORM) {
    throw new Stopped(
      `Image ${tag} is for ${platform}, and the server needs ${PLATFORM}. Build it on an x86 machine, such as GitHub's.`,
    );
  }
  // The registry accepts lowercase names only, and an owner may have capitals.
  return `${REGISTRY}/${owner.toLowerCase()}/${name}`;
}

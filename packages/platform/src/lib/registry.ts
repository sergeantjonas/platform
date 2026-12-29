import { CheckFailed } from './run.ts';

const REGISTRY = 'ghcr.io';
const TIMEOUT_MS = 15_000;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

// What Docker uploads is one of these, depending on its version and settings.
// The registry gives the digest only of a kind that is asked for.
const KINDS = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.docker.distribution.manifest.v2+json',
];

/** Nothing was uploaded yet, or the image is private. The registry does not say which. */
export class NotPublic extends CheckFailed {}

/** The name a project's image has in the registry, or `undefined` when `repo` is not on GitHub. */
export function imageName(repo: string, project: string): string | undefined {
  const owner = /^https:\/\/github\.com\/([^/]+)\/[^/]+$/.exec(repo)?.[1];
  // The registry accepts lowercase names only, and an owner may have capitals.
  return owner && `${REGISTRY}/${owner.toLowerCase()}/${project}`;
}

/**
 * The digest of the image that was uploaded under a tag, or `undefined` when
 * there is none. Asked without signing in, because the server pulls that way.
 */
export async function findDigest(image: string, tag: string): Promise<string | undefined> {
  const path = pathOf(image);
  const pass = await ask(
    `https://${REGISTRY}/token?service=${REGISTRY}&scope=repository:${path}:pull`,
  );
  if (pass.status === 401 || pass.status === 403) {
    throw new NotPublic(
      `${image} cannot be read without signing in. Either nothing was uploaded yet, or the image is private. Make it public in its settings on GitHub.`,
    );
  }
  if (!pass.ok) throw new CheckFailed(`${REGISTRY} answered ${pass.status} when asked for a pass.`);
  const { token } = (await pass.json()) as { token: string };
  const manifest = await ask(`https://${REGISTRY}/v2/${path}/manifests/${tag}`, {
    method: 'HEAD',
    headers: { authorization: `Bearer ${token}`, accept: KINDS.join(', ') },
  });
  if (manifest.status === 404) return undefined;
  const digest = manifest.headers.get('docker-content-digest');
  if (!manifest.ok || digest === null) {
    throw new CheckFailed(
      `${REGISTRY} answered ${manifest.status} when asked for ${image}:${tag}.`,
    );
  }
  return digest;
}

type Wanted = { image: string; digest: string; tag: string; user: string; token: string };

/**
 * Gives an uploaded image a tag, by storing the same text under that name. Docker's own
 * command for this makes another one around it, and with that another digest.
 */
export async function giveTag({ image, digest, tag, user, token }: Wanted): Promise<void> {
  if (!DIGEST.test(digest)) {
    throw new CheckFailed(`${JSON.stringify(digest)} is not the digest of an image.`);
  }
  const path = pathOf(image);
  const pass = await ask(
    `https://${REGISTRY}/token?service=${REGISTRY}&scope=repository:${path}:pull,push`,
    { headers: { authorization: `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}` } },
  );
  if (!pass.ok) throw new CheckFailed(`${REGISTRY} answered ${pass.status} when asked for a pass.`);
  const authorization = `Bearer ${((await pass.json()) as { token: string }).token}`;
  const manifests = `https://${REGISTRY}/v2/${path}/manifests`;
  const found = await ask(`${manifests}/${digest}`, {
    headers: { authorization, accept: KINDS.join(', ') },
  });
  const kind = found.headers.get('content-type');
  if (!found.ok || kind === null) {
    throw new CheckFailed(
      `${REGISTRY} answered ${found.status} when asked for ${image}@${digest}.`,
    );
  }
  const body = Buffer.from(await found.arrayBuffer());
  const given = await ask(`${manifests}/${tag}`, {
    method: 'PUT',
    headers: { authorization, 'content-type': kind },
    body,
  });
  if (!given.ok) {
    throw new CheckFailed(`${REGISTRY} answered ${given.status} when ${image} had to get a tag.`);
  }
  const now = given.headers.get('docker-content-digest');
  if (now !== digest) {
    throw new CheckFailed(`${image}:${tag} is ${now}, and it had to be ${digest}.`);
  }
}

const pathOf = (image: string) => image.slice(REGISTRY.length + 1);

async function ask(address: string, options: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(address, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new CheckFailed(`${REGISTRY} could not be reached: ${error}`);
  }
}

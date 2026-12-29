import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readImage } from '../../images/lib/image.ts';

const ROOT = join(import.meta.dirname, '../..');
const DOCKERFILE = 'keycloak/Dockerfile';
const TAG = 'platform-keycloak:previous';
/** From before this folder had one: an image of ours was never made with it. */
const FIRST =
  'keycloak/keycloak:26.7.5@sha256:37dbaf6f0722c9ec246335f36e1ef8b2e6cb960f7c27e0d8c615121a3d475a85';

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 });
const build = (input: string | Buffer, ...args: string[]) => {
  const node = ['--build-arg', `NODE_VERSION=${readImage('keycloak').nodeVersion}`];
  execFileSync('docker', ['build', '--quiet', '--tag', TAG, ...node, ...args], {
    cwd: ROOT,
    input,
  });
};

/**
 * Builds the image that the server runs before an update: that of the last commit
 * with another Keycloak in the Dockerfile. So an update is always tried from the
 * version before it, without anyone writing that version down.
 */
export function buildPrevious(): { tag: string; keycloak: string } {
  if (git('rev-parse', '--is-shallow-repository').toString().trim() === 'true')
    throw new Error('This clone has no history, which names the previous version.');
  const dockerfile = readFileSync(join(ROOT, DOCKERFILE), 'utf8');
  const now = keycloakIn(dockerfile);
  // The commit that brought in the Keycloak of now, unless that is not committed yet.
  let since: string | undefined;
  // Only the merges themselves: a branch may be older than the last update on main.
  const log = git('log', '--first-parent', '--format=%H', '--', DOCKERFILE);
  for (const commit of log.toString().split('\n')) {
    if (commit === '') break;
    const then = keycloakIn(git('show', `${commit}:${DOCKERFILE}`).toString());
    if (then === now) {
      since = commit;
      continue;
    }
    const files = git('archive', since ? `${since}^` : 'HEAD');
    build(files, '--file', DOCKERFILE, '-');
    return { tag: TAG, keycloak: then };
  }
  build(dockerfile.replace(now, FIRST), '--file', '-', '.');
  return { tag: TAG, keycloak: FIRST };
}

function keycloakIn(dockerfile: string): string {
  const found = /^FROM (\S*keycloak\/keycloak:\S+)/m.exec(dockerfile)?.[1];
  if (!found) throw new Error(`${DOCKERFILE} names no Keycloak.`);
  return found;
}

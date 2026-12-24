import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const COMMAND_TIMEOUT_MS = 2 * 60 * 1000;

/** Docker said no. Anything else that goes wrong with a command is a plain error. */
export class DockerRefused extends Error {}

/** Runs `docker` and returns what it printed. */
export async function docker(args: string[], timeout = COMMAND_TIMEOUT_MS): Promise<string> {
  const { stdout } = await dockerOutput(args, timeout);
  return stdout.trim();
}

export function dockerOutput(
  args: string[],
  timeout = COMMAND_TIMEOUT_MS,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const options = { timeout, maxBuffer: 64 * 1024 * 1024 };
    execFile('docker', args, options, (error, stdout, stderr) => {
      if (!error) return resolve({ stdout, stderr });
      // A command that was cut off has no exit code, and says nothing about
      // what it was asked to do.
      if (typeof error.code !== 'number') return reject(error);
      reject(new DockerRefused(stderr.trim().split('\n').at(-1) || error.message));
    });
  });
}

export type Container = {
  id: string;
  image: string;
  /** From the image's label. */
  commit: string;
  deployNumber: number;
  status: 'created' | 'running' | 'paused' | 'restarting' | 'removing' | 'exited' | 'dead';
  health: 'starting' | 'healthy' | 'unhealthy' | 'none';
  restarts: number;
  /** Why it could not start, or empty. */
  error: string;
};

export const DEPLOY_NUMBER_LABEL = 'gg.vyoh.deploy-number';
const COMMIT_LABEL = 'org.opencontainers.image.revision';

/**
 * Finds the containers the deployer made, by their labels. An interrupted swap
 * leaves one under another name, and then there are two.
 */
export async function containersOf(composeProject: string, tries = 10): Promise<Container[]> {
  const labels = [`com.docker.compose.project=${composeProject}`, DEPLOY_NUMBER_LABEL];
  const filters = labels.flatMap((label) => ['--filter', `label=${label}`]);
  const ids = await docker(['ps', '--all', '--quiet', ...filters]);
  if (ids === '') return [];
  let inspected: string;
  try {
    inspected = await docker(['container', 'inspect', ...ids.split('\n')]);
  } catch (error) {
    // Docker may still be removing one after an earlier call was cut off, and
    // it can go between these two commands.
    if (!(error instanceof DockerRefused) || tries <= 1) throw error;
    await sleep(100);
    return containersOf(composeProject, tries - 1);
  }
  // biome-ignore lint/suspicious/noExplicitAny: Docker's own shape, read once here.
  return JSON.parse(inspected).map((container: any) => ({
    id: container.Id,
    image: container.Config.Image,
    commit: container.Config.Labels[COMMIT_LABEL] ?? '',
    deployNumber: Number(container.Config.Labels[DEPLOY_NUMBER_LABEL]),
    status: container.State.Status,
    health: container.State.Health?.Status ?? 'none',
    restarts: container.RestartCount,
    error: container.State.Error,
  }));
}

/** The commit an image says it was built from, or `undefined` when the image is not here. */
export async function commitOf(image: string): Promise<string | undefined> {
  try {
    const format = `{{index .Config.Labels "${COMMIT_LABEL}"}}`;
    return await docker(['image', 'inspect', '--format', format, image]);
  } catch (error) {
    if (error instanceof DockerRefused) return undefined;
    throw error;
  }
}

/**
 * Removes the images of one project, except the ones to keep. All of them have
 * the same name and differ in their digest.
 */
export async function removeOtherImages(keep: [string, ...string[]]): Promise<void> {
  const name = keep[0].split('@')[0];
  // Compared by digest: Docker shortens the name of some registries.
  const kept = keep.map((image) => image.split('@')[1]);
  // With --all, because they have no tag, and Docker's older image store hides
  // such images without it.
  const list = ['image', 'ls', '--all', '--digests', '--format', '{{.Digest}}'];
  const here = await docker([...list, `${name}`]);
  const old = here
    .split('\n')
    .filter((digest) => digest.startsWith('sha256:') && !kept.includes(digest));
  if (old.length === 0) return;
  await docker(['image', 'rm', ...new Set(old.map((digest) => `${name}@${digest}`))]);
}

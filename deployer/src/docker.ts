import { execFile, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATABASE_LABEL } from '../../packages/platform/src/lib/database.ts';
import { NEEDS_LABEL } from '../../packages/platform/src/lib/needs.ts';

const COMMAND_TIMEOUT_MS = 2 * 60 * 1000;

/** Docker said no. Anything else that goes wrong with a command is a plain error. */
export class DockerRefused extends Error {}

export class TookTooLong extends Error {
  constructor([command]: string[]) {
    super(`docker ${command} took too long`);
  }
}

/** Runs `docker` and returns what it printed. `more` comes on top of its environment. */
export async function docker(
  args: string[],
  timeout = COMMAND_TIMEOUT_MS,
  input = '',
  more: NodeJS.ProcessEnv = {},
): Promise<string> {
  const { stdout } = await dockerOutput(args, timeout, input, more);
  return stdout.trim();
}

export function dockerOutput(
  args: string[],
  timeout = COMMAND_TIMEOUT_MS,
  input = '',
  more: NodeJS.ProcessEnv = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // `docker run` passes a normal stop on to the container and waits for that.
    const killSignal = 'SIGKILL' as const;
    const env = { ...process.env, ...more };
    const options = { timeout, killSignal, maxBuffer: 64 * 1024 * 1024, env };
    const command = execFile('docker', args, options, (error, stdout, stderr) => {
      if (!error) return resolve({ stdout, stderr });
      if (error.killed) return reject(new TookTooLong(args));
      // A command that was cut off has no exit code, and says nothing about
      // what it was asked to do.
      if (typeof error.code !== 'number') return reject(error);
      reject(new DockerRefused(stderr.trim().split('\n').at(-1) || error.message));
    });
    // It can end before it has read anything, and its exit code says why.
    command.stdin?.on('error', () => {});
    command.stdin?.end(input);
  });
}

/**
 * Runs `docker` with an open file as its input or output, for what does not fit in
 * memory. Returns what it printed when that goes in no file.
 */
export function dockerWithFile(
  args: string[],
  { input, output }: { input?: number; output?: number },
  timeout: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdio = [input ?? 'ignore', output ?? 'pipe', 'pipe'] as const;
    const command = spawn('docker', args, { stdio: [...stdio], timeout, killSignal: 'SIGKILL' });
    let printed = '';
    command.stdout?.setEncoding('utf8').on('data', (data) => {
      printed += data;
    });
    let said = '';
    command.stderr?.on('data', (data) => {
      said += data;
    });
    command.on('error', reject);
    command.on('close', (code, signal) => {
      if (code === 0) return resolve(printed);
      if (command.killed) return reject(new TookTooLong(args));
      if (code === null) return reject(new Error(`docker ${args[0]} was stopped by ${signal}`));
      reject(new DockerRefused(said.trim().replace(/\s*\n\s*/g, ' ') || `exit code ${code}`));
    });
  });
}

/** What an image says about itself. A container has the labels of its image too. */
export type Labels = {
  /** The commit it was built from. */
  commit: string;
  /** Empty when it asks for no database. */
  database: string;
  /** How it has to run. Empty for an image from before there was such a label. */
  needs: string;
};

export type Container = Labels & {
  id: string;
  /** Its own name in its version, such as `web`. */
  service: string;
  image: string;
  /** The address it was started with. */
  databaseUrl: string | undefined;
  /** `NaN` for a database, which belongs to no deploy. */
  deployNumber: number;
  status: 'created' | 'running' | 'paused' | 'restarting' | 'removing' | 'exited' | 'dead';
  health: 'starting' | 'healthy' | 'unhealthy' | 'none';
  restarts: number;
  /** How much it may use at most, in MB, or zero without a limit. */
  memory: number;
  /** Why it could not start, or empty. */
  error: string;
};

export const DEPLOY_NUMBER_LABEL = 'gg.vyoh.deploy-number';
const COMMIT_LABEL = 'org.opencontainers.image.revision';
const DATABASE_URL = 'DATABASE_URL=';

/**
 * Finds the containers the deployer made, by their labels. An interrupted swap
 * leaves one under another name, and then there are two with the same service.
 */
export async function containersOf(
  composeProject: string,
  label = DEPLOY_NUMBER_LABEL,
  tries = 10,
): Promise<Container[]> {
  const labels = [`com.docker.compose.project=${composeProject}`, label];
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
    return containersOf(composeProject, label, tries - 1);
  }
  // biome-ignore lint/suspicious/noExplicitAny: Docker's own shape, read once here.
  return JSON.parse(inspected).map((container: any) => ({
    id: container.Id,
    service: container.Config.Labels['com.docker.compose.service'] ?? '',
    image: container.Config.Image,
    ...readLabels(container.Config.Labels),
    databaseUrl: container.Config.Env?.find((one: string) => one.startsWith(DATABASE_URL))?.slice(
      DATABASE_URL.length,
    ),
    deployNumber: Number(container.Config.Labels[DEPLOY_NUMBER_LABEL]),
    status: container.State.Status,
    health: container.State.Health?.Status ?? 'none',
    restarts: container.RestartCount,
    memory: container.HostConfig.Memory / 1024 ** 2,
    error: container.State.Error,
  }));
}

// An image without any label has `null`.
const readLabels = (labels: Record<string, string> | null): Labels => ({
  commit: labels?.[COMMIT_LABEL] ?? '',
  database: labels?.[DATABASE_LABEL] ?? '',
  needs: labels?.[NEEDS_LABEL] ?? '',
});

/** What an image says about itself, or `undefined` when it is not here. */
export async function labelsOf(image: string): Promise<Labels | undefined> {
  try {
    const labels = await docker([
      ...['image', 'inspect', '--format', '{{json .Config.Labels}}', image],
    ]);
    return readLabels(JSON.parse(labels));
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

import { type Container, docker, dockerOutput } from './docker.ts';
import { replaceFile } from './files.ts';

// The site is down while this runs.
const TIMEOUT_MS = 2_000;

/** Keeps what is lost with a failed container: its log, exit codes and health results. */
export async function saveEvidence(
  path: string,
  reason: string,
  container: Container | undefined,
): Promise<void> {
  const parts = [`Failed because ${reason}.`];
  if (container) {
    const [stops, state, log] = await Promise.all([
      orWhyNot(stopsOf(container.id)),
      orWhyNot(stateOf(container.id)),
      orWhyNot(logOf(container.id)),
    ]);
    parts.push(`Stops:\n${stops || 'none'}`, `Log:\n${log || 'empty'}`, `State:\n${state}`);
  }
  await replaceFile(path, `${parts.join('\n\n')}\n`);
}

const orWhyNot = (part: Promise<string>) => part.catch((error) => `could not be read: ${error}`);

async function stateOf(id: string): Promise<string> {
  const format = '{{json .State}}';
  const state = await docker(['container', 'inspect', '--format', format, id], TIMEOUT_MS);
  return JSON.stringify(JSON.parse(state), null, 2);
}

// From Docker's events: the container itself forgets its exit code as soon as
// it is started again.
function stopsOf(id: string): Promise<string> {
  // Not "0s ago": Docker rounds that down to the second and misses a crash in it.
  const now = (Date.now() / 1000).toFixed(3);
  const only = ['--filter', `container=${id}`, '--filter', 'event=die', '--filter', 'event=oom'];
  const format = '{{.Time}} {{.Action}} exit code {{index .Actor.Attributes "exitCode"}}';
  const args = ['events', '--since', '10m', '--until', now, ...only, '--format', format];
  return docker(args, TIMEOUT_MS);
}

async function logOf(id: string): Promise<string> {
  const args = ['logs', '--timestamps', '--tail', '200', id];
  const { stdout, stderr } = await dockerOutput(args, TIMEOUT_MS);
  // The two streams arrive apart, and every line starts with its time.
  return `${stdout}${stderr}`.split('\n').filter(Boolean).sort().join('\n');
}

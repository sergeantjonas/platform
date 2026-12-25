import { spawnSync } from 'node:child_process';

/** Something did not pass or cannot go on. Its message is all the user needs to see. */
export class CheckFailed extends Error {}

/** The command was called in a way it does not know. */
export class WrongUse extends Error {}

/** Runs a command with its output on screen, and fails when it fails. */
export function run(command: string, args: string[], env: NodeJS.ProcessEnv = {}): void {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.error) throw new CheckFailed(`Could not start ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new CheckFailed(`${command} ${args[0] ?? ''} failed.`.trim());
}

/**
 * Runs a command and returns what it printed, or `undefined` when it failed.
 * `errors: 'show'` lets its complaints through, for when failing is not expected.
 */
export function read(
  command: string,
  args: string[],
  errors: 'hide' | 'show' = 'hide',
): string | undefined {
  const stderr = errors === 'show' ? 'inherit' : 'pipe';
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', stderr] });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

export function needDocker(): void {
  if (read('docker', ['version', '--format', '{{.Server.Version}}'], 'show') === undefined) {
    throw new CheckFailed(
      'Docker does not answer. Check that it is installed and started, and try again.',
    );
  }
}

export function kB(bytes: number): string {
  return `${(bytes / 1000).toFixed(1)} kB`;
}

export function MB(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}

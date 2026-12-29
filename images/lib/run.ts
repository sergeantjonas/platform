import { spawnSync } from 'node:child_process';

/** Something the user has to solve. Its message is all they need to see. */
export class Stopped extends Error {}

/** Runs a command with its output on screen, and stops when it fails. */
export function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw new Stopped(`Could not start ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Stopped(`${command} ${args[0]} failed.`);
}

/** Runs a command and returns what it printed, or `undefined` when it failed. */
export function read(command: string, args: string[]): string | undefined {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

/** Ends a script with the message of a `Stopped`, and lets any other error through. */
export function script(work: () => void): void {
  try {
    work();
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    console.error(`✗ ${error.message}`);
    process.exit(1);
  }
}

import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';

const CLI = join(import.meta.dirname, '../../packages/platform/src/cli.ts');

/** Runs a command of `@vyoh/platform`, as on the laptop. */
export function platform(
  args: string[],
  { env = process.env, input = '' }: { env?: NodeJS.ProcessEnv; input?: string } = {},
): Promise<{ status: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [CLI, ...args], { env }, (_, stdout, stderr) =>
      resolve({ status: child.exitCode, output: `${stdout}${stderr}` }),
    );
    child.stdin?.end(input);
  });
}

/** Starts one that takes long, in a group of its own, as a terminal does. */
export function start(args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [CLI, ...args], { env, detached: true, stdio: 'ignore' });
  const ended = once(child, 'exit');
  return {
    /** Reaches everything it started. Returns the exit code. */
    async signal(signal: NodeJS.Signals): Promise<number | null> {
      if (child.pid === undefined) throw new Error('It did not start.');
      process.kill(-child.pid, signal);
      return (await ended)[0];
    },
  };
}

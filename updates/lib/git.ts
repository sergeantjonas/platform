import { spawnSync } from 'node:child_process';
import { CheckFailed } from '../../packages/platform/src/lib/run.ts';

export type Git = (...args: string[]) => string;

/** Runs git in a folder, and gives back what it printed, to the last byte. */
export function gitIn(folder: string): Git {
  // Hooks of whoever runs this have no business here.
  const settings = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false'];
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' };
  return (...args) => {
    const { status, stdout, stderr, error } = spawnSync('git', [...settings, ...args], {
      cwd: folder,
      env,
      encoding: 'utf8',
      maxBuffer: Number.POSITIVE_INFINITY,
    });
    if (status === 0) return stdout;
    throw new CheckFailed(`git ${args[0]} failed: ${error?.message ?? stderr.trim()}`);
  };
}

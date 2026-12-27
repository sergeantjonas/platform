import { execFile } from 'node:child_process';
import { rm } from 'node:fs/promises';

const TIMEOUT_MS = 30_000;

/**
 * Returns a function that reads one file from a branch of a repo. The branch is
 * kept in `directory`, so looking again without a change downloads nothing.
 */
export function fileIn(directory: string, branch: string, file: string) {
  const ref = `refs/heads/${branch}`;
  let usable = false;
  return async (url: string): Promise<string> => {
    if (!usable) {
      // A git that was killed leaves its lock files, and the next one then
      // refuses to work. Nothing in here is worth more than a new download.
      await rm(directory, { recursive: true, force: true });
      await git(['init', '--quiet', '--bare', directory]);
    }
    usable = false;
    const fetch = ['fetch', '--quiet', '--no-tags', '--depth=1', url, `+${ref}:${ref}`];
    // Its cleaning up would go on in the background, after git itself has ended.
    await git(['-C', directory, '-c', 'maintenance.auto=false', ...fetch]);
    usable = true;
    return git(['-C', directory, 'cat-file', 'blob', `${ref}:${file}`]);
  };
}

/** A file as the last fetch left it there, or `undefined` when the branch does not have it. */
export async function findIn(
  directory: string,
  branch: string,
  file: string,
): Promise<string | undefined> {
  const list = ['ls-tree', '--format=%(objectname)', `refs/heads/${branch}`, '--', file];
  const id = (await git(['-C', directory, ...list])).trim();
  return id === '' ? undefined : git(['-C', directory, 'cat-file', 'blob', id]);
}

function git(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const options = {
      timeout: TIMEOUT_MS,
      killSignal: 'SIGKILL' as const,
      // A repo that is gone or private makes git ask for a password.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    };
    execFile('git', args, options, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      if (error.killed) return reject(new Error('git took too long'));
      reject(new Error(stderr.trim().replace(/\s*\n\s*/g, ' ') || error.message));
    });
  });
}

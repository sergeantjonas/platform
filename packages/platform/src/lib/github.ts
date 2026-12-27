import { spawnSync } from 'node:child_process';
import { CheckFailed, read } from './run.ts';

// A list with every open pull request can be more than the 1 MB that Node takes.
const MOST_BYTES = 64_000_000;

type Change = { method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: object };

/** Asks GitHub's API, or changes something with it. `undefined` when what is asked for is not there. */
export type Api = <T = unknown>(path: string, change?: Change) => T | undefined;

export type SignIn = {
  login: string;
  /** What the sign-in may do, such as `repo`. Empty when GitHub does not say. */
  rights: string[];
  /** How git reaches a repo that gh makes. */
  protocol: 'ssh' | 'https';
};

/** With the sign-in that `gh` has on this machine. */
export const api: Api = <T>(path: string, change?: Change): T | undefined => {
  const how = change === undefined ? [] : ['--method', change.method, '--input', '-'];
  const { status, stdout, stderr } = spawnSync('gh', ['api', path, ...how], {
    encoding: 'utf8',
    maxBuffer: MOST_BYTES,
    input: change === undefined ? '' : JSON.stringify(change.body ?? {}),
  });
  // Some answers have no text, and then the status is all there is to know.
  if (status === 0) return JSON.parse(stdout || 'true');
  if (change === undefined && stderr.includes('(HTTP 404)')) return undefined;
  const what = change === undefined ? 'answer' : `accept ${change.method}`;
  throw new CheckFailed(`GitHub did not ${what} ${path}: ${stderr.trim() || 'gh gave no reason'}`);
};

/** For what GitHub always has at that moment. */
export function mustHave<T>(api: Api, ...asked: Parameters<Api>): T {
  const answer = api<T>(...asked);
  if (answer === undefined) throw new CheckFailed(`GitHub has no ${asked[0]}.`);
  return answer;
}

/** Puts a secret in an environment of a repo. gh encrypts it, and nothing prints it. */
export function keepSecret(repo: string, environment: string, name: string, value: string): void {
  const to = ['--env', environment, '--repo', `github.com/${repo}`];
  // As its input, because other programs can read the arguments of a command.
  const { status, stderr } = spawnSync('gh', ['secret', 'set', name, ...to], {
    encoding: 'utf8',
    input: value,
  });
  if (status === 0) return;
  throw new CheckFailed(
    `GitHub did not accept the secret ${name}: ${stderr?.trim() || 'gh gave no reason'}`,
  );
}

export function readSignIn(): SignIn {
  const answer = read('gh', ['api', '--include', 'user'], 'show');
  if (answer === undefined) {
    throw new CheckFailed(
      'gh cannot sign in to GitHub. Check that it is installed, and run `gh auth login`.',
    );
  }
  const [headers = '', body = ''] = answer.split(/\r?\n\r?\n/);
  const rights = /^x-oauth-scopes:(.*)$/im.exec(headers)?.[1] ?? '';
  const protocol = read('gh', ['config', 'get', 'git_protocol', '--host', 'github.com']);
  return {
    login: JSON.parse(body).login,
    rights: rights
      .split(',')
      .map((right) => right.trim())
      .filter((right) => right !== ''),
    protocol: protocol === 'ssh' ? 'ssh' : 'https',
  };
}

export function needRights({ rights }: SignIn, needed: string[]): void {
  if (rights.length === 0) {
    throw new CheckFailed(
      'GitHub does not say what the gh sign-in may do, so nothing was made. That is so for some tokens, such as one in GH_TOKEN. Without that variable, sign in with this command, and run this again:\n  gh auth login --hostname github.com --scopes repo,workflow',
    );
  }
  const missing = needed.filter((right) => !rights.includes(right));
  if (missing.length === 0) return;
  throw new CheckFailed(
    `the gh sign-in misses the right ${missing.map((right) => `"${right}"`).join(' and ')}, so nothing was made. Add it with this command, and run this again:\n  gh auth refresh --hostname github.com --scopes ${missing.join(',')}`,
  );
}

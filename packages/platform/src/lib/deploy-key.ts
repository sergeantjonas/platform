import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CheckFailed } from './run.ts';

// From https://api.github.com/meta. Whoever answers in GitHub's place could
// otherwise say that a deploy was written.
const GITHUB_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';

/**
 * Makes git sign in to GitHub with a project's deploy key, through its environment,
 * so the settings of the clone stay as they are. ssh takes a key only from a file.
 * `remove` takes that away.
 */
export function signInWith(key: string): { env: NodeJS.ProcessEnv; remove: () => void } {
  if (key.trim() === '') {
    throw new CheckFailed(
      'DEPLOY_KEY is empty, so nothing can be written to the deploy branch. The key is a secret of the environment "deploy" of the repo on GitHub, which gives it to main only. When it is gone, `pnpm platform launch` on a laptop puts a new one there.',
    );
  }
  const folder = mkdtempSync(join(tmpdir(), 'deploy-key-'));
  const file = join(folder, 'key');
  // ssh refuses a key without a line end behind it, and a secret can have lost that.
  writeFileSync(file, `${key.trim()}\n`, { mode: 0o600 });

  const options = {
    BatchMode: 'yes',
    ConnectTimeout: '15',
    // As an option and not with -i, which goes on to other keys without the file.
    IdentityFile: file,
    IdentitiesOnly: 'yes',
    IdentityAgent: 'none',
    StrictHostKeyChecking: 'yes',
    HostKeyAlgorithms: 'ssh-ed25519',
    KnownHostsCommand: `/bin/echo %H ${GITHUB_KEY}`,
    UserKnownHostsFile: 'none',
    GlobalKnownHostsFile: 'none',
  };
  const given = Object.entries(options).map(([option, value]) => `-o '${option}=${value}'`);
  const name = 'github-actions[bot]';
  const email = '41898282+github-actions[bot]@users.noreply.github.com';
  return {
    env: {
      GIT_SSH_COMMAND: ['ssh', '-F none', ...given].join(' '),
      // GitHub's checkout has the address for https, and a deploy key only works over ssh.
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'url.git@github.com:.insteadOf',
      GIT_CONFIG_VALUE_0: 'https://github.com/',
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email,
    },
    remove: () => rmSync(folder, { recursive: true, force: true }),
  };
}

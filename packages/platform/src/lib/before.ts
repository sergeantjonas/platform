import { CONTRACT_FILE } from './routes.ts';
import { CheckFailed, read } from './run.ts';

/** The contract from before the change, or why there is none to compare with. */
export type Before = { commit: string; file: string } | { none: string };

export function contractBefore(): Before {
  const commit = commitBefore();
  if (commit === undefined) return { none: 'there is no earlier commit' };
  const listed = read('git', ['ls-tree', '--name-only', commit, '--', CONTRACT_FILE], 'show');
  if (listed === '') return { none: `commit ${commit.slice(0, 7)} had no ${CONTRACT_FILE}` };
  const file = read('git', ['show', `${commit}:./${CONTRACT_FILE}`], 'show');
  if (file === undefined) {
    throw new CheckFailed(`git cannot read ${CONTRACT_FILE} from commit ${commit}.`);
  }
  return { commit, file };
}

/**
 * The commit from before the change, or `undefined` for the first one of a repo.
 *
 * On GitHub, "before" is the first parent of the commit: what a pull request is
 * merged into, and what `main` was before a merge. The newest `main` would be
 * wrong there, because a later merge can have added something already. On a
 * laptop it is where the work left `main`, so commits that are not pushed count.
 */
export function commitBefore(): string | undefined {
  return process.env.CI ? firstParent() : whereItLeftMain();
}

function firstParent(): string | undefined {
  // The commit as it is stored. Asked in any other way, git says that the oldest
  // commit of a shallow checkout has no parent, like the first one of a repo.
  const stored = read('git', ['cat-file', 'commit', 'HEAD'], 'show');
  if (stored === undefined) throw new CheckFailed('git finds no commit here.');
  const [header = ''] = stored.split('\n\n', 1);
  const parent = /^parent ([0-9a-f]+)$/m.exec(header)?.[1];
  if (parent !== undefined && !isThere(parent)) {
    throw new CheckFailed(
      `the commit before this one is not in this checkout, so nobody can tell what the change breaks. Check out two commits, with \`fetch-depth: 2\` under actions/checkout.`,
    );
  }
  return parent;
}

function whereItLeftMain(): string | undefined {
  if (!isThere('HEAD')) return undefined;
  // Only an experiment, which is not on GitHub yet, has no origin/main.
  const main = ['refs/remotes/origin/main', 'refs/heads/main'].find(isThere);
  const commit = main && read('git', ['merge-base', 'HEAD', main]);
  if (!commit) {
    throw new CheckFailed(
      'this clone has no main that the work started from, so nobody can tell what the change breaks. Run `git fetch origin main:refs/remotes/origin/main`.',
    );
  }
  return commit;
}

const isThere = (commit: string) => read('git', ['cat-file', '-e', `${commit}^{commit}`]) === '';

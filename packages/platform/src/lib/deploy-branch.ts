// The `deploy` branch has one commit per deploy, and each holds only
// `deploy.json`. The deployer on the server follows that file. It is written
// with git's own building blocks, so the checked-out files are never touched.

import { spawnSync } from 'node:child_process';
import { hasSeveral, PROJECT_FILE, SEVERAL } from './clone.ts';
import { signInWith } from './deploy-key.ts';
import { CheckFailed } from './run.ts';

const MAIN = 'refs/remotes/origin/main';
const DEPLOY = 'refs/remotes/origin/deploy';
const FILE = 'deploy.json';
const FORMAT = 1;
const ATTEMPTS = 5;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

export type Deploy = {
  format: typeof FORMAT;
  commit: string;
  digest: string;
  /** Rises with every write, also for a commit that was live before. */
  deployNumber: number;
  /** Set by going back by hand. Merges do not go live until it is released. */
  hold: { since: string } | null;
};

export type Wanted =
  /** With the digest that the job gave that uploaded the image. */
  | { form: 'checked out'; commit: string; digest?: string | undefined }
  /** By `launch`, on a laptop. */
  | { form: 'first'; commit: string }
  | { form: 'go back'; commit: string }
  | { form: 'release' };

type Options = {
  /** The clone to work in. */
  directory: string;
  /**
   * Gives the digest that a commit's tag has now, or `undefined` when there is no
   * such tag. Only asked when nothing else knows the image, because whoever may
   * upload images can overwrite a tag.
   */
  findDigest: (commit: string) => Promise<string | undefined>;
  /**
   * Refuses to go back to a commit by throwing. `deployed` is every commit that
   * was ever deployed, the newest on main first.
   */
  mayGoBack?: ((commit: string, deployed: string[]) => Promise<void>) | undefined;
  /** The project's deploy key. Without it, git uses what the machine is set up with. */
  key?: string | undefined;
};

/** What the branch can hold: a newer version of this command may write another format. */
type Found = Omit<Deploy, 'format'> & { format: number };

type Git = (
  args: string[],
  input?: string,
  encoding?: BufferEncoding,
) => { ok: boolean; out: string; errors: string };

/** Writes the next deploy to the `deploy` branch on GitHub, and returns it. */
export async function writeDeploy(wanted: Wanted, options: Options): Promise<Deploy> {
  const signIn = options.key === undefined ? undefined : signInWith(options.key);
  try {
    return await write(wanted, options, gitIn(options.directory, signIn?.env));
  } finally {
    signIn?.remove();
  }
}

async function write(wanted: Wanted, options: Options, git: Git): Promise<Deploy> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    fetchBranches(git);
    const tip = hashOf(git, DEPLOY);
    const files = tip === undefined ? [] : everyFile(git, tip).map(parseDeploy);
    const last = lastDeploy(files);
    const { commit, hold } = choose(git, wanted, last);
    // The file of that commit, so that going back to one with a single container works.
    if (hasSeveral(git(['show', `${commit}:./${PROJECT_FILE}`]).out)) {
      throw new CheckFailed(`commit ${short(commit)} cannot be deployed: its ${SEVERAL}`);
    }
    if (wanted.form === 'go back' && tip !== undefined) {
      await options.mayGoBack?.(commit, deployedCommits(git, files));
    }
    const digest = await digestOf(commit, wanted, files, options.findDigest);
    const deployNumber = (last?.deployNumber ?? 0) + 1;
    const next: Deploy = { format: FORMAT, commit, digest, deployNumber, hold };
    const written = commitDeploy(git, next, tip, last?.hold ?? null);

    // Never forced: git refuses it when another deploy came in between.
    const pushed = git(['push', '--quiet', 'origin', `${written}:refs/heads/deploy`]);
    if (pushed.ok) return next;
    // The connection can also break after GitHub took the push.
    try {
      fetchBranches(git);
    } catch (error) {
      throw new CheckFailed(
        `git could not push to the deploy branch, and could not ask whether the push arrived after all. Look at that branch before you try again.\n${pushed.errors}\n${(error as Error).message}`,
      );
    }
    const now = hashOf(git, DEPLOY);
    if (now !== undefined && isAncestor(git, written, now)) return next;
    if (now === tip) {
      throw new CheckFailed(`git could not push to the deploy branch.\n${pushed.errors}`);
    }
    console.log('Another deploy was written at the same moment. Reading the file again.');
  }
  throw new CheckFailed(`another deploy came in between ${ATTEMPTS} times in a row. Try again.`);
}

/** Decides which commit goes live, and refuses what must not. */
function choose(
  git: Git,
  wanted: Wanted,
  last: Deploy | undefined,
): { commit: string; hold: Deploy['hold'] } {
  const newest = must(git, ['rev-parse', MAIN]);
  if (wanted.form === 'release') return { commit: newest, hold: null };

  const commit = wanted.form === 'go back' ? fullHash(git, wanted.commit) : wanted.commit;
  if (!isAncestor(git, commit, newest)) {
    throw new CheckFailed(
      `commit ${short(commit)} is not on main. Only a merged commit can be deployed.`,
    );
  }
  if (wanted.form === 'go back') {
    return { commit, hold: last?.hold ?? { since: new Date().toISOString() } };
  }

  if (last?.hold) {
    const since = `${new Date(last.hold.since).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    throw new CheckFailed(
      `deploys are on hold since ${since}, when someone went back by hand. Deploy ${last.deployNumber} keeps commit ${short(last.commit)} live. To release the hold and bring the newest commit of main live, run \`pnpm platform deploy --release\`.`,
    );
  }
  if (last && !isAncestor(git, last.commit, commit)) {
    throw new CheckFailed(
      `commit ${short(commit)} is not newer than ${short(last.commit)}, the commit of deploy ${last.deployNumber}. Repeating an old run never puts an old version back. To go back on purpose, run \`pnpm platform deploy ${short(commit)}\`.`,
    );
  }
  return { commit, hold: null };
}

/** The image that goes live is the one that was tested, whatever its tag says by now. */
async function digestOf(
  commit: string,
  wanted: Wanted,
  files: (Found | undefined)[],
  findDigest: Options['findDigest'],
): Promise<string> {
  const given = wanted.form === 'checked out' ? wanted.digest : undefined;
  const before = inTurn(files).findLast((deploy) => isKnown(deploy) && deploy.commit === commit);
  const known = given ?? before?.digest;
  if (known === undefined && wanted.form === 'checked out') {
    throw new CheckFailed(
      `nothing says which image belongs to commit ${short(commit)}. In the pipeline, the job that uploads it hands its digest over in DEPLOY_DIGEST. By hand, set that to what \`platform push\` printed last, from \`sha256:\` on. It is also in the run of that commit on GitHub. Or run \`pnpm platform deploy --release\`, for the newest commit of main.`,
    );
  }
  const digest = known ?? (await findDigest(commit));
  if (digest === undefined) {
    throw new CheckFailed(
      `commit ${short(commit)} has no image. The pipeline uploads one after each merge, so look at the run of that commit on GitHub, and try again when it is there.`,
    );
  }
  if (!DIGEST.test(digest)) {
    throw new CheckFailed(
      `${JSON.stringify(digest)} is not the digest of an image, which is "sha256:" and 64 characters.`,
    );
  }
  return digest;
}

function fetchBranches(git: Git): void {
  // GitHub's checkout has one commit, and which of two is older then has no answer.
  const shallow = must(git, ['rev-parse', '--is-shallow-repository']) === 'true';
  must(git, [
    ...['fetch', '--quiet', '--no-tags', '--prune', ...(shallow ? ['--unshallow'] : []), 'origin'],
    `+refs/heads/main:${MAIN}`,
    // With the star it is no error that the branch does not exist yet.
    `+refs/heads/deploy*:${DEPLOY}*`,
  ]);
}

function commitDeploy(
  git: Git,
  next: Deploy,
  parent: string | undefined,
  holdBefore: Deploy['hold'],
): string {
  const blob = must(git, ['hash-object', '-w', '--stdin'], `${JSON.stringify(next, null, 2)}\n`);
  const tree = must(git, ['mktree'], `100644 blob ${blob}\t${FILE}\n`);
  const about = next.hold ? ', on hold' : holdBefore ? ', hold released' : '';
  const message = `chore: deploy ${next.deployNumber}, commit ${short(next.commit)}${about}`;
  const onTop = parent === undefined ? [] : ['-p', parent];
  return must(git, ['commit-tree', tree, ...onTop, '-m', message]);
}

/**
 * The deploys that count, the newest last. Each has a higher number than all
 * before it, because the server passes over a number it has had. Someone can also
 * commit to the branch by hand, and what the server would refuse is passed over
 * here too.
 */
function inTurn(files: (Found | undefined)[]): Found[] {
  const deploys: Found[] = [];
  for (const file of files.toReversed()) {
    if (file && file.deployNumber > (deploys.at(-1)?.deployNumber ?? 0)) deploys.push(file);
  }
  return deploys;
}

function lastDeploy(files: (Found | undefined)[]): Deploy | undefined {
  const last = inTurn(files).at(-1);
  if (last !== undefined && !isKnown(last)) {
    throw new CheckFailed(
      `deploy ${last.deployNumber} on the deploy branch is in format ${last.format}, and this command knows format ${FORMAT}. Use the newest version of this command.`,
    );
  }
  if (last !== files[0]) {
    console.log(
      `The newest commit on the deploy branch is passed over: it holds no usable deploy, or a number that was used before. Going on from deploy ${last?.deployNumber}.`,
    );
  }
  return last;
}

/**
 * Also those that failed on the server, because their migrations can have run by
 * then. The database has the migrations of all of them.
 */
function deployedCommits(git: Git, files: (Found | undefined)[]): string[] {
  const deployed = new Set(files.flatMap((file) => (file && isKnown(file) ? [file.commit] : [])));
  return must(git, ['rev-list', '--topo-order', MAIN])
    .split('\n')
    .filter((commit) => deployed.has(commit));
}

/** The file as it was in every commit, the newest first, and empty where it was missing. */
function everyFile(git: Git, tip: string): string[] {
  const commits = must(git, ['rev-list', tip]).split('\n');
  const names = commits.map((commit) => `${commit}:${FILE}\n`).join('');
  // With one character per byte, the sizes that git gives fit the text.
  const answer = must(git, ['cat-file', '--batch'], names, 'latin1');
  let at = 0;
  return commits.map(() => {
    const start = answer.indexOf('\n', at) + 1;
    const size = /^\w+ \w+ (\d+)$/.exec(answer.slice(at, start - 1))?.[1];
    at = start + (size === undefined ? 0 : Number(size) + 1);
    return size === undefined ? '' : answer.slice(start, at - 1);
  });
}

/** Gives nothing for a file that the server would refuse. */
function parseDeploy(text: string): Found | undefined {
  let file: Partial<Record<keyof Deploy, unknown>> | null;
  try {
    file = JSON.parse(text);
  } catch {
    return undefined;
  }
  const { format, commit, digest, deployNumber, hold } = file ?? {};
  if (!Number.isSafeInteger(deployNumber) || Number(deployNumber) < 1) return undefined;
  // The rest of a newer format is unknown, but its number still counts.
  const newer = Number.isSafeInteger(format) && Number(format) > FORMAT;
  const usable =
    format === FORMAT &&
    typeof commit === 'string' &&
    /^[0-9a-f]{40}$/.test(commit) &&
    // As text, because the server puts it in the image's name.
    DIGEST.test(String(digest)) &&
    (hold === null || !Number.isNaN(Date.parse((hold as Deploy['hold'])?.since ?? '')));
  return newer || usable ? (file as Found) : undefined;
}

const isKnown = (file: Found): file is Deploy => file.format === FORMAT;

function fullHash(git: Git, given: string): string {
  const { out } = git([
    'rev-parse',
    '--verify',
    '--quiet',
    '--end-of-options',
    `${given}^{commit}`,
  ]);
  // A branch can be called like the start of a hash, and git would take that.
  if (!out.startsWith(given)) {
    throw new CheckFailed(`there is no commit ${given}, or more than one starts like that.`);
  }
  return out;
}

function hashOf(git: Git, ref: string): string | undefined {
  return git(['rev-parse', '--verify', '--quiet', ref]).out || undefined;
}

/** Also true for a commit and itself. A commit that this clone does not know is no ancestor. */
function isAncestor(git: Git, older: string, newer: string): boolean {
  return git(['merge-base', '--is-ancestor', older, newer]).ok;
}

function must(git: Git, args: string[], input?: string, encoding?: BufferEncoding): string {
  const { ok, out, errors } = git(args, input, encoding);
  if (!ok) throw new CheckFailed(`git ${args[0]} failed.\n${errors}`);
  return out;
}

function gitIn(directory: string, signIn: NodeJS.ProcessEnv = {}): Git {
  const env = { ...process.env, ...signIn };
  return (args, input = '', encoding = 'utf8') => {
    const result = spawnSync('git', args, {
      cwd: directory,
      env,
      input,
      encoding,
      // Without this, git is cut off after 1 MB, and the history of deploys grows.
      maxBuffer: Number.POSITIVE_INFINITY,
    });
    if (result.error) throw new CheckFailed(`Could not start git: ${result.error.message}`);
    // Sizes in bytes only fit an answer that is whole.
    const out = encoding === 'latin1' ? result.stdout : result.stdout.trim();
    return { ok: result.status === 0, out, errors: result.stderr.trim() };
  };
}

export const short = (commit: string) => commit.slice(0, 7);

// The rules of docs/updates.md, "What merges by itself", except for the lockfile.
// Each gives back what is wrong, in words for whoever has to decide. This starts
// nothing but git, because it will run beside the key that merges.

import { findMisfits, type Manifest } from '../../packages/platform/src/lib/drizzle.ts';
import { CheckFailed } from '../../packages/platform/src/lib/run.ts';
import { compareManifests, type Raise, readChecksum } from './manifest.ts';
import { LOCKFILE, MANIFEST, PIPELINE, type Pull, type Run, readRuns, type World } from './pull.ts';
import { compareVersions, isLarge } from './versions.ts';

export const PLATFORM = 'sergeantjonas/platform';
/** Gets our own packages first. */
const FIRST = { repo: 'sergeantjonas/hello', health: 'https://hello.vyoh.gg/health' };
const OURS = '@vyoh/';
const SERVER = '@vyoh/server';
const DRIZZLE = ['drizzle-orm', 'drizzle-kit'];

// By number, because GitHub gives a name to someone else once it is free.
export const BOT = { id: 374073708, name: 'vyoh-updates' };
/** Who GitHub names for a commit that it made itself, for an App or on its website. */
const GITHUB = 19864447;

const DAY_MS = 86_400_000;
const DAYS_OLD = 3;
export const NODE_VERSIONS = 'https://nodejs.org/dist/index.json';
const DEPLOY_FORMAT = 1;

type Commit = {
  author: { id: number; login: string } | null;
  committer: { id: number } | null;
  commit: { author: { name: string }; verification: { verified: boolean; reason: string } };
};

/** Rule 1: the bot opened it, to main, and made every commit in it. */
export function checkMaker({ repo, info, commits, target }: Pull, { api }: World): string[] {
  const { user, head, base, state, merged } = info;
  const problems: string[] = [];
  if (user.id !== BOT.id) problems.push(`${user.login} opened it, and not ${BOT.name}.`);
  if (base.ref !== 'main') problems.push(`It goes to ${plain(base.ref)}, and not to main.`);
  else if (target !== 'main') {
    problems.push(`It goes to main, and was compared with ${plain(target)}.`);
  }
  if (head.repo?.id !== base.repo.id) {
    problems.push(`It comes from another repo, ${head.repo?.full_name ?? 'which is gone'}.`);
  }
  if (state !== 'open') problems.push(`It is ${merged ? 'merged' : 'closed'} already.`);
  if (commits.length !== 1) {
    problems.push(`It has ${commits.length} commits, and the bot makes one.`);
  }
  for (const commit of commits.slice(0, 10)) {
    const found = api<Commit>(`repos/${repo}/commits/${commit}`);
    if (found === undefined) throw new CheckFailed(`GitHub does not know commit ${commit}.`);
    const { verified, reason } = found.commit.verification;
    const signed = verified && reason === 'valid' && found.committer?.id === GITHUB;
    if (found.author?.id !== BOT.id) {
      const name = found.author?.login ?? plain(found.commit.author.name);
      problems.push(`Commit ${short(commit)} is by ${name}, and not by ${BOT.name}.`);
    } else if (!signed) {
      problems.push(
        `Commit ${short(commit)} says that it is by ${BOT.name}, but GitHub did not sign it. Someone else can have made it.`,
      );
    }
  }
  return problems;
}

/** Rule 2: `verify` is green for its newest commit, and it has the newest main. */
export function checkVerify(pull: Pull, world: World): string[] {
  const { repo, number, info, target, base, newest, git } = pull;
  const problems: string[] = [];
  if (base !== newest) {
    const missing = git('rev-list', '--count', `${base}..${newest}`).trim();
    problems.push(
      `It misses the newest ${missing === '1' ? 'commit' : `${missing} commits`} of ${target}. The bot adds them in its next run, and \`verify\` then runs again.`,
    );
  }

  const runs = readRuns(pull, world);
  // The same commit can be in a second pull request, and what was green there says
  // nothing about this one.
  if (!runs.some((run) => run.created_at >= info.created_at)) {
    problems.push('`verify` did not run for its newest commit.');
  }
  for (const run of runs) {
    const { jobs } = world.api<{ jobs: { name: string; conclusion: string | null }[] }>(
      `repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`,
    ) ?? { jobs: [] };
    const job = jobs.find(({ name }) => name === 'verify');
    const end = job?.conclusion ?? undefined;
    if (end === 'success') continue;
    const state = end === 'failure' ? 'is red' : end ? `ended as "${end}"` : 'has not ended';
    problems.push(`\`verify\` ${state}: ${run.html_url}`);
  }
  if (countMoves(repo, number, world) > 0) {
    problems.push(
      'It went to another branch before. `verify` does not run again after such a change, so what is green can be about other files. Close it, and let the bot open a new one.',
    );
  }
  return problems;
}

/** How many times someone changed the branch that it goes to. */
function countMoves(repo: string, number: number, { api }: World): number {
  const [owner, name] = repo.split('/');
  const query = `query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) { pullRequest(number: $number) {
      timelineItems(itemTypes: [BASE_REF_CHANGED_EVENT, AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT]) {
        filteredCount
      }
    } }
  }`;
  const body = { query, variables: { owner, name, number } };
  type Answer = {
    data?: { repository?: { pullRequest?: { timelineItems: { filteredCount: number } } } };
  };
  const found = api<Answer>('graphql', { method: 'POST', body });
  const count = found?.data?.repository?.pullRequest?.timelineItems.filteredCount;
  if (count === undefined) throw new CheckFailed('GitHub does not say where it went before.');
  return count;
}

/** Rule 3: only package.json and the lockfile changed. */
export function checkFiles({ changes, manifests }: Pull): string[] {
  const allowed = [...manifests, LOCKFILE];
  const others = changes.filter(({ path }) => !allowed.includes(path));
  // Also not made into a link, or something that can be started.
  const odd = changes.filter(
    ({ path, kind, modes }) =>
      allowed.includes(path) && (kind !== 'M' || modes.some((mode) => mode !== '100644')),
  );
  return [
    ...(changes.length === 0 ? ['It changes nothing.'] : []),
    ...(others.length > 0
      ? [
          `It also changes ${list(others.map(({ path }) => path))}. This command does not judge that.`,
        ]
      : []),
    ...odd.map(({ path }) => `${plain(path)} is removed, or is another kind of file now.`),
  ];
}

export type Found = { raises: Raise[]; problems: string[] };

/** Rule 4: in each package.json only versions changed. */
export function readRaises({ repo, base, commit, changes, manifests, read }: Pull): Found {
  const found = changes
    .filter(({ path, kind }) => manifests.includes(path) && kind === 'M')
    .map(({ path }) => {
      const options = { ranges: repo === PLATFORM };
      const { raises, problems } = compareManifests(read(base, path), read(commit, path), options);
      return { raises, problems: problems.map((problem) => `${path} ${plain(problem)}.`) };
    });
  // The same version in two packages is one new version.
  const raises = new Map(
    found.flatMap(({ raises }) =>
      raises.map((raise) => [`${raise.name} ${raise.texts.from} ${raise.texts.to}`, raise]),
    ),
  );
  return { raises: [...raises.values()], problems: found.flatMap(({ problems }) => problems) };
}

/** Rule 5: each new version is higher, small enough and old enough. */
export async function checkVersions(pull: Pull, raises: Raise[], world: World): Promise<string[]> {
  if (raises.length === 0) {
    return pull.changes.some(({ path }) => path === LOCKFILE)
      ? [
          'Only the lockfile changes, as in the monthly pull request. That can bring in hundreds of libraries that are a day old, so it waits for a person.',
        ]
      : ['No version in a package.json changes.'];
  }
  const problems = await Promise.all(
    raises.map((raise) => {
      if (raise.name.startsWith(OURS)) return checkOurs(pull, raise, world);
      if (DRIZZLE.includes(raise.name) && pull.repo !== PLATFORM) {
        return checkDrizzle(raise, raises, world);
      }
      return checkOthers(raise, world);
    }),
  );
  return problems.flat();
}

/** Our own packages may go to any higher version, once `hello` runs it. */
async function checkOurs({ repo }: Pull, raise: Raise, world: World): Promise<string[]> {
  const { name, from, to } = raise;
  if (compareVersions(to, from) <= 0) return [lower(raise)];
  if (repo === FIRST.repo || repo === PLATFORM) return [];
  const health = (await world.ask(FIRST.health)) as { commit?: unknown } | undefined;
  const commit = String(health?.commit);
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new CheckFailed('hello does not say what is live.');
  const file = world.api<{ content: string }>(
    `repos/${FIRST.repo}/contents/${MANIFEST}?ref=${commit}`,
  );
  const text = Buffer.from(file?.content ?? '', 'base64').toString('utf8');
  const { dependencies, devDependencies }: Manifest = JSON.parse(text);
  const live = { ...dependencies, ...devDependencies }[name];
  if (live === to.text) return [];
  return [`${name} ${to.text} is not live in hello, which runs ${plain(String(live))}.`];
}

/** Drizzle only changes together with our own packages, to what those ask for. */
async function checkDrizzle(raise: Raise, raises: Raise[], { npm }: World): Promise<string[]> {
  const { name, texts } = raise;
  const server = raises.find((other) => other.name === SERVER);
  if (server === undefined) return [`${name} only changes together with ${SERVER}.`];
  const manifest = { dependencies: { [name]: texts.to } };
  return findMisfits(manifest, await npm.manifest(SERVER, server.to.text)).map(
    ({ wanted }) =>
      `${name} goes to ${texts.to}, and ${SERVER} ${server.to.text} works with ${plain(wanted)}.`,
  );
}

async function checkOthers(raise: Raise, world: World): Promise<string[]> {
  const { kind, name, from, to, texts } = raise;
  const problems: string[] = [];
  if (compareVersions(to, from) <= 0) problems.push(lower(raise));
  else if (isLarge(from, to)) {
    problems.push(`${name} goes from ${from.text} to ${to.text}, which is a large step.`);
  }
  if (to.test.length > 0) problems.push(`${name} ${to.text} is a test version.`);
  const since = await (kind === 'node'
    ? nodePublished(to.text, world)
    : world.npm.published(name, to.text));
  const days = (world.now() - since.getTime()) / DAY_MS;
  if (days < DAYS_OLD) {
    problems.push(
      `${name} ${to.text} came out ${days.toFixed(1)} days ago, and has to be ${DAYS_OLD} days old.`,
    );
  }
  if (kind === 'pnpm') {
    // pnpm itself does not notice a wrong one.
    const { dist } = await world.npm.manifest(name, to.text);
    if (readChecksum(texts.to) !== dist.integrity) {
      problems.push(`The checksum of pnpm ${to.text} is not the one that npm has.`);
    }
  }
  return problems;
}

/** nodejs.org gives only the day, so this takes the end of it. */
async function nodePublished(version: string, { ask }: World): Promise<Date> {
  const all = (await ask(NODE_VERSIONS)) as { version: string; date: string }[] | undefined;
  const day = new Date(all?.find((one) => one.version === `v${version}`)?.date ?? '').getTime();
  if (Number.isNaN(day)) throw new CheckFailed(`nodejs.org has no Node ${version}.`);
  return new Date(day + DAY_MS);
}

/** Rule 7: the newest run on main is green, and deploys are not on hold. */
export function checkMain({ repo, git }: Pull, { api }: World): string[] {
  const problems: string[] = [];
  const newest = git('rev-parse', 'refs/main').trim();
  const path = `${PIPELINE.replace('%', repo)}?branch=main&event=push&per_page=1`;
  const run = api<{ workflow_runs: Run[] }>(path)?.workflow_runs[0];
  if (run?.head_sha !== newest) {
    problems.push(`The pipeline has not run yet for ${short(newest)}, the newest commit of main.`);
  } else if (run.conclusion !== 'success') {
    const state = run.status === 'completed' ? 'is not green' : 'has not ended';
    problems.push(`The newest run on main ${state}: ${run.html_url}`);
  }
  if (repo !== PLATFORM) problems.push(...checkHold(repo, api));
  return problems;
}

/** What cannot be found out here must not hide what is wrong with main. */
function checkHold(repo: string, api: World['api']): string[] {
  try {
    return isOnHold(repo, api)
      ? ['Deploys are on hold, because someone went back to an older version by hand.']
      : [];
  } catch (error) {
    return [
      `Whether deploys are on hold could not be found out: ${plain((error as Error).message)}`,
    ];
  }
}

function isOnHold(repo: string, api: World['api']): boolean {
  const file = api<{ content: string }>(`repos/${repo}/contents/deploy.json?ref=deploy`);
  if (file === undefined) throw new CheckFailed(`${repo} has no deploy.json on its deploy branch.`);
  const deploy = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
  if (deploy?.format !== DEPLOY_FORMAT || deploy.hold === undefined) {
    throw new CheckFailed('deploy.json is in a form that this does not know.');
  }
  return deploy.hold !== null;
}

const lower = ({ name, from, to }: Raise) =>
  `${name} goes from ${from.text} to ${to.text}, which is not higher.`;

export const short = (commit: string) => commit.slice(0, 7);

/** A few names, for on screen. */
export function list(names: string[]): string {
  const more = names.length > 5 ? ` and ${names.length - 5} more` : '';
  return `${names.slice(0, 5).map(plain).join(', ')}${more}`;
}

/** Text that someone else chose, without what a terminal or GitHub would act on. */
export const plain = (text: string) => text.replace(/[^\x20-\x7e]|##\[|::/g, '?').slice(0, 200);

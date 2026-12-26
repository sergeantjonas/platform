import { setTimeout as sleep } from 'node:timers/promises';
import { deployCommit } from './deploy.ts';
import { short } from './lib/deploy-branch.ts';
import { type Api, api, needRights, readSignIn, type SignIn } from './lib/github.ts';
import { type Project, readProject } from './lib/project.ts';
import { PROJECT_FILE } from './lib/project-file.ts';
import { findDigest, imageName, NotPublic } from './lib/registry.ts';
import { CheckFailed, read, run, WrongUse } from './lib/run.ts';
import { askServer, deployerLog, type InUse, inDeployer } from './lib/server.ts';
import { type Entry, freePort, LIST, readList, withEntry } from './lib/server-list.ts';
import { type Answer, visit } from './lib/visit.ts';

// More than one command, and the first makes a last dump.
const REMOVE_DATABASE =
  'How is in the README of the deployer, under "To remove a database":\n  https://github.com/sergeantjonas/platform/blob/main/deployer/README.md#databases';
// GitHub Actions, so nothing else can report a green `verify`.
const ACTIONS = 15368;
const NEVER_GONE = [{ type: 'deletion' }, { type: 'non_fast_forward' }];
const RULESETS = [
  {
    name: 'main',
    branch: '~DEFAULT_BRANCH',
    rules: [
      ...NEVER_GONE,
      {
        type: 'pull_request',
        parameters: {
          // Nobody can approve their own pull request.
          required_approving_review_count: 0,
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_review_thread_resolution: false,
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          required_status_checks: [{ context: 'verify', integration_id: ACTIONS }],
          strict_required_status_checks_policy: false,
        },
      },
    ],
  },
  // Without its history the deploy numbers start again, and the server refuses
  // a number it has had.
  { name: 'deploy', branch: 'refs/heads/deploy', rules: NEVER_GONE },
];

/** What `launch` works with outside this folder. The tests have their own. */
export type World = {
  signIn: SignIn;
  api: Api;
  askServer: () => InUse;
  visit: (address: string) => Promise<Answer>;
  findDigest: (image: string, commit: string) => Promise<string | undefined>;
  deployCommit: (commit: string) => Promise<void>;
  /** How long nginx gets to learn an address, and the time between two looks. */
  times: { untilKnown: number; betweenLooks: number };
};

/**
 * Puts the project in this folder online. It takes two runs, because someone has
 * to merge the change to the server's list in between. Every run looks at what is
 * there and does the rest, so it can be stopped at any point.
 */
export async function launch(args: string[]): Promise<void> {
  if (args.length > 0) {
    throw new WrongUse('launch takes nothing: it puts the project in this folder online.');
  }
  await putOnline(readProject(), {
    signIn: readSignIn(),
    api,
    askServer,
    visit,
    findDigest,
    deployCommit,
    // The deployer reads the list every minute, and nginx follows right after it.
    times: { untilKnown: 3 * 60_000, betweenLooks: 5_000 },
  });
}

export async function putOnline(project: Project, world: World): Promise<void> {
  const { signIn } = world;
  const repo = project.repo.replace('https://github.com/', '') || `${signIn.login}/${project.name}`;
  const listRepo = `${signIn.login}/infra`;

  // Everything that can be refused is refused here, before anything is made.
  const onGitHub = lookAtRepo(project, repo, world);
  const place = await findPlace(project, repo, listRepo, world);

  step(`the public repo https://github.com/${repo}`, onGitHub !== 'nothing', () =>
    makeRepo(project, repo, world.api),
  );
  if (project.repo === '') connect(repo, world);
  step('main on GitHub', onGitHub === 'main', () =>
    run('git', ['push', '--quiet', '--set-upstream', 'origin', 'main']),
  );
  protect(repo, world.api);
  let pull = place.pull;
  step(`an entry for the server's list, with port ${place.entry.port}`, place.isKnown, () => {
    pull = proposeEntry(place.entry, listRepo, world.api);
  });

  const site = `https://${project.address}`;
  const now = pull === undefined ? await world.visit(project.address) : undefined;
  if (typeof now === 'object') {
    console.log(
      `\n✓ ${site} is live, with deploy ${now.deployNumber}, commit ${short(now.commit)}.`,
    );
    if (world.api<{ value: string }>(deploysOf(repo))?.value !== 'on') {
      console.log(
        'The variable DEPLOYS of the repo is not "on". The template\'s pipeline deploys a merge only when it is.',
      );
    }
    sayStatusPage(project.address);
    return;
  }

  const { sha } = mustHave<{ commit: { sha: string } }>(
    world.api,
    `repos/${repo}/branches/main`,
  ).commit;
  const toDo = [
    ...(pull ? [pullToDo(pull, listRepo, world.api)] : []),
    ...(await imageToDo(project, repo, sha, world)),
  ];
  if (toDo.length > 0) {
    const last = 'Run `pnpm platform launch` again, for the first deploy.';
    const lines = [...toDo, last].map((line, index) => `${index + 1}. ${line}`);
    console.log(`\n${project.name} is not live yet. What is left:\n\n${lines.join('\n')}`);
    return;
  }

  await untilKnown(project.address, now, world);
  turnOnDeploys(repo, world.api);
  await world.deployCommit(sha);
  console.log('Every merge goes live by itself from now on.');
  sayStatusPage(project.address);
}

function sayStatusPage(address: string): void {
  console.log(
    `\nThe status page warns when the site is down, once this is in targets.toml of the status.vyoh.gg repo:\n\n[[target]]\nhost = "${address}"\npath = "/health"\nexpected = [200]\ngroup = "platform"`,
  );
}

/** Says what is on GitHub already, and refuses what this command must not touch. */
function lookAtRepo(project: Project, repo: string, world: World): 'nothing' | 'repo' | 'main' {
  const { api, signIn } = world;
  // Asked for first: without it, GitHub says of a private repo that it is not there.
  needRights(signIn, ['repo']);
  type Repo = { private: boolean; default_branch: string; permissions?: { admin: boolean } };
  const found = api<Repo>(`repos/${repo}`);
  if (found?.private) {
    throw new CheckFailed(
      `${repo} is private, and the server cannot read a private repo. Make it public first, if everything in it may be seen.`,
    );
  }
  const isOwn = isSame(repo.split('/')[0] ?? '', signIn.login);
  if (found ? !found.permissions?.admin : !isOwn) {
    throw new CheckFailed(
      `the remote called origin is ${repo}, and ${signIn.login} ${found ? 'may not change its settings' : 'cannot make it'}.`,
    );
  }
  const origin = read('git', ['remote', 'get-url', 'origin']);
  if (origin !== undefined && project.repo === '') {
    throw new CheckFailed(`the remote called origin is ${origin}, which is not on GitHub.`);
  }
  const branches = found ? mustHave<unknown[]>(api, `repos/${repo}/branches?per_page=1`) : [];
  if (origin === undefined && branches.length > 0) {
    throw new CheckFailed(
      `${repo} has commits already, and this folder has no remote called origin. If it is the same project, connect them with \`git remote add origin https://github.com/${repo}\`. If not, choose another name.`,
    );
  }
  if (branches.length > 0) {
    // The merge rules are for the default branch, and only main goes live.
    if (found?.default_branch === 'main') return 'main';
    throw new CheckFailed(
      `the default branch of ${repo} is ${found?.default_branch}. It has to be main.`,
    );
  }

  if (read('git', ['symbolic-ref', '--short', 'HEAD']) !== 'main') {
    throw new CheckFailed('another branch than main is checked out. Go back to main first.');
  }
  if (!/^[0-9a-f]{40}$/.test(project.commit)) {
    throw new CheckFailed('files differ from the last commit. Commit or undo the changes first.');
  }
  // GitHub asks for this right when a workflow arrives with the sign-in of gh,
  // and not when git uses an ssh key.
  if (origin ? origin.startsWith('https://') : signIn.protocol === 'https') {
    needRights(signIn, ['workflow']);
  }
  return found ? 'repo' : 'nothing';
}

type Pull = { number: number; html_url: string; head: { sha: string } };

type Place = {
  entry: Entry;
  /** On the list, or in a pull request that waits for its merge. */
  isKnown: boolean;
  pull?: Pull | undefined;
};

/** Finds the project on the list, or the port and the certainty that it can be added. */
async function findPlace(
  { name, address, audience }: Project,
  repo: string,
  listRepo: string,
  { api, askServer, visit }: World,
): Promise<Place> {
  const wanted = { name, address, repo, audience };
  const { entries } = readList(api, listRepo, 'main');
  const listed = entries.find((entry) => entry.name === name);
  if (listed) return { entry: same(listed, wanted, `the list in ${listRepo}`), isKnown: true };

  const pulls = mustHave<Pull[]>(api, `repos/${listRepo}/pulls?state=open&per_page=100`);
  const taken = [...entries];
  for (const pull of pulls) {
    const where = `in the open pull request ${pull.html_url}`;
    const proposed = readList(api, listRepo, pull.head.sha, where).entries;
    const entry = proposed.find((entry) => entry.name === name);
    if (entry) {
      return { entry: same(entry, wanted, `the list ${where}`), isKnown: true, pull };
    }
    taken.push(...proposed);
  }

  const other = taken.find((entry) => entry.address === address || isSame(entry.repo, repo));
  if (other) {
    throw new CheckFailed(
      `"${other.name}" on the server's list, or in an open pull request for it, already has ${other.address === address ? `the address ${address}` : `the repo ${repo}`}.`,
    );
  }
  const inUse = askServer();
  // Compose would replace a container of the other project.
  if (inUse.names.includes(name)) {
    throw new CheckFailed(
      `something else on the server is called "${name}" already. Choose another name, in ${PROJECT_FILE} and package.json.`,
    );
  }
  // Before the folder, because removing that leaves the database.
  if (inUse.databases.includes(name)) {
    throw new CheckFailed(
      `the server still has the database of an earlier project called "${name}". Choose another name, in ${PROJECT_FILE} and package.json, or remove that database first. ${REMOVE_DATABASE}`,
    );
  }
  if (inUse.folders.includes(name)) {
    throw new CheckFailed(
      `the server remembers an earlier project called "${name}", and would refuse the first deploys of this one. Choose another name, or make it forget that one:\n  ${inDeployer(`rm -r /state/${name}`)}`,
    );
  }
  const answer = await visit(address);
  if (answer !== 'nothing here') {
    throw new CheckFailed(
      answer === 'no answer'
        ? `https://${address} gives no answer, so it is not certain that the address is free.`
        : `https://${address} is in use by another site. Choose another address, in ${PROJECT_FILE}.`,
    );
  }
  const port = freePort([...taken.map((entry) => entry.port), ...inUse.ports]);
  return { entry: { name, address, repo, port, audience }, isKnown: false };
}

/** An entry that says something else than the project file is not followed: it decides on the password. */
function same(entry: Entry, wanted: Omit<Entry, 'port'>, where: string): Entry {
  if (!isSame(entry.repo, wanted.repo)) {
    throw new CheckFailed(
      `${where} has another project called "${entry.name}", from ${entry.repo}. Choose another name, in ${PROJECT_FILE} and package.json.`,
    );
  }
  for (const key of ['address', 'audience'] as const) {
    if (entry[key] !== wanted[key]) {
      throw new CheckFailed(
        `${where} says that the ${key} is "${entry[key]}", and ${PROJECT_FILE} says "${wanted[key]}". Make them the same first.`,
      );
    }
  }
  return entry;
}

/** GitHub does not look at capitals in the name of a repo. */
const isSame = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

function makeRepo({ description }: Project, repo: string, api: Api): void {
  const name = repo.split('/')[1];
  api('user/repos', { method: 'POST', body: { name, description, private: false } });
}

/** The remote has to be there before the first build: the image names the repo it comes from. */
function connect(repo: string, { api, signIn }: World): void {
  const urls = mustHave<{ ssh_url: string; clone_url: string }>(api, `repos/${repo}`);
  const url = signIn.protocol === 'ssh' ? urls.ssh_url : urls.clone_url;
  run('git', ['remote', 'add', 'origin', url]);
}

/** After the first push, which these rules would refuse. */
function protect(repo: string, api: Api): void {
  const there = mustHave<{ name: string }[]>(api, `repos/${repo}/rulesets`);
  for (const { name, branch, rules } of RULESETS) {
    const isThere = there.some((ruleset) => ruleset.name === name);
    step(`the merge rules for ${name}`, isThere, () => {
      const conditions = { ref_name: { include: [branch], exclude: [] } };
      const body = { name, target: 'branch', enforcement: 'active', conditions, rules };
      api(`repos/${repo}/rulesets`, { method: 'POST', body });
    });
  }

  const alerts = `repos/${repo}/vulnerability-alerts`;
  step('alerts for dependencies', api(alerts) !== undefined, () => api(alerts, { method: 'PUT' }));

  type Settings = { security_and_analysis?: Record<string, { status: string }> };
  const settings = mustHave<Settings>(api, `repos/${repo}`).security_and_analysis;
  const wanted = ['secret_scanning', 'secret_scanning_push_protection'];
  const areOn = wanted.every((setting) => settings?.[setting]?.status === 'enabled');
  step('scanning for secrets', areOn, () => {
    const on = Object.fromEntries(wanted.map((setting) => [setting, { status: 'enabled' }]));
    api(`repos/${repo}`, { method: 'PATCH', body: { security_and_analysis: on } });
  });
}

/** Opens a pull request that adds the entry. */
function proposeEntry(entry: Entry, repo: string, api: Api): Pull {
  const branch = `launch/${entry.name}`;
  const title = `feat: add ${entry.name} to the list`;
  const main = mustHave<{ object: { sha: string } }>(api, `repos/${repo}/git/ref/heads/main`);
  const { sha } = main.object;
  // Left behind by a run that was stopped, or by an earlier project of that name.
  if (api(`repos/${repo}/git/ref/heads/${branch}`)) {
    api(`repos/${repo}/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha, force: true } });
  } else {
    api(`repos/${repo}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${branch}`, sha } });
  }
  const list = readList(api, repo, sha);
  const content = Buffer.from(withEntry(list.text, entry)).toString('base64');
  api(`repos/${repo}/contents/${LIST}`, {
    method: 'PUT',
    body: { message: title, content, branch, sha: list.sha },
  });
  const body = `After the merge, https://${entry.address} says that it is not running, until \`pnpm platform launch\` runs a second time in the project.`;
  return mustHave<Pull>(api, `repos/${repo}/pulls`, {
    method: 'POST',
    body: { title, head: branch, base: 'main', body },
  });
}

function pullToDo({ number, html_url }: Pull, repo: string, api: Api): string {
  type Details = { mergeable: boolean | null };
  // Every entry goes below the last one, so two of them cannot both be merged.
  // It is null while GitHub is still working it out.
  if (mustHave<Details>(api, `repos/${repo}/pulls/${number}`).mergeable === false) {
    return `Close ${html_url}, because the list has changed under it. The next run opens a new one.`;
  }
  return `Merge ${html_url}. The server knows the address a minute later.`;
}

/** What someone has to do before the server can pull the image of the newest commit. */
async function imageToDo(
  { name }: Project,
  repo: string,
  commit: string,
  { api, findDigest }: World,
): Promise<string[]> {
  const image = imageName(`https://github.com/${repo}`, name) ?? '';
  let isPrivate = false;
  try {
    if ((await findDigest(image, commit)) !== undefined) return [];
  } catch (error) {
    if (!(error instanceof NotPublic)) throw error;
    isPrivate = true;
  }
  type Run = { id: number; html_url: string; status: string; conclusion: string | null };
  const runs = `repos/${repo}/actions/runs?event=push&branch=main&head_sha=${commit}&per_page=1`;
  const [pipeline] = mustHave<{ workflow_runs: Run[] }>(api, runs).workflow_runs;
  if (pipeline?.status !== 'completed') {
    const where = pipeline?.html_url ?? `https://github.com/${repo}/actions`;
    return [`Wait until the pipeline has uploaded the image: ${where}`];
  }
  // GitHub made the first image of a public repo public by itself on 2026-12-25,
  // and its documentation says that a new one is private.
  if (pipeline.conclusion === 'success' && isPrivate) {
    const [owner] = repo.split('/');
    const settings = `https://github.com/users/${owner}/packages/container/${name}/settings`;
    return [`Make the image public, under "Change visibility" on ${settings}`];
  }
  return [
    `The pipeline ended without an image of commit ${short(commit)}: ${pipeline.html_url}. To try it again: gh run rerun ${pipeline.id} --repo ${repo}`,
  ];
}

/** Waits until nginx knows the address, which takes a minute after the merge. */
async function untilKnown(
  address: string,
  first: Answer | undefined,
  { visit, times }: World,
): Promise<void> {
  const started = performance.now();
  let answer = first ?? (await visit(address));
  if (answer === 'nothing here') {
    console.log(`\nWaiting until the server knows ${address}, about a minute after the merge.`);
  }
  while (answer === 'nothing here' && performance.now() - started < times.untilKnown) {
    await sleep(times.betweenLooks);
    answer = await visit(address);
  }
  if (answer === 'nothing here') {
    throw new CheckFailed(
      `the server still does not know ${address}. It may have refused its list, and then says why:\n  ${deployerLog}`,
    );
  }
  if (answer !== 'not running') {
    throw new CheckFailed(
      `https://${address}/health gives ${answer === 'no answer' ? 'no answer' : 'an answer that is not from this project'}, where the server should say that the site is not running.`,
    );
  }
}

const deploysOf = (repo: string) => `repos/${repo}/actions/variables/DEPLOYS`;

function turnOnDeploys(repo: string, api: Api): void {
  const found = api<{ value: string }>(deploysOf(repo));
  const body = { name: 'DEPLOYS', value: 'on' };
  step('a deploy after every merge', found?.value === 'on', () => {
    if (found) {
      api(deploysOf(repo), { method: 'PATCH', body });
    } else {
      api(`repos/${repo}/actions/variables`, { method: 'POST', body });
    }
  });
}

function step(what: string, isThere: boolean, make: () => void): void {
  if (!isThere) make();
  console.log(isThere ? `· ${what}: already there` : `✓ ${what}`);
}

/** For what GitHub always has at that moment. */
function mustHave<T>(api: Api, ...asked: Parameters<Api>): T {
  const answer = api<T>(...asked);
  if (answer === undefined) throw new CheckFailed(`GitHub has no ${asked[0]}.`);
  return answer;
}

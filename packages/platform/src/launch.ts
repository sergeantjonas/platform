import { setTimeout as sleep } from 'node:timers/promises';
import { deployCommit } from './deploy.ts';
import { SEVERAL } from './lib/clone.ts';
import { short } from './lib/deploy-branch.ts';
import {
  type Api,
  api,
  keepSecret,
  mustHave,
  needRights,
  readSignIn,
  type SignIn,
} from './lib/github.ts';
import { makeKeyPair } from './lib/key-pair.ts';
import { APP } from './lib/needs.ts';
import { type Project, readProject } from './lib/project.ts';
import { PROJECT_FILE } from './lib/project-file.ts';
import { findDigest, imageName, NotPublic } from './lib/registry.ts';
import { lacks, RULESETS, type Ruleset } from './lib/rulesets.ts';
import { CheckFailed, read, run, WrongUse } from './lib/run.ts';
import { askServer, deployerLog, type InUse, inDeployer } from './lib/server.ts';
import {
  type Entry,
  findEntry,
  freePorts,
  LIST,
  PORTS,
  type Pull,
  readList,
  withEntry,
} from './lib/server-list.ts';
import { portsOf, SERVERS, serverOf, USUAL_SERVER, WEB } from './lib/servers.ts';
import { PIPELINE } from './lib/setup.ts';
import { type Answer, visit } from './lib/visit.ts';
import { secretsToDo } from './secret.ts';

// More than one command, and the first makes a last dump.
const REMOVE_DATABASE =
  'How is in the README of the deployer, under "To remove a database":\n  https://github.com/sergeantjonas/platform/blob/main/deployer/README.md#databases';
// The pipeline of the template names both, and the title is what GitHub shows.
const ENVIRONMENT = 'deploy';
const KEY = { secret: 'DEPLOY_KEY', title: 'platform deploy' };
// Opens the pull requests with updates. GitHub tells only the App itself where it is.
const UPDATES_APP = 'vyoh-updates';

/** What `launch` works with outside this folder. The tests have their own. */
export type World = {
  signIn: SignIn;
  api: Api;
  keepSecret: typeof keepSecret;
  askServer: (server: string) => InUse;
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
  const [option, server, ...more] = args;
  if (option !== undefined && (option !== '--server' || !server || more.length > 0)) {
    throw new WrongUse(
      'launch puts the project in this folder online. Give it nothing, or --server and the name of a server.',
    );
  }
  if (server !== undefined && !SERVERS.includes(server)) {
    throw new WrongUse(`There is no server "${server}". There are: ${SERVERS.join(', ')}.`);
  }
  const project = readProject();
  // Before the repo and the entry on the list are made, because `deploy` would refuse it.
  if (Object.keys(project.needs.containers).length > 1) throw new CheckFailed(SEVERAL);
  const world = {
    signIn: readSignIn(),
    api,
    keepSecret,
    askServer,
    visit,
    findDigest,
    deployCommit,
    // The deployer reads the list every minute, and nginx follows right after it.
    times: { untilKnown: 3 * 60_000, betweenLooks: 5_000 },
  };
  await putOnline(project, world, server);
}

/** Without a server, the project goes where the list has it, and a new one to the usual one. */
export async function putOnline(project: Project, world: World, asked?: string): Promise<void> {
  const { signIn } = world;
  const repo = project.repo.replace('https://github.com/', '') || `${signIn.login}/${project.name}`;
  const listRepo = `${signIn.login}/infra`;

  // Everything that can be refused is refused here, before anything is made.
  const onGitHub = lookAtRepo(project, repo, world);
  const place = await findPlace(project, repo, listRepo, world, asked);
  const server = serverOf(place.entry);

  step(`the public repo https://github.com/${repo}`, onGitHub !== 'nothing', () =>
    makeRepo(project, repo, world.api),
  );
  if (project.repo === '') connect(repo, world);
  step('main on GitHub', onGitHub === 'main', () =>
    run('git', ['push', '--quiet', '--set-upstream', 'origin', 'main']),
  );
  // A clone has this, and a remote that was added does not. Tools find the default branch by it.
  read('git', ['remote', 'set-head', 'origin', 'main']);
  openToMainOnly(repo, world.api);
  giveKey(repo, world);
  protect(repo, world.api);
  let pull = place.pull;
  const where = `${server === USUAL_SERVER ? '' : `on ${server} `}with port ${portsOf(place.entry).join(' and ')}`;
  step(`an entry for the server's list, ${where}`, place.isKnown, () => {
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
    sayWhatComesNext(project.audience);
    return;
  }

  const { sha } = mustHave<{ commit: { sha: string } }>(
    world.api,
    `repos/${repo}/branches/main`,
  ).commit;
  // Until the entry is on the list, only this says where the project goes.
  const again = `pnpm platform launch${server === USUAL_SERVER ? '' : ` --server ${server}`}`;
  const toDo = [
    ...(pull ? [pullToDo(pull, listRepo, again, world.api)] : []),
    ...secretsToDo(project, listRepo, world.api),
    ...(await imageToDo(project, repo, sha, world)),
  ];
  if (toDo.length > 0) {
    if (now !== 'not running') toDo.unshift(...addressToDo(project.address, server));
    const last = `Run \`${again}\` again, for the first deploy.`;
    const lines = [...toDo, last].map((line, index) => `${index + 1}. ${line}`);
    console.log(`\n${project.name} is not live yet. What is left:\n\n${lines.join('\n')}`);
    return;
  }

  await untilKnown(project.address, server, now, world);
  turnOnDeploys(repo, world.api);
  await world.deployCommit(sha);
  console.log('Every merge goes live by itself from now on.');
  sayWhatComesNext(project.audience);
}

/** What this command cannot do, and what pulse does by itself. */
function sayWhatComesNext(audience: Project['audience']): void {
  console.log(
    `\nUpdates arrive as pull requests, once this repo is chosen for the App ${UPDATES_APP}:\n  https://github.com/apps/${UPDATES_APP}/installations/new`,
  );
  console.log(
    `\nPulse checks the site every minute and tells the owner when it is down. ${
      audience === 'users'
        ? 'It is on https://status.vyoh.gg by itself.'
        : 'It is not on https://status.vyoh.gg, because it is not for everyone.'
    }`,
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

type Place = {
  entry: Entry;
  /** On the list, or in a pull request that waits for its merge. */
  isKnown: boolean;
  pull?: Pull | undefined;
};

/** Finds the project on the list, or the port and the certainty that it can be added. */
async function findPlace(
  { name, address, audience, needs }: Project,
  repo: string,
  listRepo: string,
  { api, askServer, visit }: World,
  asked: string | undefined,
): Promise<Place> {
  const wanted = { name, address, repo, audience };
  const { known, others: taken } = findEntry(api, listRepo, name);
  if (known) {
    const { entry, where, pull } = known;
    if (asked !== undefined && asked !== serverOf(entry)) {
      throw new CheckFailed(
        `${where} has ${name} on ${serverOf(entry)}, and not on ${asked}. A project moves to another server by hand, because its database does not go along.`,
      );
    }
    const containers = Object.keys(needs.containers);
    return { entry: same(entry, wanted, where, containers), isKnown: true, pull };
  }

  const other = taken.find((entry) => entry.address === address || isSame(entry.repo, repo));
  if (other) {
    throw new CheckFailed(
      `"${other.name}" on the server's list, or in an open pull request for it, already has ${other.address === address ? `the address ${address}` : `the repo ${repo}`}.`,
    );
  }
  const server = asked ?? USUAL_SERVER;
  const inUse = askServer(server);
  // Compose would replace a container of the other project.
  if (inUse.names.includes(name)) {
    throw new CheckFailed(
      `something else on ${server} is called "${name}" already. Choose another name, in ${PROJECT_FILE} and package.json.`,
    );
  }
  // Before the folder, because removing that leaves the database.
  if (inUse.databases.includes(name)) {
    throw new CheckFailed(
      `${server} still has the database of an earlier project called "${name}". Choose another name, in ${PROJECT_FILE} and package.json, or remove that database first. ${REMOVE_DATABASE}`,
    );
  }
  if (inUse.folders.includes(name)) {
    throw new CheckFailed(
      `${server} remembers an earlier project called "${name}", and would refuse the first deploys of this one. Choose another name, or make it forget that one:\n  ${inDeployer(server, `rm -r /state/${name}`)}`,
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
  // No port is on the list twice, also not for two servers.
  const inUsePorts = [...taken.flatMap(portsOf), ...inUse.ports];
  const entry = { name, address, repo, ...portsFor(needs, inUsePorts), audience };
  return { entry: server === USUAL_SERVER ? entry : { ...entry, server }, isKnown: false };
}

/** One port, or one for each container when they have names. */
function portsFor({ containers }: Project['needs'], taken: number[]) {
  const names = Object.keys(containers);
  const free = freePorts(names.length, taken);
  if (names.join() === APP) return { port: free[0] };
  return { ports: Object.fromEntries(names.map((name, index) => [name, free[index] ?? 0])) };
}

/** An entry that says something else than the project file is not followed: it decides on the password. */
function same(
  entry: Entry,
  wanted: Pick<Entry, 'name' | 'address' | 'repo' | 'audience'>,
  where: string,
  containers: string[],
): Entry {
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
  // The deployer lets a version wait when one of its containers has no port. A single
  // container takes the port of `web`.
  const { port, ports = port === undefined ? {} : { [WEB]: port } } = entry;
  const without = containers.filter((name) => name !== APP && !Object.hasOwn(ports, name));
  if (without.length > 0) {
    const now = Object.entries(ports).map(([name, one]) => `"${name}": ${one}`);
    const all = [...now, ...without.map((name) => `"${name}": …`)].join(', ');
    throw new CheckFailed(
      `${where} has no port for ${without.join(' and ')}. Give the entry "ports": { ${all} }${port === undefined ? '' : ' in the place of "port"'}, with a port from ${PORTS.first} to ${PORTS.last} that no other entry has.`,
    );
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

/**
 * GitHub makes the environment by itself when a job names it, and then every branch
 * can use it. Before the key, so no other branch ever gets that.
 */
function openToMainOnly(repo: string, api: Api): void {
  const environment = `repos/${repo}/environments/${ENVIRONMENT}`;
  const policies = `${environment}/deployment-branch-policies`;
  type Environment = { deployment_branch_policy: { custom_branch_policies: boolean } | null };
  type Policy = { id: number; name: string; type: string };
  const isLimited =
    api<Environment>(environment)?.deployment_branch_policy?.custom_branch_policies === true;
  const readPolicies = () =>
    mustHave<{ branch_policies: Policy[] }>(api, `${policies}?per_page=100`).branch_policies;
  const isMain = ({ name, type }: Policy) => name === 'main' && type === 'branch';

  const now = isLimited ? readPolicies() : [];
  step(
    'an environment for the deploy key, open to main only',
    now.length === 1 && now.every(isMain),
    () => {
      // Whoever could use it can have read the key. First, so that a run which is
      // stopped halfway does not leave that key good.
      const exposed = readKeys(repo, api).filter(isOwnKey);
      if (exposed.length > 0) {
        console.log('Not only main could use the environment, so the deploy key is made again.');
      }
      removeKeys(repo, exposed, api);
      if (!isLimited) {
        const limit = { protected_branches: false, custom_branch_policies: true };
        api(environment, { method: 'PUT', body: { deployment_branch_policy: limit } });
      }
      const found = readPolicies();
      for (const { id } of found.filter((policy) => !isMain(policy))) {
        api(`${policies}/${id}`, { method: 'DELETE' });
      }
      if (!found.some(isMain)) {
        api(policies, { method: 'POST', body: { name: 'main', type: 'branch' } });
      }
    },
  );
}

type Key = { id: number; title: string; read_only: boolean };
const isOwnKey = ({ title }: Key) => title === KEY.title;
const readKeys = (repo: string, api: Api) =>
  mustHave<Key[]>(api, `repos/${repo}/keys?per_page=100`);

function removeKeys(repo: string, keys: Key[], api: Api): void {
  for (const { id } of keys) api(`repos/${repo}/keys/${id}`, { method: 'DELETE' });
}

/**
 * Gives the pipeline a key that can write to this repo. Nobody can read a secret back,
 * so when either half is gone, both are made again.
 */
function giveKey(repo: string, { api, keepSecret }: World): void {
  const keys = readKeys(repo, api);
  const own = keys.filter(isOwnKey);
  const secret = api(`repos/${repo}/environments/${ENVIRONMENT}/secrets/${KEY.secret}`);
  const isThere = secret !== undefined && own.some((key) => !key.read_only);
  step('a deploy key for the pipeline', isThere, () => {
    // In this order, a run that is stopped never leaves two halves that do not fit:
    // the public one comes last, and without it the next run starts again.
    removeKeys(repo, own, api);
    const { publicKey, privateKey } = makeKeyPair();
    keepSecret(repo, ENVIRONMENT, KEY.secret, privateKey);
    const body = { title: KEY.title, key: publicKey, read_only: false };
    api(`repos/${repo}/keys`, { method: 'POST', body });
  });
  // The rule on `deploy` makes an exception for every deploy key, and cannot name one.
  for (const { title } of keys.filter((key) => !isOwnKey(key) && !key.read_only)) {
    console.log(
      `! the deploy key "${title}" can write too, so whoever has it can bring something live. Remove it on https://github.com/${repo}/settings/keys, unless you need it.`,
    );
  }
}

/** Whether the pipeline that runs after a merge signs in with the key. */
function usesKey(repo: string, api: Api): boolean {
  const file = api<{ content: string }>(`repos/${repo}/contents/${PIPELINE}?ref=main`);
  const text = Buffer.from(file?.content ?? '', 'base64').toString('utf8');
  return text.includes(`secrets.${KEY.secret}`);
}

/** After the first push, which these rules would refuse, and after the key. */
function protect(repo: string, api: Api): void {
  type Listed = { id: number; name: string; enforcement: string };
  const there = mustHave<Listed[]>(api, `repos/${repo}/rulesets?per_page=100`);
  for (const wanted of RULESETS) {
    const { name, branch, rules, exceptions = [] } = wanted;
    const found = there.find((ruleset) => ruleset.name === name);
    const isThere = found !== undefined;
    // Someone did that by hand, so only they know whether it can be on again.
    if (isThere && found.enforcement !== 'active') {
      console.log(
        `! the ruleset ${name} is there, but switched off, so it forbids nothing. Switch it on at https://github.com/${repo}/settings/rules.`,
      );
      continue;
    }
    // Also by hand, or from before the platform. It can have a reason, so it stays.
    const missing = isThere
      ? lacks(mustHave<Ruleset>(api, `repos/${repo}/rulesets/${found.id}`), wanted)
      : [];
    if (isThere && missing.length > 0) {
      console.log(
        `! the ruleset ${name} is there, and is not as it has to be:\n${missing.map((one) => `    it ${one}`).join('\n')}\n  Correct it at https://github.com/${repo}/settings/rules/${found.id}. Or delete it there, and the next \`pnpm platform launch\` makes a new one.`,
      );
      continue;
    }
    // It would refuse every deploy of a pipeline that has GitHub's own token.
    if (name === 'deploy-writers' && !isThere && !usesKey(repo, api)) {
      console.log(
        `· the ruleset ${name}: not yet, because ${PIPELINE} on main does not use the deploy key. Run \`pnpm platform update\`, merge what it writes, and run this again.`,
      );
      continue;
    }
    step(`the ruleset ${name}`, isThere, () => {
      const conditions = { ref_name: { include: [branch], exclude: [] } };
      const about = { name, target: 'branch', enforcement: 'active' };
      const body = { ...about, conditions, rules, bypass_actors: exceptions };
      api(`repos/${repo}/rulesets`, { method: 'POST', body });
    });
  }

  const alerts = `repos/${repo}/vulnerability-alerts`;
  step('alerts for dependencies', api(alerts) !== undefined, () => api(alerts, { method: 'PUT' }));

  type Settings = {
    delete_branch_on_merge?: boolean;
    security_and_analysis?: Record<string, { status: string }>;
  };
  const settings = mustHave<Settings>(api, `repos/${repo}`);
  // The App that opens the updates may push a workflow that some branch still has,
  // and no other. So an old pipeline has to go with its branch.
  step('deleting a branch after its merge', settings.delete_branch_on_merge === true, () =>
    api(`repos/${repo}`, { method: 'PATCH', body: { delete_branch_on_merge: true } }),
  );
  const wanted = ['secret_scanning', 'secret_scanning_push_protection'];
  const areOn = wanted.every(
    (setting) => settings.security_and_analysis?.[setting]?.status === 'enabled',
  );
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

function pullToDo({ number, html_url }: Pull, repo: string, again: string, api: Api): string {
  type Details = { mergeable: boolean | null };
  // Every entry goes below the last one, so two of them cannot both be merged.
  // It is null while GitHub is still working it out.
  if (mustHave<Details>(api, `repos/${repo}/pulls/${number}`).mergeable === false) {
    return `Close ${html_url}, because the list has changed under it. The next \`${again}\` opens a new one.`;
  }
  return `Merge ${html_url}. The server knows the address a minute later.`;
}

/**
 * `*.vyoh.gg` leads to the usual server, and its certificate covers every name under
 * that. Another server has neither.
 */
function addressToDo(address: string, server: string): string[] {
  if (server === USUAL_SERVER) return [];
  return [
    `Point ${address} to ${server}, with a DNS record at Namecheap, and give ${server} a certificate for it, with servers/inventory.yaml in infra.`,
  ];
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
  server: string,
  first: Answer | undefined,
  { visit, times }: World,
): Promise<void> {
  const started = performance.now();
  let answer = first ?? (await visit(address));
  if (answer === 'nothing here') {
    console.log(`\nWaiting until ${server} knows ${address}, about a minute after the merge.`);
  }
  while (answer === 'nothing here' && performance.now() - started < times.untilKnown) {
    await sleep(times.betweenLooks);
    answer = await visit(address);
  }
  // An address that leads to another server gives the same answers.
  const [hint] = addressToDo(address, server);
  const orElse = hint === undefined ? '' : `\nIf that is not done yet: ${hint}`;
  if (answer === 'nothing here') {
    throw new CheckFailed(
      `${server} still does not know ${address}. It may have refused its list, and then says why:\n  ${deployerLog(server)}${orElse}`,
    );
  }
  if (answer !== 'not running') {
    throw new CheckFailed(
      `https://${address}/health gives ${answer === 'no answer' ? 'no answer' : 'an answer that is not from this project'}, where ${server} should say that the site is not running.${orElse}`,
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

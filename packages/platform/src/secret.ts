import * as z from 'zod';
import { needAge, seal } from './lib/age.ts';
import { hideTyping } from './lib/ask-value.ts';
import { type Api, api, needRights, readSignIn, type SignIn } from './lib/github.ts';
import { type Project, readProject } from './lib/project.ts';
import { PROJECT_FILE } from './lib/project-file.ts';
import { CheckFailed, WrongUse } from './lib/run.ts';
import { faultInValue, SECRETS_FOLDER, sealedFile, toSeal } from './lib/secrets.ts';
import { findEntry } from './lib/server-list.ts';
import { serverOf, USUAL_SERVER } from './lib/servers.ts';

/** For whom a secret is sealed. Public keys of age, in the repo with the server's list. */
const KEYS = `${SECRETS_FOLDER}/keys.json`;
const publicKey = z.string().regex(/^age1[0-9a-z]{58}$/, 'it is not a public key of age');
const keysSchema = z.object({ owner: publicKey, servers: z.record(z.string(), publicKey) });

/** What the command works with outside this folder. The tests have their own. */
export type World = {
  signIn: SignIn;
  api: Api;
  askValue: (question: string) => Promise<string>;
  /** Makes a text that only the owners of these public keys can read. */
  seal: (text: string, recipients: string[]) => string;
};

/**
 * Asks for the value of a secret, seals it for the server and the owner, and
 * opens a pull request with it. Nobody else can read the file, and nothing
 * prints the value.
 */
export async function secret(args: string[]): Promise<void> {
  const [name, ...more] = args;
  if (name === undefined || more.length > 0) {
    throw new WrongUse('Give the name of one secret, and not its value: the command asks for it.');
  }
  const typing = hideTyping();
  let hasMore: boolean;
  try {
    const project = readProject();
    needAge();
    await giveSecret(project, name, { signIn: readSignIn(), api, askValue: typing.ask, seal });
  } finally {
    hasMore = await typing.end();
  }
  if (!hasMore) return;
  throw new CheckFailed(
    'more was typed after the first line, and only that line is sealed. When the rest belongs to the value, close the pull request, and give the value as a file.',
  );
}

export async function giveSecret(project: Project, name: string, world: World): Promise<void> {
  const { signIn, api, askValue, seal } = world;
  // Everything that can be refused without the value comes before the question.
  const { secrets } = project.needs;
  if (!secrets.includes(name)) {
    const named = secrets.length > 0 ? `It names ${secrets.join(', ')}` : 'It names none';
    throw new CheckFailed(
      `${PROJECT_FILE} does not name that secret. ${named}. Add it under "secrets" first, with an example.`,
    );
  }
  needRights(signIn, ['repo']);
  const listRepo = `${signIn.login}/infra`;
  const repo = project.repo.replace('https://github.com/', '') || `${signIn.login}/${project.name}`;
  // The deployer opens it only for the repo that the list has, and only on that server.
  const { known } = findEntry(api, listRepo, project.name);
  if (!known) {
    throw new CheckFailed(
      `${project.name} is not on the list of projects, which says for which server a secret is sealed. Run \`pnpm platform launch\` first, with \`--server <name>\` for another server than ${USUAL_SERVER}: that opens a pull request for it, and this works from then on.`,
    );
  }
  if (known.entry.repo.toLowerCase() !== repo.toLowerCase()) {
    throw new CheckFailed(
      `${known.where} has ${project.name} from ${known.entry.repo}, and this folder is ${repo}. Make them the same first.`,
    );
  }
  const server = serverOf(known.entry);
  const keys = readKeys(listRepo, server, api);
  const file = sealedFile(project.name, name);
  const isNew = readFile(listRepo, file, 'main', api) === undefined;

  // Whoever puts another key there reads what is sealed after that.
  for (const [who, key] of Object.entries(keys)) console.error(`· seals it for ${who}: ${key}`);
  const value = await askValue(`The value of ${name} for ${project.name} (stays hidden)`);
  const fault = faultInValue(value);
  if (fault !== undefined) throw new CheckFailed(`that cannot be the value: ${fault}.`);
  if (value === project.examples[name]) {
    throw new CheckFailed(`that is the example from ${PROJECT_FILE}, and not a real value.`);
  }

  const sealed = seal(toSeal({ project: project.name, repo, name }, value), Object.values(keys));
  const url = propose(
    {
      ...{ file, content: sealed, branch: branchOf(project.name, name) },
      title: `feat: ${isNew ? 'give' : 'change'} the secret ${name} of ${project.name}`,
      body: `Sealed for ${server} and the owner. ${project.name} gets it with its next deploy.`,
    },
    listRepo,
    api,
  );
  console.log(`✓ ${url}`);
  console.log(
    '\nMerge it, and the server has it a minute later. A version that waits for it then goes on. One that runs already keeps the value that it has, until `pnpm platform deploy` or the next merge.',
  );
}

const branchOf = (project: string, name: string) => `secret/${project}/${name}`;

/** What someone still has to do for the secrets of a project, before its first deploy can use them. */
export function secretsToDo({ name, needs }: Project, listRepo: string, api: Api): string[] {
  return needs.secrets.flatMap((secret) => {
    if (readFile(listRepo, sealedFile(name, secret), 'main', api)) return [];
    const waiting = pullFrom(branchOf(name, secret), listRepo, api);
    if (waiting) return [`Merge ${waiting.html_url}, which gives the server the secret ${secret}.`];
    return [`Give the server the secret ${secret}: \`pnpm platform secret ${secret}\``];
  });
}

/** The open pull request of a branch, if there is one. */
function pullFrom(branch: string, repo: string, api: Api): { html_url: string } | undefined {
  const [owner] = repo.split('/');
  const query = `state=open&base=main&head=${owner}:${branch}`;
  return api<{ html_url: string }[]>(`repos/${repo}/pulls?${query}`)?.[0];
}

/** The public keys of the project's server and of the owner. */
function readKeys(repo: string, server: string, api: Api): Record<string, string> {
  const file = readFile(repo, KEYS, 'main', api);
  if (file === undefined) {
    throw new CheckFailed(
      `${repo} has no ${KEYS}. It has to hold the public keys: { "owner": "age1…", "servers": { "${server}": "age1…" } }`,
    );
  }
  let content: z.infer<typeof keysSchema>;
  try {
    content = keysSchema.parse(JSON.parse(file.text));
  } catch (error) {
    const reason = error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message;
    throw new CheckFailed(`${KEYS} in ${repo} is wrong:\n${reason}`);
  }
  const key = content.servers[server];
  if (key === undefined) throw new CheckFailed(`${KEYS} in ${repo} has no key of ${server}.`);
  return { [server]: key, 'the owner': content.owner };
}

function readFile(repo: string, path: string, ref: string, api: Api) {
  const file = api<{ content: string; sha: string }>(`repos/${repo}/contents/${path}?ref=${ref}`);
  return file && { text: Buffer.from(file.content, 'base64').toString('utf8'), sha: file.sha };
}

type Proposal = { file: string; content: string; branch: string; title: string; body: string };

/** Puts a file in a pull request, or in the one that waits with it already. Returns its address. */
function propose({ file, content, branch, title, body }: Proposal, repo: string, api: Api): string {
  const waiting = pullFrom(branch, repo, api);
  if (!waiting) {
    const main = api<{ object: { sha: string } }>(`repos/${repo}/git/ref/heads/main`);
    if (!main) throw new CheckFailed(`${repo} has no branch main.`);
    const { sha } = main.object;
    // Left behind by a run that was stopped, or by an earlier value.
    if (api(`repos/${repo}/git/ref/heads/${branch}`)) {
      const change = { sha, force: true };
      api(`repos/${repo}/git/refs/heads/${branch}`, { method: 'PATCH', body: change });
    } else {
      api(`repos/${repo}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${branch}`, sha } });
    }
  }
  const sha = readFile(repo, file, branch, api)?.sha;
  const encoded = Buffer.from(content).toString('base64');
  api(`repos/${repo}/contents/${file}`, {
    method: 'PUT',
    body: { message: title, content: encoded, branch, ...(sha && { sha }) },
  });
  if (waiting) return waiting.html_url;
  const pull = { title, head: branch, base: 'main', body };
  const opened = api<{ html_url: string }>(`repos/${repo}/pulls`, { method: 'POST', body: pull });
  if (!opened) throw new CheckFailed(`GitHub opened no pull request in ${repo}.`);
  return opened.html_url;
}

import { mistakesIn, type Project, type Version } from './deploy.ts';

/** A project as the server's list describes it. */
export type Entry = Project & {
  address: string;
  /** On GitHub: `<owner>/<name>`. */
  repo: string;
  /** Not used here: nginx asks for a password when it is "me". */
  audience: 'users' | 'me';
};

const FORMAT = 1;
// Kept free on the server for these projects.
const PORTS = { first: 2100, last: 2199 };

/**
 * Reads the server's list. One mistake refuses all of it: of two entries with
 * the same name, nobody can tell here which one is meant.
 */
export function parseList(text: string): Entry[] {
  const entries: Entry[] = JSON.parse(text)?.projects;
  if (!Array.isArray(entries)) throw new Error('it has no "projects"');
  const mistakes = entries.flatMap((entry, index) =>
    mistakesInEntry(entry ?? {}).map((mistake) => `${mistake} in entry ${index + 1}`),
  );
  for (const key of ['name', 'address', 'repo', 'port'] as const) {
    const values = entries.map((entry) => String(entry?.[key]).toLowerCase());
    const twice = values.find((value, index) => values.indexOf(value) !== index);
    if (twice !== undefined) mistakes.push(`the ${key} ${twice} twice`);
  }
  if (mistakes.length > 0) throw new Error(`it has ${mistakes.join(' and ')}`);
  return entries;
}

function mistakesInEntry(entry: Entry): string[] {
  const mistakes = mistakesIn(entry);
  const { address, repo, port, audience } = entry;
  if (port < PORTS.first || port > PORTS.last) mistakes.push(`the port ${port}`);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(address)) mistakes.push(`the address "${address}"`);
  if (!/^[\w-]+\/[\w.-]+$/.test(repo)) mistakes.push(`the repo "${repo}"`);
  if (audience !== 'users' && audience !== 'me') mistakes.push(`the audience "${audience}"`);
  return mistakes;
}

/**
 * Reads the version a project wants from its `deploy.json`. That file names
 * only a digest: the image's name comes from the list, so a project cannot
 * bring another one's image live. `deploy` checks the rest.
 */
export function parseDeploy(text: string, { name, repo }: Entry, registry: string): Version {
  const file = JSON.parse(text);
  if (file?.format !== FORMAT) {
    throw new Error(`its format is ${file?.format}, and this deployer reads format ${FORMAT}`);
  }
  const { commit, digest, deployNumber, hold } = file;
  // Only `platform deploy` acts on a hold: the version in this file goes live
  // either way. One that cannot be read means that the file is not to be trusted.
  if (hold !== null && Number.isNaN(Date.parse(hold?.since))) {
    throw new Error('its hold is neither null nor a time it was set "since"');
  }
  // The registry knows names in lowercase only, and an owner may have capitals.
  const owner = repo.split('/')[0]?.toLowerCase();
  return { deployNumber, commit, image: `${registry}/${owner}/${name}@${digest}` };
}

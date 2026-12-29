import { CONTAINER_NAME } from '../../packages/platform/src/lib/needs.ts';
import { portsOf, SERVERS, serverOf, WEB } from '../../packages/platform/src/lib/servers.ts';
import { mistakesIn, type Project, type Version } from './deploy.ts';

/** A project as the list describes it. */
export type Entry = Project & {
  address: string;
  /** nginx asks for a password when it is "me". The deployer only reports it to pulse. */
  audience: 'users' | 'me';
  /** Left out: the usual one. */
  server?: string;
  /** In the place of `port` in the list. `port` is then the one that the address leads to. */
  ports?: Record<string, number>;
};

const FIELDS = ['name', 'address', 'repo', 'server', 'port', 'ports', 'audience'];
const FORMAT = 1;
// Kept free on every server for these projects.
const PORTS = { first: 2100, last: 2199 };

/**
 * Reads the list, with the projects of every server. One mistake refuses all of it:
 * of two entries with the same name, nobody can tell here which one is meant. That
 * also holds when they are on two servers, so a project can move to another one.
 */
export function parseList(text: string): Entry[] {
  const entries: Entry[] = JSON.parse(text)?.projects;
  if (!Array.isArray(entries)) throw new Error('it has no "projects"');
  const mistakes = entries.flatMap((entry, index) =>
    mistakesInEntry(entry ?? {}).map((mistake) => `${mistake} in entry ${index + 1}`),
  );
  const mistakeIfTwice = (what: string, all: unknown[]) => {
    const values = all.map((value) => String(value).toLowerCase());
    const twice = values.find((value, index) => values.indexOf(value) !== index);
    if (twice !== undefined) mistakes.push(`the ${what} ${twice} twice`);
  };
  for (const key of ['name', 'address', 'repo'] as const) {
    mistakeIfTwice(
      key,
      entries.map((entry) => entry?.[key]),
    );
  }
  mistakeIfTwice(
    'port',
    entries.flatMap((entry) => portsOf(entry ?? {})),
  );
  if (mistakes.length > 0) throw new Error(`it has ${mistakes.join(' and ')}`);
  return entries.map((entry) => ({ ...entry, port: entry.port ?? (entry.ports?.[WEB] as number) }));
}

/**
 * The same list with only the projects of one server, and their entries as they were
 * written. The script that tells nginx about them reads it.
 */
export function listFor(server: string, text: string): string {
  const { projects } = JSON.parse(text) as { projects: Entry[] };
  const own = projects.filter((entry) => serverOf(entry) === server);
  return `${JSON.stringify({ projects: own }, null, 2)}\n`;
}

function mistakesInEntry(entry: Entry): string[] {
  const { address, repo, audience } = entry;
  const server = serverOf(entry);
  const mistakes = mistakesInPorts(entry);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(address)) mistakes.push(`the address "${address}"`);
  if (!/^[\w-]+\/[\w.-]+$/.test(repo)) mistakes.push(`the repo "${repo}"`);
  if (audience !== 'users' && audience !== 'me') mistakes.push(`the audience "${audience}"`);
  // No deployer would take it, and nothing would say so.
  if (!SERVERS.includes(server)) mistakes.push(`the server "${server}"`);
  // Passing over a "servers" would start the project here. The same goes for a field
  // that only a newer deployer knows.
  for (const field of Object.keys(entry)) {
    if (!FIELDS.includes(field)) mistakes.push(`the unknown field "${field}"`);
  }
  return mistakes;
}

/** The names of containers and the ports end up in a file of nginx. */
function mistakesInPorts({ name, port, ports, repo }: Entry): string[] {
  if (ports === undefined) return mistakesIn({ name, port, repo }).concat(outside(port));
  const named = typeof ports === 'object' && ports !== null ? Object.entries(ports) : [];
  const mistakes = mistakesIn({ name, port: PORTS.first, repo });
  if (port !== undefined) mistakes.push('both "port" and "ports"');
  if (!named.some(([container]) => container === WEB)) mistakes.push(`no port for "${WEB}"`);
  for (const [container, one] of named) {
    if (!CONTAINER_NAME.test(container)) mistakes.push(`the container "${container}"`);
    mistakes.push(...(Number.isInteger(one) ? outside(one) : [`the port ${one}`]));
  }
  return mistakes;
}

const outside = (port: number) =>
  port < PORTS.first || port > PORTS.last ? [`the port ${port}`] : [];

/** What a project says that should be live. */
export type Wanted = {
  version: Version;
  /** Since when its merges do not go live. */
  hold: { since: string } | null;
};

/**
 * Reads the version a project wants from its `deploy.json`. That file names
 * only a digest: the image's name comes from the list, so a project cannot
 * bring another one's image live. `deploy` checks the rest.
 */
export function parseDeploy(text: string, { name, repo }: Entry, registry: string): Wanted {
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
  const version = { deployNumber, commit, image: `${registry}/${owner}/${name}@${digest}` };
  return { version, hold: hold && { since: hold.since } };
}

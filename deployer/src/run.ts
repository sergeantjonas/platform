import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { serverOf } from '../../packages/platform/src/lib/servers.ts';
import { deploy, resume } from './deploy.ts';
import { keepCopy } from './files.ts';
import { fileIn, findIn } from './git.ts';
import { type Entry, listFor, parseDeploy, parseList, type Wanted } from './list.ts';
import { teller } from './pulse/tell.ts';
import { openWatcher } from './pulse/watcher.ts';
import type { Places } from './pulse/ways-out.ts';
import { restoreIfAsked } from './restore.ts';
import { opener } from './secrets.ts';
import { registrar, type Settings as SignIn } from './sign-in/gates.ts';

export type Settings = {
  /** What the list calls this server. The projects of the others are left alone. */
  server: string;
  stateDirectory: string;
  /** The folder on the server with the dumps, which outlives the deployer's container. */
  backupsDirectory: string;
  /**
   * The repo with the list of projects, as `projects.json` on `main`. The sealed
   * secrets of the projects are in it too.
   */
  listRepo: string;
  /** The file with the private key that opens the secrets. */
  secretsKey: string;
  /** Where the projects' own repos are, such as `https://github.com`. */
  repos: string;
  registry: string;
  /** From the start of one look to the start of the next. */
  intervalMs: number;
  /** Where to report, and the file with the key for that. Without it nothing is reported. */
  pulse?: { address: string; key: string } | undefined;
  /** Where to tell the owner that pulse is silent. Without it nobody watches pulse from here. */
  waysOut?: Places | undefined;
  /** Only on the server where Keycloak runs. Without it nothing is registered from here. */
  keycloak?: Omit<SignIn, 'list'> | undefined;
  log: (message: string) => void;
};

/** Keeps every project that the list has for this server at the version it wants. Never ends. */
export async function run(settings: Settings): Promise<void> {
  const { server, stateDirectory, backupsDirectory, registry, intervalMs, log } = settings;
  await mkdir(stateDirectory, { recursive: true });
  const listCopy = join(stateDirectory, 'list.git');
  const readList = fileIn(listCopy, 'main', 'projects.json');
  const openSecrets = opener((path) => findIn(listCopy, 'main', path), settings.secretsKey);
  // For a start without a network, and only the own projects for the script of nginx.
  const wholeCopy = join(stateDirectory, 'list.json');
  const ownCopy = join(stateDirectory, 'projects.json');
  const firstLook = Promise.withResolvers<void>();
  let entries: Map<string, Entry> | undefined;
  /** The projects of every server. */
  let everyone: Entry[] | undefined;
  /** What each of them asked for the last time. */
  const wishes = new Map<string, Wanted>();
  const followed = new Set<string>();

  const isOwn = (entry: Entry) => serverOf(entry) === server;

  function use(list: Entry[]): void {
    entries = new Map(list.map((entry) => [entry.name, entry]));
    for (const { name } of list) {
      if (followed.has(name)) continue;
      followed.add(name);
      // Not waited for, so projects do not wait for each other.
      void follow(name);
    }
  }

  function follow(name: string): Promise<void> {
    const readDeploy = fileIn(join(stateDirectory, name, 'deploy.git'), 'deploy', 'deploy.json');
    return repeat(
      intervalMs,
      (message) => log(`${name}: ${message}`),
      async (say) => {
        const options = { stateDirectory, backupsDirectory, openSecrets, log: say };
        const known = entries?.get(name);
        // Before anything from outside is asked, which a restore does not need.
        const resumed =
          known && (await restoreIfAsked(known, options, await resume(known, options)));
        // The copy may be old: a project that was taken off the list meanwhile
        // is only finished, and gets no new version.
        await firstLook.promise;
        const entry = entries?.get(name);
        if (!resumed || !entry) {
          followed.delete(name);
          wishes.delete(name);
          say(`it is not on the list for ${server} any more, and is left as it is`);
          return 'stop';
        }
        let wanted: Wanted;
        try {
          const url = `${settings.repos}/${entry.repo}.git`;
          wanted = parseDeploy(await readDeploy(url), entry, registry);
        } catch (error) {
          throw new Error(`cannot use its deploy.json: ${messageOf(error)}`);
        }
        wishes.set(name, wanted);
        const { result } = await deploy(entry, wanted.version, options, resumed);
        const wrong = resumed.lost ?? resumed.trouble;
        return wrong && result !== 'live' ? 'still wrong' : 'go on';
      },
    );
  }

  // Without waiting for the network: after a reboot it can take a while, and a
  // project whose swap was cut off is down until then.
  try {
    // A deployer that knew one server left only the second.
    const whole = await readFile(wholeCopy, 'utf8').catch(() => undefined);
    const last = parseList(whole ?? (await readFile(ownCopy, 'utf8')));
    if (whole !== undefined) everyone = last;
    use(last.filter(isOwn));
  } catch (error) {
    // There is none on a new server, and the list itself comes next.
    log(`starting without a copy of the list: ${messageOf(error)}`);
  }

  if (settings.pulse) {
    const projects = () =>
      entries && [...entries.values()].map((entry) => ({ entry, wanted: wishes.get(entry.name) }));
    const watcher = settings.waysOut && (await openWatcher(stateDirectory, settings.waysOut));
    const tell = teller({ server, stateDirectory, ...settings.pulse, projects, watcher });
    // Beside everything else, so that no deploy waits for pulse.
    void repeat(intervalMs, (message) => log(`reporting: ${message}`), tell);
    if (watcher) {
      // Not in the same round: a report that hangs must not hold up the message about it.
      void repeat(intervalMs, (message) => log(`watching pulse: ${message}`), watcher.look);
    }
  }

  if (settings.keycloak) {
    const register = registrar({ ...settings.keycloak, list: () => everyone });
    // Beside everything else too: a Keycloak that hangs holds up no deploy.
    void repeat(
      intervalMs,
      (message) => log(`sign-in: ${message}`),
      async (say) => {
        await firstLook.promise;
        return register(say);
      },
    );
  }

  await repeat(intervalMs, log, async (say) => {
    try {
      const text = await readList(settings.listRepo);
      const all = parseList(text);
      const list = all.filter(isOwn);
      // Each by itself: a stop can come between the two.
      const changed = [
        await keepCopy(wholeCopy, text),
        await keepCopy(ownCopy, listFor(server, text)),
      ];
      if (changed.includes(true)) {
        const names = list.map((entry) => entry.name).join(', ');
        say(`the list has ${names || 'no projects'} for ${server}`);
      }
      // After the copies: a start without a network then knows at least as much.
      everyone = all;
      use(list);
    } catch (error) {
      throw new Error(`cannot use the list, so nothing changes: ${messageOf(error)}`);
    } finally {
      firstLook.resolve();
    }
    return 'go on';
  });
}

/** Does a round every interval, and goes on after one that failed. */
async function repeat(
  intervalMs: number,
  log: (message: string) => void,
  round: (say: (message: string) => void) => Promise<'go on' | 'still wrong' | 'stop'>,
): Promise<void> {
  let saidBefore = new Set<string>();
  let failed = false;
  for (;;) {
    const nextRound = performance.now() + intervalMs;
    const said = new Set<string>();
    // What stays wrong is said once, and not every minute again.
    const say = (message: string) => {
      said.add(message);
      if (!saidBefore.has(message)) log(message);
    };
    try {
      const next = await round(say);
      if (next === 'stop') return;
      if (failed && next === 'go on') log('the last error is over');
      failed = next === 'still wrong';
    } catch (error) {
      if (!said.has(messageOf(error))) say(messageOf(error));
      failed = true;
    }
    saidBefore = said;
    await sleep(Math.max(0, nextRound - performance.now()));
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

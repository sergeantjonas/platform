import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { deploy, resume, type Version } from './deploy.ts';
import { replaceFile } from './files.ts';
import { fileIn, findIn } from './git.ts';
import { type Entry, parseDeploy, parseList } from './list.ts';
import { restoreIfAsked } from './restore.ts';
import { opener } from './secrets.ts';

export type Settings = {
  stateDirectory: string;
  /** The folder on the server with the dumps, which outlives the deployer's container. */
  backupsDirectory: string;
  /**
   * The repo with the server's list, as `projects.json` on `main`. The sealed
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
  log: (message: string) => void;
};

/** Keeps every project on the server's list at the version it wants. Never ends. */
export async function run(settings: Settings): Promise<void> {
  const { stateDirectory, backupsDirectory, registry, intervalMs, log } = settings;
  await mkdir(stateDirectory, { recursive: true });
  const listCopy = join(stateDirectory, 'list.git');
  const readList = fileIn(listCopy, 'main', 'projects.json');
  const openSecrets = opener((path) => findIn(listCopy, 'main', path), settings.secretsKey);
  const copy = join(stateDirectory, 'projects.json');
  const firstLook = Promise.withResolvers<void>();
  let entries = new Map<string, Entry>();
  const followed = new Set<string>();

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
        const known = entries.get(name);
        // Before anything from outside is asked, which a restore does not need.
        const resumed =
          known && (await restoreIfAsked(known, options, await resume(known, options)));
        // The copy may be old: a project that was taken off the list meanwhile
        // is only finished, and gets no new version.
        await firstLook.promise;
        const entry = entries.get(name);
        if (!resumed || !entry) {
          followed.delete(name);
          say('it is not on the list any more, and is left as it is');
          return 'stop';
        }
        let wanted: Version;
        try {
          const url = `${settings.repos}/${entry.repo}.git`;
          wanted = parseDeploy(await readDeploy(url), entry, registry);
        } catch (error) {
          throw new Error(`cannot use its deploy.json: ${messageOf(error)}`);
        }
        const { result } = await deploy(entry, wanted, options, resumed);
        const wrong = resumed.lost ?? resumed.trouble;
        return wrong && result !== 'live' ? 'still wrong' : 'go on';
      },
    );
  }

  // Without waiting for the network: after a reboot it can take a while, and a
  // project whose swap was cut off is down until then.
  let last: string | undefined;
  try {
    last = await readFile(copy, 'utf8');
    use(parseList(last));
  } catch (error) {
    // There is none on a new server, and the list itself comes next.
    log(`starting without a copy of the list: ${messageOf(error)}`);
  }

  await repeat(intervalMs, log, async (say) => {
    try {
      const text = await readList(settings.listRepo);
      const list = parseList(text);
      if (text !== last) {
        await replaceFile(copy, text);
        last = text;
        say(`the list has ${list.map((entry) => entry.name).join(', ') || 'no projects'}`);
      }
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

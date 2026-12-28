import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { keepCopy } from '../files.ts';
import { readHistory } from '../history.ts';
import { RESULT } from '../restore.ts';
import { factsIn } from './deploys.ts';
import { type Fact, type Pulse, send } from './send.ts';
import { type Listed, reporter } from './server.ts';
import type { Watcher } from './watcher.ts';

const HOUR_MS = 60 * 60 * 1000;
/** Pulse takes a restore as something of now, so an old one must not come again. */
const RESTORE_COUNTS_MS = 24 * HOUR_MS;
/** How far the history was sent. */
const SENT = 'pulse.json';

export type Settings = {
  server: string;
  stateDirectory: string;
  /** Such as `https://pulse.vyoh.gg`. */
  address: string;
  /** The file with the key. */
  key: string;
  /** The projects of this server, or `undefined` before the first list. */
  projects: () => Listed[] | undefined;
  /** How long nothing is said about containers after the start. */
  settleMs?: number;
  /** On the server that watches pulse. */
  watcher?: Watcher | undefined;
};

/**
 * Tells pulse how this server is, and what happened since the last time. Nothing waits
 * for it. When pulse cannot be reached, only the report is dropped: the next one says
 * more. The rest goes the next time.
 */
export function teller(settings: Settings) {
  const { server, stateDirectory, address, key, projects, settleMs, watcher } = settings;
  const look = reporter(server, stateDirectory, settleMs);
  /** The newest fact that pulse has about something, by its id. */
  const last = new Map<string, string>();
  let clearedAt = Date.now();

  return async (say: (message: string) => void): Promise<'go on'> => {
    const secret = (await readFile(key, 'utf8').catch(() => '')).trim();
    if (secret === '') {
      say(`pulse hears nothing, because there is no key in ${key}`);
      return 'go on';
    }
    if (!/^[\x21-\x7e]+$/.test(secret)) throw new Error(`what is in ${key} is not one key`);
    const listed = projects();
    if (!listed) throw new Error('no report before the list is known');
    const pulse: Pulse = { address, key: secret, source: `deployer.${server}` };
    const tell = async (fact: Fact) => {
      const answer = await send(pulse, fact).catch((error) => {
        watcher?.hear(error);
        throw error;
      });
      watcher?.hear(answer);
      const { refused } = answer;
      // Kept back, it would hold up everything after it.
      if (refused) say(`pulse refused a ${fact.type} about ${fact.subject}: ${refused}`);
      return refused === undefined;
    };

    // When Docker does not answer, the deploys can still be told.
    let fault: Error | undefined;
    const seen = await look(listed).catch((error) => {
      fault = new Error(`no report of this server: ${error.message}`);
      return undefined;
    });
    const isTaken = seen !== undefined && (await tell(seen.report));
    // Then something else has to go, or the watcher does not know whether pulse works.
    if (watcher && !isTaken) last.clear();

    // Once an hour the newest about everything goes again. After a restore of its
    // database pulse does not have them any more, and a double does no harm.
    if (Date.now() - clearedAt > HOUR_MS) {
      last.clear();
      clearedAt = Date.now();
    }
    const deploys = factsIn(await readHistory(stateDirectory));
    const names = listed.map(({ entry }) => entry.name);
    const restores = await Promise.all(names.map((name) => restoreOf(stateDirectory, name)));
    const newest = [
      ...names.map((name) => deploys.findLast((fact) => fact?.subject === name)),
      ...restores,
      ...(seen?.containers ?? []),
      ...(watcher?.facts() ?? []),
    ];
    for (const fact of newest) {
      if (!fact || last.get(`${fact.type} ${fact.subject}`) === fact.id) continue;
      await tell(fact);
      last.set(`${fact.type} ${fact.subject}`, fact.id);
    }
    // After the newest of each project. The other way around, a deploy that failed and was
    // put right since would be a problem until the next one arrives.
    await tellRest(stateDirectory, deploys, new Set(last.values()), tell);
    if (fault) throw fault;
    return 'go on';
  };
}

/** Sends what is new in the history, except what pulse has. */
async function tellRest(
  stateDirectory: string,
  deploys: (Fact | undefined)[],
  known: Set<string>,
  tell: (fact: Fact) => Promise<unknown>,
): Promise<void> {
  const path = join(stateDirectory, SENT);
  const sent = await readSent(path);
  // Fewer than that means another history.
  const waiting = deploys.slice(sent <= deploys.length ? sent : 0).reverse();
  for (const fact of waiting) if (fact && !known.has(fact.id)) await tell(fact);
  await keepCopy(path, `${JSON.stringify({ linesOfHistory: deploys.length })}\n`);
}

/** Without it everything goes again, which does no harm. */
async function readSent(path: string): Promise<number> {
  try {
    return JSON.parse(await readFile(path, 'utf8')).linesOfHistory ?? 0;
  } catch {
    return 0;
  }
}

/** Only one that changed the data. Who asked for another one sees on the laptop why not. */
async function restoreOf(stateDirectory: string, project: string): Promise<Fact | undefined> {
  const path = join(stateDirectory, project, RESULT);
  // One that cannot be read must not hold up everything else.
  const found = await readFile(path, 'utf8')
    .then((text) => JSON.parse(text))
    .catch(() => undefined);
  const { result, dump, dumpedAt, endedAt } = found ?? {};
  if (result !== 'restored' || !dumpedAt) return undefined;
  if (Date.now() - Date.parse(endedAt) > RESTORE_COUNTS_MS) return undefined;
  const id = `${project}/restored/${endedAt}`;
  const data = { outcome: 'ok' as const, dumpedAt, dump };
  return { id, type: 'gg.vyoh.restore', subject: project, time: endedAt, data };
}

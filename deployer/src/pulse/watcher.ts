import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Answer, Fact, Waiting } from '../../../packages/platform/src/lib/pulse.ts';
import { keepCopy } from '../files.ts';
import { type Discord, type Places, readWaysOut, type WayOut } from './ways-out.ts';
import { aboutEnd, aboutSilence, aboutWaiting, inBrussels, showDuration, TITLES } from './words.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Without a good answer for this long, pulse is silent. */
const SILENT_AFTER = 10 * MINUTE;
/** Pulse does a round every 15 seconds, and its clock can be a minute off. */
const ROUND_IS_OLD = 2 * MINUTE;
/** A message that waits this long for Discord does not arrive by itself. */
const WAITS_TOO_LONG = 15 * MINUTE;
/** The check outside mails when three of these stay away. */
const PING_EVERY = 5 * MINUTE;
const LOOK_EVERY = 24 * HOUR;
/** How long a way out may fail until pulse hears of it. */
const FAILS_FOR = HOUR;
/** What is still wrong is told again every day from this hour on, as pulse does. */
const TOLD_AGAIN_AT = 9;
const KEPT = 'watch-pulse.json';

type Kind = keyof typeof TITLES;
type Say = (message: string) => void;

/** One message at Discord, from the moment that something is wrong until it says "Solved". */
type Message = {
  kind: Kind;
  since: number;
  /** What the text was made of. With something else, it is made again. */
  basis: string;
  text: string;
  isOver?: true | undefined;
  /** What Discord has of it. */
  sentText?: string;
  discordId?: string | undefined;
  /** The day in Brussels. */
  toldOn?: string;
  /** It is time to tell it again. */
  isAgain?: true | undefined;
  /** The one of the day before, until that is removed. */
  replacedId?: string | undefined;
  /** Since when Discord does not take what it has to be. */
  waitsSince?: number | undefined;
};

/** What pulse hears about a way out. */
type Told = { time: string; outcome: 'ok' | 'failed'; text?: string };

/**
 * Without the times that something fails since. After hours in which this deployer did
 * not run, one fault at its start would count for all of them.
 */
type Kept = { messages: Message[]; ways: { [way in WayOut]?: Told } };

export type Watcher = {
  /** Takes what pulse answered to a fact, or why there was no answer. */
  hear: (heard: Answer | Error) => void;
  /** What pulse has to hear about the ways out. */
  facts: () => Fact[];
  /** One round: tells the owner what is wrong with pulse, and pings the check outside. */
  look: (say: Say) => Promise<'go on'>;
};

/**
 * Watches pulse from another server, and tells the owner when pulse cannot. What it
 * said is kept in a file, so a new deployer goes on with the same message.
 */
export async function openWatcher(stateDirectory: string, places: Places): Promise<Watcher> {
  const path = join(stateDirectory, KEPT);
  const kept = await readKept(path);
  const save = () => keepCopy(path, `${JSON.stringify(kept, null, 2)}\n`);
  let askedAt: number | undefined;
  let goodAt: number | undefined;
  /** Since when pulse gives no good answer. */
  let missingSince: number | undefined;
  let waiting: Waiting | undefined;
  let reason = '';
  /** When Discord answered again, after it did not take a message. */
  let backAt: number | undefined;
  /** When each way out was tried last, and what is wrong with it since when. */
  const tried = new Map<WayOut, { at: number; fault?: string; failingSince?: number }>();

  function hear(heard: Answer | Error): void {
    const now = Date.now();
    askedAt = now;
    const fault = heard instanceof Error ? heard.message : faultIn(heard, now);
    if (fault !== undefined) {
      missingSince ??= goodAt ?? now;
      reason = fault;
      return;
    }
    goodAt = now;
    missingSince = undefined;
    waiting = heard instanceof Error ? undefined : heard.waiting;
  }

  /** Works out what Discord has to show. Only from what pulse was asked, or it is not its fault. */
  function follow(now: number): void {
    if (askedAt === undefined) return;
    if (missingSince === undefined) {
      end('silent', now);
      // While pulse does not answer, nobody knows about this one.
      if (waiting && now - waiting.since >= WAITS_TOO_LONG) {
        const { since, count, titles } = waiting;
        const basis = JSON.stringify([since, count, titles]);
        keep('blocked', since, basis, now, aboutWaiting(waiting, now));
      } else end('blocked', now);
      return;
    }
    const told = openOne('silent');
    if (told || askedAt - missingSince >= SILENT_AFTER) {
      const since = told?.since ?? missingSince;
      keep('silent', since, '', now, aboutSilence(since, reason, now));
    }
  }

  const openOne = (kind: Kind) => kept.messages.find((one) => one.kind === kind && !one.isOver);

  function keep(kind: Kind, since: number, basis: string, now: number, text: string): void {
    const message = openOne(kind);
    if (!message) {
      kept.messages.push({ kind, since, basis, text });
      return;
    }
    const { date, hour } = inBrussels(now);
    const isAgain =
      message.toldOn !== undefined && message.toldOn !== date && hour >= TOLD_AGAIN_AT;
    if (isAgain) message.isAgain = true;
    // A reason can differ every minute, and Discord limits the changes of an old message.
    if (isAgain || message.basis !== basis) Object.assign(message, { basis, text });
  }

  function end(kind: Kind, now: number): void {
    const message = openOne(kind);
    if (!message) return;
    message.isOver = true;
    message.isAgain = undefined;
    message.text = aboutEnd(TITLES[kind], message.since, now);
    // It is over before anyone was told.
    if (!message.discordId) kept.messages = kept.messages.filter((one) => one !== message);
  }

  /** Returns why Discord does not have everything, if so. */
  async function tellOwner(
    ways: ReturnType<typeof readWaysOut>,
    now: number,
    say: Say,
  ): Promise<string | undefined> {
    let fault: string | undefined;
    for (const message of [...kept.messages]) {
      try {
        const isNews = await bringUpToDate(message, (await ways).discord, now);
        if (isNews) say(`told the owner: ${message.text.split('\n')[0]}`);
        message.waitsSince = undefined;
        if (message.isOver) kept.messages = kept.messages.filter((one) => one !== message);
      } catch (error) {
        message.waitsSince ??= now;
        fault = (error as Error).message;
      }
      await save();
    }
    return fault;
  }

  /**
   * After a time in which this server had no network, pulse is back together with Discord.
   * What waits is then only true when pulse was asked again. Throws until that is so.
   */
  async function askPulseFirst(discord: Discord): Promise<void> {
    if (backAt === undefined) {
      await discord.look();
      backAt = Date.now();
    }
    if (askedAt === undefined || askedAt <= backAt) {
      throw new Error('Discord answers again, and pulse is asked first');
    }
  }

  /** Returns whether Discord shows something new. */
  async function bringUpToDate(message: Message, discord: Discord, now: number): Promise<boolean> {
    const removeOld = async () => {
      if (message.replacedId === undefined) return;
      await discord.remove(message.replacedId);
      message.replacedId = undefined;
    };
    // One that is left from yesterday goes first, or its id is lost with the next one.
    await removeOld();
    if (message.discordId === undefined || message.isAgain) {
      if (message.waitsSince !== undefined) await askPulseFirst(discord);
      const id = await discord.post(message.text).catch((error) => {
        backAt = undefined;
        throw error;
      });
      backAt = undefined;
      message.replacedId = message.discordId;
      message.discordId = id;
      message.sentText = message.text;
      message.toldOn = inBrussels(now).date;
      message.isAgain = undefined;
      // Before anything else can fail, or it is sent twice.
      await save();
      await removeOld();
      return true;
    }
    if (message.text === message.sentText) return false;
    const isThere = await discord.change(message.discordId, message.text);
    message.sentText = message.text;
    // Someone removed it by hand. What is still wrong then needs a new one.
    if (!isThere) message.discordId = undefined;
    return isThere;
  }

  /** Tries a way out when it is time. One that fails is tried again with every ping. */
  async function tryOut(name: WayOut, every: number, now: number, use: () => Promise<void>) {
    const last = tried.get(name);
    // The rounds come a bit more than a minute after each other.
    const pause = (last?.fault === undefined ? every : PING_EVERY) - MINUTE / 2;
    if (last && now - last.at < pause) return;
    const fault = await use().then(
      () => undefined,
      (error: Error) => error.message,
    );
    const time = new Date(now).toISOString();
    if (fault === undefined) {
      tried.set(name, { at: now });
      if (kept.ways[name]?.outcome !== 'ok') kept.ways[name] = { time, outcome: 'ok' };
      return;
    }
    const failingSince = last?.failingSince ?? now;
    tried.set(name, { at: now, fault, failingSince });
    if (now - failingSince < FAILS_FOR || kept.ways[name]?.outcome === 'failed') return;
    kept.ways[name] = { time, outcome: 'failed', text: fault };
  }

  async function look(say: Say): Promise<'go on'> {
    const now = Date.now();
    follow(now);
    const ways = readWaysOut(places);
    // What is wrong with the file is said below, for each of the two.
    ways.catch(() => {});
    const fault = await tellOwner(ways, now, say);

    await tryOut('Discord', LOOK_EVERY, now, async () => (await ways).discord.look());
    // It says that the owner hears of it when pulse is gone. So not when this deployer
    // does not ask pulse anything, or when it cannot tell the owner.
    const isWatching = askedAt !== undefined && now - askedAt < SILENT_AFTER;
    const isStuck = kept.messages.some(
      ({ waitsSince }) => waitsSince !== undefined && now - waitsSince >= WAITS_TOO_LONG,
    );
    if (isWatching && !isStuck) {
      await tryOut('healthchecks.io', PING_EVERY, now, async () => (await ways).ping());
    }
    await save();
    for (const [name, last] of tried) if (last.fault) say(`cannot use ${name}: ${last.fault}`);
    if (fault) throw new Error(`the owner does not hear that pulse has a problem: ${fault}`);
    return 'go on';
  }

  const facts = (): Fact[] =>
    Object.entries(kept.ways).map(([subject, { time, ...data }]) => {
      return { id: `${subject}/${time}`, type: 'gg.vyoh.way-out', subject, time, data };
    });

  return { hear, facts, look };
}

/** Why an answer does not say that pulse works, if so. */
function faultIn({ refused, lastRoundAt }: Answer, now: number): string | undefined {
  if (refused !== undefined) return `it refuses what this deployer sends: ${refused}`;
  if (lastRoundAt === undefined) return 'it answers, and did no round yet';
  if (now - lastRoundAt < ROUND_IS_OLD) return undefined;
  // A clock that is wrong looks the same.
  return `it answers, and by the clock here its last round was ${showDuration(now - lastRoundAt)} ago`;
}

async function readKept(path: string): Promise<Kept> {
  try {
    return { messages: [], ways: {}, ...JSON.parse(await readFile(path, 'utf8')) };
  } catch {
    // Without it, a message that was sent stays as it is, and a new one comes.
    return { messages: [], ways: {} };
  }
}

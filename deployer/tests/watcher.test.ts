import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inject, type TestContext, test, vi } from 'vitest';
import { send } from '../../packages/platform/src/lib/pulse.ts';
import { openWatcher } from '../src/pulse/watcher.ts';
import { readWaysOut } from '../src/pulse/ways-out.ts';
import { standInForDiscord, standInForHealthchecks, standInForPulse } from './stand-ins.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const OWNER = '123456789012345678';
const ADDRESSES = {
  discord: 'https://discord.com/api/webhooks/1/the-token',
  owner: OWNER,
  check: 'https://hc-ping.com/01234567-89ab-cdef-0123-456789abcdef',
};

// They share a clock, so they run one after the other.

/** A deployer that sends pulse a fact every minute and watches it. It is 13:00 in Brussels. */
async function startWatching(context: TestContext) {
  context.onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-10T12:00:00Z') });
  const pulse = await standInForPulse(context);
  const discord = await standInForDiscord(context);
  const answers: string[] = [];
  const check = await standInForHealthchecks(context, answers);
  const stateDirectory = await mkdtemp(join(inject('stateDirectory'), 'watcher-'));
  const file = join(stateDirectory, 'ways-out.json');
  await writeFile(file, JSON.stringify(ADDRESSES));
  const healthchecks = check.address.replace('/the-check', '');
  const places = { file, discord: discord.address, healthchecks };
  const open = () => openWatcher(stateDirectory, places);
  let watcher = await open();
  const said = new Set<string>();
  const say = (message: string) => said.add(message);
  const world = {
    pulse,
    discord,
    check,
    /** What healthchecks.io answers next. */
    answers,
    file,
    stateDirectory,
    said,
    /** Without this, the deployer has nothing to send. */
    isAsking: true,
    /** Which of the two comes first in a minute. On the server that can be either. */
    looksFirst: false,
    facts: () => watcher.facts().map(({ subject, data }) => [subject, data.outcome, data.text]),
    shows: () => [...discord.shows.values()],
    /** Another deployer takes over. */
    restart: async () => {
      watcher = await open();
    },
    async pass(minutes: number) {
      const look = () => watcher.look(say).catch(({ message }) => say(message));
      for (let minute = 0; minute < minutes; minute += 1) {
        vi.setSystemTime(Date.now() + MINUTE - 1_000);
        if (world.looksFirst) await look();
        vi.setSystemTime(Date.now() + 1_000);
        const time = new Date().toISOString();
        const fact = { type: 'gg.vyoh.deploy', subject: 'hello', data: { outcome: 'ok' } } as const;
        if (world.isAsking) {
          const to = { address: pulse.address, key: pulse.key, source: 'deployer.vyoh' };
          await send(to, { ...fact, id: time, time }).then(watcher.hear, watcher.hear);
        }
        if (!world.looksFirst) await look();
      }
    },
  };
  return world;
}

test('tells that pulse is silent after 10 minutes, and when that is over', async (context) => {
  const { expect } = context;
  const { pulse, discord, pass, shows, said } = await startWatching(context);
  await pass(5);
  pulse.isAway = true;
  await pass(9);
  expect(discord.notified).toEqual([]);
  await pass(30);
  expect(shows()).toEqual([
    `<@${OWNER}> Pulse is silent
No good answer since 13:05, and nobody else tells what goes wrong now.
Reason: \`pulse does not take it: 502 without a reason\`
First: \`docker logs --tail 50 pulse-app-1\` on vyoh-argus, if that server answers`,
  ]);

  pulse.isAway = false;
  await pass(2);
  expect(shows()).toEqual(['Solved after 40 min: Pulse is silent']);
  expect(discord.notified).toHaveLength(1);
  expect([...said]).toEqual([
    'told the owner: Pulse is silent',
    'told the owner: Solved after 40 min: Pulse is silent',
  ]);
});

test('a pulse that answers and does nothing any more is silent too', async (context) => {
  const { expect } = context;
  const { pulse, pass, shows } = await startWatching(context);
  pulse.lastRoundAt = Date.now();
  await pass(10);
  expect(shows()).toEqual([]);
  await pass(1);
  expect(shows()).toEqual([
    expect.stringContaining('`it answers, and by the clock here its last round was 11 min ago`'),
  ]);
});

test('tells it again every day at 9, in the place of the old message', async (context) => {
  const { expect } = context;
  const { pulse, discord, pass, shows, restart } = await startWatching(context);
  pulse.isAway = true;
  await pass(12);
  // Until 08:59 the next day, with a new deployer in between.
  await restart();
  vi.setSystemTime('2027-01-11T07:58:00Z');
  await pass(1);
  expect(discord.notified).toHaveLength(1);
  await pass(10);
  expect(discord.notified).toHaveLength(2);
  expect(shows()).toEqual([expect.stringContaining('No good answer since 10 Jan 13:01, and')]);
  vi.setSystemTime('2027-01-12T08:30:00Z');
  await pass(2);
  expect(discord.notified).toHaveLength(3);

  pulse.isAway = false;
  await pass(1);
  expect(shows()).toEqual(['Solved after 1 d 20 h: Pulse is silent']);
});

test('tells what waits when only pulse cannot reach Discord', async (context) => {
  const { expect } = context;
  const { pulse, discord, pass, shows } = await startWatching(context);
  const since = new Date().toISOString();
  pulse.waiting = { since, count: 1, titles: ['The deploy of hello failed'] };
  await pass(14);
  expect(shows()).toEqual([]);
  await pass(1);
  pulse.waiting = { since, count: 12, titles: ['The deploy of hello failed', 'x'.repeat(1_600)] };
  await pass(1);
  expect(discord.notified).toHaveLength(1);
  const text = `The messages of pulse do not reach Discord
Since 13:00 these wait:
- The deploy of hello failed
- and 11 more
First: \`docker logs pulse-app-1 2>&1 | grep Discord\` on vyoh-argus`;
  expect(shows()).toEqual([text]);

  // Nobody knows whether that is over while pulse is silent.
  pulse.isAway = true;
  await pass(12);
  expect(shows()).toEqual([text, expect.stringContaining('Pulse is silent')]);
  pulse.isAway = false;
  pulse.waiting = null;
  await pass(1);
  expect(shows()).toEqual([
    'Solved after 29 min: The messages of pulse do not reach Discord',
    'Solved after 13 min: Pulse is silent',
  ]);
});

test('a new deployer asks pulse before it tells anything again', async (context) => {
  const { expect } = context;
  const { pulse, discord, pass, shows, restart } = await startWatching(context);
  pulse.isAway = true;
  await pass(12);
  vi.setSystemTime('2027-01-11T09:00:00Z');
  await restart();
  pulse.isAway = false;
  await pass(1);
  expect(shows()).toEqual(['Solved after 21 h: Pulse is silent']);
  expect(discord.notified).toHaveLength(1);
});

test('sends a new message when someone removed the one of a problem that goes on', async (context) => {
  const { expect } = context;
  const { pulse, discord, pass, shows } = await startWatching(context);
  const since = new Date().toISOString();
  pulse.waiting = { since, count: 1, titles: ['The deploy of hello failed'] };
  await pass(16);
  discord.shows.clear();
  pulse.waiting = { since, count: 1, titles: ['The deploy of notes failed'] };
  await pass(2);
  expect(shows()).toEqual([expect.stringContaining('The deploy of notes failed')]);
  expect(discord.notified).toHaveLength(2);

  discord.shows.clear();
  pulse.waiting = null;
  await pass(3);
  expect(shows()).toEqual([]);
});

test('an answer that says nothing about the rounds is no good one, and stops nothing', async (context) => {
  const { expect } = context;
  const { pulse, pass, shows } = await startWatching(context);
  await pass(1);
  pulse.says = { lastRoundAt: 'yesterday', waiting: { since: 'yesterday' } };
  await pass(10);
  expect(shows()).toEqual([expect.stringContaining('`it answers, and did no round yet`')]);
});

test('a new deployer does not count the time in which it did not run', async (context) => {
  const { expect } = context;
  const { pulse, discord, answers, pass, facts, restart } = await startWatching(context);
  await pass(1);
  pulse.isAway = true;
  answers.push('OK (not found)', 'OK (not found)');
  await pass(5);
  vi.setSystemTime(Date.now() + 2 * HOUR);
  await restart();
  await pass(5);
  pulse.isAway = false;
  await pass(5);
  expect(discord.notified).toEqual([]);
  expect(facts().map(([, outcome]) => outcome)).toEqual(['ok', 'ok']);
});

test('says nothing about pulse when it did not ask, or when it was over in time', async (context) => {
  const { expect } = context;
  const world = await startWatching(context);
  const { pulse, discord, pass, shows, check } = world;
  pulse.isAway = true;
  await pass(5);
  world.isAsking = false;
  await pass(20);
  expect(shows()).toEqual([]);
  // It cannot say that the owner hears of pulse either.
  expect(check.reports).toHaveLength(3);

  world.isAsking = true;
  discord.isGone = true;
  await pass(2);
  pulse.isAway = false;
  discord.isGone = false;
  await pass(2);
  expect(discord.notified).toEqual([]);
});

test('a server that had no network itself does not say that pulse was silent', async (context) => {
  const { expect } = context;
  const world = await startWatching(context);
  const { pulse, discord, pass, shows } = world;
  world.looksFirst = true;
  pulse.isAway = true;
  discord.isGone = true;
  await pass(30);
  pulse.isAway = false;
  discord.isGone = false;
  await pass(5);
  expect([shows(), discord.notified]).toEqual([[], []]);

  // When pulse is still silent after that, it is told.
  pulse.isAway = true;
  discord.isGone = true;
  await pass(20);
  discord.isGone = false;
  await pass(3);
  expect(discord.notified).toHaveLength(1);
});

test('pings, until it has a message that Discord does not take for 15 minutes', async (context) => {
  const { expect } = context;
  const { pulse, discord, pass, check, said, shows } = await startWatching(context);
  await pass(60);
  expect(check.reports).toHaveLength(12);
  discord.isGone = true;
  pulse.isAway = true;
  // 10 until it is silent, and 15 in which Discord can come back.
  await pass(26);
  check.reports.length = 0;
  await pass(60);
  expect(check.reports).toEqual([]);
  expect(said).toContain(
    'the owner does not hear that pulse has a problem: it answered 404, code 10015',
  );

  discord.isGone = false;
  // It asks pulse once more first.
  await pass(2);
  expect(shows()).toHaveLength(1);
  expect(check.reports).toHaveLength(1);
});

test('looks every day whether its ways out work, and tells pulse', async (context) => {
  const { expect } = context;
  const { discord, answers, pass, facts, said, file, restart } = await startWatching(context);
  await pass(1);
  const good = [
    ['Discord', 'ok', undefined],
    ['healthchecks.io', 'ok', undefined],
  ];
  expect(facts()).toEqual(good);
  expect(discord.requests).toEqual(['GET']);

  discord.isGone = true;
  answers.push(...Array(13).fill('OK (not found)'));
  await pass(60);
  expect(facts()).toEqual(good);
  expect(said).toContain('cannot use healthchecks.io: it answered 200 OK (not found)');
  vi.setSystemTime(Date.now() + 23 * HOUR);
  await pass(5);
  expect(facts()).toEqual([
    good[0],
    ['healthchecks.io', 'failed', 'it answered 200 OK (not found)'],
  ]);
  await pass(60);
  expect(facts()).toEqual([['Discord', 'failed', 'it answered 404, code 10015'], good[1]]);

  // A file that is wrong is the same, and nothing of it is told.
  await writeFile(file, '{ "discord": "https://discord.com/api/webhooks/1/the-token');
  await restart();
  await pass(66);
  const reason = `${file} is not there, or is not valid JSON`;
  expect(facts()).toEqual([
    ['Discord', 'failed', 'it answered 404, code 10015'],
    ['healthchecks.io', 'failed', reason],
  ]);
});

test('keeps no address, and names none that is wrong', async (context) => {
  const { expect } = context;
  const { pulse, discord, pass, file, stateDirectory, said } = await startWatching(context);
  pulse.isAway = true;
  discord.isGone = true;
  await pass(12);
  const kept = await readFile(join(stateDirectory, 'watch-pulse.json'), 'utf8');
  for (const [name, wrong] of [
    ['discord', 'https://evil.example/api/webhooks/1/the-token'],
    ['owner', '@jonas'],
    // JSON rounds it, to the id of someone else.
    ['owner', Number(OWNER)],
    ['check', `${ADDRESSES.check}/fail`],
  ] as const) {
    await writeFile(file, JSON.stringify({ ...ADDRESSES, [name]: wrong }));
    const fault = await readWaysOut({ file }).catch(({ message }) => message);
    expect(fault).toMatch(new RegExp(`^"${name}" in .* is not `));
    expect(fault).not.toContain(String(wrong));
  }
  expect(`${kept} ${[...said]}`).not.toMatch(/the-token|01234567/);
});

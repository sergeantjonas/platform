import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inject, type TestContext, test, vi } from 'vitest';
import { cut, type Fact } from '../../packages/platform/src/lib/pulse.ts';
import { docker } from '../src/docker.ts';
import { writeFacts } from '../src/files.ts';
import { addToHistory } from '../src/history.ts';
import { type Container, type Followed, follow, standsStill } from '../src/pulse/containers.ts';
import { factsIn } from '../src/pulse/deploys.ts';
import { judgeDisk } from '../src/pulse/server.ts';
import { teller } from '../src/pulse/tell.ts';
import type { Watcher } from '../src/pulse/watcher.ts';
import { entryOf } from './deployer.ts';
import { versionOf } from './projects.ts';
import { standInForPulse } from './stand-ins.ts';
import { PREFIX } from './versions.ts';

const MINUTE = 60_000;
const START = Date.parse('2027-01-10T12:00:00Z');

const container = (change: Partial<Container> = {}): Container => ({
  name: 'hello/app',
  id: 'one',
  createdAt: START - 24 * 60 * MINUTE,
  status: 'running',
  hasToRun: true,
  restarts: 0,
  exitCode: 0,
  ranOutOfMemory: false,
  error: '',
  ...change,
});

/** Looks once a minute at how a container is, and gives what pulse hears of it. */
function hearAbout(looks: Partial<Container>[]): string[] {
  const heard: string[] = [];
  let known: Followed | undefined;
  let stoodStill = false;
  for (const [minute, change] of looks.entries()) {
    const now = new Date(START + minute * MINUTE);
    const before = known?.told;
    known = follow(container(change), known, stoodStill, now);
    stoodStill = standsStill(container(change));
    const { told } = known;
    if (told && told.time !== before?.time) {
      heard.push(`${minute} ${told.outcome}${told.text ? `: ${told.text}` : ''}`);
    }
  }
  return heard;
}

const times = <Look>(count: number, look: Look): Look[] => Array(count).fill(look);

test.for<[string, Partial<Container>[], string[]]>([
  ['runs', times(100, {}), []],
  // Long before the deployer knew it.
  ['restarted often in its life', times(100, { restarts: 40 }), []],
  ['restarts twice in an hour', [{}, { restarts: 1 }, ...times(90, { restarts: 2 })], []],
  [
    'restarts three times in an hour, and then stays up',
    [{}, { restarts: 1 }, { restarts: 2 }, ...times(90, { restarts: 3 })],
    // Until the first of the three is an hour ago.
    ['3 failed: it restarted 3 times in an hour', '61 ok'],
  ],
  [
    'keeps stopping from its start',
    [{ createdAt: START, restarts: 7, status: 'restarting', exitCode: 1 }],
    ['0 failed: it restarted 7 times in an hour, and stopped with exit code 1'],
  ],
  [
    'keeps stopping, and is replaced',
    [
      {},
      { restarts: 9 },
      { id: 'two', createdAt: START + 2 * MINUTE, status: 'created' },
      { id: 'two', createdAt: START + 2 * MINUTE },
    ],
    ['1 failed: it restarted 9 times in an hour', '3 ok'],
  ],
  ['is replaced', [{}, { status: 'exited' }, { id: 'two' }, {}, { status: 'created' }, {}], []],
  [
    'was stopped, and is started again',
    [{}, ...times(5, { status: 'exited', exitCode: 137, ranOutOfMemory: true } as const), {}],
    ['2 failed: it stopped with exit code 137, out of memory', '6 ok'],
  ],
  [
    'could not start',
    times(3, { status: 'created', error: 'port is already allocated' }),
    ['1 failed: it could not start: port is already allocated'],
  ],
  [
    'is paused',
    times(3, { status: 'paused' }),
    ['1 failed: it has to run, and Docker calls it paused'],
  ],
  ['stops when it is done', times(9, { status: 'exited', hasToRun: false }), []],
  // Docker counts from zero again after its own restart.
  [
    'restarted twice, and once after a reboot',
    [{ restarts: 5 }, { restarts: 7 }, {}, { restarts: 1 }],
    ['3 failed: it restarted 3 times in an hour'],
  ],
])('a container that %s', ([, looks, heard], { expect }) => {
  expect(hearAbout(looks)).toEqual(heard);
});

const LINE = {
  project: 'hello',
  deployNumber: 1,
  commit: 'a'.repeat(40),
  time: '2027-01-10T12:00:00Z',
};

test('the history says what pulse hears, also when a site was down', ({ expect }) => {
  const lines = [
    { ...LINE, result: 'live' },
    { ...LINE, result: 'down', reason: 'the site is down' },
    { ...LINE, result: 'back' },
    // From before the history had reasons.
    { ...LINE, deployNumber: 2, result: 'failed' },
    { ...LINE, deployNumber: 3, result: 'failed', reason: 'it crashed' },
    { ...LINE, result: 'down', reason: 'the site is down' },
    { ...LINE, project: 'other', result: 'back' },
    { ...LINE, result: 'back' },
    { ...LINE, deployNumber: 4, result: 'waits', reason: 'it waits for its secrets' },
  ].map((line) => JSON.stringify(line));
  const history = `${lines.slice(0, 2).join('\n')}\n{"project":"hel\n${lines.slice(2).join('\n')}\n{"pro`;

  const heard = factsIn(history).map(
    (fact) => fact && [fact.subject, fact.data.outcome, fact.data.text],
  );

  expect(heard).toEqual([
    ['hello', 'ok', undefined],
    ['hello', 'failed', 'the site is down'],
    undefined,
    ['hello', 'ok', undefined],
    ['hello', 'failed', 'the history does not say why'],
    ['hello', 'failed', 'it crashed'],
    ['hello', 'failed', 'the site is down'],
    ['other', 'ok', undefined],
    // The deploy of before that is still the last one.
    ['hello', 'failed', 'it crashed'],
    ['hello', 'failed', 'it waits for its secrets'],
  ]);
});

test('a text is what pulse can keep', ({ expect }) => {
  expect(cut('it crashed\n')).toBe('it crashed');
  expect(cut('a\0b\uD83D')).toBe('ab\uFFFD');
  expect(cut(' ')).toBe('without a reason');
  expect(cut('a'.repeat(500))).toHaveLength(500);
  const long = cut(`${'a'.repeat(498)}😀😀`);
  expect([long, long.isWellFormed()]).toEqual([`${'a'.repeat(498)}…`, true]);
});

test('less than 25 GB of disk is a problem', ({ expect }) => {
  expect(judgeDisk(25 * 1024 ** 3)).toEqual({ outcome: 'ok' });
  const text = 'only 24.9 GB of its disk is free';
  expect(judgeDisk(24.9 * 1024 ** 3)).toEqual({ outcome: 'failed', text });
});

/** A deployer that has one project live, and tells a stand-in for pulse. */
async function makeTeller(context: TestContext) {
  const pulse = await standInForPulse(context);
  const stateDirectory = await mkdtemp(join(inject('stateDirectory'), 'teller-'));
  const key = join(stateDirectory, 'pulse-key');
  await writeFile(key, pulse.key);
  const entry = { ...entryOf('told', 2141), audience: 'me' as const };
  await mkdir(join(stateDirectory, entry.name));
  const live = versionOf(entry, 1, 'none');
  await writeFacts(join(stateDirectory, entry.name), { lastGood: live, failed: [] });
  const start = (settleMs = 0, watcher?: Watcher) =>
    teller({
      server: 'vyoh',
      stateDirectory,
      address: pulse.address,
      key,
      projects: () => [{ entry, wanted: undefined }],
      settleMs,
      watcher,
    });
  const heard = (type: Fact['type']) =>
    pulse.facts.map(({ fact }) => fact).filter((fact) => fact.type === type);
  return { pulse, stateDirectory, key, entry, live, start, heard };
}

test('tells each deploy once, also when it starts again', async (context) => {
  const { expect } = context;
  const { pulse, stateDirectory, entry, live, start, heard } = await makeTeller(context);
  const numbers = () => heard('gg.vyoh.deploy').map(({ data }) => data.deployNumber);
  const add = (deployNumber: number, result: 'live' | 'failed') =>
    addToHistory(stateDirectory, entry.name, { ...live, deployNumber }, result, 'it crashed');
  for (const deployNumber of [1, 2, 3]) await add(deployNumber, 'failed');
  const said: string[] = [];
  const say = (message: string) => said.push(message);
  const tell = start();
  await tell(say);
  expect(numbers()).toEqual([3, 2, 1]);

  await add(4, 'failed');
  // Halfway a line, as when the power goes.
  await appendFile(join(stateDirectory, 'history.jsonl'), '{"project":');
  await tell(say);
  expect(numbers()).toEqual([3, 2, 1, 4]);
  await add(5, 'live');
  pulse.facts.length = 0;
  await start()(say);
  expect(numbers()).toEqual([5]);
  const { name, address, audience } = entry;
  expect(heard('gg.vyoh.server').map(({ data }) => data.projects)).toEqual([
    [expect.objectContaining({ name, address, audience })],
  ]);

  // One that pulse says is wrong does not hold up the others.
  pulse.refuses = 'gg.vyoh.server';
  await add(6, 'live');
  await tell(say);
  expect(numbers()).toEqual([5, 6]);
  expect(said).toEqual(['pulse refused a gg.vyoh.server about vyoh: 400 body.data: is wrong']);
});

test('tells the newest about each once more after an hour', async (context) => {
  const { expect, onTestFinished } = context;
  const { pulse, stateDirectory, entry, live, start, heard } = await makeTeller(context);
  for (const result of ['failed', 'live'] as const) {
    await addToHistory(stateDirectory, entry.name, live, result, 'it crashed');
  }
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  const tell = start();
  const outcomes = () => heard('gg.vyoh.deploy').map(({ data }) => data.outcome);
  await tell(() => {});
  expect(outcomes()).toEqual(['ok', 'failed']);

  // As pulse is after a restore of its database.
  pulse.facts.length = 0;
  vi.setSystemTime(Date.now() + 59 * MINUTE);
  await tell(() => {});
  expect(outcomes()).toEqual([]);
  vi.setSystemTime(Date.now() + 2 * MINUTE);
  await tell(() => {});
  expect(outcomes()).toEqual(['ok']);
});

test('tells the deploys also when it cannot make a report', async (context) => {
  const { expect } = context;
  const { pulse, stateDirectory, entry, live, start, heard } = await makeTeller(context);
  await addToHistory(stateDirectory, entry.name, live, 'live');
  await writeFile(join(stateDirectory, entry.name, 'facts.json'), '{');
  await writeFile(join(stateDirectory, entry.name, 'restore-result.json'), '{');
  const tell = start();
  await expect(tell(() => {})).rejects.toThrow('no report of this server: ');
  expect(heard('gg.vyoh.server')).toEqual([]);
  expect(heard('gg.vyoh.deploy')).toHaveLength(1);
  // Once is enough, except for a deployer that watches pulse.
  pulse.facts.length = 0;
  await expect(tell(() => {})).rejects.toThrow('no report of this server: ');
  expect(heard('gg.vyoh.deploy')).toEqual([]);
});

test('the one that watches pulse hears every answer, also without a report', async (context) => {
  const { expect } = context;
  const { pulse, stateDirectory, entry, start, heard } = await makeTeller(context);
  const answers: string[] = [];
  const time = new Date().toISOString();
  const data = { outcome: 'ok' } as const;
  const watcher: Watcher = {
    hear: (one) =>
      answers.push(one instanceof Error ? one.message : one.refused ? 'refused' : 'good'),
    facts: () => [{ id: time, type: 'gg.vyoh.way-out', subject: 'Discord', time, data }],
    look: async () => 'go on',
  };
  const tell = start(0, watcher);
  pulse.refuses = 'gg.vyoh.way-out';
  await tell(() => {});
  // The report of this server comes before it, and what Docker runs here after that.
  expect([answers[0], answers.includes('refused')]).toEqual(['good', true]);
  // Pulse works when it refuses only the report.
  pulse.refuses = 'gg.vyoh.server';
  for (let round = 0; round < 2; round += 1) {
    answers.length = 0;
    await tell(() => {});
    expect([answers[0], answers.at(-1)]).toEqual(['refused', 'good']);
  }
  pulse.refuses = undefined;
  await writeFile(join(stateDirectory, entry.name, 'facts.json'), '{');
  answers.length = 0;
  for (let round = 0; round < 2; round += 1) await tell(() => {}).catch(() => {});
  expect(answers).toEqual(['good', 'good']);
  expect(heard('gg.vyoh.way-out')).toHaveLength(1);
  pulse.isAway = true;
  await tell(() => {}).catch(() => {});
  expect(answers.at(-1)).toMatch(/^pulse does not take it: 502/);
});

/** With the volume that `registry:3` makes for each container. */
const remove = (name: string) => docker(['rm', '--force', '--volumes', name]);

/** Starts a container as Compose would, and Docker starts it again when it stops. */
function runAs(
  project: string,
  command: string,
  { onTestFinished }: TestContext,
  more: string[] = [],
) {
  onTestFinished(async () => {
    await remove(project);
  });
  const label = (name: string, value: string) => ['--label', `com.docker.compose.${name}=${value}`];
  const labels = [...label('project', project), ...label('service', 'app'), ...more];
  const rule = ['--restart', 'unless-stopped', '--name', project];
  return docker(['run', '--detach', ...rule, ...labels, 'registry:3', 'sh', '-c', command]);
}

/** Waits until Docker started each of these often enough for a problem. */
const keepStopping = (...names: string[]) =>
  vi.waitUntil(async () => {
    const counts = await docker(['inspect', '--format', '{{.RestartCount}}', ...names]);
    return counts.split('\n').every((restarts) => Number(restarts) > 3);
  }, 30_000);

test('says nothing about a container right after its own start, or of a new version', async (context) => {
  const { expect } = context;
  const { start, heard, entry } = await makeTeller(context);
  const other = `${PREFIX}boot-${randomUUID().slice(0, 8)}`;
  await runAs(other, 'exit 3', context);
  // Not the one that is live, so its deploy tells what is wrong with it.
  await runAs(entry.name, 'exit 3', context, ['--label', 'gg.vyoh.deploy-number=2']);
  await keepStopping(other, entry.name);
  // Between two crashes they run for a moment, and looks this close to each other can all
  // fall in that. Now they stand still in each look, with all their restarts.
  await docker(['stop', other, entry.name]);
  const its = (name: string) =>
    heard('gg.vyoh.container').filter(({ subject }) => subject === `${name}/app`);
  const settling = start(60_000);
  for (let look = 0; look < 3; look += 1) await settling(() => {});
  expect(heard('gg.vyoh.container')).toEqual([]);
  const settled = start();
  for (let look = 0; look < 3; look += 1) await settled(() => {});
  // Not for its restarts: those were before.
  expect(its(other).map(({ data }) => data.text)).toEqual([
    expect.stringMatching(/^it stopped with exit code \d+$/),
  ]);
  expect(its(entry.name)).toEqual([]);
});

test('tells of a container that keeps stopping, and when that is over', async (context) => {
  const { expect } = context;
  const { start, heard, stateDirectory } = await makeTeller(context);
  const project = `${PREFIX}loop-${randomUUID().slice(0, 8)}`;
  const its = () =>
    heard('gg.vyoh.container').filter(({ subject }) => subject === `${project}/app`);
  const tell = start();
  const say = () => {};

  await runAs(project, 'exit 3', context);
  await keepStopping(project);
  await tell(say);
  expect(its()[0]?.data).toEqual({
    outcome: 'failed',
    text: expect.stringMatching(/^it restarted \d+ times in an hour/),
  });
  await tell(say);
  await start()(say);
  expect(its()).toHaveLength(1);

  await remove(project);
  await runAs(project, 'sleep 600', context);
  await tell(say);
  expect(its().map(({ data }) => data.outcome)).toEqual(['failed', 'ok']);
  // It says nothing any more about one that is gone.
  await remove(project);
  await tell(say);
  expect(await readFile(join(stateDirectory, 'containers.json'), 'utf8')).not.toContain(project);
});

test('tells of a restore that changed the data, for a day', async (context) => {
  const { expect } = context;
  const { start, heard, stateDirectory, entry } = await makeTeller(context);
  const path = join(stateDirectory, entry.name, 'restore-result.json');
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * MINUTE).toISOString();
  const result = { dump: 'before-1.dump', dumpedAt: hoursAgo(30), endedAt: hoursAgo(1) };
  for (const change of [
    { result: 'failed', reason: 'it crashed' },
    { result: 'restored', endedAt: hoursAgo(25) },
    { result: 'restored' },
  ]) {
    await writeFile(path, JSON.stringify({ ...result, ...change }));
    await start()(() => {});
  }
  expect(heard('gg.vyoh.restore')).toEqual([
    expect.objectContaining({
      subject: entry.name,
      time: result.endedAt,
      data: { outcome: 'ok', dumpedAt: result.dumpedAt, dump: result.dump },
    }),
  ]);
});

test('says what keeps it from telling anything', async (context) => {
  const { expect } = context;
  const { pulse, key, start, heard } = await makeTeller(context);
  const said: string[] = [];
  const tell = start();
  const round = () => tell((message) => said.push(message));
  await writeFile(key, 'another-key');
  await expect(round()).rejects.toThrow('pulse does not take it: 401 This needs a key');
  // Never the key itself: this goes in the log.
  await writeFile(key, 'the key\nand more');
  await expect(round()).rejects.toThrow(`what is in ${key} is not one key`);
  await writeFile(key, pulse.key);
  pulse.isAway = true;
  await expect(round()).rejects.toThrow('pulse does not take it: 502 without a reason');
  expect(said).toEqual([]);
  await rm(key);
  await round();
  expect(said).toEqual([`pulse hears nothing, because there is no key in ${key}`]);
  expect(heard('gg.vyoh.server')).toEqual([]);
});

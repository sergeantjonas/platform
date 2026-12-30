import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { start } from '../src/compose.ts';
import { deploy, resume } from '../src/deploy.ts';
import { containersOf, docker } from '../src/docker.ts';
import { readFacts, writeFacts } from '../src/files.ts';
import { containersFor, historyOf, killAt, liveProject, stateOf } from './halfway.ts';
import {
  folders,
  neverUploaded,
  projectOf,
  publish,
  removeAfterwards,
  versionOf,
} from './projects.ts';

const quiet = { ...folders, log: () => {} };

const POINTS = [
  { step: 'checking 2', halfway: /^2:running$/, port: 2172 },
  { step: 'swapping to 2', halfway: /2:created$/, port: 2174 },
  { step: 'watching 2', halfway: /^2:running$/, port: 2176 },
  { step: '2 failed', halfway: /^2:running$/, port: 2178 },
  { step: 'going back to 1', halfway: /^(1:created)?$/, port: 2180 },
];

describe.concurrent('a deploy that was killed halfway', () => {
  test.for(POINTS)('is finished by the next call, from "$step"', async (point, context) => {
    const { step, halfway, port } = point;
    const { project, broken } = await liveProject(`same-${port}`, port, context);
    await killAt(step, halfway, project, broken);
    const outcome = await deploy(project, broken, quiet);
    expect(outcome.result).toMatch(/^failed/);
    expect(outcome.running).toBe(1);
    expect(await stateOf(project.name)).toBe('1:running');
    expect(await stateOf(`${project.name}_check`)).toBe('');
  });

  test.for(POINTS)(
    'leaves the last good one while a newer is tried, from "$step"',
    async (point, context) => {
      const { step, halfway } = point;
      const port = point.port + 1;
      const { project, good, broken } = await liveProject(`newer-${port}`, port, context);
      await killAt(step, halfway, project, broken);
      let before: Promise<string> | undefined;
      const log = (message: string) => {
        if (message === 'checking 3') before = stateOf(project.name);
      };
      const newer = { ...good, deployNumber: 3 };
      const outcome = await deploy(project, newer, { ...folders, log });
      expect(await before).toBe('1:running');
      expect(outcome).toEqual({ result: 'live', running: 3 });
      expect(await stateOf(project.name)).toBe('3:running');
      // One that was stopped in its check never had a result.
      const older = step === 'checking 2' ? [] : ['2 failed'];
      expect(await historyOf(project)).toEqual([...older, '3 live']);
    },
  );

  test('goes live when nothing is wrong with it and the old one still runs', async (context) => {
    // Docker gives the old one ten seconds to stop, so the kill is in time.
    const live = await liveProject('good', 2148, context, ['is slow to stop', 'none']);
    const { project, broken: newer } = live;
    await killAt('swapping to 2', /^1:running 2:created$/, project, newer);
    expect(await deploy(project, newer, quiet)).toEqual({ result: 'already live', running: 2 });
    expect(await stateOf(project.name)).toBe('2:running');
    expect(await historyOf(project)).toEqual(['2 live']);
  });

  test('is finished without knowing which version is wanted now', async (context) => {
    const { project, broken } = await liveProject('offline', 2182, context);
    await killAt('watching 2', /^2:running$/, project, broken);
    expect((await resume(project, quiet)).lost).toBeUndefined();
    expect(await stateOf(project.name)).toBe('1:running');
  });

  test('goes live with a newer version when the last good one is lost', async ({
    onTestFinished,
  }) => {
    const project = projectOf('lost', 2183);
    removeAfterwards(project, onTestFinished);
    await publish(project, 'none');
    const good = versionOf(project, 3, 'none');
    const directory = join(folders.stateDirectory, project.name);
    await mkdir(directory, { recursive: true });
    const lastGood = neverUploaded(versionOf(project, 1, 'none'));
    await writeFacts(directory, { lastGood, failed: [2] });
    const failed = versionOf(project, 2, 'turns unhealthy');
    await expect(deploy(project, failed, quiet)).rejects.toThrow('not found');
    const said: string[] = [];
    const log = (message: string) => said.push(message);
    expect(await deploy(project, neverUploaded(good), { ...folders, log })).toMatchObject({
      result: 'not yet',
      running: null,
    });
    expect(said).toContainEqual(expect.stringMatching(/^The site is down\. 1 did not come back/));
    expect(await deploy(project, good, quiet)).toEqual({ result: 'live', running: 3 });
    // Once, though each of the calls tried to bring it back.
    expect(await historyOf(project)).toEqual(['1 down', '3 live']);
    expect((await readFacts(directory)).down).toBeUndefined();
  });

  test('tells once that the site is down, and when it answers again', async (context) => {
    // `poll` of the one from vitest cannot tell which of the tests at this time it is in.
    const { expect } = context;
    const live = await liveProject('answers', 2135, context, ['never healthy', 'none']);
    const { project, directory, good } = live;
    // As after a deploy that failed, when nobody waited any longer for the one before it.
    await writeFacts(directory, { lastGood: good, failed: [2], down: true });
    for (let round = 0; round < 2; round += 1) await resume(project, quiet);
    expect(await historyOf(project)).toEqual(['1 down']);

    await docker(['rm', '--force', ...(await containersOf(project.name)).map(({ id }) => id)]);
    const answering = versionOf(project, 1, 'none');
    const containers = await containersFor(project, 'none');
    await start(project, answering, directory, { containers, secrets: {} });
    await expect
      .poll(async () => (await resume(project, quiet)).facts.down, { timeout: 20_000 })
      .toBeUndefined();
    await resume(project, quiet);
    expect(await historyOf(project)).toEqual(['1 down', '1 back']);
  });

  test('goes back first when the next version cannot be pulled yet', async (context) => {
    const { project, good, broken } = await liveProject('back', 2184, context);
    await killAt('going back to 1', /^(1:created)?$/, project, broken);
    const missing = neverUploaded({ ...good, deployNumber: 3 });
    const outcome = await deploy(project, missing, quiet);
    expect(outcome).toMatchObject({ result: 'not yet', running: 1 });
    expect(await stateOf(project.name)).toBe('1:running');
  });
});

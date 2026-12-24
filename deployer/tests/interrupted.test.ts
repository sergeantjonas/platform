import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, inject, type TestContext, test } from 'vitest';
import { start } from '../src/compose.ts';
import { deploy, type Project, resume, type Version } from '../src/deploy.ts';
import { DEPLOY_NUMBER_LABEL, docker } from '../src/docker.ts';
import { writeFacts } from '../src/files.ts';
import { neverUploaded, publish, removeAfterwards, versionOf } from './projects.ts';
import { PREFIX } from './versions.ts';

const stateDirectory = inject('stateDirectory');

/**
 * A project with version 1 running, without waiting for the minute it is
 * watched, and a version 2 that breaks once it is live.
 */
async function liveProject(
  name: string,
  port: number,
  { onTestFinished }: Pick<TestContext, 'onTestFinished'>,
) {
  const project = { name: `${PREFIX}${name}`, port };
  removeAfterwards(project, onTestFinished);
  await publish(project, 'none', 'turns unhealthy');
  const good = versionOf(project, 1, 'none');
  const directory = join(stateDirectory, project.name);
  await mkdir(directory, { recursive: true });
  await start(project, good, directory);
  await writeFacts(directory, { lastGood: good, failed: [] });
  return { project, good, broken: versionOf(project, 2, 'turns unhealthy') };
}

/**
 * Such as `1:exited 2:created`. In one command, because some states last only a
 * few hundred milliseconds.
 */
async function stateOf(composeProject: string): Promise<string> {
  const format = `{{.Label "${DEPLOY_NUMBER_LABEL}"}}:{{.State}}`;
  const filter = `label=com.docker.compose.project=${composeProject}`;
  const containers = await docker(['ps', '--all', '--filter', filter, '--format', format]);
  return containers.split('\n').sort().join(' ');
}

/**
 * Starts a deploy, waits until it says it is at `step` and Docker is in the
 * state that `halfway` describes, and kills it with all it started. Fails when
 * the kill came too late to leave that state behind.
 */
async function killAt(step: string, halfway: RegExp, project: Project, version: Version) {
  const composeProject = step.startsWith('checking') ? `${project.name}_check` : project.name;
  const script = join(import.meta.dirname, 'deploy-once.ts');
  const input = JSON.stringify({ project, version, stateDirectory });
  const child = spawn(process.execPath, [script, input], { detached: true });
  const closed = new Promise((resolve) => child.on('close', resolve));
  let output = '';
  child.stderr.on('data', (data) => {
    output += data;
  });
  child.stdout.on('data', (data) => {
    output += data;
  });
  while (!output.includes(step) || !halfway.test(await stateOf(composeProject))) {
    if (child.exitCode !== null) throw new Error(`It ended before "${step}":\n${output}`);
    await sleep(10);
  }
  // The minus reaches the whole group: a container that stops takes the
  // commands it was running along.
  process.kill(-(child.pid as number), 'SIGKILL');
  await closed;
  expect(await stateOf(composeProject), `state after a kill at "${step}"`).toMatch(halfway);
}

async function historyOf({ name }: Project): Promise<string[]> {
  const lines = (await readFile(join(stateDirectory, 'history.jsonl'), 'utf8')).trimEnd();
  const deploys = lines.split('\n').map((line) => JSON.parse(line));
  return deploys
    .filter(({ project }) => project === name)
    .map(({ deployNumber, result }) => `${deployNumber} ${result}`);
}

const quiet = { stateDirectory, log: () => {} };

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
      const outcome = await deploy(project, newer, { stateDirectory, log });
      expect(await before).toBe('1:running');
      expect(outcome).toEqual({ result: 'live', running: 3 });
      expect(await stateOf(project.name)).toBe('3:running');
      // One that was stopped in its check never had a result.
      const older = step === 'checking 2' ? [] : ['2 failed'];
      expect(await historyOf(project)).toEqual([...older, '3 live']);
    },
  );

  test('is finished without knowing which version is wanted now', async (context) => {
    const { project, broken } = await liveProject('offline', 2182, context);
    await killAt('watching 2', /^2:running$/, project, broken);
    expect((await resume(project, quiet)).lost).toBeUndefined();
    expect(await stateOf(project.name)).toBe('1:running');
  });

  test('goes live with a newer version when the last good one is lost', async ({
    onTestFinished,
  }) => {
    const project = { name: `${PREFIX}lost`, port: 2183 };
    removeAfterwards(project, onTestFinished);
    await publish(project, 'none');
    const good = versionOf(project, 3, 'none');
    const directory = join(stateDirectory, project.name);
    await mkdir(directory, { recursive: true });
    const lastGood = neverUploaded(versionOf(project, 1, 'none'));
    await writeFacts(directory, { lastGood, failed: [2] });
    const failed = versionOf(project, 2, 'turns unhealthy');
    await expect(deploy(project, failed, quiet)).rejects.toThrow('not found');
    const said: string[] = [];
    const log = (message: string) => said.push(message);
    expect(await deploy(project, neverUploaded(good), { stateDirectory, log })).toMatchObject({
      result: 'not yet',
      running: null,
    });
    expect(said).toContainEqual(expect.stringMatching(/^The site is down\. 1 did not come back/));
    expect(await deploy(project, good, quiet)).toEqual({ result: 'live', running: 3 });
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

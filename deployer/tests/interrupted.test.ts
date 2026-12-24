import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, inject, test } from 'vitest';
import { start } from '../src/compose.ts';
import { deploy, type Project, type Version } from '../src/deploy.ts';
import { DEPLOY_NUMBER_LABEL, docker } from '../src/docker.ts';
import { writeFacts } from '../src/files.ts';
import { PREFIX } from './versions.ts';

const versions = inject('versions');
const stateDirectory = inject('stateDirectory');
const good: Version = { deployNumber: 1, ...versions.none };
const broken: Version = { deployNumber: 2, ...versions['turns unhealthy'] };

/** A project with a good version, without waiting for the minute it is watched. */
async function liveProject(name: string, port: number): Promise<Project> {
  const project = { name: `${PREFIX}${name}`, port };
  const directory = join(stateDirectory, project.name);
  await mkdir(directory, { recursive: true });
  await start(project, good, directory);
  await writeFacts(directory, { lastGood: good, failed: [] });
  return project;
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

const quiet = { stateDirectory, log: () => {} };

describe.concurrent('a deploy that was killed halfway', () => {
  test.for([
    { step: 'checking 2', halfway: /^2:running$/, port: 2180 },
    { step: 'swapping to 2', halfway: /2:created$/, port: 2181 },
    { step: 'watching 2', halfway: /^2:running$/, port: 2182 },
    { step: '2 failed', halfway: /^2:running$/, port: 2183 },
    { step: 'going back to 1', halfway: /^(1:created)?$/, port: 2184 },
  ])('is finished by the next call, from "$step"', async ({ step, halfway, port }) => {
    const project = await liveProject(`killed-${port}`, port);
    await killAt(step, halfway, project, broken);
    const outcome = await deploy(project, broken, quiet);
    expect(outcome.result).toMatch(/^failed/);
    expect(outcome.running).toBe(1);
    expect(await stateOf(project.name)).toBe('1:running');
    expect(await stateOf(`${project.name}_check`)).toBe('');
  });

  test('is finished first when the next call wants a newer version', async () => {
    const project = await liveProject('newer', 2185);
    await killAt('watching 2', /^2:running$/, project, broken);
    const steps: string[] = [];
    const log = (message: string) => steps.push(message);
    const newer = { ...good, deployNumber: 3 };
    const outcome = await deploy(project, newer, { stateDirectory, log });
    expect(outcome).toEqual({ result: 'live', running: 3 });
    expect(steps.indexOf('1 is back')).toBeGreaterThan(-1);
    expect(steps.indexOf('1 is back')).toBeLessThan(steps.indexOf('checking 3'));
  });

  test('goes live with a newer version when the last good one is lost', async () => {
    const project = { name: `${PREFIX}lost`, port: 2187 };
    const directory = join(stateDirectory, project.name);
    await mkdir(directory, { recursive: true });
    const image = `${good.image.split('@')[0]}@sha256:${'0'.repeat(64)}`;
    await writeFacts(directory, { lastGood: { ...good, image }, failed: [2] });
    await expect(deploy(project, broken, quiet)).rejects.toThrow('not found');
    const missing = { ...good, deployNumber: 3, image };
    expect(await deploy(project, missing, quiet)).toMatchObject({
      result: 'not yet',
      running: null,
    });
    const outcome = await deploy(project, { ...good, deployNumber: 3 }, quiet);
    expect(outcome).toEqual({ result: 'live', running: 3 });
  });

  test('goes back first when the next version cannot be pulled yet', async () => {
    const project = await liveProject('back', 2186);
    await killAt('going back to 1', /^(1:created)?$/, project, broken);
    const image = `${good.image.split('@')[0]}@sha256:${'0'.repeat(64)}`;
    const outcome = await deploy(project, { ...good, deployNumber: 3, image }, quiet);
    expect(outcome).toMatchObject({ result: 'not yet', running: 1 });
    expect(await stateOf(project.name)).toBe('1:running');
  });
});

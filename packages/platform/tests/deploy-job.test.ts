import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { inParts } from '../src/lib/parts.ts';
import { newCheckout, withAnswer } from './database-project.ts';
import { digestOf, git, standIn } from './github.ts';

// The job that deploys, from the pipeline of the template. Its steps run here as
// they do on GitHub, with the Node and the npm that the machine has.

const { at, live } = standIn();
const PIPELINE = '.github/workflows/pipeline.yml';
const CHECKOUT = 'actions/checkout@';
// No question about a tag gets an answer, and the site is never live.
const NO_NETWORK = withAnswer('throw new Error("no network here")');

let project: ReturnType<typeof newCheckout>;
let commit: string;
let commands: string;
let temporary: string;
beforeEach(() => {
  project = newCheckout('notes');
  commit = project.commit();
  project.git('push', '--quiet', `file://${at.github}`, 'main');
  // As GitHub's checkout leaves it, which is not an address that a key works on.
  project.git('remote', 'add', 'origin', 'https://github.com/me/notes');
  mkdirSync(join(at.folder, 'github.com/me'), { recursive: true });
  symlinkSync(at.github, join(at.folder, 'github.com/me/notes.git'));
  temporary = mkdtempSync(join(at.folder, 'runner-'));
  commands = mkdtempSync(join(at.folder, 'commands-'));
  answerAsGitHub(newKey('key'));
});
afterEach(() => project.removeAll());

test('a merge goes live with the deploy key and the digest of the job before it', async () => {
  const job = jobOf('deploy');
  expect(job.settings).toContain('\n    environment: deploy\n');
  // Not even the right to write that GitHub's own token can have.
  expect(job.settings).not.toContain('permissions');
  expect(job.steps.filter(({ uses }) => uses)).toEqual([
    expect.objectContaining({ uses: expect.stringContaining(CHECKOUT) }),
  ]);

  const digest = digestOf('abc');
  const { output } = await deployWith({ key: readKey('key'), digest });
  expect(output).toContain(`Deploy 1 is written: commit ${commit.slice(0, 7)}, ${digest}.`);
  expect(live()).toMatchObject({ commit, digest, deployNumber: 1 });
  expect(git(at.github, 'log', '--format=%an', 'deploy')).toBe('github-actions[bot]');

  const { identityfile, ...settings } = sshSettings();
  expect(settings).toMatchObject({
    host: 'github.com',
    user: 'git',
    stricthostkeychecking: 'true',
    hostkeyalgorithms: 'ssh-ed25519',
    // From https://api.github.com/meta.
    knownhostscommand:
      '/bin/echo %H ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl',
    userknownhostsfile: 'none',
    globalknownhostsfile: 'none',
    identitiesonly: 'yes',
    identityagent: 'none',
    batchmode: 'yes',
  });
  expect(existsSync(`${identityfile}`)).toBe(false);
  expect(existsSync(join(project.folder, 'node_modules'))).toBe(false);
  expect(readdirSync(temporary)).toEqual([
    'package',
    expect.stringMatching(/^vyoh-platform-.*\.tgz$/),
  ]);
});

test('without the key or the digest nothing is written', async () => {
  const [key, digest] = [readKey('key'), digestOf('abc')];
  // GitHub gives an empty text for a secret or an output that is not there.
  const noDigest = await deployWith({ key, digest: '' });
  expect(noDigest).toMatchObject({ code: 1 });
  expect(noDigest.output).toContain('"" is not the digest of an image');

  const noKey = await deployWith({ key: '', digest });
  expect(noKey).toMatchObject({ code: 1 });
  expect(noKey.output).toMatch(/DEPLOY_KEY is empty.*`pnpm platform launch`/);

  newKey('other');
  const removed = await deployWith({ key: readKey('other'), digest });
  expect(removed).toMatchObject({ code: 1 });
  expect(removed.output).toContain('Permission denied (publickey)');
  expect(existsSync(`${sshSettings().identityfile}`)).toBe(false);
  expect(live()).toBeUndefined();
});

test('a library that slips in stops the job before it uses the key', async () => {
  const { output, code } = await deployWith({ key: readKey('key'), digest: digestOf('abc') }, () =>
    appendFileSync(join(temporary, 'package/dist/lib/wait.js'), "import 'zod';\n"),
  );
  expect(output).toContain("Cannot find package 'zod'");
  expect(code).toBe(1);
  expect(existsSync(join(commands, 'settings'))).toBe(false);
  expect(live()).toBeUndefined();
});

test('a range of versions is refused, because main has to name what runs', async () => {
  const manifest = readFileSync(join(project.folder, 'package.json'), 'utf8');
  const deployFrom = (version: string) => {
    project.write('package.json', manifest.replace('file:./vyoh-platform.tgz', version));
    return deployWith({ key: readKey('key'), digest: digestOf('abc') });
  };
  for (const range of ['^0.2.1', '0.2', 'latest', '>=0.2.1 <1.0.0', 'file:../platform']) {
    const { output, code } = await deployFrom(range);
    expect(output).toContain(`one exact version of @vyoh/platform, and not ${range}.`);
    expect(code).toBe(1);
  }
  // npm asks for this one, and there is no registry.
  expect((await deployFrom('0.2.1')).output).toContain('ECONNREFUSED');
});

test('the digest comes from the step that uploads the image', () => {
  const { settings, steps } = jobOf('main');
  const outputs = ['outputs:', `  digest: $\{{ steps.push.outputs.digest }}`, ''];
  expect(settings).toContain(outputs.join('\n    '));
  expect(steps.at(-1)).toMatchObject({ id: 'push', run: 'pnpm run push' });
});

test('with tests in parts, the last job gives the uploaded image its tag', async () => {
  const usual = readFileSync(join(project.folder, PIPELINE), 'utf8');
  project.write(PIPELINE, inParts(usual, { testParts: 3, pageParts: 4 }));
  commit = project.commit();
  const digest = digestOf('abc');
  const job = (network: NodeJS.ProcessEnv, [token, uploaded] = ['pass', digest]) =>
    runJob('main', { 'github.token': token, 'needs.upload.outputs.digest': uploaded }, network);

  // It stands in for the registry, and says what it was asked.
  const registry = (now: string) =>
    withAnswer(`const [address, { method = 'GET', headers = {}, body = '' } = {}] = asked;
      console.log(method, address, String(body));
      if (address.includes('/token?')) {
        return Response.json({ token: headers.authorization === 'Basic bWU6cGFzcw==' ? 'yes' : 'no' });
      }
      if (headers.authorization !== 'Bearer yes') return new Response('', { status: 401 });
      const type = { 'content-type': 'application/vnd.oci.image.manifest.v1+json' };
      if (method === 'GET') return new Response('{ "layers":  [] }', { headers: type });
      if (headers['content-type'] !== type['content-type']) return new Response('', { status: 400 });
      return new Response('', { status: 201, headers: { 'docker-content-digest': '${now}' } });`);
  const { output, code } = await job(registry(digest));
  expect(code, output).toBe(0);
  const manifests = 'https://ghcr.io/v2/me/notes/manifests';
  expect(output).toContain(`GET ${manifests}/${digest}`);
  // Every character as it was, because the digest is made from them.
  expect(output).toContain(`PUT ${manifests}/${commit} { "layers":  [] }`);
  expect(readFileSync(join(at.folder, 'outputs'), 'utf8')).toBe(`digest=${digest}\n`);

  const other = await job(registry(digestOf('other')));
  expect(other).toMatchObject({ code: 1 });
  expect(other.output).toContain(`is ${digestOf('other')}, and it had to be ${digest}`);
  expect(await job(NO_NETWORK)).toMatchObject({ code: 1 });
  // GitHub gives an empty text for what is not there.
  expect((await job(registry(digest), ['', digest])).output).toContain('TOKEN is empty');
  const none = await job(registry(digest), ['pass', '']);
  expect(none).toMatchObject({ code: 1 });
  expect(none.output).toContain('"" is not the digest of an image');
});

/** Runs the steps of the job, until the deploy is written or something stops it. */
const deployWith = ({ key, digest }: { key: string; digest: string }, beforeTheKey = () => {}) =>
  runJob(
    'deploy',
    { 'secrets.DEPLOY_KEY': key, 'needs.main.outputs.digest': digest },
    NO_NETWORK,
    beforeTheKey,
  );

async function runJob(
  name: string,
  values: Record<string, string>,
  network: NodeJS.ProcessEnv,
  beforeTheKey = () => {},
): Promise<{ output: string; code: number | null }> {
  for (const name of readdirSync(temporary)) rmSync(join(temporary, name), { recursive: true });
  let output = '';
  for (const { run, env } of jobOf(name).steps) {
    if (run === undefined) continue;
    const given = Object.entries(env).map(([name, from]) => {
      if (values[from] === undefined) throw new Error(`The test knows no ${from}.`);
      return [name, values[from]];
    });
    if (given.length > 0) beforeTheKey();
    const step = project.start('bash', ['-e', '-c', run], {
      ...network,
      ...Object.fromEntries(given),
      PATH: `${commands}${delimiter}${project.path}`,
      RUNNER_TEMP: temporary,
      GITHUB_STEP_SUMMARY: '',
      GITHUB_ACTOR: 'me',
      GITHUB_OUTPUT: join(at.folder, 'outputs'),
      npm_config_registry: 'http://127.0.0.1:1',
      npm_config_fetch_retries: '0',
    });
    let code: number | null | undefined;
    step.ended.then((ended) => {
      code = ended;
    });
    while (code === undefined && !step.output().includes('Waiting for https://')) await sleep(50);
    await step.signal('SIGKILL');
    output += step.output();
    if (code !== 0) return { output, code: code ?? null };
  }
  return { output, code: 0 };
}

type Step = { uses?: string; id?: string; run?: string; env: Record<string, string> };

/** A job of the pipeline, as far as these tests need it. */
function jobOf(name: string): { settings: string; steps: Step[] } {
  const pipeline = readFileSync(join(project.folder, PIPELINE), 'utf8');
  const [, after = ''] = pipeline.split(`\n  ${name}:\n`);
  const [settings = '', ...steps] = (after.split(/\n {2}[\w#]/)[0] ?? '').split('\n      - ');
  return {
    settings: `\n${settings}\n`,
    steps: steps.map((text) => {
      const field = (key: string) =>
        new RegExp(`^(?: {8})?${key}: ([^|\\n].*)$`, 'm').exec(text)?.[1];
      const lines = /^(?: {8})?run: \|\n((?: {10}.*\n?)+)/m.exec(text)?.[1];
      const env = [...text.matchAll(/^ {10}(\w+): \$\{\{ (.+) \}\}$/gm)];
      const known = { uses: field('uses'), id: field('id'), run: lines ?? field('run') };
      return {
        ...Object.fromEntries(Object.entries(known).filter(([, value]) => value !== undefined)),
        env: Object.fromEntries(env.map(([, key, from]) => [key, from])),
      };
    }),
  };
}

/** Makes a key, and returns the public half. */
function newKey(name: string): string {
  const file = join(at.folder, name);
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', '', '-f', file]);
  return readFileSync(`${file}.pub`, 'utf8').trim();
}

/** As `gh secret set` stores it, without the last line end. */
const readKey = (name: string) => readFileSync(join(at.folder, name), 'utf8').trim();

/**
 * Puts a script in the place of ssh that lets one key in, as GitHub does. The real
 * ssh reads the options, and its ssh-keygen the key, which refuse what is wrong.
 */
function answerAsGitHub(publicKey: string): void {
  const ssh = execFileSync('which', ['ssh'], { encoding: 'utf8' }).trim();
  const script = `#!/bin/sh
settings=$('${ssh}' -G "$@") || exit 255
echo "$settings" > '${commands}/settings'
key=$(echo "$settings" | sed -n 's/^identityfile //p')
if [ "$(ssh-keygen -y -f "$key")" != '${publicKey}' ]; then
  echo 'git@github.com: Permission denied (publickey).' >&2
  exit 255
fi
for command; do :; done
cd '${at.folder}/github.com' && eval "git \${command#git-}"
`;
  writeFileSync(join(commands, 'ssh'), script, { mode: 0o755 });
}

/** What the real ssh made of the options at the last connection. */
function sshSettings(): Record<string, string> {
  const lines = readFileSync(join(commands, 'settings'), 'utf8').trim().split('\n');
  return Object.fromEntries(lines.map((line) => line.split(/ (.*)/).slice(0, 2)));
}

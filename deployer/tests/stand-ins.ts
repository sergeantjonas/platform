import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { inject, type TestContext, vi } from 'vitest';
import type { Fact } from '../../packages/platform/src/lib/pulse.ts';
import type { Server } from '../src/backup/places.ts';
import { docker, dockerOutput } from '../src/docker.ts';
import { RECEIVER } from './versions.ts';

export type Fault =
  | 'refuses'
  /** In the middle of a good answer, or of the upload. */
  | 'breaks off'
  /** After it did what was asked. */
  | 'answers late'
  | 'kept something else';
type Context = Pick<TestContext, 'onTestFinished'>;

/** Later than the tests wait for an answer. */
const LATE_MS = 3_000;
export const BUCKET = 'copies';

/** The owner's key, which reads what the key of the server wrote. */
export const READER = { keyId: 'the-reader', key: 'the-readers-key' };
/** One that can do more than that. */
export const REMOVER = { keyId: 'the-remover', key: 'the-removers-key' };
/** Backblaze gives at most so many names at once, and has more for who asks on. */
const PER_PAGE = 2;

/** Answers like Backblaze, with the given faults first, one per call of that kind. */
export async function standInForBackblaze(
  context: Context,
  faults: { signIn?: Fault[]; target?: Fault[]; upload?: Fault[] } = {},
  allowed: object = {
    capabilities: ['writeFiles'],
    buckets: [{ id: 'id-of-copies', name: BUCKET }],
    namePrefix: null,
  },
) {
  /** With `sha1`, one that is not what it was any more. */
  const copies: { name: string; content: Buffer; sha1?: string; isAway?: true }[] = [];
  const calls: string[] = [];
  const address = await listen(context, async (request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '', 'http://localhost');
    const { authorization, host } = request.headers;
    // As the one who asks calls this machine.
    const here = `http://${host}`;
    const say = (fault: Fault | undefined, answer: object) => {
      if (fault === 'refuses') return json(response, 503, busy);
      if (fault === 'breaks off') return breakOff(response, answer);
      setTimeout(() => json(response, 200, answer), fault === 'answers late' ? LATE_MS : 0);
    };
    const refuse = () => json(response, 401, { status: 401, code: 'unauthorized', message: 'no' });

    if (pathname === '/b2api/v4/b2_authorize_account') {
      const owner = [READER, REMOVER].find(
        (one) => authorization === `Basic ${btoa(`${one.keyId}:${one.key}`)}`,
      );
      if (owner) {
        const more = owner === REMOVER ? ['deleteFiles'] : [];
        const buckets = [{ id: 'id-of-copies', name: BUCKET }];
        const capabilities = ['listFiles', 'readFiles', ...more];
        const rights = { capabilities, buckets, namePrefix: null };
        const storageApi = { apiUrl: here, downloadUrl: here, allowed: rights };
        return json(response, 200, { authorizationToken: 'reader', apiInfo: { storageApi } });
      }
      calls.push('sign in');
      if (authorization !== `Basic ${btoa('the-id:the-key')}`) return refuse();
      const storageApi = { apiUrl: here, allowed };
      return say(faults.signIn?.shift(), {
        authorizationToken: 'account',
        apiInfo: { storageApi },
      });
    }
    if (pathname === '/b2api/v4/b2_list_file_names') {
      if (authorization !== 'reader' || searchParams.get('bucketId') !== 'id-of-copies') {
        return refuse();
      }
      if (searchParams.get('prefix') === '') {
        return json(response, 400, {
          status: 400,
          code: 'bad_request',
          message: 'bad query string',
        });
      }
      return json(response, 200, listOf(copies, searchParams));
    }
    if (pathname.startsWith(`/file/${BUCKET}/`)) {
      if (authorization !== 'reader') return refuse();
      const copy = copies.find(({ name }) => pathname === `/file/${BUCKET}/${name}`);
      if (!copy) return json(response, 404, { status: 404, code: 'not_found', message: 'no' });
      if (copy.isAway) return json(response, 503, busy);
      const sha1 = createHash('sha1').update(copy.content).digest('hex');
      response.writeHead(200, { 'x-bz-content-sha1': copy.sha1 ?? sha1 });
      return response.end(copy.content);
    }
    if (pathname === '/b2api/v4/b2_get_upload_url') {
      calls.push('target');
      if (authorization !== 'account') return refuse();
      if (searchParams.get('bucketId') !== 'id-of-copies') return refuse();
      return say(faults.target?.shift(), {
        uploadUrl: `${here}/upload`,
        authorizationToken: 'upload',
      });
    }
    calls.push('upload');
    if (pathname !== '/upload' || authorization !== 'upload') return refuse();
    const fault = faults.upload?.shift();
    if (fault === 'breaks off') {
      request.once('data', () => request.destroy());
      return;
    }
    const content = Buffer.concat(await request.toArray());
    const { 'x-bz-file-name': name, 'x-bz-content-sha1': sha1 } = request.headers;
    // Backblaze wants to know the length before it starts.
    const whole = Number(request.headers['content-length']) === content.length;
    if (!whole || createHash('sha1').update(content).digest('hex') !== sha1) {
      return json(response, 400, { status: 400, code: 'bad_request', message: 'other content' });
    }
    if (fault !== 'refuses') copies.push({ name: String(name), content });
    say(fault, { contentSha1: fault === 'kept something else' ? 'another' : sha1 });
  });
  return { address, copies, calls };
}

/** By name, and with a delimiter everything behind it as one folder. */
function listOf(copies: { name: string }[], asked: URLSearchParams) {
  const [prefix, delimiter] = [asked.get('prefix') ?? '', asked.get('delimiter')];
  const start = asked.get('startFileName') ?? '';
  const names = copies
    .map(({ name }) => name)
    .filter((name) => name.startsWith(prefix))
    .map((name) => {
      const end = delimiter === null ? -1 : name.indexOf(delimiter, prefix.length);
      return end === -1 ? name : name.slice(0, end + 1);
    });
  const found = [...new Set(names)].sort().filter((name) => name >= start);
  const files = found.slice(0, PER_PAGE).map((fileName) => ({
    fileName,
    action: fileName.endsWith('/') ? 'folder' : 'upload',
  }));
  return { files, nextFileName: found[PER_PAGE] ?? null };
}

const busy = { status: 503, code: 'service_unavailable', message: 'no tomes available' };

export type ServerFault =
  /** Says that another try is useless. */
  | 'refuses'
  | 'is busy'
  /** In the middle of the copy. */
  | 'breaks off'
  /** After it stored the copy. */
  | 'answers late'
  | 'kept something else';

/**
 * A real SSH server that takes copies like the second server, with the given
 * faults first, one per try. What it runs is in `receiver/`.
 */
export async function standInForServer(context: Context, faults: ServerFault[] = []) {
  const name = `${RECEIVER}-${randomUUID()}`;
  const given = ['--env', `FAULTS=${faults.map((fault) => `${fault}\n`).join('')}`];
  await docker([
    'run',
    '--detach',
    '--name',
    name,
    '--publish',
    '127.0.0.1::22',
    ...given,
    RECEIVER,
  ]);
  context.onTestFinished(async () => {
    await docker(['rm', '--force', name]);
  });
  await vi.waitUntil(async () => /listening/.test((await dockerOutput(['logs', name])).stderr), {
    timeout: 20_000,
  });
  const read = (path: string) => docker(['exec', name, 'cat', path]);
  const identity = join(await mkdtemp(join(inject('stateDirectory'), 'sender-')), 'key');
  await writeFile(identity, `${await read('/sender')}\n`, { mode: 0o600 });
  const [type, key] = (await read('/etc/ssh/ssh_host_ed25519_key.pub')).split(' ');
  const settings: Server = {
    kind: 'server',
    name: 'second-server',
    address: `ssh://receiver@127.0.0.1:${(await docker(['port', name, '22'])).split(':').at(-1)}`,
    hostKey: `${type} ${key}`,
    identity,
  };
  const ip = '{{.NetworkSettings.Networks.bridge.IPAddress}}';
  return {
    settings,
    /** Where another container finds it. */
    fromContainer: `ssh://receiver@${await docker(['inspect', '--format', ip, name])}`,
    /** What is in a copy there. */
    copy: (path: string) => read(`/copies/${path}`),
    calls: async () => (await read('/copies/.calls')).split('\n'),
  };
}

/** Answers like healthchecks.io, with the given answers first. */
export async function standInForHealthchecks(context: Context, answers: string[] = []) {
  const reports: { ok: boolean; text: string }[] = [];
  const address = await listen(context, async (request, response) => {
    const text = Buffer.concat(await request.toArray()).toString();
    const answer = answers.shift() ?? 'OK';
    if (answer === 'OK' && request.method === 'POST') {
      reports.push({ ok: request.url === '/the-check', text });
    }
    response.end(answer);
  });
  return { address: `${address}/the-check`, reports };
}

/** Answers like pulse, to who has the key. */
export async function standInForPulse(context: Context) {
  const key = randomUUID();
  const facts: { source: string; fact: Fact }[] = [];
  const pulse = {
    key,
    facts,
    /** As nginx answers when no pulse is there. */
    isAway: false,
    /** Of a type that it says is wrong. */
    refuses: undefined as Fact['type'] | undefined,
    /** Something before it says that, and not pulse. */
    isBehindAnother: false,
    /** When it stopped to work out what is wrong, although it answers. */
    lastRoundAt: undefined as number | undefined,
    /** What Discord did not take. */
    waiting: null as { since: string; count: number; titles: string[] } | null,
    /** In the place of what it says itself. */
    says: {},
    address: '',
  };
  pulse.address = await listen(context, async (request, response) => {
    const { source, ...fact } = JSON.parse(Buffer.concat(await request.toArray()).toString());
    if (pulse.isAway) return response.writeHead(502).end('<h1>Not running</h1>');
    if (request.headers.authorization !== `Bearer ${key}`) {
      return json(response, 401, { message: 'This needs a key' });
    }
    if (fact.type === pulse.refuses && pulse.isBehindAnother) {
      return response.writeHead(400).end('<h1>Bad Request</h1>');
    }
    if (fact.type === pulse.refuses) return json(response, 400, { message: 'body.data: is wrong' });
    const duplicate = facts.some((one) => one.source === source && one.fact.id === fact.id);
    if (!duplicate) facts.push({ source, fact });
    const lastRoundAt = new Date(pulse.lastRoundAt ?? Date.now()).toISOString();
    json(response, 200, { duplicate, lastRoundAt, waiting: pulse.waiting, ...pulse.says });
  });
  return pulse;
}

/** Answers like Discord, for one webhook. */
export async function standInForDiscord(context: Context) {
  const discord = {
    /** What the channel shows, the oldest first. */
    shows: new Map<string, string>(),
    /** The first line of every message that notified the owner. */
    notified: [] as string[],
    /** Every request, such as "POST". */
    requests: [] as string[],
    /** The address was removed there. */
    isGone: false,
    address: '',
  };
  discord.address = await listen(context, async (request, response) => {
    const { method = '', url = '' } = request;
    const body = Buffer.concat(await request.toArray()).toString();
    discord.requests.push(method);
    const webhook = '/api/v10/webhooks/1/the-token';
    if (discord.isGone || !url.startsWith(webhook)) return json(response, 404, { code: 10015 });
    if (method === 'GET') return json(response, 200, { id: '1' });
    if (method === 'POST') {
      const { content, allowed_mentions: allowed } = JSON.parse(body);
      const id = String(discord.requests.length);
      discord.shows.set(id, content);
      const [, owner] = /^<@(\d+)> /.exec(content) ?? [];
      if (allowed.users.includes(owner)) discord.notified.push(content.split('\n')[0]);
      return json(response, 200, { id });
    }
    const id = url.split('/messages/')[1] ?? '';
    if (!discord.shows.has(id)) return json(response, 404, { code: 10008 });
    if (method === 'DELETE') discord.shows.delete(id);
    else discord.shows.set(id, JSON.parse(body).content);
    json(response, 200, { id });
  });
  return discord;
}

/**
 * Answers like the admin API of Keycloak, as far as the deployer uses it. That the real
 * one answers so is tried in `gate/tests`.
 */
export async function standInForKeycloak(context: Context) {
  type Client = Record<string, unknown> & { id: string; clientId: string };
  const keycloak = {
    key: randomUUID(),
    clients: new Map<string, Client>(),
    /** Every request, such as "GET", and "sign in". */
    requests: [] as string[],
    /** As when it is stopped, or as when it takes a request and never answers. */
    state: 'fine' as 'fine' | 'away' | 'hangs',
    /** It hangs from this write on. */
    hangsAtWrite: undefined as number | undefined,
    address: '',
    /** Where the gate may send somebody back to. */
    backTo: (gate: string) => keycloak.clients.get(gate)?.redirectUris,
  };
  let writes = 0;
  keycloak.address = await listen(context, async (request, response) => {
    const { method = '', url = '', headers } = request;
    const body = Buffer.concat(await request.toArray()).toString();
    const { pathname, searchParams } = new URL(url, 'http://localhost');
    const isSignIn = pathname === '/realms/vyoh/protocol/openid-connect/token';
    keycloak.requests.push(isSignIn ? 'sign in' : method);
    if (keycloak.state === 'away') return response.destroy();
    if (keycloak.state === 'hangs') return;
    if (isSignIn) {
      const isKnown = new URLSearchParams(body).get('client_secret') === keycloak.key;
      if (isKnown) return json(response, 200, { access_token: 'the-token' });
      return json(response, 401, { error: 'unauthorized_client', error_description: body });
    }
    if (headers.authorization !== 'Bearer the-token') return json(response, 401, {});
    const clients = '/admin/realms/vyoh/clients';
    if (method === 'GET' && pathname === clients) {
      const found = keycloak.clients.get(searchParams.get('clientId') ?? '');
      return json(response, 200, found ? [found] : []);
    }
    writes += 1;
    if (keycloak.hangsAtWrite !== undefined && writes >= keycloak.hangsAtWrite) return;
    const client = JSON.parse(body);
    if (method === 'POST') {
      if (keycloak.clients.has(client.clientId)) return json(response, 409, {});
      keycloak.clients.set(client.clientId, { ...client, id: randomUUID() });
      return json(response, 201, {});
    }
    const isHere = keycloak.clients.get(client.clientId)?.id === pathname.split('/').at(-1);
    if (method !== 'PUT' || !isHere) return json(response, 404, {});
    keycloak.clients.set(client.clientId, client);
    response.writeHead(204).end();
  });
  return keycloak;
}

async function listen(
  { onTestFinished }: Context,
  answer: (request: IncomingMessage, response: ServerResponse) => unknown,
): Promise<string> {
  const server = createServer((request, response) => {
    // A request that was broken off on purpose.
    Promise.resolve(answer(request, response)).catch(() => response.destroy());
  });
  // Also for a container, which finds this machine under another name.
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}

function json(response: ServerResponse, status: number, answer: object): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(answer));
}

function breakOff(response: ServerResponse, answer: object): void {
  const text = JSON.stringify(answer);
  response.writeHead(200, { 'content-length': text.length });
  response.write(text.slice(0, -5), () => response.destroy());
}

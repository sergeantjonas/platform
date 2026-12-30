import { randomUUID } from 'node:crypto';
import { createServer, type Server } from '@vyoh/server';
import { addSignIn, type SignInOptions, type User, userOf } from '@vyoh/server/sign-in';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Session } from '../../src/sign-in/sessions.ts';
import { pageHere } from '../../src/sign-in/way-back.ts';
import { close, HOUR, newSecrets, SESSION } from './made-up.ts';

// Without a Keycloak. Where a session is old enough to ask for one, the answer is made up.

const HOST = 'notes.vyoh.gg';
const secrets = newSecrets();
const key = secrets.SIGN_IN_COOKIE_KEY;
beforeEach(() => {
  for (const [name, value] of Object.entries(secrets)) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const makeServer = (extra = {}): Server =>
  createServer({ name: 'notes', logger: false, toJsonSchema: (schema) => schema, ...extra });

const handler = async ({ user }: { user: User | null }) => ({ user });
async function makeApp(options?: SignInOptions): Promise<Server> {
  const app = makeServer({ webRoot: import.meta.dirname });
  addSignIn(app, options);
  app.register(async (api: Server) => {
    for (const allow of ['anyone', 'signed-in', 'owner'] as const) {
      const method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
      api.route({ method, url: `/api/${allow}`, config: { allow }, handler });
    }
    const config = { allow: 'signed-in', fromOtherSites: 'for this test' } as const;
    api.post('/api/from-other-sites', { config }, handler);
    api.post('/outside', handler);
    api.get('/outside', async (request) => userOf(request));
    api.get('/:part/list', handler);
    api.get('/*', handler);
    api.post('/:part/list', handler);
  });
  await app.ready();
  return app;
}

const person = (role: 'owner' | 'user'): Session => ({
  user: { id: 'an-id', name: 'Ann', role },
  nr: randomUUID(),
  refresh: 'a key of Keycloak',
  checked: Date.now(),
});
const demo = (until = Date.now() + HOUR): Session => ({
  user: { id: 'demo', name: 'Demo', role: 'demo' },
  until,
});
const FROM_PAGE = { 'sec-fetch-site': 'same-origin', origin: `https://${HOST}` };

async function send(
  app: Server,
  request: string,
  session?: Session | string,
  headers: Record<string, string> = FROM_PAGE,
) {
  const [method, url = ''] = request.split(' ');
  const value = typeof session === 'object' ? close(key, session) : session;
  const answer = await app.inject({
    method: method as 'GET',
    url,
    remoteAddress: '172.18.0.1',
    headers: {
      host: HOST,
      'x-forwarded-proto': 'https',
      ...headers,
      ...(value !== undefined && { cookie: `other=1; ${SESSION}=${value}` }),
    },
  });
  return answer;
}

describe('the start', () => {
  const startWith = async (url: string, config: object = {}) => {
    const app = makeServer();
    addSignIn(app);
    app.register(async (api: Server) => {
      api.get(url, { config }, async () => ({}));
    });
    await app.ready();
  };

  test('a route under /api that does not say who may use it stops it', async () => {
    await expect(startWith('/api/notes')).rejects.toThrow('Say who may use GET /api/notes');
    await expect(startWith('/api')).rejects.toThrow('Say who may use GET /api,');
    await expect(startWith('/api/notes', { allow: 'everyone' })).rejects.toThrow('Say who may');
    await expect(startWith('/apidocs', { allow: 'everyone' })).rejects.toThrow('Say who may');
    await expect(startWith('/api/notes', { allow: 'anyone' })).resolves.toBeUndefined();
    await expect(startWith('/apidocs')).resolves.toBeUndefined();
  });

  test('a route that says it in a project without sign-in stops it too', async () => {
    const app = makeServer();
    app.register(async (api: Server) => {
      api.get('/api/notes', { config: { allow: 'owner' } }, async () => ({}));
    });
    await expect(app.ready()).rejects.toThrow('Call addSignIn');
  });

  test('sign-in in a plugin, or twice, stops it', async () => {
    const app = makeServer();
    app.register(async (api: Server) => addSignIn(api));
    await expect(app.ready()).rejects.toThrow('right after createServer');
    const twice = makeServer();
    addSignIn(twice);
    expect(() => addSignIn(twice)).toThrow('already');
  });

  test('an image needs its secrets, and two that differ', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const start = () => addSignIn(makeServer());
    expect(start).not.toThrow();
    for (const name of Object.keys(secrets)) {
      const value = process.env[name];
      vi.stubEnv(name, '');
      expect(start).toThrow(name);
      vi.stubEnv(name, value);
    }
    vi.stubEnv('SIGN_IN_COOKIE_KEY', secrets.SIGN_IN_SECRET);
    expect(start).toThrow('another secret');
    vi.stubEnv('SIGN_IN_COOKIE_KEY', 'short');
    expect(start).toThrow('32 characters');
    vi.stubEnv('SIGN_IN_COOKIE_KEY', key);
    vi.stubEnv('SIGN_IN_ISSUER', 'http://id.vyoh.gg/realms/vyoh');
    expect(start).toThrow('https');
  });

  test('without them elsewhere it starts, and nobody signs in', async () => {
    for (const name of Object.keys(secrets)) vi.stubEnv(name, '');
    const app = await makeApp({ demo: true });
    expect((await send(app, 'GET /auth/sign-in')).statusCode).toBe(503);
    expect((await send(app, 'GET /api/owner', person('owner'))).statusCode).toBe(401);
    expect((await send(app, 'POST /auth/demo')).statusCode).toBe(204);
  });
});

test('each route is for who it says, and hears who that is', async () => {
  const app = await makeApp({ demo: true });
  const statuses = async (method: string, session?: Session) =>
    Promise.all(
      ['anyone', 'signed-in', 'owner'].map(
        async (allow) => (await send(app, `${method} /api/${allow}`, session)).statusCode,
      ),
    );
  for (const method of ['GET', 'POST']) {
    expect(await statuses(method)).toEqual([200, 401, 401]);
    expect(await statuses(method, person('user'))).toEqual([200, 200, 403]);
    expect(await statuses(method, person('owner'))).toEqual([200, 200, 200]);
  }
  expect(await statuses('HEAD')).toEqual([200, 401, 401]);
  const { user } = person('user') as { user: User };
  expect((await send(app, 'GET /api/anyone', person('user'))).json()).toEqual({ user });
  expect((await send(app, 'GET /auth/me', person('user'))).json()).toEqual({ user });
  expect((await send(app, 'GET /auth/me')).json()).toEqual({ user: null });
  // One that says nothing is told why there is nobody.
  expect((await send(app, 'GET /outside', person('user'))).statusCode).toBe(500);
});

test('a session that was not made with the second secret is nobody', async () => {
  const app = await makeApp({ demo: true });
  const good = close(key, person('owner'));
  const bytes = Buffer.from(good, 'base64url');
  bytes[40] = (bytes[40] ?? 0) ^ 1;
  const wrong = {
    'with the secret that Keycloak knows': close(secrets.SIGN_IN_SECRET, person('owner')),
    'with another secret': close(newSecrets().SIGN_IN_COOKIE_KEY, person('owner')),
    'one that was changed': bytes.toString('base64url'),
    'with a tag that is cut off': bytes.subarray(0, 20).toString('base64url'),
    'no secret at all': Buffer.from(JSON.stringify(person('owner'))).toString('base64url'),
    empty: '',
  };
  expect((await send(app, 'GET /api/owner', good)).statusCode).toBe(200);
  for (const [what, value] of Object.entries(wrong)) {
    const answer = await send(app, 'GET /api/owner', value);
    expect(answer.statusCode, what).toBe(401);
    expect(answer.headers['set-cookie'], what).toMatch(/^__Host-session=; .*Max-Age=0/);
  }
});

test('a change with a session comes from the page itself, or is refused', async () => {
  const app = await makeApp();
  const post = async (headers: Record<string, string>, session?: Session) =>
    (await send(app, 'POST /api/anyone', session, headers)).statusCode;
  const session = person('user');
  const others: Record<string, string>[] = [
    { 'sec-fetch-site': 'same-site', origin: 'https://books.vyoh.gg' },
    { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-site': 'cross-site' },
    { origin: 'https://books.vyoh.gg' },
    { origin: 'null' },
  ];
  for (const headers of others) {
    expect(await post(headers, session)).toBe(403);
    expect(await post(headers)).toBe(403);
    expect((await send(app, 'POST /auth/sign-out', session, headers)).statusCode).toBe(403);
    expect((await send(app, 'POST /outside', session, headers)).statusCode).toBe(403);
  }
  expect(await post(FROM_PAGE, session)).toBe(200);
  // An old browser only says the last one.
  expect(await post({ origin: `https://${HOST}` }, session)).toBe(200);
  // A program says neither. Without a session it is in nobody's way.
  expect(await post({})).toBe(200);
  expect(await post({}, session)).toBe(403);
});

test('a route that takes changes from other sites does not count their session', async () => {
  const app = await makeApp();
  const post = async (headers: Record<string, string>) =>
    (await send(app, 'POST /api/from-other-sites', person('owner'), headers)).statusCode;
  expect(await post(FROM_PAGE)).toBe(200);
  expect(await post({ 'sec-fetch-site': 'same-site' })).toBe(401);
});

test('a demo sees what is for who is signed in, and changes nothing', async () => {
  const app = await makeApp({ demo: true });
  const started = await send(app, 'POST /auth/demo');
  const [, value = '', seconds] =
    /^__Host-session=([^;]+);.*Max-Age=(\d+)/.exec(String(started.headers['set-cookie'])) ?? [];
  expect(Number(seconds)).toBe(3_600);
  expect((await send(app, 'GET /api/signed-in', value)).json()).toMatchObject({
    user: { role: 'demo' },
  });
  expect((await send(app, 'GET /api/owner', value)).statusCode).toBe(403);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const url of ['/api/anyone', '/api/signed-in', '/api/owner']) {
      expect((await send(app, `${method} ${url}`, value)).statusCode).toBe(403);
    }
  }
  // Also where the project says nothing about who may use it.
  expect((await send(app, 'POST /outside', value)).statusCode).toBe(403);
  expect((await send(app, 'POST /outside')).statusCode).toBe(200);
  expect((await send(app, 'POST /auth/sign-out', value)).json()).toEqual({ everywhere: true });

  expect((await send(app, 'GET /api/signed-in', demo(Date.now() - 1))).statusCode).toBe(401);
  expect((await send(app, 'POST /auth/demo', person('user'))).statusCode).toBe(409);
});

test('an error in the page of a demo still gets in the log', async () => {
  const app = await makeApp({ demo: true });
  const answer = await app.inject({
    method: 'POST',
    url: '/api/page-errors',
    headers: {
      ...FROM_PAGE,
      'x-forwarded-proto': 'https',
      host: HOST,
      cookie: `${SESSION}=${close(key, demo())}`,
    },
    payload: { kind: 'error', message: '', stack: '', page: '/' },
  });
  expect(answer.statusCode).toBe(204);
});

test('a project without a demo has none, also not from a time when it did', async () => {
  const app = await makeApp();
  expect((await send(app, 'POST /auth/demo')).statusCode).toBe(404);
  expect((await send(app, 'GET /api/signed-in', demo())).statusCode).toBe(401);
});

test('an address under /api is closed when its route does not say who may use it', async () => {
  const app = await makeApp();
  const paths = ['/api/list', '/%61pi/list', '/api/list?a=1', '//api/list', '/%2Fapi/list'];
  for (const path of [...paths, '/api', '/api/other', '//api/other']) {
    expect((await send(app, `GET ${path}`, person('owner'))).statusCode, path).toBe(404);
  }
  expect((await send(app, 'POST /api/list', person('owner'))).statusCode).toBe(404);
  expect((await send(app, 'GET /other/list')).statusCode).toBe(200);
});

test('a cookie with almost the name of the session is not one', async () => {
  const app = await makeApp();
  const cookieOf = async (name: string) => {
    const cookie = `${name}=${close(key, person('owner'))}`;
    return (await send(app, 'GET /api/owner', undefined, { cookie })).statusCode;
  };
  expect(await cookieOf(SESSION)).toBe(200);
  // A browser lets any site under `vyoh.gg` set this one for all of them.
  for (const extra of ['\u00a0', '\u000b']) expect(await cookieOf(`${extra}${SESSION}`)).toBe(401);
});

test('after no answer nobody asks, and a complaint about one session is only about that', async () => {
  const asks = async (status: number, error: string) => {
    const app = await makeApp({ demo: true });
    const fetch = vi.fn(async () => Response.json({ error }, { status }));
    vi.stubGlobal('fetch', fetch);
    const session = { ...person('user'), checked: Date.now() - 2 * HOUR };
    for (const _ of [1, 2]) {
      expect((await send(app, 'GET /api/signed-in', session)).statusCode).toBe(200);
    }
    const old = { ...person('user'), checked: Date.now() - 25 * HOUR };
    expect((await send(app, 'GET /api/signed-in', old)).statusCode).toBe(401);
    // They are in again once it answers, so the demo may not take the place of that.
    expect((await send(app, 'POST /auth/demo', old)).statusCode).toBe(409);
    return fetch.mock.calls.length;
  };
  expect(await asks(503, 'server_error')).toBe(1);
  expect(await asks(401, 'invalid_client')).toBe(1);
  expect(await asks(400, 'something_else')).toBe(4);
});

test('a way back that is made up is refused, and is no fault of Keycloak', async () => {
  const app = await makeApp();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const iss = secrets.SIGN_IN_ISSUER;
  const extras = [{ iss, id_token: 'y' }, { iss, token: 'y' }, { iss: 'https://evil.example' }, {}];
  for (const extra of [...extras, { iss, error: 'access_denied' }]) {
    const start = await send(app, 'GET /auth/sign-in');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    const cookie = String(start.headers['set-cookie']).split(';')[0] ?? '';
    const query = new URLSearchParams({ code: 'x', state, ...extra } as Record<string, string>);
    const answer = await send(app, `GET /auth/callback?${query}`, undefined, { cookie });
    expect(answer.statusCode, JSON.stringify(extra)).toBe(400);
    expect(answer.body).toContain('Signing in did not work');
  }
  expect(fetch).not.toHaveBeenCalled();
});

test('the page to return to is always one of the project', () => {
  const at = (to: unknown) => pageHere(to, 'https://notes.vyoh.gg');
  expect(at('/list?a=1&b=2#n3')).toBe('/list?a=1&b=2#n3');
  expect(at('https://notes.vyoh.gg/list')).toBe('/list');
  expect(at('/.//evil.example')).toBe('/evil.example');
  for (const to of [
    ...['https://evil.example/', '//evil.example', '/\t/evil.example', '/\\evil.example'],
    ...['http://notes.vyoh.gg/', 'https://notes.vyoh.gg@evil.example/', 'javascript:alert(1)'],
    ...[
      '/auth/sign-in?to=/',
      '/x/../auth/sign-out',
      `/${'x'.repeat(500)}`,
      `/${'é'.repeat(499)}`,
      ['/a', '/b'],
      undefined,
    ],
  ]) {
    expect(at(to), String(to).slice(0, 40)).toBe('/');
  }
});

test('the way to Keycloak names the project, and remembers no more than a few', async () => {
  const app = await makeApp();
  const answer = await send(app, 'GET /auth/sign-in?to=/list');
  const to = new URL(String(answer.headers.location));
  expect(`${to.origin}${to.pathname}`).toBe(
    'https://id.vyoh.gg/realms/vyoh/protocol/openid-connect/auth',
  );
  expect(Object.fromEntries(to.searchParams)).toMatchObject({
    client_id: 'project-notes',
    redirect_uri: 'https://notes.vyoh.gg/auth/callback',
    code_challenge_method: 'S256',
  });
  expect(answer.headers['set-cookie']).toMatch(/^__Host-sign-in-\w+=\S+; .*HttpOnly; Secure/);

  const cookie = [1, 2, 3, 4, 5].map((nr) => `__Host-sign-in-${nr}=x`).join('; ');
  const longest = `/auth/sign-in?to=/${'x'.repeat(499)}`;
  const next = await send(app, `GET ${longest}`, undefined, { cookie });
  const lines = next.headers['set-cookie'] as string[];
  expect(lines.filter((line) => line.includes('Max-Age=0'))).toHaveLength(5);
  expect(JSON.stringify(next.headers).length).toBeLessThan(4_000);
});

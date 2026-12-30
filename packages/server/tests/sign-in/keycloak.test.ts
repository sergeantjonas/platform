import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readImage } from '../../../../images/lib/image.ts';
import { backAt, type Engine, fillIn, launch } from '../../../../keycloak/tests/browser.ts';
import { Front, passOn } from '../../../../keycloak/tests/front.ts';
import { Server } from '../../../../keycloak/tests/server.ts';
import { Admin } from '../../../../keycloak/tests/visitor.ts';
import { until } from '../postgres.ts';
import { startApp } from '../start-app.ts';
import { close, confirmedAgo, cookieIn, HOUR, newSecrets, open, SESSION } from './made-up.ts';

// The real sign-in: Keycloak, two small projects, and a browser that finds all of them at
// their addresses on the server. The tests go one after the other, because the last ones
// stop Keycloak.

const DAY = 24 * HOUR;
const NOTES = 'https://notes.vyoh.gg';
/** Of the page itself. */
const FROM_PAGE = { 'sec-fetch-site': 'same-origin' };

const keycloak = new Server(`sign-in-${randomUUID().slice(0, 8)}`);
const settings = new Admin(keycloak, 'settings');
const deployer = new Admin(keycloak, 'deployer');
const folder = mkdtempSync(join(tmpdir(), 'sign-in-test-'));

const secrets = { notes: newSecrets(), books: newSecrets() };
const key = secrets.notes.SIGN_IN_COOKIE_KEY;
type App = Awaited<ReturnType<typeof startApp>>;
let apps: Record<'notes' | 'books', App>;

const portOf = (app: App) => Number(new URL(app.address ?? '').port);
const front = new Front(keycloak, (asked, answer) => {
  const app = apps[asked.headers.host === 'books.vyoh.gg' ? 'books' : 'notes'];
  passOn(portOf(app), asked, answer);
});
let proxy: string;

/** A project as on the server, where it also finds Keycloak at its public address. */
const startProject = (name: keyof typeof secrets) =>
  startApp('sign-in/app.ts', {
    ...secrets[name],
    PROJECT: name,
    WEB_ROOT: join(folder, 'page'),
    NODE_ENV: 'production',
    NODE_USE_ENV_PROXY: '1',
    HTTPS_PROXY: proxy,
    NODE_EXTRA_CA_CERTS: join(folder, 'certificate.pem'),
  });

beforeAll(async () => {
  await build({
    root: join(import.meta.dirname, 'page'),
    configFile: false,
    logLevel: 'warn',
    build: { outDir: join(folder, 'page'), emptyOutDir: true },
  });
  const { tag } = readImage('keycloak');
  await keycloak.makeDatabase();
  await keycloak.start(tag);
  await keycloak.bringInSettings(tag);
  for (const [name, { SIGN_IN_SECRET }] of Object.entries(secrets)) {
    await deployer.change('POST', '/clients', {
      clientId: `project-${name}`,
      secret: SIGN_IN_SECRET,
      redirectUris: [`https://${name}.vyoh.gg/auth/callback`],
      fullScopeAllowed: false,
    });
  }
  await settings.makeAccount('jonas', 'chosen', ['owner']);
  await settings.makeAccount('ann', 'chosen');
  proxy = await front.open();
  writeFileSync(join(folder, 'certificate.pem'), front.certificate);
  const [notes, books] = await Promise.all([startProject('notes'), startProject('books')]);
  apps = { notes, books };
}, 240_000);
afterAll(async () => {
  front.close();
  rmSync(folder, { recursive: true });
  await keycloak.remove();
});

/** Asks a project, past the browser. Says how long that took, and what became of the session. */
async function ask(path: string, session?: string, { app = apps.notes, method = 'GET' } = {}) {
  const since = performance.now();
  const response = await fetch(`${app.address}${path}`, {
    method,
    headers: { ...FROM_PAGE, ...(session !== undefined && { cookie: `${SESSION}=${session}` }) },
  });
  const body = await response.json().catch(() => undefined);
  const seconds = (performance.now() - since) / 1_000;
  return { status: response.status, body, seconds, cookie: cookieIn(response.headers) };
}

const signInAt = async (page: Page, username: string, address = `${NOTES}/auth/sign-in`) => {
  await page.goto(address);
  await fillIn(page, { username, password: 'chosen' });
  await backAt(page, new URL(address).host.split('.')[0] ?? '');
};
const newContext = (browser: Browser) => browser.newContext({ ignoreHTTPSErrors: true });
const sessionIn = async (context: BrowserContext, address = NOTES): Promise<string> =>
  (await context.cookies(address)).find(({ name }) => name === SESSION)?.value ?? '';

describe.each<Engine>(['chrome', 'safari'])('in the engine of %s', (engine) => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  beforeAll(async () => {
    browser = await launch(engine, proxy);
    context = await newContext(browser);
    page = await context.newPage();
    return () => browser.close();
  });

  test('someone signs in, and is back on the page where they were', async () => {
    const to = '/list?a=1&b=2#n3';
    await signInAt(page, 'jonas', `${NOTES}/auth/sign-in?to=${encodeURIComponent(to)}`);
    expect(page.url()).toBe(`${NOTES}${to}`);
    const [{ id }] = await settings.get('/users?exact=true&username=jonas');
    const me = await page.evaluate(() => fetch('/auth/me').then((answer) => answer.json()));
    expect(me).toEqual({ user: { id, name: 'jonas Example', role: 'owner' } });

    const cookies = await context.cookies(NOTES);
    expect(cookies.map(({ name }) => name)).toEqual([SESSION]);
    expect(cookies[0]).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' });
    // A browser drops one of more than 4 kB.
    expect(cookies[0]?.value.length).toBeLessThan(2_000);
    console.log(`a session is ${cookies[0]?.value.length} bytes in ${engine}`);
  });

  test('no address to return to leaves the project', async () => {
    const addresses = {
      '/list?a=1%26b=2%23n3': '/list?a=1&b=2#n3',
      '/%09/evil.example': '/',
      '/%0A/evil.example': '/',
      '/%5Cevil.example': '/',
      '//evil.example': '/',
      'https://evil.example/': '/',
      '/..//evil.example': '/evil.example',
      'javascript:alert(1)': '/',
    };
    for (const [to, page_] of Object.entries(addresses)) {
      await page.goto(`${NOTES}/auth/sign-in?to=${to}`);
      expect(page.url(), to).toBe(`${NOTES}${page_}`);
    }
    expect(front.elsewhere).toEqual([]);
  });

  test('a page of another project cannot change anything with the session', async () => {
    const post = () =>
      page.evaluate(async (address) => {
        const options = { method: 'POST', mode: 'no-cors', credentials: 'include' } as const;
        await fetch(address, options);
      }, `${NOTES}/api/notes`);
    const statusOf = async (act: () => Promise<void>) => {
      const answered = page.waitForResponse(`${NOTES}/api/notes`);
      await act();
      return (await answered).status();
    };
    await page.goto(NOTES);
    expect(await statusOf(post)).toBe(200);
    await page.goto('https://books.vyoh.gg/');
    expect(await statusOf(post)).toBe(403);
  });
});

describe.each<Engine>(['chrome', 'safari'])('the page in the engine of %s', (engine) => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  beforeAll(async () => {
    browser = await launch(engine, proxy);
    context = await newContext(browser);
    page = await context.newPage();
    return () => browser.close();
  });
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const shows = (id: 'who' | 'said', text: string) =>
    page.locator(`#${id}`).getByText(text, { exact: true }).waitFor();
  const signIn = async () => {
    await page.goto(`${NOTES}/auth/sign-in?to=/`);
    await shows('who', 'ann Example, user');
  };

  test('someone comes back to the same place on it', async () => {
    await page.goto(`${NOTES}/list?a=1#n`);
    await shows('who', 'nobody');
    await page.getByText('Note 79').waitFor();
    await page.evaluate(() => window.scrollTo(0, 2_345));
    await click('Sign in');
    await fillIn(page, { username: 'ann', password: 'chosen' });
    await backAt(page, 'notes');
    await shows('who', 'ann Example, user');
    expect(page.url()).toBe(`${NOTES}/list?a=1#n`);
    const isBack = async () => Math.abs((await page.evaluate(() => scrollY)) - 2_345) <= 20;
    await until(isBack, 10);
    // Only once: the next visit begins at the top.
    await page.goto(`${NOTES}/`);
    await page.goto(`${NOTES}/list?a=1#n`);
    await page.getByText('Note 79').waitFor();
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  test('it hears that the session is gone, from an answer or when it comes to the front', async () => {
    await context.clearCookies({ name: SESSION });
    await click('Ask');
    await shows('said', 'Refused');
    await shows('who', 'nobody');

    await signIn();
    await context.clearCookies({ name: SESSION });
    await page.evaluate(() => {
      const now = Date.now();
      Date.now = () => now + 60_000;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await shows('who', 'nobody');
  });

  test('a first question without an answer is asked again', async () => {
    await signIn();
    await page.route('**/auth/me', (route) => route.abort(), { times: 1 });
    await page.reload();
    await shows('who', 'waiting');
    await shows('who', 'ann Example, user');
  });

  test('a server without sign-in is not asked again', async () => {
    let asked = 0;
    await page.route('**/auth/me', (route) => {
      asked += 1;
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    });
    await page.reload();
    await shows('who', 'nobody');
    expect(asked).toBe(1);
    await page.unroute('**/auth/me');
  });

  test('several answers that say no ask only once who is there', async () => {
    await signIn();
    await context.clearCookies({ name: SESSION });
    let refused = 0;
    let asked = 0;
    page.on('response', (answer) => {
      if (answer.status() === 401) refused += 1;
    });
    await page.route('**/auth/me', async (route) => {
      asked += 1;
      await until(async () => refused === 3);
      await route.continue();
    });
    await page.getByRole('button', { name: 'Ask' }).evaluate((button: HTMLElement) => {
      for (const _ of [1, 2, 3]) button.click();
    });
    await shows('who', 'nobody');
    expect(asked).toBe(1);
    await page.unroute('**/auth/me');
  });

  test('when only the answer to signing out is lost, the page still knows', async () => {
    await signIn();
    await page.route('**/auth/sign-out', async (route) => {
      await route.fetch();
      await route.abort();
    });
    await click('Sign out');
    await shows('said', 'Unreachable');
    await shows('who', 'nobody');
    await page.unroute('**/auth/sign-out');
  });

  test('someone signs out, and looks around as a demo', async () => {
    // The one before this ended the session at Keycloak too.
    await signInAt(page, 'ann', `${NOTES}/auth/sign-in?to=/`);
    await shows('who', 'ann Example, user');
    await click('Sign out');
    await shows('said', 'everywhere: true');
    await shows('who', 'nobody');
    await click('Look around');
    await shows('who', 'Demo, demo');
    await click('Ask');
    await shows('said', 'yes');
    await click('Sign out');
    await shows('who', 'nobody');
  });
});

/** Somebody who signed in just now, and has no browser any more. */
async function sessionOf(username: string, address = NOTES): Promise<string> {
  const browser = await launch('chrome', proxy);
  try {
    const context = await newContext(browser);
    await signInAt(await context.newPage(), username, `${address}/auth/sign-in`);
    return await sessionIn(context, address);
  } finally {
    await browser.close();
  }
}
const old = (session: string, ms = HOUR + 60_000) => confirmedAgo(key, session, ms);

describe('once an hour', () => {
  test('Keycloak confirms a session, which then lasts 30 days again', async () => {
    const session = await sessionOf('ann');
    // Nothing is asked before the hour is over.
    expect(await ask('/api/notes', session)).toMatchObject({ status: 200, cookie: undefined });
    const asked = Date.now();
    const { status, cookie } = await ask('/api/notes', old(session));
    expect(status).toBe(200);
    expect(cookie?.seconds).toBe(30 * 24 * 3_600);
    expect(open(key, cookie?.value ?? '')).toMatchObject({ user: { role: 'user' } });
    expect((open(key, cookie?.value ?? '') as { checked: number }).checked).toBeGreaterThanOrEqual(
      asked,
    );
    expect(await ask('/api/notes', cookie?.value)).toMatchObject({
      status: 200,
      cookie: undefined,
    });
  });

  test('several pages can ask with the same key, at once and later', async () => {
    const session = old(await sessionOf('ann'));
    const answers = await Promise.all([1, 2, 3, 4].map(() => ask('/api/notes', session)));
    answers.push(await ask('/api/notes', session));
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
  });

  test('a session that ended is over within the hour', async () => {
    const id = await settings.makeAccount('ended', 'chosen');
    const session = await sessionOf('ended');
    await settings.change('POST', `/users/${id}/logout`);
    expect((await ask('/api/notes', session)).status).toBe(200);
    expect(await ask('/api/notes', old(session))).toMatchObject({
      status: 401,
      cookie: { value: '', seconds: 0 },
    });
  });

  test('a role that was taken away is gone, and the person is still in', async () => {
    const id = await settings.makeAccount('former', 'chosen', ['owner']);
    const session = await sessionOf('former');
    expect((await ask('/api/owner', session)).status).toBe(200);
    const owner = await settings.get('/roles/owner');
    await settings.change('DELETE', `/users/${id}/role-mappings/realm`, [owner]);
    const { status, cookie } = await ask('/api/owner', old(session));
    expect(status).toBe(403);
    expect(await ask('/api/notes', cookie?.value)).toMatchObject({
      status: 200,
      body: { id, role: 'user' },
    });
  });

  test('an account that was removed or switched off is out', async () => {
    const removed = await settings.makeAccount('removed', 'chosen');
    const off = await settings.makeAccount('off', 'chosen');
    const sessions = [await sessionOf('removed'), await sessionOf('off')];
    await settings.change('DELETE', `/users/${removed}`);
    const account = await settings.get(`/users/${off}`);
    await settings.change('PUT', `/users/${off}`, { ...account, enabled: false });
    for (const session of sessions) {
      expect((await ask('/api/notes', old(session))).status).toBe(401);
      // There is nothing left to end, so no other project goes on.
      const { body } = await ask('/auth/sign-out', session, { method: 'POST' });
      expect(body).toEqual({ everywhere: true });
    }
  });

  test('a session made without the second secret is nobody, also with a real key', async () => {
    const session = open(key, await sessionOf('jonas'));
    const forged = close(secrets.notes.SIGN_IN_SECRET, session);
    expect((await ask('/api/owner', forged)).status).toBe(401);
    // Nor does the session of one project open another.
    expect((await ask('/api/owner', close(key, session), { app: apps.books })).status).toBe(401);
  });
});

test('signing out reaches Keycloak, and so the other projects', async () => {
  const browser = await launch('chrome', proxy);
  const context = await newContext(browser);
  const page = await context.newPage();
  await signInAt(page, 'ann');
  // Already signed in at Keycloak, so there is no page in between.
  await page.goto('https://books.vyoh.gg/auth/sign-in?to=/shelf');
  expect(page.url()).toBe('https://books.vyoh.gg/shelf');
  const inBooks = await sessionIn(context, 'https://books.vyoh.gg');
  const session = await sessionIn(context);
  await browser.close();

  const answer = await ask('/auth/sign-out', session, { method: 'POST' });
  expect(answer).toMatchObject({ body: { everywhere: true }, cookie: { value: '', seconds: 0 } });
  // It has ended already, which is as good.
  const again = await ask('/auth/sign-out', session, { method: 'POST' });
  expect(again.body).toEqual({ everywhere: true });
  const later = confirmedAgo(secrets.books.SIGN_IN_COOKIE_KEY, inBooks, HOUR + 60_000);
  expect((await ask('/api/notes', later, { app: apps.books })).status).toBe(401);
});

test('an answer that was still on its way does not undo signing out', async () => {
  const session = await sessionOf('ann');
  const held = ask('/api/held', old(session));
  await until(async () => apps.notes.log.some(({ msg }) => msg === 'held'));
  expect((await ask('/auth/sign-out', session, { method: 'POST' })).status).toBe(200);
  await ask('/api/let-go', undefined, { method: 'POST' });
  expect(await held).toMatchObject({ status: 200, cookie: undefined });
  // A copy of the cookie is worth nothing either.
  expect((await ask('/api/notes', session)).status).toBe(401);
});

describe('when Keycloak is away', () => {
  let session: string;
  beforeAll(async () => {
    session = await sessionOf('jonas');
  });

  test('for ten seconds, it depends on how old the session is', async () => {
    // Each finds out for itself. A project that knows already does not wait.
    const [hourOld, daysOld] = await Promise.all([startProject('notes'), startProject('notes')]);
    const twoDays = old(session, 2 * DAY);
    await keycloak.hang(async () => {
      const outage = wait(10_000);
      const fresh = await ask('/api/owner', session);
      expect(fresh).toMatchObject({ status: 200, cookie: undefined });
      expect(fresh.seconds).toBeLessThan(0.5);

      const first = await ask('/api/owner', old(session), { app: hourOld });
      expect(first).toMatchObject({ status: 200, cookie: undefined });
      expect(first.seconds).toBeGreaterThan(0.9);
      expect(first.seconds).toBeLessThan(2.5);
      const next = await ask('/api/owner', old(session), { app: hourOld });
      expect(next.status).toBe(200);
      expect(next.seconds).toBeLessThan(0.5);

      const older = await ask('/api/owner', twoDays, { app: daysOld });
      // The cookie stays.
      expect(older).toMatchObject({ status: 401, cookie: undefined });
      expect(older.seconds).toBeGreaterThan(2.9);
      expect(older.seconds).toBeLessThan(4.5);
      const after = await ask('/api/owner', twoDays, { app: daysOld });
      expect(after).toMatchObject({ status: 401, cookie: undefined });
      expect(after.seconds).toBeLessThan(0.5);
      expect((await ask('/auth/me', twoDays, { app: daysOld })).body).toEqual({ user: null });
      console.log(
        `without an answer: ${first.seconds.toFixed(2)} s after an hour, ${older.seconds.toFixed(2)} s after two days`,
      );
      await outage;
    });
    await until(async () => (await ask('/api/owner', twoDays, { app: daysOld })).status === 200);
    await until(
      async () => (await ask('/api/owner', old(session), { app: hourOld })).cookie !== undefined,
    );
    const said = daysOld.log.map(({ msg }) => msg).filter((msg) => msg.startsWith('Keycloak'));
    expect(said).toEqual(['Keycloak does not answer as it should', 'Keycloak answers again']);
  });

  test('a registration that is gone signs nobody out', async () => {
    const app = await startProject('notes');
    const { id, ...registration } = await settings.client('project-notes');
    await settings.change('PUT', `/clients/${id}`, { ...registration, id, secret: 'another one' });
    expect(await ask('/api/owner', old(session), { app })).toMatchObject({
      status: 200,
      cookie: undefined,
    });
    await settings.change('DELETE', `/clients/${id}`);
    const another = await startProject('notes');
    expect(await ask('/api/owner', old(session), { app: another })).toMatchObject({
      status: 200,
      cookie: undefined,
    });
    await settings.change('POST', '/clients', { ...registration, id });
  });

  test('someone on their way gets a page that says so, and the demo works', async () => {
    const browser = await launch('chrome', proxy);
    try {
      const inside = await (await newContext(browser)).newPage();
      await signInAt(inside, 'jonas');
      const page = await (await newContext(browser)).newPage();
      await page.goto(`${NOTES}/auth/sign-in?to=/list`);
      const start = new URL(page.url()).searchParams;
      await keycloak.kill();

      const back = new URL(start.get('redirect_uri') ?? '');
      const iss = secrets.notes.SIGN_IN_ISSUER;
      back.search = `${new URLSearchParams({ code: 'x', state: start.get('state') ?? '', iss })}`;
      expect((await page.goto(back.href))?.status()).toBe(503);
      await page.getByRole('heading', { name: 'Signing in does not work right now' }).waitFor();
      const again = page.getByRole('link', { name: 'Try again' });
      expect(await again.getAttribute('href')).toBe('/auth/sign-in?to=%2Flist');
      // The same address once more has nothing to go with.
      expect((await page.goto(back.href))?.status()).toBe(400);
      await page.getByRole('heading', { name: 'This sign-in is too old' }).waitFor();

      await page.goto(NOTES);
      const role = await page.evaluate(async () => {
        await fetch('/auth/demo', { method: 'POST' });
        const answer = await fetch('/api/notes');
        return (await answer.json()).role;
      });
      expect(role).toBe('demo');

      await inside.getByRole('button', { name: 'Sign out' }).click();
      await inside.getByText('everywhere: false').waitFor();
      await inside.getByText('nobody').waitFor();
      expect(await sessionIn(inside.context())).toBe('');
    } finally {
      await browser.close();
    }
  });
});

test('no secret and no way back is in a log', () => {
  const log = JSON.stringify(Object.values(apps).map((app) => app.log));
  expect(log).toContain('/auth/sign-in');
  const { SIGN_IN_SECRET, SIGN_IN_COOKIE_KEY } = secrets.notes;
  for (const secret of [SIGN_IN_SECRET, SIGN_IN_COOKIE_KEY, 'code=', 'eyJ']) {
    expect(log).not.toContain(secret);
  }
});

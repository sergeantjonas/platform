import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { readImage } from '../../images/lib/image.ts';
import { fillIn, launch, SIZES } from '../../keycloak/tests/browser.ts';
import { Front, passOn } from '../../keycloak/tests/front.ts';
import { Server } from '../../keycloak/tests/server.ts';
import { Admin } from '../../keycloak/tests/visitor.ts';
import { behind, Gate } from './gate.ts';
import { checkPage } from './look.ts';

// The gates as they are on the servers, with a real Keycloak and a real browser. The
// tests go one after the other, because the last ones stop Keycloak.

const REALM = '/realms/vyoh/protocol/openid-connect';
/** Longer than the time between two checks of `gate-argus`, which counts in whole seconds. */
const UNTIL_CHECK_MS = 3_500;
const keycloak = new Server('gate');
const settings = new Admin(keycloak, 'settings');

/** What the gates ask Keycloak. On the server it goes through nginx, which closes the rest. */
const asked = new Set<string>();
const between = createServer((request, answer) => {
  asked.add(request.url ?? '');
  passOn(keycloak.port, request, answer);
});
let gates: { vyoh: Gate; argus: Gate };
const front = new Front(
  keycloak,
  behind((host) => (host.startsWith('argus-') ? gates.argus : gates.vyoh)),
);
let browser: Browser;
let context: BrowserContext;
let page: Page;

const HERE = 'https://mine.vyoh.gg/a/page?with=more';
const THERE = 'https://argus-mine.vyoh.gg/';

beforeAll(async () => {
  await keycloak.makeDatabase();
  await keycloak.start(readImage('keycloak').tag);
  await keycloak.bringInSettings(readImage('keycloak').tag);
  await new Promise<void>((done) => between.listen(0, '0.0.0.0', done));
  const { port } = between.address() as AddressInfo;
  // The only difference with the server: a container finds this computer under another name.
  const reached = `http://host.docker.internal:${port}${REALM}`;
  const variables = {
    OAUTH2_PROXY_REDEEM_URL: `${reached}/token`,
    OAUTH2_PROXY_OIDC_JWKS_URL: `${reached}/certs`,
  };
  gates = {
    vyoh: new Gate('gate-vyoh', variables),
    // Every two seconds in the place of every hour.
    argus: new Gate('gate-argus', { ...variables, OAUTH2_PROXY_COOKIE_REFRESH: '2s' }),
  };
  const deployer = new Admin(keycloak, 'deployer');
  for (const [gate, address] of [
    [gates.vyoh, new URL(HERE).host],
    [gates.argus, new URL(THERE).host],
  ] as const) {
    await gate.start();
    await deployer.change('POST', '/clients', {
      clientId: gate.name,
      secret: gate.secret,
      redirectUris: [`https://${address}/oauth2/callback`],
      fullScopeAllowed: false,
      attributes: { 'pkce.code.challenge.method': 'S256' },
    });
  }
  browser = await launch('chrome', await front.open());
});
afterAll(async () => {
  await browser?.close();
  front.close();
  between.close();
  between.closeAllConnections();
  await Promise.all(Object.values(gates ?? {}).map((gate) => gate.remove()));
  await keycloak.remove();
});

/** Somebody else's browser. */
async function newVisitor(): Promise<void> {
  await context?.close();
  context = await browser.newContext({ ...SIZES.desktop, ignoreHTTPSErrors: true });
  page = await context.newPage();
}
async function signIn(username: string, address: string): Promise<void> {
  await page.goto(address);
  await fillIn(page, { username, password: 'chosen' });
}
const isOpen = () => page.getByRole('heading', { name: 'A project' }).waitFor();
const atKeycloak = () => page.waitForURL((url) => url.host === 'id.vyoh.gg');
const sessionsOf = async (address: string) =>
  (await context.cookies(address)).filter((one) => /^__Host-gate(_\d)?$/.test(one.name));

test('the owner comes back to the same page, and the other server opens too', async () => {
  await settings.makeAccount('jonas', 'chosen', ['owner']);
  await newVisitor();
  await signIn('jonas', HERE);
  await isOpen();
  expect(page.url()).toBe(HERE);
  // nginx can pass on one new cookie, and over 4 kB the gate cuts it in two.
  const sessions = await sessionsOf(HERE);
  expect(sessions.map((one) => one.name)).toEqual(['__Host-gate']);
  expect(sessions[0]).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax' });
  expect(sessions[0]?.value.length).toBeLessThan(3_900);
  await page.goto(THERE);
  await isOpen();
  expect([...asked].sort()).toEqual([`${REALM}/certs`, `${REALM}/token`]);
});

test('a session of one server opens nothing on the other', async () => {
  const [session] = await sessionsOf(HERE);
  const headers = { Cookie: `__Host-gate=${session?.value}` };
  expect(await gates.vyoh.lets(headers)).toBe(202);
  expect(await gates.argus.lets(headers)).toBe(401);
});

test('somebody who is not the owner gets a 403, and can use another account', async () => {
  await settings.makeAccount('ann', 'chosen');
  await newVisitor();
  const refused = page.waitForResponse((answer) => answer.url().includes('/oauth2/callback'));
  await signIn('ann', HERE);
  expect((await refused).status()).toBe(403);
  await checkPage(page, 'Only for the owner', 'light');
  expect(await sessionsOf(HERE)).toEqual([]);

  await page.getByRole('link', { name: 'Sign out of that account' }).click();
  await page.locator('#kc-logout').click();
  await page.getByRole('heading', { name: 'You are signed out' }).waitFor();
  await signIn('jonas', HERE);
  await isOpen();
});

test('the check at Keycloak keeps a session, and ends it when Keycloak says no', async () => {
  const [{ id }] = await settings.get('/users?exact=true&username=jonas');
  await newVisitor();
  await signIn('jonas', THERE);
  await isOpen();
  const before = await sessionsOf(THERE);
  await wait(UNTIL_CHECK_MS);
  await page.goto(THERE);
  await isOpen();
  const after = await sessionsOf(THERE);
  expect(after).toHaveLength(1);
  expect(after[0]?.value).not.toBe(before[0]?.value);

  await settings.change('POST', `/users/${id}/logout`);
  await wait(UNTIL_CHECK_MS);
  await page.goto(THERE);
  await atKeycloak();
});

test('a role that was taken away ends it too', async () => {
  const id = await settings.makeAccount('former', 'chosen', ['owner']);
  await newVisitor();
  await signIn('former', THERE);
  await isOpen();
  const owner = await settings.get('/roles/owner');
  await settings.change('DELETE', `/users/${id}/role-mappings/realm`, [owner]);
  await wait(UNTIL_CHECK_MS);
  await page.goto(THERE);
  await page.getByRole('heading', { name: 'Only for the owner' }).waitFor();
});

test('when Keycloak hangs, a check does too, and nobody else waits for it', async () => {
  await newVisitor();
  await signIn('jonas', THERE);
  await isOpen();
  const [session] = await sessionsOf(THERE);
  await wait(UNTIL_CHECK_MS);
  await keycloak.hang(async () => {
    const asking = gates.argus.lets({ Cookie: `__Host-gate=${session?.value}` });
    // So nginx has to stop waiting by itself.
    expect(await Promise.race([asking, wait(5_000, 'no answer')])).toBe('no answer');
    const form = await fetch(`http://127.0.0.1:${gates.argus.port}/oauth2/sign_in`);
    expect(form.status).toBe(200);
  });
});

test('without Keycloak a session ends when its token does', async () => {
  await settings.changeRealm({ accessTokenLifespan: 15 });
  await newVisitor();
  await signIn('jonas', THERE);
  await isOpen();
  await keycloak.kill();
  await wait(UNTIL_CHECK_MS);
  await page.goto(THERE);
  await isOpen();
  await wait(13_000);
  await page.goto(THERE);
  // To the sign-in, which is away too.
  await atKeycloak();
  await keycloak.startAgain();
});

test('without Keycloak the emergency password opens it, also after a restart', async () => {
  await newVisitor();
  // Somebody who was on their way when it went away.
  await page.goto(HERE);
  const start = new URL(page.url()).searchParams;
  await keycloak.kill();
  const back = new URL(start.get('redirect_uri') ?? '');
  back.search = `${new URLSearchParams({ code: 'x', state: start.get('state') ?? '' })}`;
  await page.goto(back.href);
  await checkPage(page, 'Signing in did not work', 'light');
  await page.getByRole('link', { name: 'use the emergency password' }).click();

  await gates.vyoh.restart();
  await page.getByLabel('Emergency password').fill(gates.vyoh.password);
  await page.getByRole('button').click();
  await isOpen();
});

test('with that password somebody is in until the next check', async () => {
  await page.goto('https://argus-mine.vyoh.gg/oauth2/sign_in?rd=/');
  await page.getByLabel('Emergency password').fill(gates.vyoh.password);
  await page.getByRole('button').click();
  await page.getByText('That is not the password.').waitFor();
  await page.getByLabel('Emergency password').fill(gates.argus.password);
  await page.getByRole('button').click();
  await isOpen();
  const [session] = await sessionsOf(THERE);
  const headers = { Cookie: `__Host-gate=${session?.value}` };
  await wait(UNTIL_CHECK_MS);
  expect(await gates.argus.lets(headers)).toBe(401);
});

test('no secret is in a log', async () => {
  const secrets = Object.values(gates).flatMap((gate) => [gate.secret, gate.password]);
  for (const gate of Object.values(gates)) {
    const log = await gate.log();
    expect(log).toContain('Authenticated via');
    for (const secret of [...secrets, 'code=']) expect(log).not.toContain(secret);
  }
});

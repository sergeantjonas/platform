import { afterAll, beforeAll, expect, inject, onTestFinished, test } from 'vitest';
import { readImage } from '../../images/lib/image.ts';
import { addDevice, backAt, fillIn, launch, ready, signInAt, tokensAt } from './browser.ts';
import { Front } from './front.ts';
import { Server } from './server.ts';
import { Admin, PROJECT, Visitor } from './visitor.ts';

const { tag } = readImage('keycloak');
const previous = inject('previous');
const server = new Server('update');
const front = new Front(server);
let update = 0;

beforeAll(async () => {
  await server.makeDatabase();
  await server.start(previous.tag);
  await server.bringInSettings(previous.tag);
});
afterAll(async () => {
  front.close();
  console.log(`From ${previous.keycloak}: updated in ${update.toFixed(1)} s`);
  await server.remove();
});

test('an account of the previous version still signs in, also with its passkey', async () => {
  const id = await new Admin(server, 'settings').makeAccount('jonas', 'a password', ['owner']);
  await new Admin(server, 'deployer').change('POST', '/clients', PROJECT);
  const visitor = new Visitor(server);
  const before = await visitor.signIn('jonas', 'a password');
  expect(before.access).toMatchObject({ sub: id, realm_access: { roles: ['owner'] } });

  await new Admin(server, 'settings').makeNewAccount('ann', 'made for ann');
  const browser = await launch('chrome', await front.open());
  onTestFinished(() => browser.close());
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  await addDevice(page);
  await page.goto(signInAt('hello'));
  await fillIn(page, { username: 'ann', password: 'made for ann' });
  await fillIn(page, { 'password-new': 'chosen', 'password-confirm': 'chosen' });
  await ready(page, '#registerWebAuthn');
  await page.locator('#registerWebAuthn').click();
  await backAt(page, 'hello');
  const ann = await tokensAt(server, page);

  update = await server.start(tag);
  await server.bringInSettings(tag);

  const after = await new Visitor(server).signIn('jonas', 'a password');
  expect(after.access).toMatchObject({ sub: id, realm_access: { roles: ['owner'] } });
  // A project keeps the public key for a while, so another one would close it.
  expect(after.signedBy).toBe(before.signedBy);
  // Who was signed in needs no password.
  const again = await visitor.exchange(await visitor.goToProject());
  expect(again.access.sub).toBe(id);
  // And a passkey needs nothing typed.
  await page.context().clearCookies();
  await page.goto(signInAt('hello'));
  await backAt(page, 'hello');
  expect((await tokensAt(server, page)).access.sub).toBe(ann.access.sub);
});

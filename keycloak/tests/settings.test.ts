import { afterAll, beforeAll, expect, test } from 'vitest';
import { docker } from '../../deployer/src/docker.ts';
import { readImage } from '../../images/lib/image.ts';
import { ADDRESS, Server } from './server.ts';
import { Admin, askForTokens, PROJECT, Visitor } from './visitor.ts';

const { tag } = readImage('keycloak');
const server = new Server('settings');
const settings = new Admin(server, 'settings');
const deployer = new Admin(server, 'deployer');
/** The test for a new secret replaces one of them. */
const firstSecrets = { ...server.secrets };
const seconds: Record<string, number> = {};
let memory = 0;

beforeAll(async () => {
  await server.makeDatabase();
  seconds['first start'] = await server.start(tag);
  await server.bringInSettings(tag);
});
afterAll(async () => {
  const times = Object.entries(seconds).map(([what, took]) => `${what} ${took.toFixed(1)} s`);
  console.log(`Keycloak: ${times.join(', ')}, with ${memory} MB before that`);
  await server.remove();
});

test('an empty Keycloak gets the realm, at its public address', async () => {
  const details = await server.request('/realms/vyoh/.well-known/openid-configuration');
  expect(await details.json()).toMatchObject({ issuer: `${ADDRESS}/realms/vyoh` });
});

test('the deployer registers a project, and can read no account and no role', async () => {
  await deployer.change('POST', '/clients', PROJECT);
  expect((await deployer.request('GET', '/users')).status).toBe(403);
  expect((await deployer.request('GET', '/roles')).status).toBe(403);
});

test('a token says who is the owner, and nothing about the admin page', async () => {
  const id = await settings.makeAccount('jonas', 'a password of jonas', ['owner']);
  const realmManagement = await settings.client('realm-management');
  const role = await settings.get(`/clients/${realmManagement.id}/roles/realm-admin`);
  await settings.change('POST', `/users/${id}/role-mappings/clients/${realmManagement.id}`, [role]);
  await settings.makeAccount('ann', 'a password of ann');

  const owner = await new Visitor(server).signIn('jonas', 'a password of jonas');
  expect(owner.access).toMatchObject({ sub: id, realm_access: { roles: ['owner'] } });
  expect(owner.access).not.toHaveProperty('resource_access');
  const other = await new Visitor(server).signIn('ann', 'a password of ann');
  expect(other.access).not.toHaveProperty('realm_access');
});

test('the sign-in page asks for a passkey of id.vyoh.gg, and lets nobody register', async () => {
  const page = await (await new Visitor(server).goToProject()).text();
  expect(page).toMatch(/rpId\s*:\s*['"]id\.vyoh\.gg['"]/);
  expect(page).not.toContain('/registration');
  expect((await offerPassword()).status).toBe(400);
});

/** Without the sign-in page, where a second factor would not count. */
const offerPassword = () =>
  askForTokens(server, 'vyoh', {
    ...{ grant_type: 'password', client_id: 'admin-cli' },
    ...{ username: 'ann', password: 'a password of ann' },
  });

test('two wrong passwords within a second lock the password', async () => {
  await settings.makeAccount('eve', 'a password of eve');
  const visitor = new Visitor(server);
  let page = await visitor.goToProject();
  // More than two, for a machine that is too slow for two within a second.
  for (const password of ['1', '2', '3', '4', '5', 'a password of eve'])
    page = await visitor.fillIn(page, { username: 'eve', password });
  expect(await page.text()).toContain('Invalid username or password');
});

test('the next run puts right what was changed by hand, and leaves the projects alone', async () => {
  const before = await settings.get('');
  const deployerBefore = await settings.client('deployer');
  await settings.changeRealm({
    registrationAllowed: true,
    ssoSessionMaxLifespanRememberMe: 60,
    permanentLockout: true,
    webAuthnPolicyPasswordlessRpId: 'vyoh.gg',
  });
  const cli = await settings.client('admin-cli');
  await settings.change('PUT', `/clients/${cli.id}`, { ...cli, directAccessGrantsEnabled: true });
  expect((await offerPassword()).status).toBe(200);
  const [{ id: account }] = await settings.get('/users?username=service-account-deployer');
  const { id: management } = await settings.client('realm-management');
  const role = await settings.get(`/clients/${management}/roles/realm-admin`);
  const rights = `/users/${account}/role-mappings/clients/${management}`;
  await settings.change('POST', rights, [role]);

  // A new secret goes in the same way.
  server.secrets.deployer = 'another-secret-of-this-test';
  await server.bringInSettings(tag);

  expect(await settings.get('')).toEqual(before);
  expect((await offerPassword()).status).toBe(400);
  expect(await settings.get(rights)).toMatchObject([{ name: 'manage-clients' }]);
  expect(await settings.client('deployer')).toEqual({
    ...deployerBefore,
    secret: server.secrets.deployer,
  });
  expect(await deployer.client(PROJECT.clientId)).toMatchObject(PROJECT);
});

test('after it was killed it answers within 20 seconds, and who was signed in still is', async () => {
  const visitor = new Visitor(server);
  const { access } = await visitor.signIn('jonas', 'a password of jonas');
  memory = await server.memory();
  seconds['after a kill'] = await server.killAndStart();
  expect(seconds['after a kill']).toBeLessThan(20);
  const again = await visitor.exchange(await visitor.goToProject());
  expect(again.access.sub).toBe(access.sub);
});

test('without its secrets nothing starts, and none of them is in a log', async () => {
  await expect(docker(['run', '--rm', '--name', 'keycloak-test-no-secret', tag])).rejects.toThrow(
    'admin client secret',
  );
  await expect(server.bringInSettings(tag, { deployer: '' })).rejects.toThrow('DEPLOYER_SECRET');
  await expect(server.bringInSettings(tag, { settings: '' })).rejects.toThrow('CLIENTSECRET');
  const log = await server.log();
  expect(log).toContain('KC-SERVICES0050');
  expect(log).toContain('keycloak-config-cli ran in');
  for (const secrets of [firstSecrets, server.secrets])
    for (const secret of Object.values(secrets)) expect(log).not.toContain(secret);
});

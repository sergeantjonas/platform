import { afterAll, beforeAll, expect, inject, test } from 'vitest';
import { readImage } from '../scripts/lib/image.ts';
import { Server } from './server.ts';
import { Admin, PROJECT, Visitor } from './visitor.ts';

const { tag } = readImage();
const previous = inject('previous');
const server = new Server('update');
let update = 0;

beforeAll(async () => {
  await server.makeDatabase();
  await server.start(previous.tag);
  await server.bringInSettings(previous.tag);
});
afterAll(async () => {
  console.log(`From ${previous.keycloak}: updated in ${update.toFixed(1)} s`);
  await server.remove();
});

test('an account of the previous version still signs in, with the same id', async () => {
  const id = await new Admin(server, 'settings').makeAccount('jonas', 'a password', ['owner']);
  await new Admin(server, 'deployer').change('POST', '/clients', PROJECT);
  const visitor = new Visitor(server);
  const before = await visitor.signIn('jonas', 'a password');
  expect(before.access).toMatchObject({ sub: id, realm_access: { roles: ['owner'] } });

  update = await server.start(tag);
  await server.bringInSettings(tag);

  const after = await new Visitor(server).signIn('jonas', 'a password');
  expect(after.access).toMatchObject({ sub: id, realm_access: { roles: ['owner'] } });
  // A project keeps the public key for a while, so another one would close it.
  expect(after.signedBy).toBe(before.signedBy);
  // Who was signed in needs no password.
  const again = await visitor.exchange(await visitor.goToProject());
  expect(again.access.sub).toBe(id);
});

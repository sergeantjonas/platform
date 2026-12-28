import { type AppOptions, createServer, type Server } from '@vyoh/server';
import { afterEach, expect, test } from 'vitest';
import { startApp } from './start-app.ts';

let app: Server | undefined;
afterEach(() => app?.close());

/** Asks as nginx does, from its own address, with these headers. */
async function askAsNginx(headers: Record<string, string>, options: AppOptions = {}) {
  app = createServer({
    name: 'test',
    logger: false,
    toJsonSchema: (schema) => schema,
    ...options,
  });
  app.register(async (api: Server) => {
    api.get('/who', async ({ ip, host, protocol }) => ({ ip, host, protocol }));
  });
  const response = await app.inject({ url: '/who', remoteAddress: '172.18.0.1', headers });
  return response.json();
}

test('the address of a visitor is the one that nginx saw', async () => {
  // nginx adds it to the end of what the visitor sent.
  const seen = await askAsNginx({ 'x-forwarded-for': '192.0.2.1, 198.51.100.7' });

  expect(seen.ip).toBe('198.51.100.7');
});

test('without nginx it is the one that the server sees', async () => {
  expect((await askAsNginx({})).ip).toBe('172.18.0.1');
});

test('a visitor cannot say which site was asked for', async () => {
  let first: string | undefined;
  const seen = await askAsNginx(
    {
      host: 'hello.vyoh.gg',
      'x-forwarded-host': 'example.com', // nginx passes it on as it came
      'x-forwarded-proto': 'https', // and writes this one itself
    },
    {
      // The earliest hook that can be added from outside.
      beforeRoutes: (early) =>
        early.addHook('onRequest', async ({ host }) => {
          first = host;
        }),
    },
  );

  expect(seen).toMatchObject({ host: 'hello.vyoh.gg', protocol: 'https' });
  expect(first).toBe('hello.vyoh.gg');
});

test('the log says what was asked, and not by whom', async () => {
  const { address, log, stop } = await startApp();
  const headers = { 'x-forwarded-for': '198.51.100.7', 'x-forwarded-host': 'example.com' };
  await fetch(`${address}/slow`, { headers });
  await stop();

  const asked = log.find(({ msg }) => msg === 'incoming request');
  expect(asked?.req).toEqual({
    method: 'GET',
    url: '/slow',
    host: address?.replace('http://', ''),
  });
  expect(JSON.stringify(log)).not.toContain('198.51.100.7');
});

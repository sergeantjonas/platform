// For the functions that run in a page.
/// <reference lib="dom" />

import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, firefox, webkit } from '@playwright/test';
import { createServer, type Server } from '@vyoh/server';
import { ask } from '@vyoh/server/page';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as z from 'zod/mini';

const METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;
const HTML = 'text/html; charset=utf-8';

/** What each request with a name was answered. */
const answered: string[] = [];
const app = createServer({ name: 'test', logger: false, toJsonSchema: (schema) => schema });
app.register(async (api: Server) => {
  api.addContentTypeParser('*', async () => null);
  const handler = async () => ({});
  api.route({ method: ['GET', 'HEAD', 'OPTIONS', ...METHODS], url: '/api/thing', handler });
  // The same without the check, which shows that a browser does send it.
  api.post('/api/open', { config: { fromOtherSites: 'for this test' } }, handler);
  api.addHook('onResponse', async ({ query, url }, { statusCode }) => {
    const { from } = query as { from?: string };
    if (from) answered.push(`${from} ${url.split('?')[0]} ${statusCode}`);
  });
  api.get('/page', async (_request, reply) => reply.type(HTML).send('<!doctype html>'));
});

afterAll(() => app.close());

describe('by its headers', () => {
  const HOST = 'hello.vyoh.gg';
  /** As it comes from nginx, which writes the host and the protocol. */
  const send = async (
    headers: Record<string, string>,
    method: string = 'POST',
    url = '/api/thing',
  ) =>
    (
      await app.inject({
        method: method as 'POST',
        url,
        remoteAddress: '172.18.0.1',
        headers: { host: HOST, 'x-forwarded-proto': 'https', ...headers },
      })
    ).statusCode;

  test('a change from another site is refused, whatever its method', async () => {
    for (const site of ['cross-site', 'same-site', 'none']) {
      for (const method of METHODS) {
        expect(await send({ 'sec-fetch-site': site, origin: `https://${HOST}` }, method)).toBe(403);
      }
      expect(await send({ 'sec-fetch-site': site }, 'GET')).toBe(200);
      expect(await send({ 'sec-fetch-site': site }, 'HEAD')).toBe(200);
      expect(await send({ 'sec-fetch-site': site }, 'OPTIONS')).toBe(200);
    }
    expect(await send({ 'sec-fetch-site': 'cross-site' }, 'POST', '/api/missing')).toBe(403);
    expect(await send({ 'sec-fetch-site': 'cross-site' }, 'POST', '/api/open')).toBe(200);
  });

  test('a browser that only says its origin is held to that', async () => {
    expect(await send({ origin: `https://${HOST}` })).toBe(200);
    const others = ['null', 'https://vyoh.gg', `http://${HOST}`, `https://${HOST}:8443`, ''];
    for (const origin of others) expect(await send({ origin })).toBe(403);
    // nginx passes this one on as the visitor typed it.
    const typed = { origin: 'https://example.com', 'x-forwarded-host': 'example.com' };
    expect(await send(typed)).toBe(403);
  });

  // Checked by `tsc -p tests` and not by running it.
  test('a route needs a reason, and not only a yes', () => {
    const plugin = async (api: Server) => {
      // @ts-expect-error: this says nothing about why.
      api.post('/yes', { config: { fromOtherSites: true } }, async () => ({}));
    };
    expect(plugin).toBeTypeOf('function');
  });

  test('the page itself and a program get through', async () => {
    expect(await send({ 'sec-fetch-site': 'same-origin', origin: `https://${HOST}` })).toBe(200);
    for (const method of METHODS) expect(await send({}, method)).toBe(200);
    expect(await send({ authorization: 'Bearer key' })).toBe(200);
  });

  test('the page hears that it was refused', async () => {
    const address = await listening;
    const headers = { origin: 'https://example.com' };
    const options = { method: 'POST', headers };
    await expect(ask(`${address}/api/thing`, z.any(), options)).rejects.toMatchObject({
      status: 403,
      message: 'This change was sent by a page of another site.',
    });
  });
});

let listening: Promise<string>;
const elsewhere = createHttpServer((_request, response) => {
  response.setHeader('content-type', HTML).end('<!doctype html>');
});
let other: string;
beforeAll(async () => {
  listening = app.listen({ host: '127.0.0.1', port: 0 });
  await listening;
  await new Promise<void>((resolve) => elsewhere.listen(0, '127.0.0.1', resolve));
  // Another name for the same machine, so another site.
  other = `http://localhost:${(elsewhere.address() as AddressInfo).port}`;
});
afterAll(() => {
  elsewhere.close();
});

// Runs in the page. Without a body or as a form, a browser sends it without asking first.
async function attack({ to, from }: { to: string; from: string }) {
  for (const path of ['/api/thing', '/api/open']) {
    const address = (how: string) => `${to}${path}?from=${from}-${how}`;
    await fetch(address('fetch'), { method: 'POST', mode: 'no-cors' }).catch(() => {});
    const frame = document.createElement('iframe');
    frame.name = path;
    const form = document.createElement('form');
    Object.assign(form, { method: 'post', target: path, action: address('form') });
    document.body.append(frame, form);
    form.submit();
  }
}

test.concurrent.for(Object.entries({ chromium, firefox, webkit }))(
  'in %s, another site and a sandbox are refused, and the page itself is not',
  async ([name, engine], { expect }) => {
    const address = await listening;
    const browser = await engine.launch();
    /** Waits until the server has answered so many, because a page that leaves takes them back. */
    const answers = async (from: string, count: number) => {
      const mine = () => answered.filter((line) => line.startsWith(`${name}-${from}`)).toSorted();
      await expect.poll(() => mine().length, { timeout: 10_000 }).toBe(count);
      return mine();
    };
    const attacked = (from: string) =>
      ['fetch', 'form'].flatMap((how) => [
        `${name}-${from}-${how} /api/open 200`,
        `${name}-${from}-${how} /api/thing 403`,
      ]);
    try {
      const page = await browser.newPage();
      await page.goto(other);
      await page.evaluate(attack, { to: address, from: `${name}-site` });
      expect(await answers('site', 4)).toEqual(attacked('site'));

      await page.goto(`${address}/page`);
      const code = `(${attack})(${JSON.stringify({ to: address, from: `${name}-sandbox` })})`;
      await page.evaluate((code) => {
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts allow-forms');
        frame.srcdoc = `<body><script>${code}</script>`;
        document.body.append(frame);
      }, code);
      expect(await answers('sandbox', 4)).toEqual(attacked('sandbox'));

      await page.evaluate(async (from) => {
        const address = `/api/thing?from=${from}`;
        await fetch(address, { method: 'POST' });
        const headers = { 'content-type': 'application/json' };
        await fetch(address, { method: 'PUT', body: '{}', headers });
        await fetch(address, { method: 'DELETE' });
        navigator.sendBeacon(address, new Blob(['{}'], { type: 'application/json' }));
      }, `${name}-itself`);
      const itself = `${name}-itself /api/thing 200`;
      expect(await answers('itself', 4)).toEqual([itself, itself, itself, itself]);
    } finally {
      await browser.close();
    }
  },
);

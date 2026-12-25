import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, gzipSync } from 'node:zlib';
import { createServer } from '@vyoh/server';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';

const PAGE = '<!doctype html><title>The page</title>';
const SCRIPT = 'console.log("the script")';
const FILES = { 'index.html': PAGE, 'favicon.svg': '<svg/>', 'assets/index-B2x9.js': SCRIPT };

const webRoot = mkdtempSync(join(tmpdir(), 'vyoh-server-'));
const build = (root: string) =>
  createServer({
    name: 'test',
    logger: false,
    webRoot: root,
    toJsonSchema: (schema) => schema,
  });
const app = build(webRoot);

beforeAll(async () => {
  for (const [name, text] of Object.entries(FILES)) {
    const file = join(webRoot, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    writeFileSync(`${file}.br`, brotliCompressSync(text));
    writeFileSync(`${file}.gz`, gzipSync(text));
  }
  await app.ready();
});
afterAll(async () => {
  await app.close();
  rmSync(webRoot, { recursive: true });
});
afterEach(() => vi.unstubAllEnvs());

const ask = (url: string, encoding?: string) =>
  app.inject({ url, headers: encoding === undefined ? {} : { 'accept-encoding': encoding } });

test.each(['/', '/favicon.svg', '/assets/index-B2x9.js'])('%s is sent compressed', async (url) => {
  const brotli = await ask(url, 'gzip, deflate, br');
  expect(brotli.headers['content-encoding']).toBe('br');
  expect(brotli.headers.vary).toContain('accept-encoding');

  const gzip = await ask(url, 'gzip');
  expect(gzip.headers['content-encoding']).toBe('gzip');

  const plain = await ask(url);
  expect(plain.statusCode).toBe(200);
  expect(plain.headers['content-encoding']).toBeUndefined();
  expect(brotliDecompressSync(brotli.rawPayload).toString()).toBe(plain.body);
});

test('a file with a hash in its name is kept for a year, and the rest is checked again', async () => {
  const script = await ask('/assets/index-B2x9.js');
  expect(script.headers['cache-control']).toBe('public, max-age=31536000, immutable');

  for (const url of ['/', '/favicon.svg', '/some/page']) {
    const { headers } = await ask(url);
    expect(headers['cache-control']).toBe('no-cache');
    const again = await app.inject({ url, headers: { 'if-none-match': `${headers.etag}` } });
    expect(again.statusCode).toBe(304);
  }
});

test.each(['/some/page', '/assets', '/v1.2/page', '/?file=a.js'])(
  '%s gets the page',
  async (url) => {
    const response = await ask(url);

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toBe(PAGE);
  },
);

test.each(['/assets/index-Old1.js', '/missing.txt', '/some/page.html'])(
  '%s is a 404 and not the page',
  async (url) => {
    const response = await ask(url);

    expect(response.statusCode).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-type']).toContain('text/plain');
  },
);

test.each(['/api', '/api/nothing-here', '/api/some/file.js'])(
  '%s is a 404 as JSON',
  async (url) => {
    const response = await ask(url);

    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.json()).toEqual({
      statusCode: 404,
      error: 'Not Found',
      message: `Route GET:${url} not found`,
    });
  },
);

test('only a GET gets the page', async () => {
  const response = await app.inject({ method: 'POST', url: '/some/page' });

  expect(response.statusCode).toBe(404);
});

test('without its page, the start fails in production and only warns elsewhere', async () => {
  const missing = join(webRoot, 'not-built');

  const elsewhere = build(missing);
  expect((await elsewhere.inject('/health')).statusCode).toBe(200);
  expect((await elsewhere.inject('/')).statusCode).toBe(404);

  vi.stubEnv('NODE_ENV', 'production');
  await expect(build(missing).ready()).rejects.toThrow('The built page is missing');
});

// For the functions that run in a page.
/// <reference lib="dom" />

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, chromium, firefox, type Page, webkit } from '@playwright/test';
import { createServer, type Server } from '@vyoh/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

declare global {
  interface Window {
    pass: (ms: number) => void;
    /** How many answers the page still waits for. */
    waiting: number;
    shown: number;
    closeMessage: () => void;
    ask: () => Promise<unknown>;
  }
}

const SCRIPT = `
  import { ask, onNewVersion } from './index.js';
  const any = { '~standard': { validate: (value) => ({ value }) } };
  const { fetch } = window;
  window.waiting = 0;
  window.fetch = (...asked) => {
    window.waiting += 1;
    return fetch(...asked).finally(() => { window.waiting -= 1; });
  };
  window.shown = 0;
  window.ask = () => ask('/api/thing', any).catch((error) => error.name);
`;
const TELLS = `
  onNewVersion((gone) => {
    window.shown += 1;
    window.closeMessage = gone;
  });
`;
/**
 * In the page, `pass()` moves the time. The clock of Playwright also replaces `performance`,
 * and that one has forgotten how the page was loaded.
 */
function addClock(): void {
  const { setTimeout, clearTimeout } = window;
  const now = Date.now.bind(Date);
  const long = new Map<number, { at: number; run: () => void }>();
  let passed = 0;
  let last = 0;
  Date.now = () => now() + passed;
  Object.assign(window, {
    setTimeout: (run: () => void, ms = 0) => {
      if (ms < 60_000) return setTimeout(run, ms);
      last -= 1;
      long.set(last, { at: passed + ms, run });
      return last;
    },
    clearTimeout: (id?: number) => {
      if (!long.delete(id ?? 0)) clearTimeout(id);
    },
    pass: (ms: number) => {
      passed += ms;
      for (const [id, { at, run }] of long) {
        if (at <= passed && long.delete(id)) run();
      }
    },
  });
}

const folder = mkdtempSync(join(tmpdir(), 'vyoh-version-'));
const apps = new Map<string, Server>();

/** A server with a built page of its own, as its image has it. */
async function build(name: string, commit?: string): Promise<Server> {
  const webRoot = join(folder, name);
  mkdirSync(join(webRoot, 'assets'), { recursive: true });
  cpSync(join(import.meta.dirname, '../dist/page'), join(webRoot, 'assets'), { recursive: true });
  writeFileSync(join(webRoot, 'assets/app.js'), name === 'silent' ? SCRIPT : SCRIPT + TELLS);
  const page = name.split('-')[0];
  writeFileSync(
    join(webRoot, 'index.html'),
    // With an icon in it, because Firefox otherwise asks for one at a moment of its own.
    `<!doctype html><title>${page}</title><link rel="icon" href="data:," /><script type="module" src="/assets/app.js"></script>`,
  );
  vi.stubEnv('COMMIT', commit);
  const app = createServer({
    name: 'test',
    logger: false,
    webRoot,
    toJsonSchema: (schema) => schema,
  });
  app.register(async (api: Server) => {
    api.get('/api/thing', async () => ({ name }));
  });
  await app.ready();
  vi.unstubAllEnvs();
  return app;
}

/** What answers at the address now. */
let live = 'one';
/** As the gate does once a session has ended. The health check goes past it. */
let isSignedOut = false;
let asked: string[] = [];
const front = createHttpServer((request, response) => {
  asked.push(request.url ?? '');
  if (isSignedOut && request.url !== '/health') {
    response.writeHead(302, { location: 'http://localhost:9/sign-in' }).end();
    return;
  }
  apps.get(live)?.routing(request, response);
});
let address: string;
beforeAll(async () => {
  for (const name of ['one', 'two', 'three', 'one-again', 'silent']) {
    apps.set(name, await build(name, name.padEnd(40, '0')));
  }
  apps.set('local', await build('local'));
  apps.set('local-two', await build('localtwo'));
  await new Promise<void>((done) => front.listen(0, '127.0.0.1', done));
  address = `http://127.0.0.1:${(front.address() as AddressInfo).port}/`;
});
afterAll(async () => {
  front.closeAllConnections();
  front.close();
  await Promise.all([...apps.values()].map((app) => app.close()));
  rmSync(folder, { recursive: true });
});

test('the header names the built page, and not the commit', async () => {
  const header = async (name: string, url = '/') =>
    (await apps.get(name)?.inject(url))?.headers['server-timing'];
  const one = await header('one');
  expect(one).toMatch(/^page;desc="[0-9a-f]{12}"$/);
  for (const url of ['/api/thing', '/health', '/some/page', '/api/missing']) {
    expect(await header('one', url)).toBe(one);
  }
  expect(await header('one-again')).toBe(one);
  expect(await header('two')).not.toBe(one);
  expect(await header('one', '/assets/app.js')).toBeUndefined();
  // Without a commit, as on a laptop.
  expect(await header('local')).toBeUndefined();
});

describe.each([
  ['Chromium', chromium],
  ['Firefox', firefox],
  ['WebKit', webkit],
])('in %s', (_name, engine) => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await engine.launch();
  });
  afterAll(() => browser.close());
  beforeEach(async () => {
    live = 'one';
    isSignedOut = false;
    page = await browser.newPage();
    await page.addInitScript(addClock);
  });
  afterEach(() => page.close());

  const open = async () => {
    await page.goto(address);
    await expect.poll(() => page.evaluate(() => 'ask' in window)).toBe(true);
    asked = [];
  };
  const ask = () => page.evaluate(() => window.ask());
  const close = () => page.evaluate(() => window.closeMessage());
  const settle = () => expect.poll(() => page.evaluate(() => window.waiting)).toBe(0);
  /** Lets the time of the page pass, and then what it asks come back. */
  const pass = async (seconds: number) => {
    await page.evaluate((ms) => window.pass(ms), seconds * 1_000);
    await settle();
  };
  const shown = () => page.evaluate(() => window.shown);
  const comeBack = async () => {
    for (const hidden of [true, false]) {
      await page.evaluate((hidden) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    }
    await settle();
  };

  test('a page that asks now and then hears of it, over a minute after the first sign', async () => {
    await open();
    await ask();
    live = 'two';
    await ask();
    await pass(60);
    await ask();
    expect(await shown()).toBe(0);
    expect(asked).not.toContain('/health');
    await pass(16);
    expect(await shown()).toBe(1);
  });

  test('a page that asks nothing looks when it comes back to the front, and not each time', async () => {
    await open();
    live = 'two';
    await comeBack();
    expect(asked).toEqual([]);
    await pass(301);
    await comeBack();
    await comeBack();
    expect(asked).toEqual(['/health']);
    await pass(76);
    expect(await shown()).toBe(1);
  });

  test('a deploy that goes back in its first minute shows nothing', async () => {
    await open();
    live = 'two';
    await ask();
    await pass(50);
    live = 'one';
    await pass(300);
    expect(asked).toContain('/health');
    expect(await shown()).toBe(0);
  });

  test('the next deploy gets a first minute of its own', async () => {
    await open();
    live = 'two';
    await ask();
    await pass(50);
    live = 'three';
    await pass(26);
    expect(await shown()).toBe(0);
    await pass(76);
    expect(await shown()).toBe(1);
  });

  test('a next deploy that an answer names starts the wait again', async () => {
    await open();
    live = 'two';
    await ask();
    await pass(50);
    live = 'three';
    await ask();
    await pass(70);
    expect(await shown()).toBe(0);
    await pass(6);
    expect(await shown()).toBe(1);
  });

  test('a deploy that went back and came again waits from then on', async () => {
    await open();
    live = 'two';
    await ask();
    await pass(30);
    live = 'one';
    await ask();
    await pass(20);
    live = 'two';
    await ask();
    await pass(70);
    expect(await shown()).toBe(0);
    await pass(6);
    expect(await shown()).toBe(1);
  });

  test('what comes during the second look starts the wait again', async () => {
    await open();
    live = 'two';
    await ask();
    let answer = () => {};
    const held = new Promise<void>((done) => {
      answer = done;
    });
    await page.route('**/health', async (route) => {
      await held;
      await route.continue();
    });
    await page.evaluate(() => window.pass(76_000));
    live = 'one';
    await ask();
    live = 'two';
    await ask();
    answer();
    await pass(70);
    expect(await shown()).toBe(0);
    await pass(6);
    expect(await shown()).toBe(1);
  });

  test('a page that has the new version hears of an older one that comes back', async () => {
    live = 'two';
    await open();
    live = 'one';
    await ask();
    await pass(76);
    expect(await shown()).toBe(1);
  });

  test('two deploys while the message is open are one message', async () => {
    await open();
    live = 'two';
    await ask();
    await pass(76);
    live = 'three';
    await ask();
    await pass(76);
    expect(await shown()).toBe(1);
    // Whoever closes it has seen it for both.
    await close();
    await ask();
    await pass(76);
    expect(await shown()).toBe(1);
  });

  test('a closed message comes back for another version, and not for the same', async () => {
    await open();
    live = 'two';
    await ask();
    await pass(76);
    await close();
    await ask();
    await pass(301);
    await comeBack();
    await pass(76);
    expect(await shown()).toBe(1);
    live = 'three';
    await ask();
    await pass(76);
    expect(await shown()).toBe(2);
    await close();
    live = 'two';
    await ask();
    await pass(76);
    expect(await shown()).toBe(2);
  });

  test('a deploy that leaves the page as it was shows nothing', async () => {
    await open();
    live = 'one-again';
    await ask();
    await pass(76);
    expect(asked).not.toContain('/health');
    expect(await shown()).toBe(0);
  });

  test('after a reload the new version is the own one', async () => {
    await open();
    live = 'two';
    await open();
    await ask();
    await pass(76);
    expect(await shown()).toBe(0);
  });

  test('a session that ended is no new version, and breaks nothing', async () => {
    const errors: Error[] = [];
    page.on('pageerror', (error) => errors.push(error));
    await open();
    isSignedOut = true;
    expect(await ask()).toBe('Unreachable');
    await pass(301);
    await comeBack();
    await pass(76);
    expect(await shown()).toBe(0);
    // The message still comes, because the health check goes past the sign-in.
    live = 'two';
    await pass(301);
    await comeBack();
    await pass(76);
    expect(await shown()).toBe(1);
    expect(errors).toEqual([]);
  });

  test('a server that does not answer at the second look is asked again', async () => {
    await open();
    live = 'two';
    await ask();
    await page.route('**/health', (route) => route.abort());
    await pass(76);
    expect(await shown()).toBe(0);
    // As nginx answers while nothing runs.
    await page.unroute('**/health');
    await page.route('**/health', (route) => route.fulfill({ status: 503 }));
    await pass(76);
    expect(await shown()).toBe(0);
    await page.unroute('**/health');
    await pass(76);
    expect(await shown()).toBe(1);
  });

  test('a page without onNewVersion works on with a server that names its version', async () => {
    live = 'silent';
    await open();
    live = 'two';
    expect(await ask()).toEqual({ name: 'two' });
    await pass(301);
    await comeBack();
    expect(asked).toEqual(['/api/thing']);
    expect(await shown()).toBe(0);
  });

  test('a server that does not name its version is no new one', async () => {
    await open();
    live = 'local';
    await ask();
    await pass(301);
    await comeBack();
    await pass(76);
    expect(await shown()).toBe(0);
  });

  test('without a commit nothing happens', async () => {
    live = 'local';
    await open();
    live = 'local-two';
    await ask();
    await pass(301);
    await comeBack();
    await pass(76);
    expect(await shown()).toBe(0);
  });
});

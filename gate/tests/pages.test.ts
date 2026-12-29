import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, chromium, webkit } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { SIZES } from '../../keycloak/tests/browser.ts';
import { Gate } from './gate.ts';
import { checkPage, complaintsOf } from './look.ts';

// Without a Keycloak, because these pages are for when it is away. The page for somebody
// who is not the owner needs one, and is in sign-in.test.ts.

const gate = new Gate('gate-pages');
let browsers: Record<'chrome' | 'safari', Browser>;

beforeAll(async () => {
  await gate.start();
  const [chrome, safari] = await Promise.all([chromium.launch(), webkit.launch()]);
  browsers = { chrome, safari };
});
afterAll(async () => {
  await Promise.all(Object.values(browsers ?? {}).map((browser) => browser.close()));
  await gate.remove();
});

describe.concurrent('every page', () => {
  for (const engine of ['chrome', 'safari'] as const) {
    for (const size of ['desktop', 'phone'] as const) {
      for (const mode of ['light', 'dark'] as const) {
        test(`holds in ${engine}, ${size}, ${mode}`, async ({ expect }) => {
          const options = { ...SIZES[size], colorScheme: mode };
          const context = await browsers[engine].newContext(options);
          const page = await context.newPage();
          const complaints = complaintsOf(page);
          const at = `http://127.0.0.1:${gate.port}/oauth2`;
          try {
            await page.goto(`${at}/sign_in?rd=/a/page%3Fwith=more`);
            await checkPage(page, 'Sign in', mode);
            const start = page.getByRole('link', { name: 'Sign in with your account' });
            expect(await start.getAttribute('href')).toBe(
              '/oauth2/start?rd=%2fa%2fpage%3fwith%3dmore',
            );
            await page.getByLabel('Emergency password').fill('wrong');
            await page.getByRole('button').click();
            await page.getByText('That is not the password.').waitFor();
            await checkPage(page, 'Sign in', mode);
            await page.goto(`${at}/callback?error=temporarily_unavailable&state=x`);
            await checkPage(page, 'Signing in did not work', mode);
            await page.goto(`${at}/callback?code=x&state=a-nonce:/`);
            await checkPage(page, 'This sign-in is too old', mode);
            expect(complaints).toEqual([]);
          } finally {
            await context.close();
          }
        });
      }
    }
  }
});

test('a choice for light or dark counts, also against the system', async () => {
  const context = await browsers.chrome.newContext({ ...SIZES.desktop, colorScheme: 'light' });
  const url = `http://127.0.0.1:${gate.port}`;
  await context.addCookies([{ name: 'vyoh-mode', value: 'dark', url }]);
  const page = await context.newPage();
  await page.goto(`${url}/oauth2/sign_in`);
  await checkPage(page, 'Sign in', 'dark');
  await context.close();
});

test('nothing but the password opens it, whatever a visitor sends', async () => {
  const basic = (password: string) => `Basic ${btoa(`owner:${password}`)}`;
  // With this one, any rule that lets a path through would open every project.
  const paths = ['/oauth2/sign_in', '/health', '/ping', '/oauth2/static/', '/robots.txt'];
  const tries: Record<string, string>[] = [
    {},
    ...paths.map((path) => ({ 'X-Forwarded-Uri': path })),
    { 'X-Forwarded-User': 'owner', 'X-Forwarded-Groups': 'role:owner' },
    { 'X-Auth-Request-User': 'owner', 'X-Auth-Request-Groups': 'role:owner' },
    { 'X-Forwarded-For': '127.0.0.1', 'X-Real-IP': '127.0.0.1' },
    { Authorization: basic('wrong') },
    { Authorization: 'Bearer x.y.z' },
    { Cookie: '__Host-gate=x|1|y' },
  ];
  for (const headers of tries) expect(await gate.lets(headers), JSON.stringify(headers)).toBe(401);
  // So nginx has to keep this header from the gate, or a password can be tried anywhere.
  expect(await gate.lets({ Authorization: basic(gate.password) })).toBe(202);
});

test('a browser has at most five sign-ins under way, which is what nginx takes out', async () => {
  // The cookies are only for https, so they are kept by hand.
  const kept = new Map<string, string>();
  for (let start = 0; start < 9; start++) {
    const answer = await fetch(`http://127.0.0.1:${gate.port}/oauth2/start?rd=/`, {
      headers: { cookie: [...kept].map((pair) => pair.join('=')).join('; ') },
      redirect: 'manual',
    });
    for (const line of answer.headers.getSetCookie()) {
      const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
      if (value) kept.set(name, value);
      else kept.delete(name);
    }
  }
  expect(kept.size).toBe(5);
});

test('no setting lets anything past the sign-in, or tells a project who is there', () => {
  const settings = readFileSync(join(import.meta.dirname, '../gate.cfg'), 'utf8');
  const names = [...settings.matchAll(/^(\w+) =/gm)].map(([, name]) => name);
  expect(names).toContain('allowed_roles');
  expect(settings).toMatch(/^reverse_proxy = false$/m);
  const wrong =
    /^(skip_auth|trusted_|api_routes|skip_jwt|bearer|whitelist|cookie_domain|ssl_|pass_|set_)/;
  expect(names.filter((name) => wrong.test(name ?? ''))).toEqual([]);
});

test('without its files it does not start', async () => {
  const other = new Gate('gate-no-key', {
    OAUTH2_PROXY_COOKIE_SECRET_FILE: '/run/secrets/nothing',
  });
  try {
    await expect(other.start()).rejects.toThrow();
    expect(await other.log()).toContain('could not read cookie secret file');
  } finally {
    await other.remove();
  }
});

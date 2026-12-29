import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Page,
  Request,
} from '@playwright/test';
import { afterAll, beforeAll, describe, expect, test as plain } from 'vitest';
import { checkLook } from '../../packages/ui/src/check-look.ts';
import { readImage } from '../scripts/lib/image.ts';
import { writeLook } from '../scripts/lib/look.ts';
import { buildTheme } from '../theme/build.ts';
import { addDevice, backAt, type Engine, fillIn, launch, SIZES, signInAt } from './browser.ts';
import { Front } from './front.ts';
import { ADDRESS, ADMIN_ADDRESS, Server } from './server.ts';
import { Admin, PROJECT } from './visitor.ts';

const { tag } = readImage();
const REALM = `${ADDRESS}/realms/vyoh`;
/** The looks that the image has, beside the one of the platform. */
const OURS = readdirSync(join(import.meta.dirname, '../looks'))
  .filter((file) => file.endsWith('.css'))
  .map((file) => parse(file).name);
/** Projects with a look that only these tests use, and that came through the copy. */
const TESTED = {
  market: read('market'),
  cinema: read('cinema'),
  hides: read('market')
    .replace(/--destructive: .*;/, '--destructive: light-dark(#fefdf5, #38205c);')
    .replace(/--primary-foreground: .*;/, '--primary-foreground: var(--primary);'),
};
/** The copy refuses this one. It is here for the lock that comes after that. */
const LOADS = `@font-face { font-family: "evil"; src: url("https://font.evil.test/a.woff2"); }
:root[data-look="project-loads"] {
  --project-title: "Loads";
  --font-sans: "evil", sans-serif;
  --ground: url("https://picture.evil.test/a.png");
}
`;

const folder = mkdtempSync(join(tmpdir(), 'keycloak-test-'));
const themes = { 'test-looks': join(folder, 'theme'), 'bad-look': join(folder, 'bad-theme') };
const server = new Server('pages', { themes });
const settings = new Admin(server, 'settings');
const front = new Front(server);
let browsers: Record<Engine, Browser>;

beforeAll(async () => {
  const [looks, bad] = [join(folder, 'looks'), join(folder, 'bad')];
  for (const [name, look] of Object.entries(TESTED))
    writeLook(looks, look, { name, title: name[0]?.toUpperCase() + name.slice(1) });
  buildTheme(themes['test-looks'], [looks]);
  mkdirSync(bad);
  writeFileSync(join(bad, 'loads.css'), LOADS);
  buildTheme(themes['bad-look'], [bad]);

  await server.makeDatabase();
  await server.start(tag);
  await server.bringInSettings(tag);
  const deployer = new Admin(server, 'deployer');
  for (const name of ['hello', 'loads', ...OURS, ...Object.keys(TESTED)]) {
    const theme = name === 'loads' ? 'bad-look' : name in TESTED ? 'test-looks' : undefined;
    await deployer.change('POST', '/clients', {
      ...PROJECT,
      clientId: `project-${name}`,
      redirectUris: [`https://${name}.vyoh.gg/auth/callback`],
      attributes: theme ? { login_theme: theme } : {},
    });
  }
  const proxy = await front.open();
  const [chrome, safari] = await Promise.all([launch('chrome', proxy), launch('safari', proxy)]);
  browsers = { chrome, safari };
});
afterAll(async () => {
  await Promise.all(Object.values(browsers ?? {}).map((browser) => browser.close()));
  front.close();
  await server.remove();
  rmSync(folder, { recursive: true });
});

function read(name: string): string {
  return readFileSync(join(import.meta.dirname, `looks/${name}.css`), 'utf8');
}

type Open = (
  engine: Engine,
  options?: BrowserContextOptions,
) => Promise<{ context: BrowserContext; page: Page }>;

/** Each test closes what it opened itself, because they run at the same time. */
const test = plain.extend<{ open: Open }>({
  // biome-ignore lint/correctness/noEmptyPattern: Vitest asks for the braces.
  open: async ({}, use) => {
    const opened: BrowserContext[] = [];
    await use(async (engine, options) => {
      const known = { ...SIZES.desktop, ...options, ignoreHTTPSErrors: true };
      const context = await browsers[engine].newContext(known);
      opened.push(context);
      return { context, page: await context.newPage() };
    });
    await Promise.all(opened.map((context) => context.close()));
  },
});

let accounts = 0;
async function newAccount(): Promise<string> {
  const name = `someone-${++accounts}`;
  await settings.makeNewAccount(name, 'made for them');
  return name;
}

/** Without a page of its own for the result, which is only needed for frames of other sites. */
const axe = (page: Page) => new AxeBuilder({ page }).setLegacyMode().analyze();
const ground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const choose = (context: BrowserContext, mode: string) =>
  context.addCookies([{ name: 'vyoh-mode', value: mode, domain: '.vyoh.gg', path: '/' }]);

const GROUNDS = {
  hello: { light: 'rgb(230, 233, 239)', dark: 'rgb(17, 17, 19)' },
  market: { light: 'oklch(0.92 0.16 98)', dark: 'oklch(0.25 0.09 295)' },
  cinema: { light: 'rgb(16, 14, 12)', dark: 'rgb(16, 14, 12)' },
};

/** Goes by every page that someone can meet, and looks at each. */
async function visitAll(page: Page, project: string, look: (name: string) => Promise<void>) {
  const name = await newAccount();
  await page.goto(signInAt(project));
  await look('Sign in');
  await fillIn(page, { username: name, password: 'wrong' });
  await page.getByText('Invalid username or password.').waitFor();
  await look('Sign in');
  const before = page.url();

  await fillIn(page, { password: 'made for them' });
  await look('Choose a password');
  await fillIn(page, { 'password-new': 'one', 'password-confirm': 'another' });
  await page.getByText('These two are not the same.').waitFor();
  await look('Choose a password');
  await page.goto(before);
  await look('This page has expired');
  await page.locator('#loginContinueLink').click();
  await fillIn(page, { 'password-new': 'chosen', 'password-confirm': 'chosen' });
  await look('Add a passkey');

  await page.goto(signInAt(project, { redirect_uri: 'https://elsewhere.vyoh.gg' }));
  await look('That did not work');

  // An account that the owner made without a name and a mail address. What it is called
  // is as long as a mail address can be, and one word.
  const only = `${name}-${'only'.repeat(9)}@example.com`;
  await settings.change('POST', '/users', {
    username: only,
    enabled: true,
    credentials: [{ type: 'password', value: 'chosen', temporary: false }],
  });
  await page.context().clearCookies({ domain: 'id.vyoh.gg' });
  await page.goto(signInAt(project));
  await fillIn(page, { username: only, password: 'chosen' });
  await look('Complete your account');
  await fillIn(page, { email: only, firstName: 'Some', lastName: 'One' });
  await backAt(page, project);

  await page.goto(signInAt(project, { prompt: 'login' }));
  await look(only);
  await page.goto(`${REALM}/protocol/openid-connect/logout?client_id=project-${project}`);
  await look('Sign out');
  await page.locator('#kc-logout').click();
  await look('You are signed out');
}

const passwordTest = (which: string) => {
  test(`with a password lasts after the browser was closed ${which}`, async ({ open }) => {
    const name = `someone-${++accounts}`;
    await settings.makeAccount(name, 'chosen');
    const { context, page } = await open('safari');
    const sent: unknown[] = [];
    page.on('request', (r) => { if (r.method() === 'POST') sent.push(r.postData()); });
    await page.addInitScript(() => {
      addEventListener('submit', () => console.log(`SEEN ${JSON.stringify((window as any).seen)}`), true);
      const seen: string[] = ((window as any).seen = []);
      for (const kind of ['focus', 'blur', 'input', 'load', 'DOMContentLoaded', 'click', 'submit'])
        addEventListener(kind, (event) => {
          const part = event.target as HTMLInputElement;
          const fields = [...document.querySelectorAll<HTMLInputElement>('#username, #password')].map((one) => one.value);
          seen.push(`${Math.round(performance.now())} ${kind} ${part.id || part.nodeName} ${fields.join('/')}`);
        }, true);
    });
    const told: string[] = [];
    page.on('console', (line) => told.push(line.text()));
    page.on('framenavigated', (frame) => told.push(`at ${frame.url().slice(0, 90)}`));
    await page.goto(signInAt('hello'));
    await fillIn(page, { username: name, password: 'chosen' });
    const how = await Promise.race([backAt(page, 'hello').then(() => 'in', () => 'out'), page.locator('.ui-error, .alert').first().waitFor().then(() => 'refused', () => 'closed')]);
    if (how !== 'in') {
      const log = (await server.log()).split('\n').filter((line) => line.includes('_ERROR') && !line.includes('full-scope')).slice(-25).join('\n');
      console.log('CAUGHT', name, how, sent, told, (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200), log);
      throw new Error('refused');
    }
    const kept = (await context.cookies(`${REALM}/`)).find(
      (one) => one.name === 'KEYCLOAK_IDENTITY',
    );
    expect(kept?.expires).toBeGreaterThan(Date.now() / 1_000 + 86_400);
  });

};

describe.concurrent('every page', () => {
  for (const engine of ['chrome', 'safari'] as const) {
    for (const size of ['desktop', 'phone'] as const) {
      for (const colorScheme of ['light', 'dark'] as const) {
        for (const project of ['hello', 'market', 'cinema'] as const) {
          // Here for its one mode, which is the same in both and at each size.
          if (project === 'cinema' && (colorScheme === 'dark' || size === 'desktop')) continue;
          for (let k = 0; k < Number(process.env.BESIDE ?? 20); k++) passwordTest(`beside ${engine} ${size} ${colorScheme} ${project} ${k}`);
          test(`holds in ${engine}, ${size}, ${colorScheme}, from ${project}`, async ({ open }) => {
            const { page } = await open(engine, { ...SIZES[size], colorScheme });
            const errors: string[] = [];
            page.on('pageerror', ({ message }) => errors.push(message));
            page.on('console', (line) => {
              if (line.type() === 'error' && !line.text().includes('status of 400'))
                errors.push(line.text());
            });
            const places = new Set<number>();
            const names: string[] = [];

            await visitAll(page, project, async (name) => {
              const heading = page.getByRole('heading', { level: 1, name, exact: true });
              await heading.waitFor();
              // The script does its part when all of the page is there.
              await page.waitForLoadState();
              names.push(name);
              expect(await page.title(), name).toBe(
                `${name} · ${{ hello: 'vyoh.gg', market: 'Market', cinema: 'Cinema' }[project]}`,
              );
              expect(await ground(page), name).toBe(GROUNDS[project][colorScheme]);
              const { violations } = await axe(page);
              expect(violations, name).toEqual([]);
              const { top, wide, low } = await page.evaluate(measure);
              places.add(Math.round(top));
              expect(wide, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
              if (size === 'phone') expect(low, `too small to touch on ${name}`).toEqual([]);
            });

            expect(names).toHaveLength(11);
            // It stands at one place, so that the page seems to stay.
            expect([...places]).toHaveLength(1);
            expect(errors).toEqual([]);
          });
        }
      }
    }
  }
});

function measure() {
  const root = document.documentElement;
  const parts = [...document.querySelectorAll('.ui-button, input.ui-input, .reveal')];
  const height = (part: Element) => part.getBoundingClientRect().height;
  return {
    top: document.querySelector('h1')?.getBoundingClientRect().top ?? 0,
    wide: root.scrollWidth - root.clientWidth,
    low: parts
      .filter((part) => height(part) < 44)
      .map((part) => `${part.className} ${height(part)}`),
  };
}

describe.concurrent('signing in', { repeats: 0 }, () => {
  for (let again = 0; again < Number(process.env.AGAIN ?? 1); again++) {
  for (const project of ['hello', 'market'] as const) {
    test(`a first one makes a passkey, and the next needs nothing typed, from ${project}`, async ({
      open,
    }) => {
      const name = await newAccount();
      const { context, page } = await open('chrome');
      await page.goto(signInAt(project));
      await fillIn(page, { username: name, password: 'made for them' });
      await fillIn(page, { 'password-new': 'chosen', 'password-confirm': 'chosen' });

      // Nobody touches the device, and then someone does.
      await page.locator('#registerWebAuthn').click();
      await page.getByRole('heading', { name: 'The passkey did not work' }).waitFor();
      await page.waitForLoadState();
      const { violations } = await axe(page);
      expect(violations).toEqual([]);
      expect(await ground(page)).toBe(GROUNDS[project].light);
      await addDevice(page);
      await page.locator('#kc-try-again').click();
      page.once('dialog', (asked) => asked.accept('My laptop'));
      await page.locator('#registerWebAuthn').click();
      await backAt(page, project);

      // By itself, as the browser offers it at the field.
      await context.clearCookies();
      await page.goto(signInAt(project));
      await backAt(page, project);
      // With the button, in a browser that does not.
      await context.clearCookies();
      await page.addInitScript(() => {
        PublicKeyCredential.isConditionalMediationAvailable = async () => false;
      });
      await page.goto(signInAt(project));
      await page.getByRole('link', { name: 'Use a passkey' }).click();
      await backAt(page, project);

      // After the browser was closed too.
      const kept = (await context.cookies(`${REALM}/`)).find(
        (one) => one.name === 'KEYCLOAK_IDENTITY',
      );
      expect(kept?.expires).toBeGreaterThan(Date.now() / 1_000 + 86_400);
    });
  }

  passwordTest('alone');
  test('goes from one thing to the next with the keyboard, and says why a field is wrong', async ({
    open,
  }) => {
    const { page } = await open('chrome');
    await page.goto(signInAt('hello'));
    const names: unknown[] = [];
    for (let step = 0; step < 5; step++) {
      names.push(
        await page.evaluate(() => document.activeElement?.id || document.activeElement?.ariaLabel),
      );
      await page.keyboard.press('Tab');
    }
    expect(names).toEqual([
      ...['username', 'password', 'Show password', 'kc-login', 'authenticateWebAuthnButton'],
    ]);

    await page.locator('#password').fill('typed');
    await page.getByRole('button', { name: 'Show password' }).click();
    expect(await page.locator('#password').getAttribute('type')).toBe('text');
    await fillIn(page, { username: 'nobody' });
    await page.getByText('Invalid username or password.').waitFor();
    await page.waitForLoadState();
    for (const field of ['#username', '#password']) {
      const reason = await page.locator(field).getAttribute('aria-describedby');
      expect(await page.locator(`#${reason}`).innerText()).toBe('Invalid username or password.');
    }
  });
  }
});

describe.concurrent('the look', () => {
  test('is that of the platform for a project that is not known, whose name stays off the page', async ({
    open,
  }) => {
    const { page } = await open('chrome');
    const ran: string[] = [];
    page.on('dialog', async (dialog) => {
      ran.push(dialog.message());
      await dialog.dismiss();
    });
    for (const name of ['nobody', '__proto__', 'x"><img src=1 onerror=alert(1)>', "'-alert(1)-'"]) {
      await page.goto(signInAt('hello', { client_id: name }));
      expect(await ground(page)).toBe(GROUNDS.hello.light);
      expect(await page.locator('body').innerText()).not.toContain(name);
      expect(await page.locator('img').count()).toBe(0);
      expect(await page.evaluate(() => document.documentElement.dataset.look)).toBeUndefined();
    }
    expect(ran).toEqual([]);
    await page.goto(signInAt('hello'));
    expect(await ground(page)).toBe(GROUNDS.hello.light);
  });

  test('follows a choice for light or dark that was made in a project', async ({ open }) => {
    const { context, page } = await open('safari', { colorScheme: 'light' });
    await choose(context, 'dark');
    await page.goto(signInAt('market'));
    expect(await ground(page)).toBe(GROUNDS.market.dark);
    await choose(context, 'light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(signInAt('hello'));
    expect(await ground(page)).toBe(GROUNDS.hello.light);
    // A look that is only dark stays dark.
    await page.goto(signInAt('cinema'));
    expect(await ground(page)).toBe(GROUNDS.cinema.dark);
  });

  for (const size of ['desktop', 'phone'] as const) {
    test(`can be read by everyone, ${size}`, async ({ open }) => {
      const { page } = await open('chrome', SIZES[size]);
      for (const project of ['hello', ...OURS, 'market', 'cinema']) {
        await page.goto(signInAt(project));
        expect(await checkLook(page), project).toEqual([]);
      }
      // The copy lets a colour through that is the same as its ground.
      await page.goto(signInAt('hides'));
      const wrong = (await checkLook(page)).join('\n');
      expect(wrong).toContain('In light, `--destructive` on `--card`');
      expect(wrong).toContain('In light, `--primary-foreground` on `--primary`');
      expect(wrong).toContain('In dark, `--destructive` on `--card`');
    });
  }

  test('shows its light colours in a browser that does not know `light-dark()`', async ({
    open,
  }) => {
    const { page } = await open('chrome', { colorScheme: 'dark' });
    await page.route('**/*.css', async (route) => {
      const answer = await route.fetch();
      const body = (await answer.text()).replaceAll('light-dark(', 'not-known(');
      await route.fulfill({ response: answer, body });
    });
    for (const [project, colour] of [
      ['hello', GROUNDS.hello.light],
      ['market', GROUNDS.market.light],
      ['cinema', GROUNDS.cinema.dark],
    ] as const) {
      await page.goto(signInAt(project));
      expect(await ground(page)).toBe(colour);
      const [button, field] = [page.locator('#kc-login'), page.locator('#password')];
      const paint = (part: Element) => getComputedStyle(part).backgroundColor;
      expect(await button.evaluate(paint)).not.toBe('rgba(0, 0, 0, 0)');
      expect(await field.evaluate(paint)).not.toBe('rgba(0, 0, 0, 0)');
    }
  });

  test('is dark before the styles are there', async ({ open }) => {
    for (const engine of ['chrome', 'safari'] as const) {
      const { page } = await open(engine, { colorScheme: 'dark' });
      await page.route('**/*.css', (route) => route.abort());
      await page.goto(signInAt('hello'));
      const colour = await page.evaluate(() => getComputedStyle(document.body).color);
      expect(colour, engine).toBe('rgb(255, 255, 255)');
    }
  });

  test('that loads from elsewhere is stopped, and signing in still works', async ({
    open,
    expect,
  }) => {
    const name = `someone-${++accounts}`;
    await settings.makeAccount(name, 'chosen');
    const asked = () => new Set(front.elsewhere.filter((site) => site.endsWith('.evil.test:443')));
    const goThere = async (page: Page) => {
      await page.goto(signInAt('loads'));
      // A look cannot do these two, and the rule stops them as well.
      await page.evaluate(() => {
        fetch('https://connection.evil.test/').catch(() => {});
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'https://style.evil.test/';
        document.head.append(link);
      });
    };
    for (const engine of ['chrome', 'safari'] as const) {
      const { page } = await open(engine);
      await goThere(page);
      await fillIn(page, { username: name, password: 'chosen' });
      await backAt(page, 'loads');
    }
    expect([...asked()]).toEqual([]);

    // Without the rule of the realm, the same page does ask.
    for (const engine of ['chrome', 'safari'] as const) {
      front.elsewhere.length = 0;
      const { page } = await open(engine);
      await page.route(`${REALM}/**`, async (route) => {
        const response = await route.fetch();
        const { 'content-security-policy': _, ...headers } = response.headers();
        await route.fulfill({ response, headers });
      });
      await goThere(page);
      const kinds = ['connection', 'font', 'picture', 'style'];
      const all = new Set(kinds.map((kind) => `${kind}.evil.test:443`));
      await expect.poll(asked, { timeout: 10_000 }).toEqual(all);
      // What it still asks for would otherwise count for the next one.
      await page.close();
    }
  });

  test('follows from its own values where it names none', async ({ open }) => {
    const { page } = await open('chrome');
    await page.goto(signInAt('cinema'));
    const accent = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--brand'),
    );
    expect(accent).toBe('light-dark(#2b7763, #4e9c86)');
  });

  test('is that of the project that someone signs in to, and not of another in the address', async ({
    open,
  }) => {
    const { page } = await open('chrome', { colorScheme: 'light' });
    const { searchParams: market } = new URL(signInAt('market'));
    for (const other of ['hides', 'cinema']) {
      await page.goto('https://other.vyoh.gg');
      await page.evaluate(
        ([action, fields]) => {
          const form = document.createElement('form');
          Object.assign(form, { method: 'post', action });
          for (const [name, value] of fields)
            form.append(Object.assign(document.createElement('input'), { name, value }));
          document.body.append(form);
          form.submit();
        },
        [`${REALM}/protocol/openid-connect/auth?client_id=project-${other}`, [...market]] as const,
      );
      await page.getByRole('heading', { name: 'Sign in' }).waitFor();
      await page.waitForLoadState();
      expect(new URL(page.url()).searchParams.get('client_id')).toBe(`project-${other}`);
      expect(await page.title()).toBe('Sign in · vyoh.gg');
      expect(await ground(page)).toBe(GROUNDS.hello.light);
    }
  });
});

describe.concurrent('a first visit', () => {
  test('weighs at most 55 kB, all of it from id.vyoh.gg', async ({ open }) => {
    const { page } = await open('chrome');
    const asked: Request[] = [];
    page.on('request', (request) => asked.push(request));
    await page.goto(signInAt('hello'), { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);

    const addresses = asked.map((request) => new URL(request.url()));
    expect(new Set(addresses.map(({ origin }) => origin))).toEqual(new Set([ADDRESS]));
    const sizes = await Promise.all(asked.map((request) => request.sizes()));
    const total = sizes.reduce((sum, { responseBodySize }) => sum + responseBodySize, 0);
    console.log(`A first visit: ${(total / 1_000).toFixed(1)} kB in ${asked.length} files`);
    expect(addresses.filter(({ pathname }) => pathname.endsWith('.woff2'))).toHaveLength(1);
    expect(total).toBeGreaterThan(40_000);
    expect(total).toBeLessThanOrEqual(55_000);
  });

  for (const engine of ['chrome', 'safari'] as const) {
    test(`does not move its text when the font arrives, in ${engine}`, async ({ open }) => {
      const { page } = await open(engine, SIZES.phone);
      /** How far anything on the page moves at that moment, in pixels. */
      const moves = async (styles: (css: string) => string) => {
        let arrive = () => {};
        const waits = new Promise<void>((done) => {
          arrive = done;
        });
        await page.route('**/*.woff2', async (route) => {
          await waits;
          await route.continue();
        });
        await page.route('**/*.css', async (route) => {
          const response = await route.fetch();
          await route.fulfill({ response, body: styles(await response.text()) });
        });
        // The page with the longest text of its own.
        await page.goto(signInAt('hello', { redirect_uri: 'https://elsewhere.vyoh.gg' }), {
          waitUntil: 'commit',
        });
        await page.locator('h1').waitFor();
        const before = await page.evaluate(places);
        arrive();
        await page.waitForFunction(() =>
          [...document.fonts].some(
            ({ status, family }) => status === 'loaded' && /Hanken Grotesk\W?$/.test(family),
          ),
        );
        const after = await page.evaluate(places);
        await page.unrouteAll();
        expect(after).toHaveLength(before.length);
        return Math.max(...after.map((place, index) => Math.abs(place - (before[index] ?? 0))));
      };
      expect(await moves((css) => css)).toBeLessThan(1);
      // With a font of another width in its place, the same page does move.
      const wide = (css: string) => css.replace('size-adjust: 100.5%', 'size-adjust: 180%');
      expect(await moves(wide)).toBeGreaterThan(5);
    });
  }
});

/** Where each part of the page begins and ends, from above. */
function places(): number[] {
  return [...document.querySelectorAll('body *')].flatMap((part) => {
    const { top, bottom } = part.getBoundingClientRect();
    return [top, bottom];
  });
}

test('the admin page works with the rule for the browser', async ({ open }) => {
  const name = `someone-${++accounts}`;
  const id = await settings.makeAccount(name, 'chosen');
  const { id: management } = await settings.client('realm-management');
  const role = await settings.get(`/clients/${management}/roles/realm-admin`);
  await settings.change('POST', `/users/${id}/role-mappings/clients/${management}`, [role]);
  const { page } = await open('chrome');
  await page.goto(`${ADMIN_ADDRESS}/admin/vyoh/console/#/vyoh/users`);
  await fillIn(page, { username: name, password: 'chosen' });
  // Its list of accounts comes from Keycloak.
  await page
    .getByRole('link', { name: /^someone-/ })
    .first()
    .waitFor();
});

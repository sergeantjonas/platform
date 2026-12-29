import { type Browser, chromium, type Page, webkit } from '@playwright/test';
import type { Server } from './server.ts';
import { type Tokens, tokensOf } from './visitor.ts';

export type Engine = 'chrome' | 'safari';

/** A browser that reaches everything through this proxy, with a name for its engine. */
export function launch(engine: Engine, proxy: string): Promise<Browser> {
  return { chrome: chromium, safari: webkit }[engine].launch({ proxy: { server: proxy } });
}

/** Without `isMobile`, only the size would be that of a phone, and a finger would be a mouse. */
export const SIZES = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true },
};

/** The address of the sign-in page for a project. */
export function signInAt(project: string, extra: Record<string, string> = {}): string {
  const query = new URLSearchParams({
    client_id: `project-${project}`,
    redirect_uri: `https://${project}.vyoh.gg/auth/callback`,
    response_type: 'code',
    scope: 'openid',
    ...extra,
  });
  return `https://id.vyoh.gg/realms/vyoh/protocol/openid-connect/auth?${query}`;
}

/**
 * For a test that types or clicks sooner than a person can. Waits until the page with
 * this part has loaded, because its scripts listen from then on, and has drawn a frame,
 * because `autofocus` comes with the first one. WebKit then takes the focus from a field
 * that already has it, unlike Chromium, and a password ends up in the name.
 */
export async function ready(page: Page, part: string): Promise<void> {
  await page.locator(part).waitFor();
  await page.waitForLoadState();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
}

export async function fillIn(page: Page, fields: Record<string, string>): Promise<void> {
  await ready(page, `#${Object.keys(fields)[0]}`);
  for (const [id, value] of Object.entries(fields)) await page.locator(`#${id}`).fill(value);
  await page.locator('[type="submit"]').click();
}

/** Waits until the browser is back in the project. */
export const backAt = (page: Page, project: string) =>
  page.waitForURL(({ host }) => host === `${project}.vyoh.gg`);

/** What the project does with the address that the browser came back to. */
export async function tokensAt(server: Server, page: Page): Promise<Tokens> {
  const code = new URL(page.url()).searchParams.get('code') ?? '';
  return tokensOf(server, code);
}

/** A device with passkeys, whose owner is always there. Only Chrome's engine has one for tests. */
export async function addDevice(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send('WebAuthn.enable');
  await session.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

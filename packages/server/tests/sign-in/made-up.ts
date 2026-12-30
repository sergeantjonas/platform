import { randomBytes } from 'node:crypto';
import { Seal } from '../../src/sign-in/seal.ts';
import type { Session } from '../../src/sign-in/sessions.ts';

export const SESSION = '__Host-session';
export const HOUR = 3_600_000;

/** Made for each run, and in no file. */
export const newSecrets = () => ({
  SIGN_IN_ISSUER: 'https://id.vyoh.gg/realms/vyoh',
  SIGN_IN_SECRET: randomBytes(24).toString('hex'),
  SIGN_IN_COOKIE_KEY: randomBytes(24).toString('hex'),
});

/** The value of a session's cookie, as the project with this key makes it. */
export const close = (key: string, session: Session): string =>
  new Seal(key).close(SESSION, session);

export function open(key: string, value: string): Session {
  const session = new Seal(key).open<Session>(SESSION, value);
  if (!session) throw new Error('This is no session of the project with this key.');
  return session;
}

/** The same session, last confirmed by Keycloak so long ago. */
export function confirmedAgo(key: string, value: string, ms: number): string {
  return close(key, { ...open(key, value), checked: Date.now() - ms } as Session);
}

/** What an answer does with the cookie of the session: nothing, when it leaves it alone. */
export function cookieIn(headers: Headers): { value: string; seconds: number } | undefined {
  const line = headers.getSetCookie().findLast((one) => one.startsWith(`${SESSION}=`));
  if (line === undefined) return undefined;
  const [, value = '', seconds] = /=([^;]*);.*Max-Age=(\d+)/.exec(line) ?? [];
  return { value, seconds: Number(seconds) };
}

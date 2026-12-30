import type { FastifyReply, FastifyRequest } from 'fastify';

// A browser takes a cookie with this name only over HTTPS and from this very address, so
// another site under `vyoh.gg` cannot put one of its own in its place.
const PREFIX = '__Host-';

export const SESSION = `${PREFIX}session`;
/** One for each sign-in that is under way, because several tabs can have one. */
export const UNDER_WAY = `${PREFIX}sign-in-`;

export function readCookies({ headers }: FastifyRequest): Map<string, string> {
  const found = new Map<string, string>();
  for (const pair of (headers.cookie ?? '').split(';')) {
    const is = pair.indexOf('=');
    if (is > 0) found.set(strip(pair.slice(0, is)), strip(pair.slice(is + 1)));
  }
  return found;
}

/**
 * Not with `trim`, which also takes away what a browser sees as a part of the name. Another
 * site could then set a cookie that has the name of ours only here.
 */
const strip = (text: string): string => text.replace(/^[ \t]+|[ \t]+$/g, '');

export function setCookie(reply: FastifyReply, name: string, value: string, ms: number): void {
  const seconds = Math.floor(ms / 1_000);
  // `Lax`, because the browser comes back from another site.
  const rules = `Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;
  reply.header('set-cookie', `${name}=${value}; ${rules}`);
}

export const removeCookie = (reply: FastifyReply, name: string): void =>
  setCookie(reply, name, '', 0);

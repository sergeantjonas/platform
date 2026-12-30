import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { randomPKCECodeVerifier, randomState } from 'openid-client';
import { Refusal } from '../refusal.ts';
import type { Server } from '../schemas.ts';
import { readCookies, removeCookie, SESSION, setCookie, UNDER_WAY } from './cookies.ts';
import type { Keycloak } from './keycloak.ts';
import { sendPage } from './pages.ts';
import type { Seal } from './seal.ts';
import type { Sessions } from './sessions.ts';
import { pageHere } from './way-back.ts';

type UnderWay = { state: string; verifier: string; to: string; until: number };

// Longer than Keycloak itself waits for someone on its page, which is half an hour.
const UNDER_WAY_LASTS = 3_600_000;
// Each is a cookie, and nginx refuses a request with too many.
const MOST_UNDER_WAY = 5;

type Parts = {
  seal: Seal;
  sessions: Sessions;
  keycloak: () => Keycloak | undefined;
  hasDemo: boolean;
};

/** The addresses under `/auth`, which are the same in every project. */
export const addresses =
  ({ seal, sessions, keycloak, hasDemo }: Parts) =>
  async (app: Server): Promise<void> => {
    app.addHook('onRequest', async (_request, reply) => {
      reply.header('cache-control', 'no-store');
    });

    app.get<{ Querystring: { to?: unknown } }>('/auth/sign-in', async (request, reply) => {
      const at = keycloak();
      if (!at) return sendPage(request, reply, 'notSetUp');
      const origin = originOf(request);
      const state = randomState();
      const verifier = randomPKCECodeVerifier();
      const underWay = [...readCookies(request).keys()].filter((one) => one.startsWith(UNDER_WAY));
      if (underWay.length >= MOST_UNDER_WAY) {
        for (const name of underWay) removeCookie(reply, name);
      }
      const name = nameOf(state);
      const to = pageHere(request.query.to, origin);
      const value: UnderWay = { state, verifier, to, until: Date.now() + UNDER_WAY_LASTS };
      setCookie(reply, name, seal.close(name, value), UNDER_WAY_LASTS);
      return reply.redirect(await at.addressOf(state, verifier, `${origin}/auth/callback`));
    });

    app.get<{ Querystring: { state?: unknown } }>(
      '/auth/callback',
      // The log names each address, and this one holds what opens the session.
      { logLevel: 'warn' },
      async (request, reply) => {
        const at = keycloak();
        if (!at) return sendPage(request, reply, 'notSetUp');
        const origin = originOf(request);
        const cookies = readCookies(request);
        const name = nameOf(String(request.query.state));
        const was = seal.open<UnderWay>(name, cookies.get(name) ?? '');
        if (!was || was.until < Date.now()) {
          // Someone who went back in their browser is in already.
          const isIn = sessions.open(cookies.get(SESSION) ?? '') !== undefined;
          return isIn ? goTo(reply, origin, '/') : sendPage(request, reply, 'tooOld');
        }
        const wayBack = new URL(request.url, origin);
        const answer = await at.signIn(wayBack, was.state, was.verifier);
        removeCookie(reply, name);
        if (typeof answer === 'string') return sendPage(request, reply, answer, was.to);
        sessions.start(answer, reply);
        return goTo(reply, origin, was.to);
      },
    );

    app.post('/auth/sign-out', async (request, reply) => {
      const session = sessions.open(readCookies(request).get(SESSION) ?? '');
      removeCookie(reply, SESSION);
      if (!session || 'until' in session) return { everywhere: true };
      sessions.end(session);
      // False when Keycloak did not hear of it, and the other projects go on.
      return { everywhere: (await keycloak()?.signOut(session.refresh)) ?? false };
    });

    app.get('/auth/me', { config: { allow: 'anyone' } }, async ({ user }) => ({ user }));

    if (!hasDemo) return;
    app.post('/auth/demo', async (request, reply) => {
      const sealed = readCookies(request).get(SESSION) ?? '';
      const session = sessions.open(sealed);
      // It would take the place of their session, which then goes on at Keycloak unseen. That
      // is also so when Keycloak does not answer, because they are in again once it does.
      if (session && 'refresh' in session && (await sessions.find(sealed, reply)).found !== null) {
        throw new Refusal(409, 'You are signed in already. Sign out first.');
      }
      sessions.startDemo(reply);
      return reply.code(204).send();
    });
  };

const originOf = ({ protocol, host }: FastifyRequest): string =>
  new URL(`${protocol}://${host}`).origin;

/** With the whole address, so that no path can be read as another site. */
const goTo = (reply: FastifyReply, origin: string, page: string) =>
  reply.redirect(`${origin}${page}`);

const nameOf = (state: string): string =>
  `${UNDER_WAY}${createHash('sha256').update(state).digest('hex').slice(0, 16)}`;

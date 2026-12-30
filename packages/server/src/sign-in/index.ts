import type { FastifyRequest } from 'fastify';
import { comesFromItself, READS } from '../other-sites.ts';
import { Refusal } from '../refusal.ts';
import type { Server } from '../schemas.ts';
import { addresses } from './addresses.ts';
import { readCookies, SESSION } from './cookies.ts';
import { Keycloak } from './keycloak.ts';
import { Seal } from './seal.ts';
import { type Found, type Renewed, Sessions } from './sessions.ts';
import { readSettings } from './settings.ts';
import type { Allow } from './user.ts';

export { type Allow, type User, userOf } from './user.ts';

export type SignInOptions = {
  /**
   * Whether a visitor without an account can look around. They get the role `demo`, for an
   * hour, on every route for `signed-in`. They change nothing. What they see is up to the
   * project.
   */
  demo?: boolean;
};

const ALLOW: readonly Allow[] = ['anyone', 'signed-in', 'owner'];
/** Of this package itself. It writes in the log, for a demo too. */
const PAGE_ERRORS = '/api/page-errors';
/** These handle the session themselves. */
const OF_SESSION = ['/auth/sign-out', '/auth/demo'];

/**
 * Lets people sign in at Keycloak. From here on every route under `/api` has to say who
 * may use it. Call it once, right after `createServer`.
 */
export function addSignIn(app: Server, { demo: hasDemo = false }: SignInOptions = {}): void {
  if (app.hasRequestDecorator('user')) throw new Error('This app has its sign-in already.');
  // It would hold for the routes of that plugin only.
  if (app.hasDecorator('deployment')) {
    throw new Error('Call addSignIn right after createServer, not in a plugin.');
  }
  const settings = readSettings(app);
  const seal = new Seal(settings.cookieKey);
  let known: Keycloak | undefined;
  // Not before the first question, because the name of the project comes with the server.
  const keycloak = () => {
    if (settings.keycloak) known ??= new Keycloak(app.deployment.name, settings.keycloak, app.log);
    return known;
  };
  const sessions = new Sessions(seal, keycloak, hasDemo);

  const renewals = new WeakMap<FastifyRequest, Renewed>();

  app.decorateRequest('user', null);
  app.addHook('onRoute', ({ method, url, config }) => {
    const allow = config?.allow;
    if (allow === undefined ? !isApi(url) || url === PAGE_ERRORS : ALLOW.includes(allow)) return;
    throw new Error(
      `Say who may use ${method} ${url}, with config: { allow: 'anyone' }, 'signed-in' or 'owner'.`,
    );
  });

  app.addHook('onRequest', async (request, reply) => {
    const { url = '', config } = request.routeOptions;
    const { allow, fromOtherSites } = config;
    const reads = READS.has(request.method);
    if (allow === undefined && url !== PAGE_ERRORS && !request.is404 && isApi(pathOf(request))) {
      // A route such as `/*` or `/:part/list`, which the look at the start cannot see.
      throw new Refusal(404, 'The route for this address does not say who may use it.');
    }
    // The page and its files, which are the same for everyone.
    if (allow === undefined && reads) return;

    let sealed = readCookies(request).get(SESSION);
    if (sealed !== undefined && !reads && !comesFromItself(request)) {
      // Such a route finds out by itself who sends this. The browser added the cookie.
      if (fromOtherSites) sealed = undefined;
      else throw new Refusal(403, 'This change did not come from the page itself.');
    }
    if (OF_SESSION.includes(url) || url === PAGE_ERRORS) return;

    const { found, renewed = undefined } =
      sealed === undefined ? { found: null } : await sessions.find(sealed, reply);
    if (renewed) renewals.set(request, renewed);
    refuse(request, found, allow, reads);
    request.user = found === 'away' ? null : found;
  });

  app.addHook('onSend', async (request, reply) => {
    const renewed = renewals.get(request);
    if (renewed) sessions.renew(renewed, reply);
  });

  app.register(addresses({ seal, sessions, keycloak, hasDemo }));
}

function refuse(
  { method }: FastifyRequest,
  found: Found,
  allow: Allow | undefined,
  reads: boolean,
): void {
  const isPerson = found !== null && found !== 'away';
  if (isPerson && found.role === 'demo' && !reads) {
    throw new Refusal(403, `The demo only shows things, so it refuses a ${method}.`);
  }
  if (allow === undefined || allow === 'anyone') return;
  if (found === 'away') {
    throw new Refusal(401, 'The sign-in does not answer, so nobody can say who this is.');
  }
  if (!isPerson) throw new Refusal(401, 'Sign in first.');
  if (allow === 'owner' && found.role !== 'owner') throw new Refusal(403, 'Only for the owner.');
}

const isApi = (url: string): boolean => url === '/api' || url.startsWith('/api/');

/** As a route can read it: `/%61pi` is `/api`, and so is `//api` for a wildcard. */
function pathOf({ url }: FastifyRequest): string {
  const path = url.split('?', 1)[0] ?? '';
  try {
    return decodeURIComponent(path).replace(/^\/+/, '/');
  } catch {
    return path.replace(/^\/+/, '/');
  }
}

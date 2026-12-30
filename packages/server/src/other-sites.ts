import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Refusal } from './refusal.ts';

// These only read, which is a rule for a project as well: a link on any site can send them.
export const READS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuses a change that a page of another site sends. The browser adds the password or the
 * cookie of the visitor to it by itself, so it would count as theirs. A program sends
 * neither of the headers below, and gets through.
 */
export function refuseOtherSites(app: FastifyInstance): void {
  app.addHook('onRequest', async (request) => {
    if (READS.has(request.method) || !isFromOtherSite(request)) return;
    if (request.routeOptions.config.fromOtherSites) return;
    throw new Refusal(403, 'This change was sent by a page of another site.');
  });
}

function isFromOtherSite({ headers, protocol, host }: FastifyRequest): boolean {
  // The browser writes these itself, and a page cannot change them.
  const site = headers['sec-fetch-site'];
  if (site !== undefined) return site !== 'same-origin';
  // From an older browser, or without HTTPS. A page in a sandbox has the origin `null`.
  return headers.origin !== undefined && headers.origin !== `${protocol}://${host}`;
}

/**
 * Whether the browser says that its page is one of this project. Stricter than the rule
 * above, which lets through who says nothing, as a program does.
 */
export function comesFromItself(request: FastifyRequest): boolean {
  const { 'sec-fetch-site': site, origin } = request.headers;
  return (site !== undefined || origin !== undefined) && !isFromOtherSite(request);
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Refusal } from './refusal.ts';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Why a page of another site may send a change here. Without a reason it may not. */
    fromOtherSites?: string;
  }
}

// These only read, which is a rule for a project as well: a link on any site can send them.
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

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

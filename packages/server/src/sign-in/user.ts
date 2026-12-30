import type { FastifyRequest } from 'fastify';
import { Refusal } from '../refusal.ts';

/** Who may use a route. A visitor of the demo counts as signed in, and only reads. */
export type Allow = 'anyone' | 'signed-in' | 'owner';

export type User = {
  /** Keycloak's own id of the person: the same in every project, and it never changes. */
  id: string;
  /** To show. Two people can have the same. */
  name: string;
  /** `owner` comes from Keycloak. What a `user` may do is for the project to decide. */
  role: 'owner' | 'user' | 'demo';
};

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Who may use this route. Each one under `/api` has to say it. */
    allow?: Allow;
  }
  interface FastifyRequest {
    /** Who is signed in. Always `null` on a route that only reads and has no `allow`. */
    user: User | null;
  }
}

/** Who is signed in, on a route for `signed-in` or `owner`. */
export function userOf({ user, routeOptions }: FastifyRequest): User {
  const { allow } = routeOptions.config;
  if (user) return user;
  if (allow === undefined) {
    throw new Error(`${routeOptions.url} has no \`allow\`, so nobody looked who is signed in.`);
  }
  throw new Refusal(401, 'Sign in first.');
}

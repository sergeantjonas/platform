import { randomBytes } from 'node:crypto';
import type { Server } from '../schemas.ts';

/** What the project needs to sign people in at Keycloak. */
export type AtKeycloak = {
  /** The address of the realm: `https://id.vyoh.gg/realms/vyoh`. */
  issuer: string;
  /** Known to Keycloak too. */
  secret: string;
};

export type Settings = {
  keycloak?: AtKeycloak;
  /** Closes the sessions. Keycloak never hears it, or who reads that could make a session. */
  cookieKey: string;
};

const NAMES = ['SIGN_IN_ISSUER', 'SIGN_IN_SECRET', 'SIGN_IN_COOKIE_KEY'] as const;
const SHORTEST_KEY = 32;

export function readSettings(app: Server, env: NodeJS.ProcessEnv = process.env): Settings {
  const missing = NAMES.filter((name) => !env[name]);
  if (missing.length > 0) {
    if (env.NODE_ENV === 'production') {
      throw new Error(`This project has sign-in, and there is no ${missing.join(' and no ')}.`);
    }
    app.log.warn({ missing }, 'nobody can sign in without these');
    return { cookieKey: randomBytes(32).toString('hex') };
  }
  const [issuer = '', secret = '', cookieKey = ''] = NAMES.map((name) => env[name]);
  // The secret goes there, and what comes back is believed.
  if (!URL.canParse(issuer) || new URL(issuer).protocol !== 'https:') {
    throw new Error('SIGN_IN_ISSUER has to be an address with https.');
  }
  if (cookieKey.length < SHORTEST_KEY) {
    throw new Error(`SIGN_IN_COOKIE_KEY has to have ${SHORTEST_KEY} characters or more.`);
  }
  if (cookieKey === secret) {
    throw new Error('SIGN_IN_COOKIE_KEY has to be another secret than SIGN_IN_SECRET.');
  }
  return { keycloak: { issuer: issuer.replace(/\/$/, ''), secret }, cookieKey };
}

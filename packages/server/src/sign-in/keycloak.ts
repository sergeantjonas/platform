import type { FastifyBaseLogger } from 'fastify';
import * as oidc from 'openid-client';
import type { AtKeycloak } from './settings.ts';
import type { User } from './user.ts';

/** What Keycloak says about someone, and what it takes to ask again. */
export type Confirmed = { user: User; refresh: string };

// Someone waits for the way back, and there is nothing else to show them.
const SIGN_IN_S = 5;
const SIGN_OUT_MS = 3_000;
/** One page that asks on and on would otherwise fill the log. */
const COMPLAIN_EVERY_MS = 60_000;

/** The questions of a project to Keycloak. */
export class Keycloak {
  readonly #at: AtKeycloak;
  readonly #id: string;
  readonly #log: FastifyBaseLogger;
  readonly #server: oidc.ServerMetadata & { end_session_endpoint: string };
  #answers = true;
  #complainedAt = 0;

  constructor(project: string, at: AtKeycloak, log: FastifyBaseLogger) {
    this.#at = at;
    // As the deployer registers it.
    this.#id = `project-${project}`;
    this.#log = log;
    // Written out and not asked for. The first question would otherwise be two, and have
    // to fit in the same second.
    const connect = `${at.issuer}/protocol/openid-connect`;
    this.#server = {
      issuer: at.issuer,
      authorization_endpoint: `${connect}/auth`,
      token_endpoint: `${connect}/token`,
      end_session_endpoint: `${connect}/logout`,
      // So an answer that does not say where it comes from is refused.
      authorization_response_iss_parameter_supported: true,
    };
  }

  #configuration(seconds: number): oidc.Configuration {
    const { secret } = this.#at;
    const configuration = new oidc.Configuration(
      this.#server,
      this.#id,
      undefined,
      oidc.ClientSecretPost(secret),
    );
    configuration.timeout = seconds;
    return configuration;
  }

  /** Where the browser goes to sign in. Keycloak itself is not asked. */
  async addressOf(state: string, verifier: string, callback: string): Promise<string> {
    return oidc.buildAuthorizationUrl(this.#configuration(SIGN_IN_S), {
      redirect_uri: callback,
      scope: 'openid',
      state,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
    }).href;
  }

  /** What the way back is good for. `refused` is a no of Keycloak, or an address that is made up. */
  async signIn(
    wayBack: URL,
    state: string,
    verifier: string,
  ): Promise<Confirmed | 'refused' | 'away'> {
    try {
      const tokens = await oidc.authorizationCodeGrant(this.#configuration(SIGN_IN_S), wayBack, {
        expectedState: state,
        pkceCodeVerifier: verifier,
        idTokenExpected: true,
      });
      this.#heard();
      return readTokens(tokens);
    } catch (error) {
      const isRefused =
        error instanceof oidc.AuthorizationResponseError || isNo(error) || isMadeUp(error);
      if (!isRefused) return this.#away(error);
      if (isNo(error)) this.#heard();
      this.#log.info(describe(error), 'a sign-in was refused');
      return 'refused';
    }
  }

  /**
   * Whether the session is still there. `no` is only what Keycloak itself says, and
   * `unclear` is another complaint about this one session.
   */
  async askAgain(refresh: string, seconds: number): Promise<Confirmed | 'no' | 'unclear' | 'away'> {
    try {
      const tokens = await oidc.refreshTokenGrant(this.#configuration(seconds), refresh);
      this.#heard();
      return readTokens(tokens);
    } catch (error) {
      if (!isNo(error)) {
        if (!isAboutSession(error)) return this.#away(error);
        if (Date.now() - this.#complainedAt > COMPLAIN_EVERY_MS) {
          this.#complainedAt = Date.now();
          this.#log.warn(describe(error), 'Keycloak does not say whether a session is still there');
        }
        return 'unclear';
      }
      this.#heard();
      return 'no';
    }
  }

  /** Ends the session at Keycloak. Says whether that is certain. */
  async signOut(refresh: string): Promise<boolean> {
    try {
      const answer = await fetch(this.#server.end_session_endpoint, {
        method: 'POST',
        body: new URLSearchParams({
          client_id: this.#id,
          client_secret: this.#at.secret,
          refresh_token: refresh,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(SIGN_OUT_MS),
      });
      // Also when it had ended already.
      if (answer.ok) return true;
      throw new Error(`Signing out gives ${answer.status}.`);
    } catch (error) {
      this.#away(error);
      return false;
    }
  }

  #heard(): void {
    if (!this.#answers) this.#log.info('Keycloak answers again');
    this.#answers = true;
  }

  /** Also when it does not know this project any more, which says nothing about a person. */
  #away(error: unknown): 'away' {
    // Every visitor finds out for themselves, so only the first of a row is in the log.
    if (this.#answers) this.#log.error(describe(error), 'Keycloak does not answer as it should');
    this.#answers = false;
    return 'away';
  }
}

const isNo = (error: unknown): boolean =>
  error instanceof oidc.ResponseBodyError && error.error === 'invalid_grant';

/** Keycloak works and knows this project, and does not like what it got. */
const isAboutSession = (error: unknown): boolean =>
  error instanceof oidc.ResponseBodyError &&
  error.status < 500 &&
  !['invalid_client', 'unauthorized_client'].includes(error.error);

const MADE_UP = ['OAUTH_INVALID_RESPONSE', 'OAUTH_UNSUPPORTED_OPERATION'];
/** The address of the way back is not one that Keycloak makes for this sign-in. */
const isMadeUp = (error: unknown): boolean =>
  error instanceof oidc.ClientError && MADE_UP.includes(error.code ?? '');

function readTokens(tokens: oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers) {
  const claims = tokens.claims();
  const { access_token, refresh_token } = tokens;
  if (!claims || !refresh_token) throw new Error('Keycloak did not say who this is.');
  // Straight from Keycloak over https, so nobody else can have written it.
  const says = JSON.parse(Buffer.from(access_token.split('.')[1] ?? '', 'base64url').toString());
  const isOwner = says.realm_access?.roles?.includes('owner') === true;
  const { sub: id, name, preferred_username } = claims;
  const user: User = {
    id,
    name: String(name || preferred_username || id),
    role: isOwner ? 'owner' : 'user',
  };
  return { user, refresh: refresh_token };
}

/** For the log. The errors themselves hold the answer or the address, with what it opens. */
function describe(error: unknown) {
  const { name, message, code, cause, error: said, error_description } = Object(error);
  return { fault: { name, message, code, said, error_description, cause: cause?.code } };
}

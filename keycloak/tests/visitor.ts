import { ADDRESS, type Server } from './server.ts';

/** A project, as the deployer registers it. */
export const PROJECT = {
  clientId: 'project-hello',
  secret: 'only-in-this-test',
  redirectUris: ['https://hello.vyoh.gg/auth/callback'],
  fullScopeAllowed: false,
};
const REALM = '/realms/vyoh/protocol/openid-connect';

export type Tokens = {
  /** Which of Keycloak's keys signed it. */
  signedBy: string;
  /** What the access token says. */
  access: Record<string, unknown> & { sub: string };
};

/** Someone with a browser, as far as signing in needs one: it keeps cookies. */
export class Visitor {
  readonly #server: Server;
  readonly #cookies = new Map<string, string>();

  constructor(server: Server) {
    this.#server = server;
  }

  async #request(address: string, init: RequestInit = {}): Promise<Response> {
    const { origin, pathname, search } = new URL(address, ADDRESS);
    if (origin !== ADDRESS) throw new Error(`Keycloak names another address: ${address}`);
    const cookie = [...this.#cookies].map((pair) => pair.join('=')).join('; ');
    const headers = { ...init.headers, cookie };
    const response = await this.#server.request(`${pathname}${search}`, { ...init, headers });
    for (const line of response.headers.getSetCookie()) {
      const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
      if (value === '' || /max-age=0/i.test(line)) this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
    return response;
  }

  /** Goes to a project. Returns its answer: the sign-in page, or the way back. */
  goToProject(): Promise<Response> {
    const query = new URLSearchParams({
      client_id: PROJECT.clientId,
      redirect_uri: PROJECT.redirectUris[0] ?? '',
      response_type: 'code',
      scope: 'openid',
    });
    return this.#request(`${REALM}/auth?${query}`);
  }

  /** Fills in the form of the page. */
  async fillIn(page: Response, fields: Record<string, string>): Promise<Response> {
    const html = await page.text();
    const action = /<form[^>]*\saction="([^"]+)"/.exec(html)?.[1];
    if (!action) throw new Error(`There is no form on this page:\n${html}`);
    const body = new URLSearchParams(fields);
    return this.#request(action.replaceAll('&amp;', '&'), { method: 'POST', body });
  }

  async signIn(username: string, password: string): Promise<Tokens> {
    return this.exchange(await this.fillIn(await this.goToProject(), { username, password }));
  }

  /** What the project does with the way back: it gets the tokens. */
  async exchange(wayBack: Response): Promise<Tokens> {
    const location = wayBack.headers.get('location') ?? '';
    const code = URL.canParse(location) ? new URL(location).searchParams.get('code') : null;
    if (!code) throw new Error(`Not signed in, ${wayBack.status}: ${await wayBack.text()}`);
    return tokensOf(this.#server, code);
  }
}

/** What the project gets for the code that is in the way back. */
export async function tokensOf(server: Server, code: string): Promise<Tokens> {
  const tokens = await askForTokens(server, 'vyoh', {
    grant_type: 'authorization_code',
    client_id: PROJECT.clientId,
    client_secret: PROJECT.secret,
    redirect_uri: PROJECT.redirectUris[0] ?? '',
    code,
  });
  if (!tokens.ok) throw new Error(`No tokens: ${await tokens.text()}`);
  const { access_token } = (await tokens.json()) as { access_token: string };
  return { signedBy: part(access_token, 0).kid, access: part(access_token, 1) };
}

export function askForTokens(
  server: Server,
  realm: string,
  body: Record<string, string>,
): Promise<Response> {
  const path = `/realms/${realm}/protocol/openid-connect/token`;
  return server.request(path, { method: 'POST', body: new URLSearchParams(body) });
}

const part = (token: string, index: number) =>
  JSON.parse(Buffer.from(token.split('.')[index] ?? '', 'base64url').toString());

/** The admin API of the realm, with one of the keys that the server makes. */
export class Admin {
  readonly #server: Server;
  readonly #key: 'settings' | 'deployer';

  constructor(server: Server, key: 'settings' | 'deployer') {
    this.#server = server;
    this.#key = key;
  }

  async request(method: string, path: string, body?: unknown): Promise<Response> {
    const realm = this.#key === 'settings' ? 'master' : 'vyoh';
    const tokens = await askForTokens(this.#server, realm, {
      grant_type: 'client_credentials',
      client_id: this.#key,
      client_secret: this.#server.secrets[this.#key],
    });
    const { access_token } = (await tokens.json()) as { access_token: string };
    const headers = { authorization: `Bearer ${access_token}`, 'content-type': 'application/json' };
    const sent = body === undefined ? {} : { body: JSON.stringify(body) };
    return this.#server.request(`/admin/realms/vyoh${path}`, { method, headers, ...sent });
  }

  // biome-ignore lint/suspicious/noExplicitAny: Keycloak's own forms, which only the tests read.
  async get(path: string): Promise<any> {
    const answer = await this.request('GET', path);
    if (!answer.ok) throw new Error(`GET ${path} is ${answer.status}: ${await answer.text()}`);
    return answer.json();
  }

  async change(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<void> {
    const answer = await this.request(method, path, body);
    if (!answer.ok)
      throw new Error(`${method} ${path} is ${answer.status}: ${await answer.text()}`);
  }

  /**
   * Changes the settings of the realm by hand. All of them go along, because Keycloak
   * leaves out those for passkeys, without a word, when one of them is missing.
   */
  async changeRealm(changes: Record<string, unknown>): Promise<void> {
    await this.change('PUT', '', { ...(await this.get('')), ...changes });
    const after = await this.get('');
    for (const [name, value] of Object.entries(changes))
      if (after[name] !== value) throw new Error(`Keycloak left ${name} at ${after[name]}.`);
  }

  /** An account as the owner makes one. Returns its id. */
  async makeAccount(
    username: string,
    password: string,
    roles: string[] = [],
    others: Record<string, unknown> = {},
  ): Promise<string> {
    await this.change('POST', '/users', {
      username,
      email: `${username}@example.com`,
      firstName: username,
      lastName: 'Example',
      enabled: true,
      credentials: [{ type: 'password', value: password, temporary: false }],
      ...others,
    });
    const [{ id }] = await this.get(`/users?exact=true&username=${username}`);
    const found = await Promise.all(roles.map((role) => this.get(`/roles/${role}`)));
    if (found.length > 0) await this.change('POST', `/users/${id}/role-mappings/realm`, found);
    return id;
  }

  /**
   * An account as it is before its first sign-in: with a password that was made for it,
   * and the request to add a passkey.
   */
  makeNewAccount(username: string, password: string, roles: string[] = []): Promise<string> {
    return this.makeAccount(username, password, roles, {
      requiredActions: ['webauthn-register-passwordless'],
      credentials: [{ type: 'password', value: password, temporary: true }],
    });
  }

  /** The registration with this name. */
  async client(clientId: string) {
    return (await this.get(`/clients?clientId=${clientId}`))[0];
  }
}

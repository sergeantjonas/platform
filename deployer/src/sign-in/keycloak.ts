/** Of each question. Keycloak on the same server answers within a tenth of a second. */
const ANSWER_MS = 5_000;
const REALM = 'vyoh';

/** The parts of a registration at Keycloak that count for us, as its admin API calls them. */
export type Registration = {
  clientId: string;
  description: string;
  secret: string;
  /** Where Keycloak may send a browser back to, each one written out. */
  redirectUris: string[];
};

/** The same for every registration. Each of these would open a way around the sign-in page. */
const ALWAYS = {
  enabled: true,
  protocol: 'openid-connect',
  publicClient: false,
  bearerOnly: false,
  consentRequired: false,
  clientAuthenticatorType: 'client-secret',
  standardFlowEnabled: true,
  implicitFlowEnabled: false,
  directAccessGrantsEnabled: false,
  serviceAccountsEnabled: false,
  // A token would otherwise name all of someone's rights.
  fullScopeAllowed: false,
  webOrigins: [],
  attributes: { 'pkce.code.challenge.method': 'S256' },
};

/** Keycloak's own form of a registration, which has more than we know. */
type Found = Record<string, unknown> & { id: string; clientId: string };

/** Makes a registration, or puts it right. Returns what it changed, if anything. */
export type Register = (wanted: Registration) => Promise<'all' | string[] | undefined>;

/**
 * Signs in with the deployer's key, which is good for a minute. No error here has
 * anything of what was sent or of what Keycloak answered, because both can have a secret.
 */
export async function signInToKeycloak(address: string, key: string): Promise<Register> {
  const answer = await ask(`${address}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: 'deployer',
      client_secret: key,
    }),
  });
  if (answer.status === 401) throw new Error('Keycloak does not take the key of the deployer');
  const { access_token: token } = await read<{ access_token: string }>(answer, 'a sign-in');
  const clients = `${address}/admin/realms/${REALM}/clients`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  return async (registration) => {
    const { clientId } = registration;
    const wanted = { ...ALWAYS, ...registration };
    const query = new URLSearchParams({ clientId });
    // Only a good answer without it means that it is not there.
    const list = await read<Found[]>(await ask(`${clients}?${query}`, { headers }), clientId);
    const found = list.find((one) => one.clientId === clientId);
    if (!found) {
      const made = await ask(clients, { method: 'POST', headers, body: JSON.stringify(wanted) });
      if (!made.ok) throw new Error(`Keycloak answered ${made.status} to making ${clientId}`);
      return 'all';
    }
    const other = Object.entries(wanted).filter(([name, value]) => !covers(found[name], value));
    if (other.length === 0) return undefined;
    // Keycloak refuses all of it when it has a rule about tokens, which the deployer may
    // not write, and leaves alone what is not in here.
    const { protocolMappers: _, ...rest } = found;
    const attributes = { ...(found.attributes as object), ...wanted.attributes };
    const changed = await ask(`${clients}/${found.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...rest, ...wanted, attributes }),
    });
    if (!changed.ok) throw new Error(`Keycloak answered ${changed.status} to changing ${clientId}`);
    return other.map(([name]) => name);
  };
}

/** Whether what is there has all that is wanted. Keycloak gives a list in any order. */
function covers(found: unknown, wanted: unknown): boolean {
  if (Array.isArray(wanted)) {
    if (!Array.isArray(found) || found.length !== wanted.length) return false;
    return wanted.every((one) => found.includes(one));
  }
  if (typeof wanted === 'object' && wanted !== null) {
    if (typeof found !== 'object' || found === null) return false;
    return Object.entries(wanted).every(([name, value]) =>
      covers((found as Record<string, unknown>)[name], value),
    );
  }
  return found === wanted;
}

async function ask(url: string, init: RequestInit): Promise<Response> {
  try {
    const signal = AbortSignal.timeout(ANSWER_MS);
    const response = await fetch(url, { ...init, redirect: 'error', signal });
    // Reads all of it now, so that the limit counts for that too.
    return new Response(await response.arrayBuffer(), { status: whole(response.status) });
  } catch (error) {
    const isSlow = (error as Error).name === 'TimeoutError';
    throw new Error(
      isSlow
        ? `Keycloak gave no answer within ${ANSWER_MS / 1000} seconds`
        : 'Keycloak cannot be reached',
    );
  }
}

/** A `Response` made here may not have a status without a body, such as 204. */
const whole = (status: number) => (status === 204 ? 200 : status);

async function read<Answer>(answer: Response, what: string): Promise<Answer> {
  if (!answer.ok) throw new Error(`Keycloak answered ${answer.status} to ${what}`);
  try {
    return (await answer.json()) as Answer;
  } catch {
    // The error of the parser would quote it.
    throw new Error(`Keycloak answered something else than JSON to ${what}`);
  }
}

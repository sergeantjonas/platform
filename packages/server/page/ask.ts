import type { StandardSchemaV1 } from '@standard-schema/spec';

/** The server said no, such as a 401 or a 404. The message is its own text, for the visitor. */
export class Refused extends Error {
  override readonly name = 'Refused';
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** No answer, or a fault of the server. Asking again can help. */
export class Unreachable extends Error {
  override readonly name = 'Unreachable';
}

/** An answer, but not as its contract says. Asking again does not help. */
export class UnexpectedAnswer extends Error {
  override readonly name = 'UnexpectedAnswer';
}

type Options = Omit<RequestInit, 'body'> & {
  /** Sent as JSON, with POST unless `method` says otherwise. */
  body?: unknown;
};

/**
 * Asks the server, and gives back what it answers once that fits the contract. Otherwise
 * it throws one of the three errors above. What was cancelled with `signal` throws what
 * `fetch` throws.
 */
export async function ask<Schema extends StandardSchemaV1>(
  address: string,
  schema: Schema,
  { body, ...options }: Options = {},
): Promise<StandardSchemaV1.InferOutput<Schema>> {
  // What comes after it can hold what someone typed, and these texts end in the log.
  const [asked] = address.split('?');
  const lost = (error: unknown) => {
    if (options.signal?.aborted) throw error;
    throw new Unreachable(`${asked} did not answer.`, { cause: error });
  };

  if (body !== undefined) {
    const headers = new Headers(options.headers);
    headers.set('content-type', 'application/json');
    options = { method: 'POST', ...options, headers };
  }
  const response = await fetch(address, { ...options, body: JSON.stringify(body) }).catch(lost);
  if (response.status >= 500) throw new Unreachable(`${asked} answered with ${response.status}.`);

  // An answer without content, or one that is no JSON, is left to the schema. Any other
  // error is a connection that broke off.
  const answer = await response.json().catch((error: unknown) => {
    if (!(error instanceof SyntaxError)) lost(error);
  });
  if (!response.ok) {
    // What stands in front of the server refuses in a form of its own.
    const text = typeof answer?.message === 'string' && answer.message;
    throw new Refused(response.status, text || `The server answered with ${response.status}.`);
  }
  const result = await schema['~standard'].validate(answer);
  if (result.issues) {
    const said = result.issues.slice(0, 3).map(({ path = [], message }) => {
      const names = path.map((part) => (typeof part === 'object' ? part.key : part));
      return names.length > 0 ? `${names.join('.')}: ${message}` : message;
    });
    const text = `${asked} does not answer as its contract says: ${said.join('; ')}`;
    // A page shows the visitor the same as for an outage, so the cause goes here.
    console.error(text);
    throw new UnexpectedAnswer(text);
  }
  return result.value as StandardSchemaV1.InferOutput<Schema>;
}

/**
 * The rule for `retry` of TanStack Query: once more, and only when that can help. Not for
 * its mutations, because what they ask for could then happen twice.
 */
export const retry = (failures: number, error: unknown): boolean =>
  failures < 1 && error instanceof Unreachable;

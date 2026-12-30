import type { StandardSchemaV1 } from '@standard-schema/spec';

/** One thing that is wrong with a request, as `Refusal` of `@vyoh/server` says it. */
export type Issue = {
  /** Which part of the request. A form looks at `body`. */
  in: 'body' | 'query' | 'path' | 'header';
  /** The way to the field: `['guests', 0, 'name']`. Empty for the whole. */
  path: readonly (string | number)[];
  message: string;
};

/** The server said no, such as a 401 or a 404. The message is its own text, for the visitor. */
export class Refused extends Error {
  override readonly name = 'Refused';
  readonly status: number;
  /** What is wrong with which field. Often empty. */
  readonly issues: readonly Issue[];
  constructor(status: number, message: string, issues: readonly Issue[] = []) {
    super(message);
    this.status = status;
    this.issues = issues;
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
  /** Sent as JSON, and a file as it is. With POST unless `method` says otherwise. */
  body?: unknown;
  /**
   * After how many milliseconds it gives up, a whole number above zero. Left out, that is
   * 15 seconds, and more when much is sent.
   */
  timeout?: number;
};

// Well over what the server gives one query, with its wait for a connection.
const TIME_LIMIT_MS = 15_000;
// A slow phone sends about this much, and a page cannot see how far it has come.
const BYTES_PER_MS = 50;

let hear: (answer: Response) => void = () => {};
/** For `onNewVersion`, which looks in each answer for the version of the page. */
export function hearAnswers(listener: (answer: Response) => void): void {
  hear = listener;
}

let hearSignedOut: (askedAt: number) => void = () => {};
/** For `useUser`, because a session can end while a page is open. */
export function onSignedOut(listener: (askedAt: number) => void): void {
  hearSignedOut = listener;
}

/**
 * Asks the server, and gives back what it answers once that fits the contract. Otherwise
 * it throws one of the three errors above. What was cancelled with `signal` throws what
 * `fetch` throws.
 */
export async function ask<Schema extends StandardSchemaV1>(
  address: string,
  schema: Schema,
  { body, timeout, ...options }: Options = {},
): Promise<StandardSchemaV1.InferOutput<Schema>> {
  // What comes after it can hold what someone typed, and these texts end in the log.
  const [asked] = address.split('?');
  const isFile = body instanceof Blob;
  const sent = isFile ? body : JSON.stringify(body);
  const size = sent instanceof Blob ? sent.size : (sent?.length ?? 0);
  const limit = timeout ?? TIME_LIMIT_MS + Math.floor(size / BYTES_PER_MS);
  const outOfTime = AbortSignal.timeout(limit);
  const cancelled = options.signal;
  const lost = (error: unknown) => {
    if (cancelled?.aborted) throw error;
    const within = outOfTime.aborted ? ` within ${limit / 1_000} s` : '';
    throw new Unreachable(`${asked} did not answer${within}.`, { cause: error });
  };

  if (body !== undefined) {
    const headers = new Headers(options.headers);
    // A browser does not know the type of every file, and Fastify refuses one without.
    const own = isFile && (body.type || headers.get('content-type') || 'application/octet-stream');
    headers.set('content-type', own || 'application/json');
    options = { ...options, method: options.method ?? 'POST', headers };
  }
  // Also for the content of the answer, which can stop halfway.
  const signal = cancelled ? AbortSignal.any([cancelled, outOfTime]) : outOfTime;
  const askedAt = Date.now();
  const response = await fetch(address, { ...options, signal, body: sent }).catch(lost);
  hear(response);
  if (response.status === 401) hearSignedOut(askedAt);
  if (response.status >= 500) throw new Unreachable(`${asked} answered with ${response.status}.`);

  // An answer without content, or one that is no JSON, is left to the schema. Any other
  // error is a connection that broke off.
  const answer = await response.json().catch((error: unknown) => {
    // By its name, because an older Safari has it on another kind of error.
    if ((error as Error | null)?.name !== 'SyntaxError') lost(error);
  });
  if (!response.ok) {
    // What stands in front of the server refuses in a form of its own.
    const text = typeof answer?.message === 'string' && answer.message;
    throw new Refused(
      response.status,
      text || `The server answered with ${response.status}.`,
      Array.isArray(answer?.issues) ? answer.issues : [],
    );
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

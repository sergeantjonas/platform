import { STATUS_CODES } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { Refusal } from './refusal.ts';

/** Anything can be thrown, and a library may give its errors a status under either name. */
type Thrown = { message?: string; statusCode?: unknown; status?: unknown } | null | undefined;

/**
 * Keeps the text of an unexpected error out of the answer, because it can hold
 * anything, such as the address of a database. The log has it in full.
 *
 * Two ways around it are left. When a hook then fails on the answer to an
 * error, Fastify sends the text of that second error itself. And a project can
 * set an error handler of its own.
 */
export function hideServerErrors(app: FastifyInstance): void {
  app.setErrorHandler<Thrown>((error, request, reply) => {
    // Only what the error itself says counts. A status that the route had set
    // says nothing about an error that came after it.
    const status = [error?.statusCode, error?.status].find(isErrorStatus) ?? 500;
    reply.code(status);
    if (status < 500) {
      // Only from a refusal of our own: the issues of a library can hold what was sent.
      if (error instanceof Refusal && error.issues.length > 0) {
        request.log.info({ res: reply, err: error }, error.message);
        // Fastify adds a `code` when the request did not fit its schema.
        const { code, message, issues } = error as Refusal & { code?: string };
        reply.send({ statusCode: status, code, error: STATUS_CODES[status], message, issues });
        return;
      }
      // About the request, so whoever asked gets its text. The next handler,
      // which is Fastify's own, logs it and sends it.
      reply.send(error);
      return;
    }
    request.log.error({ req: request, res: reply, err: error }, error?.message);
    reply.send({
      statusCode: status,
      error: STATUS_CODES[status],
      message: 'The server could not answer this request.',
    });
  });
}

function isErrorStatus(status: unknown): status is number {
  return Number.isInteger(status) && Number(status) >= 400 && Number(status) <= 599;
}

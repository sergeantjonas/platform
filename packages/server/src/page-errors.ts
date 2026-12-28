import type { FastifyInstance } from 'fastify';

// Anyone can post here, also without a page. So an error is small, and no more than
// these are written. A stranger can then fill the log no faster than with any other route.
const MOST_BYTES = 8 * 1024;
const MOST_A_MINUTE = 10;

const text = (maxLength: number) => ({ type: 'string', maxLength });
const errorSchema = {
  type: 'object',
  properties: { kind: text(100), message: text(500), stack: text(1500), page: text(200) },
  required: ['kind', 'message', 'stack', 'page'],
  // Left out of the log, and not refused: a newer page may send more.
  additionalProperties: false,
};

/** Writes what `report` of `@vyoh/server/page` sends in the log. */
export async function pageErrors(app: FastifyInstance): Promise<void> {
  let written = 0;
  let leftOut = 0;
  let minute: NodeJS.Timeout | undefined;
  const endMinute = () => {
    if (leftOut > 0) app.log.warn({ leftOut }, 'more errors in the page, which are left out');
    clearTimeout(minute);
    minute = undefined;
    written = 0;
    leftOut = 0;
  };
  app.addHook('onClose', async () => endMinute());

  app.post(
    '/api/page-errors',
    {
      bodyLimit: MOST_BYTES,
      // Without the lines that every request gets, for the reason above.
      logLevel: 'warn',
      schema: { body: errorSchema },
    },
    async (request, reply) => {
      minute ??= setTimeout(endMinute, 60_000).unref();
      if (written < MOST_A_MINUTE) {
        written += 1;
        request.log.warn({ pageError: request.body }, 'an error in the page');
      } else {
        leftOut += 1;
      }
      return reply.code(204).send();
    },
  );
}

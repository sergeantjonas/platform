import type { ServerResponse } from 'node:http';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { makePlaceForCheck } from './database-check.ts';
import { hideServerErrors } from './errors.ts';
import { refuseOtherSites } from './other-sites.ts';
import platform from './plugin.ts';
import { addSchemas, type Server, type ToJsonSchema } from './schemas.ts';

/**
 * What is decided by whoever starts the app, such as `main.ts`, a test, or the
 * command that writes `contract.json`. A project's `buildApp` takes these and
 * passes them on.
 */
export type AppOptions = {
  /** Folder with the built page. Left out, only the API is served. */
  webRoot?: string;
  /** `false` keeps tests quiet. */
  logger?: boolean;
  /**
   * Called before the first route exists, so a plugin or a hook that is added
   * here sees all of them, also `/health`. A route's answers are JSON Schema by
   * then. The schemas of its request are the project's own, and `toJsonSchema`
   * converts those.
   */
  beforeRoutes?: (app: FastifyInstance, toJsonSchema: (schema: unknown) => unknown) => void;
};

export type ServerOptions = AppOptions & {
  /** The project's name, as in `platform.jsonc`. */
  name: string;
  /** For zod: `(schema) => z.toJSONSchema(schema, { io: 'input' })`. */
  toJsonSchema: ToJsonSchema;
};

// Docker kills a container ten seconds after asking it to stop. Giving up just
// before that leaves a log line instead of a silent kill.
const SHUTDOWN_TIMEOUT_MS = 8_000;

export function createServer(options: ServerOptions): Server {
  const { logger = true, beforeRoutes, toJsonSchema, ...platformOptions } = options;
  const app = Fastify({
    logger: logger && {
      level: process.env.LOG_LEVEL || 'info',
      name: options.name,
      serializers: { req: describe },
    },
    trustProxy: isNginx,
  });
  app.addHook('onRequest', forgetForwardedHost);
  // After the one above, because it looks at the host.
  refuseOtherSites(app);
  // Here and not in the plugin below, because a route keeps the error handler
  // that was set when its own plugin loaded.
  hideServerErrors(app);
  refuseRoutesOutsidePlugins(app);
  refuseRulesWithoutSignIn(app);
  makePlaceForCheck(app);
  const converter = addSchemas(app, toJsonSchema);
  beforeRoutes?.(app, converter);
  app.register(platform, platformOptions);
  return app.withTypeProvider();
}

/**
 * nginx is right in front of a project, and puts the address that it sees at the end
 * of `X-Forwarded-For`. The visitor can have typed what stands before that, so this
 * trusts one step and no more. It believes whoever connects, which on the server can
 * only be nginx or something on that machine: the deployer opens the port to no one else.
 */
const isNginx = (_address: string, step: number): boolean => step === 0;

// Fastify also believes this header once it trusts nginx, and nginx passes on what
// the visitor put in it. `request.host` would then be any site that they like.
function forgetForwardedHost(request: FastifyRequest, _reply: unknown, done: () => void): void {
  if ('x-forwarded-host' in request.raw.headers) delete request.raw.headers['x-forwarded-host'];
  done();
}

/** What the log says about a request. Not who asked, which nginx has in a log of its own. */
const describe = ({ method, url, headers }: FastifyRequest) => ({
  method,
  url,
  // Not `request.host`: the first line about a request comes before the hook above.
  host: headers.host ?? '',
});

// Fastify adds such a route at once, and loads plugins later. A plugin that was
// registered before it, such as the one that writes `contract.json`, would
// never hear of the route, and nothing would say so.
function refuseRoutesOutsidePlugins(app: FastifyInstance): void {
  let loading = false;
  app.register(
    fp(async () => {
      loading = true;
    }),
  );
  app.addHook('onRoute', ({ method, url }) => {
    if (loading) return;
    throw new Error(`Add ${method} ${url} in a plugin, and pass that to app.register().`);
  });
}

// Without sign-in nobody holds such a route to its rule, so it would be open to everyone.
function refuseRulesWithoutSignIn(app: FastifyInstance): void {
  app.addHook('onRoute', ({ method, url, config }) => {
    if (config?.allow === undefined || app.hasRequestDecorator('user')) return;
    throw new Error(`${method} ${url} says who may use it. Call addSignIn for that.`);
  });
}

/** The type of an answer that goes on for as long as the page is open. */
const STREAM = 'text/event-stream';
// How often a stop looks for live streams that began after it.
const LOOK_FOR_STREAMS_MS = 100;

/** Listens on `HOST` and `PORT`, and closes cleanly on SIGTERM or SIGINT. */
export async function start(app: Server): Promise<void> {
  let stopping = false;
  const streams = new Set<ServerResponse>();
  const remember = (answer: ServerResponse): void => {
    // Whoever asked can have left already, and then `close` does not come again.
    if (answer.destroyed) return;
    streams.add(answer);
    answer.once('close', () => streams.delete(answer));
  };
  const stop = (signal: NodeJS.Signals): void => {
    if (stopping) return;
    stopping = true;
    app.log.info({ signal }, 'shutting down');
    setTimeout(() => {
      app.log.error('shutdown took too long, exiting');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    // Fastify waits for every answer, and a live stream has no end of its own.
    endStreams(streams);
    setInterval(endStreams, LOOK_FOR_STREAMS_MS, streams).unref();
    // Stops taking connections and waits for the requests still being answered.
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        app.log.error(error, 'shutdown failed');
        process.exit(1);
      },
    );
  };
  // For a route that writes to `reply.raw` itself, which `onSend` never sees.
  // `EventSource` in a browser always asks for this type.
  app.addHook('onRequest', (request, reply, done) => {
    if (request.headers.accept?.includes(STREAM)) remember(reply.raw);
    done();
  });
  // A connection that is kept open would get its next request after the
  // server stopped listening, so every answer from now on closes it. Without
  // this, a request in flight at the signal held the shutdown until the timeout.
  app.addHook('onSend', async (_request, reply) => {
    if (stopping) reply.header('connection', 'close');
    if (isStream(reply.getHeader('content-type'))) remember(reply.raw);
    // Asked for as a stream, and answered with something else that has to be whole.
    else streams.delete(reply.raw);
  });
  // An answer whose headers had left before the signal still promised to keep
  // the connection. This closes it once that answer has been written out.
  app.addHook('onResponse', async (request) => {
    if (stopping) request.raw.socket.destroySoon();
  });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  await app.listen({
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT || 3000),
  });
  const { commit, deployNumber } = app.deployment;
  app.log.info({ commit, deployNumber }, 'started');
}

/** Ends the live streams that have begun, also those that have sent nothing yet. */
function endStreams(streams: Set<ServerResponse>): void {
  for (const answer of streams) {
    // Node does not tell a type that a route gave to `writeHead`. Without any, the
    // answer has not begun: a browser does not ask again after an empty one of no
    // type, and it does after a stream that ends.
    const type = answer.getHeader('content-type') ?? (answer.headersSent && STREAM);
    if (answer.writableEnded || !isStream(type)) continue;
    // What its route still writes before it hears of the end is an error, and one
    // that nobody listens to ends the process.
    answer.on('error', () => {});
    answer.end();
  }
}

const isStream = (type: unknown): boolean => typeof type === 'string' && type.includes(STREAM);

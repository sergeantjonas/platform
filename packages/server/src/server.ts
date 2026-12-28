import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { makePlaceForCheck } from './database-check.ts';
import { hideServerErrors } from './errors.ts';
import platform from './plugin.ts';
import { type Server, type ToJsonSchema, useSchemas } from './schemas.ts';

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
  // Here and not in the plugin below, because a route keeps the error handler
  // that was set when its own plugin loaded.
  hideServerErrors(app);
  refuseRoutesOutsidePlugins(app);
  makePlaceForCheck(app);
  const converter = useSchemas(app, toJsonSchema);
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

/** Listens on `HOST` and `PORT`, and closes cleanly on SIGTERM or SIGINT. */
export async function start(app: Server): Promise<void> {
  let stopping = false;
  const stop = (signal: NodeJS.Signals): void => {
    if (stopping) return;
    stopping = true;
    app.log.info({ signal }, 'shutting down');
    setTimeout(() => {
      app.log.error('shutdown took too long, exiting');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    // Stops taking connections and waits for the requests still being answered.
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        app.log.error(error, 'shutdown failed');
        process.exit(1);
      },
    );
  };
  // A connection that is kept open would get its next request after the
  // server stopped listening, so every answer from now on closes it. Without
  // this, a request in flight at the signal held the shutdown until the timeout.
  app.addHook('onSend', async (_request, reply) => {
    if (stopping) reply.header('connection', 'close');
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

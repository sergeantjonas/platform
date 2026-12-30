import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { takeDatabaseCheck } from './database-check.ts';
import { type Deployment, readDeployment } from './deployment.ts';
import { pageErrors } from './page-errors.ts';
import type { Contract } from './schemas.ts';

const A_YEAR = 'public, max-age=31536000, immutable';

const healthContract: Contract = {
  users: ['platform deploy', 'the deployer', 'the status page'],
  expect: 'Always. The deployer asks every second during a deploy.',
  whenDown: 'A deploy goes back to the previous version, and the status page shows it as down.',
};

// Projects run different versions of this package while the same tools ask them
// all. So a field may be added here, and never renamed or removed. In plain JSON
// Schema, because this package knows no library.
const healthSchema = (status: string) => ({
  type: 'object',
  properties: {
    status: { type: 'string', const: status },
    commit: { type: 'string' },
    deployNumber: { type: ['integer', 'null'] },
  },
  required: ['status', 'commit', 'deployNumber'],
});
const GOOD = 'ok';
const NO_DATABASE = 'the database does not answer';

async function platform(
  app: FastifyInstance,
  options: { name: string; webRoot?: string },
): Promise<void> {
  const deployment = readDeployment(options.name);
  app.decorate('deployment', deployment);
  const databaseAnswers = takeDatabaseCheck(app);

  // Asked every few seconds by Docker, so its requests stay out of the logs.
  app.get(
    '/health',
    {
      logLevel: 'warn',
      config: { contract: healthContract },
      schema: {
        response: {
          200: healthSchema(GOOD),
          // Only with a database, so nothing changes in the contract of the others.
          ...(databaseAnswers && { 503: healthSchema(NO_DATABASE) }),
        },
      },
    },
    async (_request, reply) => {
      reply.header('cache-control', 'no-store');
      const { commit, deployNumber } = deployment;
      if (databaseAnswers && !(await databaseAnswers())) {
        return reply.code(503).send({ status: NO_DATABASE, commit, deployNumber });
      }
      return { status: GOOD, commit, deployNumber };
    },
  );

  // Also when the page is not built, because `pnpm dev` serves it from elsewhere.
  if (options.webRoot !== undefined) app.register(pageErrors);

  const webRoot = findWebRoot(app, options.webRoot);
  const pageVersion = webRoot && readPageVersion(webRoot, deployment);
  if (pageVersion) {
    app.addHook('onRequest', (request, reply, done) => {
      // The files that are kept for a year would name an old one.
      if (!request.url.startsWith('/assets/')) {
        reply.header('server-timing', `page;desc="${pageVersion}"`);
      }
      done();
    });
  }
  if (webRoot !== undefined) {
    await app.register(fastifyStatic, {
      root: webRoot,
      // The build wrote a .br and a .gz beside each file; nothing is compressed per request.
      preCompressed: true,
      // One route per file, listed at the start. A folder or a missing file is
      // then no route at all and ends in the handler below, like `/` does.
      wildcard: false,
      index: false,
      cacheControl: false,
      setHeaders: (reply, path) => {
        // Vite puts a content hash in every name under assets/, so those never
        // change. Everything else is checked again on each visit.
        const hashed = relative(webRoot, path).startsWith(`assets${sep}`);
        reply.header('cache-control', hashed ? A_YEAR : 'no-cache');
      },
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split('?', 1)[0] ?? '';

    if (path === '/api' || path.startsWith('/api/')) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Route ${request.method}:${path} not found`,
      });
    }

    if (webRoot !== undefined && isPageAddress(request.method, path)) {
      // The router in the browser decides what the address shows.
      return reply.code(200).sendFile('index.html');
    }

    // A missing file must not get the page: a tab from before a deploy would
    // run HTML as script, and a cache could keep it under the file's name.
    return reply
      .code(404)
      .header('cache-control', 'no-store')
      .type('text/plain; charset=utf-8')
      .send('Not found\n');
  });
}

function findWebRoot(app: FastifyInstance, webRoot: string | undefined): string | undefined {
  if (webRoot === undefined || existsSync(webRoot)) return webRoot;
  // In an image this is a broken build, and failing here keeps it from going live.
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`The built page is missing: ${webRoot} does not exist.`);
  }
  app.log.warn({ webRoot }, 'no built page, serving the API only');
  return undefined;
}

/**
 * Stays the same as long as the built page does, because `index.html` names its files by
 * their hash. A page can read this header of its own address, and no ordinary one, and
 * compares it with the one of each answer.
 */
function readPageVersion(webRoot: string, { commit }: Deployment): string | undefined {
  const page = join(webRoot, 'index.html');
  if (commit === 'unknown' || !existsSync(page)) return undefined;
  return createHash('sha256').update(readFileSync(page)).digest('hex').slice(0, 12);
}

/** An address the page's router handles: a GET for a path whose last part has no extension. */
function isPageAddress(method: string, path: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  return !path.slice(path.lastIndexOf('/') + 1).includes('.');
}

export default fp(platform, { name: 'platform', fastify: '5.x' });

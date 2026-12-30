// A small project with sign-in, which `start-app.ts` starts as a process of its own.
import { createServer, type Server, start } from '@vyoh/server';
import { addSignIn, userOf } from '@vyoh/server/sign-in';

const app = createServer({
  name: process.env.PROJECT ?? 'notes',
  toJsonSchema: (schema) => schema,
});
addSignIn(app, { demo: true });
app.register(async (api: Server) => {
  api.get('/api/anyone', { config: { allow: 'anyone' } }, async ({ user }) => ({ user }));
  api.get('/api/notes', { config: { allow: 'signed-in' } }, async (request) => userOf(request));
  api.post('/api/notes', { config: { allow: 'signed-in' } }, async (request) => userOf(request));
  api.get('/api/owner', { config: { allow: 'owner' } }, async (request) => userOf(request));
  // Takes as long as the test wants.
  const waiting: (() => void)[] = [];
  api.get('/api/held', { config: { allow: 'signed-in' } }, async ({ log }) => {
    log.info('held');
    await new Promise<void>((done) => waiting.push(done));
    return {};
  });
  api.post('/api/let-go', { config: { allow: 'anyone' } }, async () => {
    for (const done of waiting) done();
    return {};
  });
  api.get('/*', async (_request, reply) =>
    reply.type('text/html').send('<!doctype html><link rel="icon" href="data:,"><h1>Notes</h1>'),
  );
});
await start(app);

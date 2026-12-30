// A small project with sign-in, which `start-app.ts` starts as a process of its own.
import { createServer, type Server, start } from '@vyoh/server';
import { addSignIn, userOf } from '@vyoh/server/sign-in';

const app = createServer({
  name: process.env.PROJECT ?? 'notes',
  toJsonSchema: (schema) => schema,
  webRoot: process.env.WEB_ROOT ?? '',
});
addSignIn(app, { demo: true });
app.register(async (api: Server) => {
  api.get('/api/anyone', { config: { allow: 'anyone' } }, async ({ user }) => ({ user }));
  api.get('/api/notes', { config: { allow: 'signed-in' } }, async (request) => userOf(request));
  api.post('/api/notes', { config: { allow: 'signed-in' } }, async (request) => userOf(request));
  api.get('/api/owner', { config: { allow: 'owner' } }, async (request) => userOf(request));
});
await start(app);

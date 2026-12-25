// The app that `start-app.ts` starts as a process of its own.
import { setTimeout as wait } from 'node:timers/promises';
import { createServer, type Server, start } from '@vyoh/server';

const app = createServer({ name: 'test', toJsonSchema: (schema) => schema });
app.register(async (api: Server) => {
  api.get('/slow', async () => {
    await wait(500);
    return 'done';
  });
  api.get('/slow-text', async (_request, reply) => {
    reply.raw.write('first ');
    await wait(500);
    reply.raw.end('last');
    return reply;
  });
  api.get('/broken', async () => {
    throw new Error('no answer from 10.0.0.4:5432');
  });
  api.get('/never', () => new Promise(() => {}));
});
await start(app);

// The app that `shutdown.test.ts` starts as a process of its own and stops.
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
  api.get('/never', () => new Promise(() => {}));
});
await start(app);

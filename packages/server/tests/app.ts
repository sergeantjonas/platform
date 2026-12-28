// The app that `start-app.ts` starts as a process of its own.
import { Readable } from 'node:stream';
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
  // It writes all the time, so also between its end and the moment that it hears of that.
  api.get('/live', (_request, reply) => {
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
    const writing = setInterval(() => reply.raw.write('data: more\n\n'), 1);
    reply.raw.once('close', () => clearInterval(writing));
  });
  api.get('/live-from-a-source', async (_request, reply) => {
    const source = Readable.from(events());
    return reply.type('text/event-stream').send(source);
  });
  api.get('/live-in-a-moment', async (_request, reply) => {
    await wait(500);
    return reply.type('text/event-stream').send(Readable.from(events()));
  });
});

async function* events() {
  for (;;) {
    yield 'data: more\n\n';
    await wait(50);
  }
}

await start(app);

// The app that `start-app.ts` starts as a process of its own.
import { PassThrough, Readable } from 'node:stream';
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
  api.get('/slow-pieces', async (_request, reply) => reply.send(Readable.from(pieces())));
  api.get('/broken', async () => {
    throw new Error('no answer from 10.0.0.4:5432');
  });
  api.get('/never', () => new Promise(() => {}));
  api.get('/live', (_request, reply) => {
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
    const writing = setInterval(() => reply.raw.write('data: more\n\n'), 50);
    reply.raw.once('close', () => clearInterval(writing));
    // Right after the server ended it, and before this route can have heard of that.
    process.once('SIGTERM', () => {
      for (const late of ['one', 'two']) reply.raw.write(`data: ${late}\n\n`);
    });
  });
  api.get('/live-and-quiet', async (_request, reply) =>
    reply.type('text/event-stream').send(new PassThrough()),
  );
  api.get('/live-from-a-source', async (_request, reply) => {
    const source = Readable.from(events());
    return reply.type('text/event-stream').send(source);
  });
  api.get('/live-in-a-moment', async (_request, reply) => {
    await wait(500);
    return reply.type('text/event-stream').send(Readable.from(events()));
  });
});

async function* pieces() {
  yield 'first ';
  await wait(500);
  yield 'last';
}

async function* events() {
  for (;;) {
    yield 'data: more\n\n';
    await wait(50);
  }
}

await start(app);

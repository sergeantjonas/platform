import { type AppOptions, createServer, type Server } from '@vyoh/server';
import { openDatabase } from '@vyoh/server/database';
import { en } from 'zod/locales';
import * as z from 'zod/mini';
import pkg from '../../package.json' with { type: 'json' };
import * as schema from './db/schema.ts';
import { hello } from './hello.ts';
import { notes } from './notes.ts';

z.config(en());

export function buildApp(options: AppOptions = {}): Server {
  const app = createServer({
    name: pkg.name,
    toJsonSchema: (schema) => z.toJSONSchema(schema, { io: 'input' }),
    ...options,
  });
  const db = openDatabase(app, schema);
  app.register(hello, { prefix: '/api' });
  app.register(notes(db), { prefix: '/api' });
  return app;
}

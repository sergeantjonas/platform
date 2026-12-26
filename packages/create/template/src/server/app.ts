import { type AppOptions, createServer, type Server } from '@vyoh/server';
import { openDatabase } from '@vyoh/server/database'; // database
import { en } from 'zod/locales';
import * as z from 'zod/mini';
import pkg from '../../package.json' with { type: 'json' };
import * as schema from './db/schema.ts'; // database
import { hello } from './hello.ts';
import { notes } from './notes.ts'; // database

// zod/mini has no texts of its own: without these, a refused request only
// hears "Invalid input".
z.config(en());

export function buildApp(options: AppOptions = {}): Server {
  const app = createServer({
    name: pkg.name,
    toJsonSchema: (schema) => z.toJSONSchema(schema, { io: 'input' }),
    ...options,
  });
  const db = openDatabase(app, schema); // database
  app.register(hello, { prefix: '/api' });
  app.register(notes(db), { prefix: '/api' }); // database
  return app;
}

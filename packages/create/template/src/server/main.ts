import { join } from 'node:path';
import { start } from '@vyoh/server';
import { buildApp } from './app.ts';

await start(buildApp({ webRoot: join(import.meta.dirname, '../../dist/web') }));

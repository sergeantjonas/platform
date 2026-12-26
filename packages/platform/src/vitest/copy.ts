import { randomBytes } from 'node:crypto';
import { afterAll, inject } from 'vitest';
import { ask, localUrl } from '../lib/postgres.ts';

// Vitest runs this before every test file, so before that imports the app.
const { container, port, failure } = inject('vyohDatabase');
if (failure !== undefined) throw new Error(failure);
const name = `test_${randomBytes(6).toString('hex')}`;
ask(container, `create database ${name} template app owner app`);
process.env.DATABASE_URL = localUrl(port, name);

// After what the file itself does at its end. An app that just closed can still
// be connected for a moment.
afterAll(() => {
  ask(container, `drop database ${name} with (force)`);
});

import { join } from 'node:path';
import { readExamples } from '../lib/project.ts';

/**
 * For `test` in the project's `vitest.config.ts`. Every test file then has a
 * database of its own, with every migration and without data, and its address in
 * `DATABASE_URL`.
 */
export const testDatabase = {
  globalSetup: [join(import.meta.dirname, 'start.js')],
  setupFiles: [join(import.meta.dirname, 'copy.js')],
};

/**
 * For `test.env` in the same file: the examples of the project's secrets. `verify`
 * gives them by itself, and with this an editor and `pnpm vitest` have them too.
 */
export const exampleSecrets = readExamples;

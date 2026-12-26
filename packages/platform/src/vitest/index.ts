import { join } from 'node:path';

/**
 * For `test` in the project's `vitest.config.ts`. Every test file then has a
 * database of its own, with every migration and without data, and its address in
 * `DATABASE_URL`.
 */
export const testDatabase = {
  globalSetup: [join(import.meta.dirname, 'start.js')],
  setupFiles: [join(import.meta.dirname, 'copy.js')],
};

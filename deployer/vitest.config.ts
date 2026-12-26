import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: 'tests/versions.ts',
    // One for each of the slow files. They mostly wait, and GitHub's machine
    // would otherwise run three at a time and the last one after them.
    maxWorkers: 4,
    // A good version is watched for its full minute, and some tests need several.
    testTimeout: 300_000,
    hookTimeout: 180_000,
  },
});

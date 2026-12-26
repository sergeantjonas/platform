import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: 'tests/versions.ts',
    // One for each of the slow files. They mostly wait, and GitHub's machine
    // would otherwise run three at a time and the others after them.
    maxWorkers: 5,
    // In every file. A project takes up to three networks, and Docker has room for
    // about 30. With five at a time that ran out, and with three it was 22 at most.
    maxConcurrency: 3,
    // A good version is watched for its full minute, and some tests need several.
    testTimeout: 300_000,
    hookTimeout: 180_000,
  },
});

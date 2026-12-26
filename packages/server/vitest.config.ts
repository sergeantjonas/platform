import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: 'tests/build.ts',
    // Some wait for a limit of a few seconds, or for Docker.
    testTimeout: 60_000,
  },
});

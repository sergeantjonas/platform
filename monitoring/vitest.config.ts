import { defineConfig } from 'vitest/config';

// All tests look at the same stores, which are started once. Most of the time they wait.
export default defineConfig({
  test: {
    globalSetup: 'tests/setup.ts',
    sequence: { concurrent: true },
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});

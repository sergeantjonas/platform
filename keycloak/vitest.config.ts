import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: 'tests/setup.ts',
    // Each file has one Keycloak, and its tests use it one after the other. The
    // first start is the slow part, so the files run at the same time.
    testTimeout: 120_000,
    hookTimeout: 240_000,
  },
});

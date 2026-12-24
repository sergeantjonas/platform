import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: 'tests/versions.ts',
    // A good version is watched for its full minute.
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});

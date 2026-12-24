import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: 'tests/versions.ts',
    // A good version is watched for its full minute, and some tests need several.
    testTimeout: 300_000,
    hookTimeout: 180_000,
  },
});

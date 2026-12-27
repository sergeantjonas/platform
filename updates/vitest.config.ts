import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // The first run fetches Renovate's image, which is 400 MB.
    testTimeout: 180_000,
    hookTimeout: 300_000,
  },
});

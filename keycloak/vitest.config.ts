import { defineConfig } from 'vitest/config';

const PAGES = 'tests/pages.test.ts';

export default defineConfig({
  test: {
    // Each file has one Keycloak. The first start is the slow part, so those files run
    // at the same time. The pages come after them, because they keep every core busy
    // and one of the others looks at the clock.
    projects: [
      {
        test: {
          name: 'image',
          include: ['tests/**/*.test.ts'],
          exclude: [PAGES],
          globalSetup: 'tests/setup.ts',
          sequence: { groupOrder: 0 },
          testTimeout: 120_000,
          hookTimeout: 240_000,
        },
      },
      {
        test: {
          name: 'pages',
          include: [PAGES],
          sequence: { groupOrder: 1 },
          testTimeout: 120_000,
          hookTimeout: 240_000,
          maxConcurrency: 4,
        },
      },
    ],
  },
});

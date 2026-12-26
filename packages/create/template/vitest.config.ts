import { testDatabase } from '@vyoh/platform/vitest'; // database
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    ...testDatabase, // database
  },
});

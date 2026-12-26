import { testDatabase } from '@vyoh/platform/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    ...testDatabase,
  },
});

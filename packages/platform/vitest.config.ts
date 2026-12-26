import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Not in the folders, which hold files of a project.
    include: ['tests/*.test.ts'],
    globalSetup: 'tests/build.ts',
  },
});

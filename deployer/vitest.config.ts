import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Those that use the deployer's own image end in `.image.test.ts`. The pipeline
    // runs them in the job that builds it, and the others in the parts of
    // tests/verify-part.ts, which have a higher `maxConcurrency`.
    include: ['tests/**/*.test.ts'],
    globalSetup: 'tests/versions.ts',
    // Room for all the slow files of the job with the image. They mostly wait, and
    // GitHub's machine would otherwise run three at a time and the others after them.
    maxWorkers: 5,
    // In every file. A project takes up to three networks, and Docker has room for
    // about 30. With five at a time that ran out. A run of all files, which `pnpm test`
    // does, also ran out with three and five files at once, so that takes four files.
    maxConcurrency: 3,
    // A good version is watched for its full minute, and some tests need several.
    testTimeout: 300_000,
    hookTimeout: 180_000,
  },
});

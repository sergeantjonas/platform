import type { TestProject } from 'vitest/node';
import { buildPrevious } from './previous.ts';

declare module 'vitest' {
  interface ProvidedContext {
    previous: { tag: string; keycloak: string };
  }
}

/** Before all tests, because the build takes every core and one test looks at the clock. */
export default function setup(project: TestProject) {
  project.provide('previous', buildPrevious());
}

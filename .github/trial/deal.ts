import type { Reporter } from '@playwright/test/reporter';

/** Deals the tests out one by one, where Playwright cuts the list in pieces. */
export default class Deal implements Reporter {
  preprocess({ config, suite, testRun }: Parameters<NonNullable<Reporter['preprocess']>>[0]) {
    const { shard } = config;
    if (shard === null) return;
    testRun.skipSharding();
    for (const [index, project] of suite.suites.entries()) {
      const tests = project
        .allTests()
        .toSorted(
          (a, b) =>
            a.location.file.localeCompare(b.location.file) || a.location.line - b.location.line,
        );
      for (const [at, one] of tests.entries()) {
        if ((at + index) % shard.total !== shard.current - 1) testRun.exclude(one);
      }
    }
  }
  printsToStdio() {
    return false;
  }
}

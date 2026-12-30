// Gives each share of the page tests its part of them. Playwright by itself cuts its list
// in pieces, with all tests of one browser after those of the other. With four shares of
// ui-page the first then took 350 seconds and the last 36, and dealt out like this they
// take 143 to 160. It is a reporter, because Playwright lets those choose the tests.

import type { FullConfig, Reporter, Suite, TestCase } from '@playwright/test/reporter';

type Choice = Parameters<NonNullable<Reporter['preprocess']>>[0];
/** Tests that have to stay together. */
type Group = { at: Suite | TestCase; tests: number };

export default class Deal implements Reporter {
  async preprocess({ config, suite, testRun }: Choice): Promise<void> {
    const { shard } = config;
    if (shard === null) return;
    testRun.skipSharding();
    const always = runsForOthers(config, suite);
    const dealt = Array.from({ length: shard.total }, () => 0);
    for (const project of suite.suites) {
      if (always.has(project.title)) continue;
      const groups = new Map<Suite | TestCase, Group>();
      for (const test of project.allTests()) {
        const at = keptTogether(test, testRun) ?? test;
        const group = groups.get(at) ?? { at, tests: 0 };
        group.tests += 1;
        groups.set(at, group);
      }
      for (const group of [...groups.values()].toSorted(byPlace)) {
        const next = dealt.indexOf(Math.min(...dealt));
        dealt[next] = (dealt[next] ?? 0) + group.tests;
        if (next !== shard.current - 1) testRun.exclude(group.at);
      }
    }
  }

  printsToStdio(): boolean {
    return false;
  }
}

/**
 * The projects that prepare or clean up for one that has tests here. Playwright runs those
 * in every share, and refuses a change in them.
 */
function runsForOthers({ projects }: FullConfig, suite: Suite): Set<string> {
  const withTests = suite.suites.filter((project) => project.allTests().length > 0);
  const found = new Set<string>();
  const addOthersOf = (name: string): void => {
    for (const { dependencies, teardown } of projects.filter((one) => one.name === name)) {
      for (const other of teardown === undefined ? dependencies : [...dependencies, teardown]) {
        if (found.has(other)) continue;
        found.add(other);
        addOthersOf(other);
      }
    }
  };
  for (const { title } of withTests) addOthersOf(title);
  return found;
}

/** The outermost part of its file whose tests run one after the other, if it is in one. */
function keptTogether(test: TestCase, testRun: Choice['testRun']): Suite | undefined {
  let found: Suite | undefined;
  for (let at: Suite | undefined = test.parent; at !== undefined; at = at.parent) {
    if (at.type !== 'file' && at.type !== 'describe') break;
    if (testRun.mode(at) !== 'parallel') found = at;
  }
  return found;
}

/** Tests that a loop makes are on one line and take about as long, so those are dealt in turn. */
function byPlace({ at: a }: Group, { at: b }: Group): number {
  const [one, other] = [a.location, b.location];
  if (one === undefined || other === undefined) return 0;
  if (one.file !== other.file) return one.file < other.file ? -1 : 1;
  return one.line - other.line || one.column - other.column;
}

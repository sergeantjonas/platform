import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { Api } from '../../packages/platform/src/lib/github.ts';
import { PLANNED_TITLE, planJobs } from '../lib/plan.ts';

const MONDAY = '2026-12-28T06:47:00+01:00';
const run = (created_at: string, conclusion: string | null, display_title = PLANNED_TITLE) => ({
  ...{ display_title, conclusion },
  created_at: new Date(created_at).toISOString(),
});
const MORNING = run('2026-12-28T05:17:00+01:00', 'success');

function planAll(now: string, runs: object[], start: { planned?: boolean; again?: boolean } = {}) {
  const api = ((path: string) => {
    expect(path).toMatch(
      /^repos\/me\/platform\/actions\/workflows\/updates\.yml\/runs\?branch=main&/,
    );
    return { workflow_runs: runs };
  }) as Api;
  return planJobs(
    { api, now: () => Date.parse(now) },
    { repo: 'me/platform', planned: true, again: false, ...start },
  );
}

const plan = (...asked: Parameters<typeof planAll>) => planAll(...asked).jobs;

test('a day with two planned starts gives one run', () => {
  expect(plan(MONDAY, [])).toBe('everything');
  expect(plan(MONDAY, [MORNING])).toBe('nothing');
  expect(plan(MONDAY, [run('2026-12-28T05:17:00+01:00', 'failure')])).toBe('nothing');
});

test.each([
  ['one that was stopped', run('2026-12-28T05:17:00+01:00', 'cancelled')],
  ['one that still runs, such as this one', run(MONDAY, null)],
  ['one by hand', run('2026-12-28T05:17:00+01:00', 'success', 'updates')],
])('%s does not count as the planned run of the day', (_, other) => {
  expect(plan(MONDAY, [other])).toBe('everything');
});

test('a day begins at midnight in Brussels, and not in UTC', () => {
  const evening = run('2026-12-28T23:30:00+01:00', 'success');
  expect(plan('2026-12-29T00:30:00+01:00', [evening])).toBe('everything');
});

test('on a Friday only Node is checked, and in a weekend nothing', () => {
  expect(plan('2027-01-01T05:17:00+01:00', [])).toBe('node');
  expect(plan('2027-01-02T00:30:00+01:00', [])).toBe('nothing');
  expect(plan('2027-01-03T05:17:00+01:00', [])).toBe('nothing');
});

test('a run by hand always goes on, and so does one that is repeated', () => {
  expect(plan(MONDAY, [MORNING], { planned: false })).toBe('everything');
  expect(plan('2027-01-02T12:00:00+01:00', [], { planned: false })).toBe('everything');
  expect(plan(MONDAY, [MORNING], { again: true })).toBe('everything');
  expect(plan('2027-01-02T12:00:00+01:00', [], { again: true })).toBe('everything');
});

test('it goes on when GitHub does not say which runs there were', () => {
  const api: Api = () => {
    throw new Error('away');
  };
  const { jobs, why } = planJobs(
    { api, now: () => Date.parse(MONDAY) },
    { repo: 'me/platform', planned: true, again: false },
  );
  expect(jobs).toBe('everything');
  expect(why).toContain('away');
});

test('every job waits for the plan, and the last one reports only a run on main that did something and ended', () => {
  const file = join(import.meta.dirname, '../../.github/workflows/updates.yml');
  const text = readFileSync(file, 'utf8');
  const planned = "github.event_name == 'schedule' || (inputs.planned && !inputs.branch)";
  expect(text).toContain(`run-name: \${{ (${planned}) && '${PLANNED_TITLE}' || `);
  const jobs = Object.fromEntries(
    text
      .slice(text.indexOf('\njobs:\n'))
      .split(/^ {2}(?=[a-z]+:$)/m)
      .slice(1)
      .map((job) => [job.slice(0, job.indexOf(':')), job]),
  );
  expect(Object.keys(jobs)).toEqual(['plan', 'node', 'judge', 'renovate', 'report']);
  expect(jobs.plan).toContain(`PLANNED: \${{ ${planned} }}`);
  expect(jobs.plan).toMatch(/outputs:\n +jobs: .*steps\.plan\.outputs\.jobs/);
  expect(jobs.node).toMatch(/needs: plan\n +if: .*outputs\.jobs != 'nothing'/);
  expect(jobs.judge).toMatch(/needs: plan\n +if: .*outputs\.jobs == 'everything'/);
  expect(jobs.renovate).toMatch(/if: .*outputs\.jobs == 'everything' \|\| .*outputs\.behind != ''/);
  expect(jobs.report).toContain('needs: [plan, node, judge, renovate]\n');
  expect(jobs.report).toContain(`PLANNED: \${{ ${planned} }}`);
  expect(jobs.report).toContain(
    "!cancelled() && !contains(needs.*.result, 'cancelled') && needs.plan.outputs.jobs != 'nothing' && github.ref == 'refs/heads/main' && !inputs.branch }}",
  );
});

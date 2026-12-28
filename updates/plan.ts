// Says which jobs of `updates.yml` go on. That workflow runs it first. docs/updates.md
// says when it starts.

import { appendFileSync } from 'node:fs';
import { api } from '../packages/platform/src/lib/github.ts';
import { planJobs } from './lib/plan.ts';

const { PLANNED, GITHUB_REPOSITORY, GITHUB_RUN_ATTEMPT, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } =
  process.env;

const { jobs, report, why } = planJobs(
  { api, now: Date.now },
  {
    repo: GITHUB_REPOSITORY ?? '',
    planned: PLANNED === 'true',
    again: Number(GITHUB_RUN_ATTEMPT) > 1,
  },
);
console.log(`${jobs}: ${why}`);
if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${why}\n`);
if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `jobs=${jobs}\nreport=${report}\n`);

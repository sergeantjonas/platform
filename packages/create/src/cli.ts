#!/usr/bin/env node
import { resolve } from 'node:path';
import { CheckFailed, WrongUse } from '../../platform/src/lib/run.ts';
import { create, gitHasEmail, needEverything } from './create.ts';
import { isEnough, neededAnswers, readFlags, USAGE, withoutAsking } from './flags.ts';
import { ask, Stopped } from './questions.ts';

try {
  const { given, packages, help } = readFlags(process.argv.slice(2));
  if (help) {
    console.log(USAGE);
    process.exit(0);
  }
  const repo = packages === undefined ? undefined : resolve(packages);
  const needed = neededAnswers(gitHasEmail());
  const asks = process.stdin.isTTY && process.stdout.isTTY && !isEnough(given, needed);
  const answers = asks ? undefined : withoutAsking(given, needed);
  // Before the questions, so nobody answers them for nothing.
  needEverything(repo);
  create(answers ?? (await ask(given, needed, process.stdin, process.stdout)), repo);
} catch (error) {
  if (error instanceof Stopped) {
    console.error('\nStopped. Nothing was written.');
    process.exit(130);
  }
  if (error instanceof WrongUse) {
    console.error(error.message);
    process.exit(2);
  }
  if (!(error instanceof CheckFailed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exit(1);
}

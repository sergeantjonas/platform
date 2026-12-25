#!/usr/bin/env node
import { resolve } from 'node:path';
import { CheckFailed, WrongUse } from '../../platform/src/lib/run.ts';
import { create } from './create.ts';
import { readFlags } from './flags.ts';

try {
  const { answers, packages } = readFlags(process.argv.slice(2));
  create(answers, packages === undefined ? undefined : resolve(packages));
} catch (error) {
  if (error instanceof WrongUse) {
    console.error(error.message);
    process.exit(2);
  }
  if (!(error instanceof CheckFailed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exit(1);
}

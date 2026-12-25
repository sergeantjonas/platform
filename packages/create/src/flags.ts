import { parseArgs } from 'node:util';
import { mistakesIn } from '../../platform/src/lib/project-file.ts';
import { WrongUse } from '../../platform/src/lib/run.ts';
import type { Answers } from './template.ts';

const USAGE = `pnpm create @vyoh --name hello --description "Says hello." --audience users

  --name         a-z, 0-9 and dashes; also the name of the folder
  --address      where it will be online; <name>.vyoh.gg when left out
  --description  one sentence about the project
  --audience     "users", or "me" for a personal tool
  --packages     a checkout of the platform repo, to copy its packages into the
                 project instead of installing them from npm`;

/** Reads the answers from the command line, and fails with everything there is to fix. */
export function readFlags(args: string[]): { answers: Answers; packages: string | undefined } {
  const { name, description, audience, packages, ...given } = parse(args);
  const address = given.address ?? (name && `${name}.vyoh.gg`);
  const mistakes = [
    ...mistakesIn('name', name),
    // A wrong name makes a wrong address, which says nothing new.
    ...(given.address === undefined ? [] : mistakesIn('address', address)),
    ...mistakesInDescription(description),
    ...mistakesIn('audience', audience),
  ];
  if (mistakes.length > 0) throw new WrongUse(`${mistakes.join('\n')}\n\n${USAGE}`);
  return { answers: { name, address, description, audience } as Answers, packages };
}

function parse(args: string[]) {
  const text = { type: 'string' } as const;
  try {
    return parseArgs({
      args,
      options: { name: text, address: text, description: text, audience: text, packages: text },
    }).values;
  } catch (error) {
    // A flag that does not exist, or one without its value.
    throw new WrongUse(`${(error as Error).message}\n\n${USAGE}`);
  }
}

function mistakesInDescription(value: string | undefined): string[] {
  const rule = 'It has to be one sentence, on one line.';
  if (value === undefined) return [`"description" is missing. ${rule}`];
  if (/^\s*$|\n/.test(value)) return [`"description" is ${JSON.stringify(value)}. ${rule}`];
  return [];
}
